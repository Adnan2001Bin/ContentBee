/* (AD1) The admin area on the mock API (the same function names as the real API): the staff gate in the server's order
   (not staff → 404, two-step login set up → passed → the call's one permission), reasons and admin audit rows, the role
   rules (nobody grants what they don't have, the last Super admin stays, unknown permissions can't be given), view as
   customer read-only (its write buttons off), the name shown for a workspace that has none, the nav per role, the reason
   dialog, the role editor, two-step setup and the login's code step. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { Toaster } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminShell, pagesFor } from "@/components/admin/admin-shell";
import { ReasonDialog } from "@/components/admin/reason-dialog";
import { AdminStaffPage } from "@/components/admin/staff-page";
import { AdminUserPage } from "@/components/admin/users-page";
import { AdminViewAs } from "@/components/admin/view-as";
import { AdminWorkspacePage, AdminWorkspacesPage } from "@/components/admin/workspaces-page";
import { AuthPage } from "@/components/marketing/auth-page";
import { api } from "@/lib/api";
import { viewAs } from "@/lib/view-as";
import { adminDb, MOCK_STAFF_EMAIL } from "@/mocks/admin";
import { getDb } from "@/mocks/state";
import { ADMIN_PERMISSIONS, ADMIN_TEXT, LAST_SUPER_ADMIN_TEXT, rolePermissions } from "@contentbee/shared/rules/admin-permissions";

const push = vi.fn();
const replace = vi.fn();
let pathname = "/admin";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace, prefetch: vi.fn() }),
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(),
}));

const withQuery = (ui: React.ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      {ui}
      <Toaster />
    </QueryClientProvider>,
  );

/** Two-step login set up and passed for this session (most tests start past the gate). */
const passGate = () => {
  adminDb().twoFactor = { enabled: true, verified: true, backupCodes: ["AAAAA-BBBBB"] };
};
/** The demo admin area signed in as another staff member (or a customer). */
const actAs = (userId: string) => {
  adminDb().meId = userId;
};

beforeEach(() => {
  push.mockReset();
  replace.mockReset();
  pathname = "/admin";
  sessionStorage.clear();
  viewAs.end();
});

describe("the staff gate (mock API, the server's order)", () => {
  it("not staff → the plain 404; two-step setup (password, QR, backup codes) → the code → then one permission per call", async () => {
    // a customer: the same answer as an unknown endpoint
    actAs("u-m1");
    await expect(api.admin.me()).rejects.toMatchObject({ code: "not_found", message: ADMIN_TEXT.notFound });
    actAs("u-avery");

    // staff without two-step login: only their own state and the setup
    await expect(api.admin.me()).resolves.toMatchObject({ user: { email: MOCK_STAFF_EMAIL }, twoFactor: { enabled: false, verified: false, needsPassword: true } });
    await expect(api.admin.overview()).rejects.toMatchObject({ code: "permission_denied", fields: { twoFactor: "setup" } });
    await expect(api.admin.twoFactorSetup({})).rejects.toMatchObject({ code: "invalid", fields: { password: "required" } });
    await expect(api.admin.twoFactorSetup({ password: "wrong" })).rejects.toMatchObject({ code: "invalid" });
    const setup = await api.admin.twoFactorSetup({ password: "my own password" });
    expect(setup.totpUri).toMatch(/^otpauth:\/\/totp\/ContentBee/);
    expect(setup.backupCodes).toHaveLength(10);
    await expect(api.admin.twoFactorConfirm("000000")).rejects.toMatchObject({ code: "invalid", fields: { code: "wrong" } });
    await expect(api.admin.twoFactorConfirm("123456")).resolves.toMatchObject({ twoFactor: { enabled: true, verified: true } });
    await expect(api.admin.overview()).resolves.toMatchObject({ signUps: { daily: expect.any(Array) } });
    await expect(api.admin.twoFactorSetup({ password: "again" })).rejects.toMatchObject({ code: "conflict" });

    // a new login asks for the code again; a backup code works once
    await expect(api.auth.logIn({ email: MOCK_STAFF_EMAIL, password: "my own password" })).resolves.toMatchObject({ twoFactor: true });
    await expect(api.admin.overview()).rejects.toMatchObject({ fields: { twoFactor: "verify" } });
    await expect(api.auth.verifyTwoFactor({ code: setup.backupCodes[0] })).resolves.toMatchObject({ next: "/app" });
    await expect(api.admin.overview()).resolves.toBeTruthy();
    await api.auth.logIn({ email: MOCK_STAFF_EMAIL, password: "my own password" });
    await expect(api.admin.twoFactorVerify(setup.backupCodes[0])).rejects.toMatchObject({ code: "invalid" });
    await expect(api.admin.twoFactorVerify("246810")).resolves.toMatchObject({ twoFactor: { verified: true } });

    // the call's permission: Billing sees users but not staff, and can't suspend anyone
    actAs("u-mina");
    await expect(api.admin.users()).resolves.toMatchObject({ total: expect.any(Number) });
    await expect(api.admin.staff()).rejects.toMatchObject({ code: "permission_denied", fields: { permission: "staff.view" } });
    await expect(api.admin.suspendWorkspace("ws1", "no reason needed")).rejects.toMatchObject({ code: "permission_denied", fields: { permission: "workspaces.suspend" } });
    // staff whose access is off: 404 like a customer
    actAs("u-leo");
    await expect(api.admin.me()).rejects.toMatchObject({ code: "not_found" });
  });

  it("each built-in role's nav: only the pages its permissions open", async () => {
    const navFor = (roleId: string) => pagesFor({ permissions: rolePermissions(adminDb().roles.find((r) => r.id === roleId)!) }).map((p) => p.id);
    expect(navFor("super_admin")).toEqual(["overview", "users", "workspaces", "billing", "plans", "ai", "system", "settings", "staff", "audit"]);
    expect(navFor("support")).toEqual(["overview", "users", "workspaces", "billing", "system", "audit"]);
    expect(navFor("billing")).toEqual(["overview", "users", "workspaces", "billing"]);
    // every page that only shows things; plans and settings are pages for changing them
    expect(navFor("read_only")).toEqual(["overview", "users", "workspaces", "billing", "ai", "system", "staff", "audit"]);

    passGate();
    actAs("u-jordan");
    withQuery(
      <AdminShell>
        <p>the page</p>
      </AdminShell>,
    );
    const [nav] = await screen.findAllByRole("navigation", { name: "Admin pages" });
    expect(within(nav).getAllByRole("link").map((a) => a.textContent)).toEqual(["Overview", "Users", "Workspaces", "Billing", "System health", "Audit log"]);
    expect(screen.getByText("the page")).toBeInTheDocument();
  });

  it("the admin frame: a customer gets the plain 404 page; staff without two-step login get the setup first", async () => {
    actAs("u-m1");
    const { unmount } = withQuery(
      <AdminShell>
        <p>secret</p>
      </AdminShell>,
    );
    expect(await screen.findByText("This page could not be found.")).toBeInTheDocument();
    expect(screen.queryByText("secret")).not.toBeInTheDocument();
    expect(screen.queryByText(/admin/i)).not.toBeInTheDocument();
    unmount();

    actAs("u-avery");
    withQuery(
      <AdminShell>
        <p>secret</p>
      </AdminShell>,
    );
    expect(await screen.findByRole("heading", { name: "Set up two-step login" })).toBeInTheDocument();
    expect(screen.queryByText("secret")).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Your password"), "my own password");
    await userEvent.click(screen.getByRole("button", { name: /Start setup/ }));
    expect(await screen.findByRole("img", { name: "QR code for your authenticator app" })).toBeInTheDocument();
    expect(screen.getByTestId("totp-secret").textContent?.replace(/\s/g, "")).toBe("JBSWY3DPEHPK3PXP");
    expect(within(screen.getByTestId("backup-codes")).getAllByRole("listitem")).toHaveLength(10);
    const turnOn = screen.getByRole("button", { name: "Turn on two-step login" });
    await userEvent.type(screen.getByLabelText(/Code from the app/), "123456");
    expect(turnOn).toBeDisabled(); // the backup codes first
    await userEvent.click(screen.getByLabelText("I saved my backup codes"));
    await userEvent.click(turnOn);
    expect(await screen.findByText("secret")).toBeInTheDocument();
    expect(screen.getAllByTestId("admin-shell")).toHaveLength(1);
  });
});

describe("changes: reasons, audit rows, suspension, view as", () => {
  it("every change needs a reason and leaves an admin audit row; suspending a person; nobody suspends themselves", async () => {
    passGate();
    const [target] = (await api.admin.users({ q: "bloom" })).items;
    await expect(api.admin.suspendUser(target.id, "  ")).rejects.toMatchObject({ code: "invalid", fields: { reason: "required" } });
    expect((await api.admin.suspendUser(target.id, "Spam reports from the platform")).suspendedAt).toBeTruthy();
    const [row] = (await api.admin.audit()).items;
    expect(row).toMatchObject({ action: "user.suspended", permission: "users.suspend", targetId: target.id, targetLabel: target.email, reason: "Spam reports from the platform", staff: { id: "u-avery" } });
    await expect(api.admin.suspendUser("u-avery", "testing myself")).rejects.toMatchObject({ code: "invalid" });
    // staff can't be suspended while their staff access is on
    await expect(api.admin.suspendUser("u-jordan", "testing staff")).rejects.toMatchObject({ code: "conflict" });
    expect((await api.admin.restoreUser(target.id, "Cleared after review")).suspendedAt).toBeNull();
    expect((await api.admin.audit({ action: "user.restored" })).items).toHaveLength(1);
  });

  it("suspending the demo workspace: its team sees it, changes are refused (billing stays open), restore turns it back", async () => {
    passGate();
    await api.admin.suspendWorkspace("ws1", "Chargeback investigation");
    expect((await api.workspace.get()).suspended).toBe(true);
    await expect(api.workspace.pause("forever")).rejects.toMatchObject({ code: "permission_denied", message: ADMIN_TEXT.suspendedWorkspace, fields: { suspended: "true" } });
    await expect(api.billing.get()).resolves.toBeTruthy();
    await api.admin.restoreWorkspace("ws1", "Resolved with the customer");
    expect((await api.workspace.get()).suspended).toBeUndefined();
    const actions = (await api.admin.audit({ target: "ws1" })).items.map((r) => r.action);
    expect(actions.slice(0, 2)).toEqual(["workspace.restored", "workspace.suspended"]);
  });

  it("view as customer: needs a reason, is logged, shows the screens as a Viewer and refuses every change", async () => {
    passGate();
    await expect(api.admin.startViewAs("ws1", "")).rejects.toMatchObject({ code: "invalid" });
    await api.admin.startViewAs("ws1", "Ticket 77: the calendar looks empty");
    expect((await api.admin.audit({ action: "workspace.viewed_as" })).items[0]).toMatchObject({ targetId: "ws1", reason: "Ticket 77: the calendar looks empty" });
    expect((await api.admin.me()).viewAs).toMatchObject({ workspaceId: "ws1" });
    viewAs.start("ws1");
    expect((await api.session.me()).role).toBe("viewer");
    await expect(api.posts.list()).resolves.toBeTruthy();
    await expect(api.notifications.markAllRead()).rejects.toMatchObject({ code: "permission_denied", message: ADMIN_TEXT.viewAsReadOnly });
    await expect(api.auth.logOut()).rejects.toMatchObject({ message: ADMIN_TEXT.viewAsReadOnly });
    viewAs.end();
    await expect(api.admin.endViewAs()).resolves.toEqual({ ended: true });
    expect((await api.admin.me()).viewAs).toBeNull();
    // Billing's role has no "View as customer"
    actAs("u-mina");
    await expect(api.admin.startViewAs("ws1", "just looking")).rejects.toMatchObject({ fields: { permission: "workspaces.view_as" } });
  });
});

describe("a workspace that never finished setup (no name)", () => {
  /** The demo's first new owner with a workspace of their own; its name is taken away. */
  const unnamed = () => {
    const w = adminDb().workspaces.find((x) => x.id !== "ws1" && x.ownerId)!;
    w.name = "";
    const owner = adminDb().users.find((u) => u.id === w.ownerId)!;
    return { w, owner, label: `${owner.name.split(" ")[0]}'s workspace` };
  };

  it("the lists and its page call it after its owner, and so does the log", async () => {
    passGate();
    const { w, owner, label } = unnamed();
    withQuery(<AdminWorkspacesPage />);
    await userEvent.type(await screen.findByRole("searchbox", { name: "Search workspaces" }), `${owner.email}{Enter}`);
    expect(await screen.findByRole("link", { name: label })).toHaveAttribute("href", `/admin/workspaces/${encodeURIComponent(w.id)}`);
    cleanup();

    withQuery(<AdminWorkspacePage id={w.id} />);
    expect(await screen.findByRole("heading", { level: 1, name: label })).toBeInTheDocument();
    cleanup();

    withQuery(<AdminUserPage id={owner.id} />);
    expect(await screen.findByRole("link", { name: label })).toBeInTheDocument();
    cleanup();

    // suspending, restoring and viewing it work and are logged under that name
    await api.admin.suspendWorkspace(w.id, "Chargeback investigation");
    await api.admin.restoreWorkspace(w.id, "Resolved with the customer");
    expect(await api.admin.startViewAs(w.id, "Ticket 81: stuck in setup")).toMatchObject({ workspaceId: w.id, name: label });
    expect((await api.admin.me()).viewAs).toMatchObject({ name: label });
    expect((await api.admin.audit({ target: w.id })).items.map((r) => r.targetLabel)).toEqual([label, label, label]);
  });

  it("nobody owns it either: \"Unnamed workspace\"", async () => {
    passGate();
    const { w } = unnamed();
    w.ownerId = null;
    withQuery(<AdminWorkspacePage id={w.id} />);
    expect(await screen.findByRole("heading", { level: 1, name: "Unnamed workspace" })).toBeInTheDocument();
  });
});

it("view as customer: the customer's Pause, Generate, Approve and Reject are off and say why", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  passGate();
  await api.admin.startViewAs("ws1", "Ticket 77: the calendar looks empty");
  const paused = getDb().workspace.pausedUntil;
  const posts = JSON.stringify(getDb().posts);
  withQuery(<AdminViewAs id="ws1" />);
  await screen.findAllByRole("button", { name: /^Approve “/ }); // Home is loaded
  for (const b of [screen.getByRole("button", { name: /^Pause$/ }), ...screen.getAllByRole("button", { name: /^Approve “/ })]) expect(b).toHaveAttribute("aria-disabled", "true");
  await userEvent.click(screen.getByRole("button", { name: /^Pause$/ }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(await screen.findAllByText(ADMIN_TEXT.viewAsOff)).not.toHaveLength(0);

  await userEvent.click(screen.getByRole("radio", { name: "Calendar" }));
  expect(await screen.findByRole("button", { name: /^Generate next week$/ })).toHaveAttribute("aria-disabled", "true");
  await userEvent.click(screen.getByRole("radio", { name: "Approvals" }));
  const detail = within(await screen.findByRole("region", { name: "Post details" }));
  for (const name of [/^Approve$/, /^Reject$/]) expect(await detail.findByRole("button", { name })).toHaveAttribute("aria-disabled", "true");

  expect(getDb().workspace.pausedUntil).toBe(paused);
  expect(JSON.stringify(getDb().posts)).toBe(posts);
});

describe("staff and role rules", () => {
  it("the last Super admin stays; built-in roles stay; unknown permissions can't be given; nobody grants what they don't have", async () => {
    passGate();
    await expect(api.admin.disableStaff("u-avery", "leaving")).rejects.toMatchObject({ code: "conflict", message: LAST_SUPER_ADMIN_TEXT });
    await expect(api.admin.setStaffRole("u-avery", { roleId: "support", reason: "moving teams" })).rejects.toMatchObject({ code: "conflict", message: LAST_SUPER_ADMIN_TEXT });
    await expect(api.admin.deleteRole("support", "not needed")).rejects.toMatchObject({ code: "conflict" });
    await expect(api.admin.createRole({ name: "Finance", description: "", permissions: ["billing.launder"], reason: "a typo" })).rejects.toMatchObject({ code: "invalid" });

    // a team lead may manage staff and roles but can't suspend anyone
    const list = await api.admin.createRole({ name: "Team lead", description: "Runs the support team", permissions: ["overview.view", "staff.view", "staff.manage", "roles.manage", "users.view"], reason: "New support lead" });
    const lead = list.roles.find((r) => r.name === "Team lead")!;
    expect(lead).toMatchObject({ builtIn: false, permissions: ["overview.view", "users.view", "staff.view", "staff.manage", "roles.manage"] });
    await api.admin.setStaffRole("u-jordan", { roleId: lead.id, reason: "Promoted to lead" });
    expect((await api.admin.audit()).items[0]).toMatchObject({ action: "staff.role_changed", reason: "Promoted to lead", detail: { from: "support", to: lead.id } });

    actAs("u-jordan");
    await expect(api.admin.createRole({ name: "Suspenders", description: "", permissions: ["users.suspend"], reason: "trying" })).rejects.toMatchObject({
      code: "permission_denied",
      message: expect.stringMatching(/don't have yourself/),
    });
    // nor hand out a role with more than they have, nor touch someone who outranks them
    await expect(api.admin.addStaff({ email: "mina@contentbee.example", roleId: "super_admin", reason: "trying" })).rejects.toMatchObject({ code: "permission_denied" });
    await expect(api.admin.setStaffRole("u-mina", { roleId: "support", reason: "trying" })).rejects.toMatchObject({ code: "permission_denied" });
    await expect(api.admin.disableStaff("u-avery", "trying")).rejects.toMatchObject({ code: "permission_denied" });
    await expect(api.admin.suspendUser("u-g1", "trying")).rejects.toMatchObject({ fields: { permission: "users.suspend" } });
    // a role in use can't be deleted
    actAs("u-avery");
    await expect(api.admin.deleteRole(lead.id, "cleanup")).rejects.toMatchObject({ code: "conflict" });
  });
});

describe("the pages", () => {
  it("the reason dialog: its button turns on only with a reason (3+ characters) and the confirm text", async () => {
    const onSubmit = vi.fn();
    function Harness() {
      const [open, setOpen] = useState(true);
      return <ReasonDialog open={open} onOpenChange={setOpen} title="Delete the account?" action="Delete account" danger confirm={{ label: "Type their email", text: "sam@shop.example" }} onSubmit={onSubmit} />;
    }
    render(<Harness />);
    const go = screen.getByRole("button", { name: "Delete account" });
    expect(go).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/^Reason/), "ab");
    expect(go).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/^Reason/), "c privacy request");
    expect(go).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Type their email"), "SAM@shop.example");
    expect(go).toBeEnabled();
    await userEvent.click(go);
    expect(onSubmit).toHaveBeenCalledWith("abc privacy request", "SAM@shop.example");
    expect(screen.getByText(ADMIN_TEXT.reason)).toBeInTheDocument();
  });

  it("the role editor: grouped checkboxes for every permission of the catalog, Super admin fixed; a new role saves with a reason", async () => {
    passGate();
    pathname = "/admin/staff";
    withQuery(<AdminStaffPage />);
    await userEvent.click(await screen.findByRole("radio", { name: "Roles" }));
    // Super admin: every permission, nothing to tick
    const superCard = await screen.findByTestId("role-Super admin");
    await userEvent.click(within(superCard).getByRole("button", { name: /Edit/ }));
    let dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("checkbox", { name: /See users/ })).toBeDisabled();
    expect(within(dialog).getByRole("checkbox", { name: /See users/ })).toBeChecked();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: /New role/ }));
    dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("group", { name: "Users" })).toBeInTheDocument();
    // (AD2) new permissions of the catalog show up by themselves, in their groups
    expect(within(dialog).getAllByRole("checkbox")).toHaveLength(ADMIN_PERMISSIONS.length);
    for (const p of ADMIN_PERMISSIONS) expect(within(dialog).getByRole("checkbox", { name: new RegExp(`^${p.label}`) })).toBeEnabled();
    const create = within(dialog).getByRole("button", { name: "Create role" });
    await userEvent.type(within(dialog).getByLabelText("Name"), "Night shift");
    await userEvent.click(within(dialog).getByRole("checkbox", { name: /See the overview/ }));
    await userEvent.click(within(dialog).getByRole("checkbox", { name: /See workspaces/ }));
    await userEvent.click(within(dialog).getByRole("checkbox", { name: /See billing/ }));
    expect(create).toBeDisabled(); // no reason yet
    await userEvent.type(within(dialog).getByLabelText(/^Reason/), "Weekend cover");
    await userEvent.click(create);
    expect(await screen.findByTestId("role-Night shift")).toHaveTextContent("See the overview · See workspaces · See billing");
    expect((await api.admin.audit()).items[0]).toMatchObject({ action: "role.created", targetLabel: "Night shift", reason: "Weekend cover" });
  });

  it("the login's code step: after the password, a staff member with two-step login enters the code", async () => {
    passGate();
    withQuery(<AuthPage initialMode="login" />);
    const email = screen.getByLabelText("Email");
    // the form prefills the demo owner's email once the demo data arrives: wait for it, then type over it
    const [owner] = await api.members.list();
    await waitFor(() => expect(email).toHaveValue(owner.email), { timeout: 5000 });
    await userEvent.clear(email);
    await userEvent.type(email, MOCK_STAFF_EMAIL);
    await userEvent.type(screen.getByLabelText("Password"), "my own password");
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));
    const step = await screen.findByTestId("two-step");
    expect(push).not.toHaveBeenCalled();
    await userEvent.type(within(step).getByLabelText("Code"), "000000");
    await userEvent.click(within(step).getByRole("button", { name: "Continue" }));
    expect(await screen.findByTestId("two-step-error")).toHaveTextContent(/didn't work/);
    await userEvent.clear(within(step).getByLabelText("Code"));
    await userEvent.type(within(step).getByLabelText("Code"), "135790");
    await userEvent.click(within(step).getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/app"));
    expect(adminDb().twoFactor.verified).toBe(true);
  });
});
