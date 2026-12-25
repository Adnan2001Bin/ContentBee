/* (AD2) The admin's business pages on the mock API (the same function names, checks and refusals as the real API): billing
   (filters, one customer, every action with a reason, what isn't possible says why), plans and the free trial (the rules
   while typing, the live preview, drafts, back to standard), AI usage and cost (days, tables, the daily warnings), system
   health (queues, run a failed job again, a stuck one can't be), settings (switches, languages, warnings) and
   announcements up to the banner the customer sees. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Toaster } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminAiPage } from "@/components/admin/ai-page";
import { AdminBillingPage, AdminSubscriptionPage } from "@/components/admin/billing-pages";
import { AdminOverviewPage } from "@/components/admin/overview-page";
import { AdminPlansPage } from "@/components/admin/plans-page";
import { AdminSettingsPage } from "@/components/admin/settings-page";
import { AdminSystemPage } from "@/components/admin/system-page";
import { AdminWorkspacePage } from "@/components/admin/workspaces-page";
import { api } from "@/lib/api";
import { adminDb } from "@/mocks/admin";
import { demoPlanId } from "@/mocks/api/billing";
import { getDb } from "@/mocks/state";
import { fmtDate, fmtPrice } from "@/components/admin/ui";
import { PLAN_EDIT_NOTE } from "@contentbee/shared/rules/plan-edit";
import { SERVER_FLAGS, SWITCHES } from "@contentbee/shared/rules/system-settings";
import { registry } from "@contentbee/shared/platforms/registry";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/admin",
  useSearchParams: () => new URLSearchParams(),
}));

const show = (ui: React.ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      {ui}
      <Toaster />
    </QueryClientProvider>,
  );
const actAs = (userId: string) => {
  adminDb().meId = userId;
};
const lastAudit = async () => (await api.admin.audit()).items[0];

/** Types a reason into the open dialog, presses its button and waits until it closes. */
async function withReason(reason: string, action: string) {
  const dialog = screen.getByRole("dialog");
  const button = within(dialog).getByRole("button", { name: action });
  expect(button).toBeDisabled();
  await userEvent.type(within(dialog).getByLabelText(/^Reason/), reason);
  await userEvent.click(button);
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
}
async function retype(field: HTMLElement, text: string) {
  await userEvent.clear(field);
  if (text) await userEvent.type(field, text);
}

beforeEach(() => {
  sessionStorage.clear();
  adminDb().twoFactor = { enabled: true, verified: true, backupCodes: ["AAAAA-BBBBB"] };
});

describe("billing", () => {
  it("the list: a count per state, one filter at a time, search by the owner's email; the card is only its brand and last four digits", async () => {
    show(<AdminBillingPage />);
    const table = await screen.findByRole("region", { name: "Subscriptions" });
    const counts = (await api.admin.subscriptions()).counts;
    expect(counts.trialing).toBe(4);
    const filter = within(screen.getByRole("group", { name: "Show" })).getByRole("button", { name: /^Free trial/ });
    expect(filter).toHaveTextContent(String(counts.trialing));
    await userEvent.click(filter);
    expect(filter).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(within(screen.getByRole("region", { name: "Subscriptions" })).getAllByRole("row")).toHaveLength(counts.trialing + 1));
    const row = within(screen.getByRole("region", { name: "Subscriptions" })).getByRole("row", { name: /Bloom Florist/ });
    expect(row).toHaveTextContent(/Trial ends/);
    expect(row).toHaveTextContent(/ending \d{4}/);
    expect(row).not.toHaveTextContent(/\d{5,}/);
    expect(within(row).getByRole("link", { name: "Bloom Florist" })).toHaveAttribute("href", "/admin/billing/ws-g1");
    expect(table).toBeTruthy();

    await userEvent.type(screen.getByRole("searchbox", { name: "Search subscriptions" }), "nobody@nowhere.example{Enter}");
    expect(await screen.findByText("No subscription matches “nobody@nowhere.example”.")).toBeInTheDocument();
  });

  it("a longer trial, then cancel and keep it: each asks why, shows at once and is in the audit log", async () => {
    const before = (await api.admin.subscription("ws-g1")).trialEndsAt!;
    show(<AdminSubscriptionPage id="ws-g1" />);
    await userEvent.click(await screen.findByRole("button", { name: "Extend trial" }));
    const days = within(screen.getByRole("dialog")).getByLabelText("Days to add");
    await retype(days, "61");
    expect(within(screen.getByRole("dialog")).getByRole("alert")).toHaveTextContent("A whole number from 1 to 60.");
    await retype(days, "10");
    const until = fmtDate(new Date(Date.parse(before) + 10 * 864e5).toISOString());
    expect(within(screen.getByRole("dialog")).getByText(`New end: ${until}`)).toBeInTheDocument();
    await withReason("Slow start: ticket 12", "Extend trial");
    expect(await screen.findByText("The free trial is longer now.")).toBeInTheDocument();
    expect(await screen.findByText(`It ends on ${until}. The first charge moves with it.`)).toBeInTheDocument();
    expect(await lastAudit()).toMatchObject({ action: "billing.trial_extended", targetId: "ws-g1", reason: "Slow start: ticket 12", detail: { days: 10 } });

    await userEvent.click(screen.getByRole("button", { name: "Cancel trial" }));
    expect(screen.getByRole("dialog")).toHaveTextContent(/This refunds nothing/);
    await withReason("They asked by email", "Cancel trial");
    const keep = await screen.findByRole("button", { name: "Keep plan" });
    expect(screen.queryByRole("button", { name: "Cancel trial" })).not.toBeInTheDocument();
    await userEvent.click(keep);
    await withReason("They changed their mind", "Keep plan");
    expect(await screen.findByRole("button", { name: "Cancel trial" })).toBeInTheDocument();
    expect((await api.admin.audit({ target: "ws-g1" })).items.map((r) => r.action)).toEqual(["billing.plan_resumed", "billing.plan_canceled", "billing.trial_extended"]);
  });

  it("a refund in part, then the rest: never more than what is left; a refunded invoice can't be refunded again", async () => {
    const inv = (await api.admin.subscription("ws-g4")).invoices[0];
    show(<AdminSubscriptionPage id="ws-g4" />);
    await userEvent.click(await screen.findByRole("button", { name: `Refund ${inv.number}` }));
    const amount = () => within(screen.getByRole("dialog")).getByLabelText(`Amount (${inv.currency})`);
    expect(amount()).toHaveValue(inv.amount); // everything, unless you type less
    await retype(amount(), String(inv.amount + 1));
    expect(within(screen.getByRole("dialog")).getByRole("alert")).toBeInTheDocument();
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Refund" })).toBeDisabled();
    await retype(amount(), "20");
    await withReason("Billed twice in March", `Refund ${fmtPrice(20, inv.currency)}`);
    const row = () => within(screen.getByRole("region", { name: "Invoices" })).getByRole("row", { name: new RegExp(inv.number) });
    await waitFor(() => expect(row()).toHaveTextContent("Partly refunded"));
    expect(await lastAudit()).toMatchObject({ action: "billing.refunded", detail: { invoice: inv.number, amount: 20, of: inv.amount } });

    await userEvent.click(screen.getByRole("button", { name: `Refund ${inv.number}` }));
    expect(amount()).toHaveValue(inv.amount - 20);
    await withReason("The whole year back", `Refund ${fmtPrice(inv.amount - 20, inv.currency)}`);
    await waitFor(() => expect(within(row()).getByText("Refunded")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: `Refund ${inv.number}` })).not.toBeInTheDocument();
    await expect(api.admin.refundInvoice("ws-g4", { invoice: inv.number, reason: "once more" })).rejects.toMatchObject({ code: "invalid" });
  });

  it("extra posts for the demo shop: its own Billing page has them too", async () => {
    const posts = async () => (await api.billing.get()).usage.find((u) => u.key === "Posts")!;
    const before = await posts();
    show(<AdminSubscriptionPage id="ws1" />);
    await userEvent.click(await screen.findByRole("button", { name: "Give posts" }));
    await retype(within(screen.getByRole("dialog")).getByLabelText("Posts"), "25");
    await withReason("Sorry for the outage", "Give posts");
    expect(await screen.findByText("25 posts given.")).toBeInTheDocument();
    expect(await screen.findByText("Given by support")).toBeInTheDocument();
    expect(await screen.findByText(/^\+25$/)).toBeInTheDocument();
    expect(await posts()).toMatchObject({ used: before.used, of: before.of! + 25 });
    expect((await api.audit.list())[0].what).toMatch(/25 .*posts/i);
  });

  it("what isn't possible is greyed out and says why; staff who may only look see no buttons", async () => {
    show(<AdminSubscriptionPage id="ws-g5" />); // ended weeks ago
    const cancel = await screen.findByRole("button", { name: "Cancel plan" });
    expect(cancel).toBeDisabled();
    expect(cancel).toHaveAccessibleDescription((await api.admin.subscription("ws-g5")).actions.cancel!);
    expect(screen.queryByRole("button", { name: "Extend trial" })).not.toBeInTheDocument();
    cleanup();

    actAs("u-jordan"); // support: billing.view only
    show(<AdminSubscriptionPage id="ws-g1" />);
    expect(await screen.findByRole("region", { name: "Plan" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Help with billing" })).not.toBeInTheDocument();
    await expect(api.admin.grantPosts("ws-g1", { posts: 5, reason: "trying" })).rejects.toMatchObject({ code: "permission_denied", fields: { permission: "billing.manage" } });
  });

  it("a workspace's page links to its billing", async () => {
    show(<AdminWorkspacePage id="ws-g1" />);
    expect(await screen.findByRole("link", { name: "Open billing" })).toHaveAttribute("href", "/admin/billing/ws-g1");
  });
});

describe("plans and pricing", () => {
  it("the preview follows what you type, the rules speak up at once, a draft stays while you look at another plan; saving asks why", async () => {
    show(<AdminPlansPage />);
    const preview = await screen.findByTestId("plan-preview");
    const growth = { ...getDb().plans.find((p) => p.id === "growth")! };
    const month = screen.getByLabelText(/^Price a month/);
    expect(month).toHaveValue(growth.month); // the popular plan is open first
    const save = screen.getByRole("button", { name: `Save ${growth.name}` });
    expect(save).toBeDisabled(); // nothing changed yet

    // cheaper than the plan below it: refused before it is sent
    await retype(month, "1");
    expect(save).toBeDisabled();
    expect(month).toHaveAttribute("aria-invalid", "true");
    expect(screen.getAllByRole("alert").length).toBeGreaterThan(0);

    const next = growth.month + 6;
    await retype(month, String(next));
    const card = within(preview).getByTestId("plan-growth");
    expect(card).toHaveTextContent(fmtPrice(next, getDb().billing.currency));
    expect(getDb().plans.find((p) => p.id === "growth")!.month).toBe(growth.month); // only a preview

    await userEvent.click(screen.getByRole("radio", { name: "Starter" }));
    expect(screen.getByLabelText(/^Price a month/)).not.toHaveValue(next);
    await userEvent.click(screen.getByRole("radio", { name: growth.name }));
    expect(screen.getByLabelText(/^Price a month/)).toHaveValue(next);

    await userEvent.click(screen.getByRole("button", { name: `Save ${growth.name}` }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(PLAN_EDIT_NOTE);
    expect(within(dialog).getByLabelText("What changes")).toHaveTextContent(`Price a month${growth.month} → ${next}`);
    await withReason("New price list for spring", `Save ${growth.name}`);
    expect(await screen.findByText(`${growth.name} saved.`)).toBeInTheDocument();
    expect(await screen.findByText("Edited")).toBeInTheDocument();
    // the pricing page's own data
    expect((await api.plans.list()).plans.find((p) => p.id === "growth")!.month).toBe(next);
    expect(await lastAudit()).toMatchObject({ action: "plan.changed", targetId: "growth", detail: { changes: { month: { from: growth.month, to: next } } } });

    await userEvent.click(screen.getByRole("button", { name: "Back to standard" }));
    await withReason("The list was wrong", "Back to standard");
    await waitFor(() => expect(screen.getByLabelText(/^Price a month/)).toHaveValue(growth.month));
    expect(screen.queryByText("Edited")).not.toBeInTheDocument();
  });

  it("a feature switched off is off for everyone on the plan at once", async () => {
    show(<AdminPlansPage />);
    const box = await screen.findByRole("checkbox", { name: "Campaigns" });
    expect(box).toBeChecked();
    await userEvent.click(box);
    await userEvent.click(screen.getByRole("button", { name: "Save Growth" }));
    expect(within(screen.getByRole("dialog")).getByLabelText("What changes")).toHaveTextContent("Features switched on");
    await withReason("Moved to Agency", "Save Growth");
    await waitFor(() => expect(getDb().plans.find((p) => p.id === "growth")!.gates).not.toContain("campaigns"));
  });

  it("the free trial: its days show in the preview's buttons and on the site; wrong reminders are refused", async () => {
    show(<AdminPlansPage />);
    const days = await screen.findByLabelText("Days");
    await retype(days, "3");
    expect(screen.getByLabelText(/^Reminders/)).toHaveAttribute("aria-invalid", "true"); // 3 days before a 3-day trial ends is its first day
    expect(screen.getByRole("button", { name: "Save free trial" })).toBeDisabled();
    await retype(days, "21");
    await userEvent.click(screen.getByRole("button", { name: "Save free trial" }));
    await withReason("Holiday offer", "Save free trial");
    expect(await screen.findByText("Free trial saved.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("plan-preview")).toHaveTextContent("Start 21-day free trial"));
    expect((await api.system.settings()).trial.days).toBe(21);
    expect(await lastAudit()).toMatchObject({ action: "trial.changed", targetLabel: "Free trial" });
  });
});

describe("AI usage and cost", () => {
  it("the last 30 days first; a preset, two days of your own, a wrong pair refused; tables for everything; today's warning", async () => {
    show(<AdminAiPage />);
    expect(await screen.findByTestId("ai-cost")).toBeInTheDocument();
    const today = (await api.admin.ai()).today;
    // the warning is about today, whatever days are shown
    const warning = screen.getByText(/over the daily limit/).closest("[role=status]");
    expect(warning).toHaveTextContent("Wild Honey Soaps");
    const from = screen.getByLabelText("From");
    const to = screen.getByLabelText("To");
    expect(to).toHaveValue(today.day);
    expect(screen.getByRole("button", { name: "Last 30 days" })).toHaveAttribute("aria-pressed", "true");
    for (const name of ["AI cost by model", "AI cost by agent"]) expect(within(screen.getByRole("table", { name })).getAllByRole("row").length).toBeGreaterThan(2);
    const month = screen.getByTestId("ai-cost").textContent;

    await userEvent.click(screen.getByRole("button", { name: "Last 7 days" }));
    await waitFor(() => expect(screen.getByTestId("ai-cost").textContent).not.toBe(month));
    expect(screen.getByRole("button", { name: "Last 7 days" })).toHaveAttribute("aria-pressed", "true");
    expect(from).toHaveValue("2026-03-31");
    const table = screen.getByRole("region", { name: "Most expensive workspaces" });
    const costs = within(table).getAllByRole("row").slice(1).map((r) => Number(within(r).getAllByRole("cell")[1].textContent!.replace(/[^\d.]/g, "")));
    expect(costs).toEqual([...costs].sort((a, b) => b - a));

    // the end before the start: said in place, the numbers on screen stay
    const week = screen.getByTestId("ai-cost").textContent;
    await userEvent.clear(to);
    await userEvent.type(to, "2026-03-01");
    expect(await screen.findByText(/before|after/i, { selector: "#ai-range-error" })).toBeInTheDocument();
    expect(screen.getByTestId("ai-cost").textContent).toBe(week);
  });

  it("nobody used the AI in those days: it says so", async () => {
    show(<AdminAiPage />);
    const from = await screen.findByLabelText("From");
    await userEvent.clear(from);
    await userEvent.type(from, "2024-01-01");
    await userEvent.clear(screen.getByLabelText("To"));
    await userEvent.type(screen.getByLabelText("To"), "2024-01-05");
    expect(await screen.findByText("No AI calls in these days.")).toBeInTheDocument();
  });

  it("the Overview warns too, with a way there only for staff who may open it", async () => {
    show(<AdminOverviewPage />);
    const warning = (await screen.findByText(/over the daily limit/)).closest("[role=status]") as HTMLElement;
    expect(within(warning).getByRole("link", { name: /AI usage/ })).toHaveAttribute("href", "/admin/ai");
    cleanup();
    actAs("u-mina"); // billing: no ai.view
    show(<AdminOverviewPage />);
    const other = (await screen.findByText(/over the daily limit/)).closest("[role=status]") as HTMLElement;
    expect(within(other).queryByRole("link", { name: /AI usage/ })).not.toBeInTheDocument();
  });
});

describe("system health", () => {
  it("every queue, publishing for each platform of the registry, extension versions, error counts", async () => {
    show(<AdminSystemPage />);
    const queues = await screen.findByRole("region", { name: "Background work" });
    expect(within(queues).getAllByRole("row")).toHaveLength(9); // the header and all eight
    const publishing = screen.getByRole("table", { name: /Posts published and failed by platform/ });
    expect(within(publishing).getAllByRole("rowheader").map((c) => c.textContent)).toEqual(registry.enabled().map((m) => m.name));
    const versions = screen.getByRole("table", { name: "Extension versions" });
    expect(within(versions).getByRole("row", { name: /0\.9\.8/ })).toHaveTextContent("Too old");
    expect(within(screen.getByRole("table", { name: "Error counts" })).getAllByRole("row")).toHaveLength(5);
  });

  it("a failed job: what went wrong and whose it is; run it again or remove it, each with a reason; a stuck one can't be", async () => {
    show(<AdminSystemPage />);
    await userEvent.click(await screen.findByRole("button", { name: /^Show 2 failed in / }));
    const job = await screen.findByTestId("job-pub-3812");
    expect(job).toHaveTextContent("Connection terminated due to connection timeout");
    expect(within(job).getByRole("link", { name: "ws-g3" })).toHaveAttribute("href", "/admin/workspaces/ws-g3");
    await userEvent.click(within(job).getByRole("button", { name: "Run again" }));
    expect(screen.getByRole("dialog")).toHaveTextContent(/isn't posted twice/);
    await withReason("The database is back", "Run again");
    expect(await screen.findByText("It runs again now.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId("job-pub-3812")).not.toBeInTheDocument());
    expect(await lastAudit()).toMatchObject({ action: "job.retried", targetId: "pub-3812", reason: "The database is back", detail: { queue: "publish", workspaceId: "ws-g3" } });

    await userEvent.click(within(await screen.findByTestId("job-pub-3790")).getByRole("button", { name: "Remove" }));
    await withReason("Too late to post it", "Remove job");
    expect(await screen.findByText("None any more.")).toBeInTheDocument();
    expect(await lastAudit()).toMatchObject({ action: "job.removed", targetId: "pub-3790" });

    await userEvent.click(screen.getByRole("button", { name: /^Show 1 stuck in / }));
    const stuck = await screen.findByTestId("job-met-512");
    expect(within(stuck).queryByRole("button")).not.toBeInTheDocument();
  });

  it("support sees the jobs but can't touch them", async () => {
    actAs("u-jordan");
    show(<AdminSystemPage />);
    await userEvent.click(await screen.findByRole("button", { name: /^Show 2 failed in / }));
    expect(within(await screen.findByTestId("job-pub-3812")).queryByRole("button")).not.toBeInTheDocument();
    await expect(api.admin.retryJob({ queue: "publish", job: "pub-3812", reason: "trying" })).rejects.toMatchObject({ code: "permission_denied", fields: { permission: "system.manage" } });
  });
});

describe("settings", () => {
  it("a switch goes off with a reason; one the server keeps off can't be switched; the server's own list is only shown", async () => {
    show(<AdminSettingsPage />);
    const def = SWITCHES[0];
    const toggle = await screen.findByRole("switch", { name: new RegExp(`^${def.label}`) });
    expect(toggle).toBeChecked();
    await userEvent.click(toggle);
    expect(toggle).toBeChecked(); // nothing before the reason
    await withReason("The platform changed its page", "Turn off");
    await waitFor(() => expect(screen.getByRole("switch", { name: new RegExp(`^${def.label}`) })).not.toBeChecked());
    expect((await api.system.settings()).switches[def.id]).toBe(false);
    expect(await lastAudit()).toMatchObject({ action: "settings.changed", detail: { changes: { [def.id]: { from: true, to: false } } } });
    const server = screen.getByRole("region", { name: "Set on the server" });
    for (const f of SERVER_FLAGS) expect(server).toHaveTextContent(f.env);
    expect(within(server).queryByRole("switch")).not.toBeInTheDocument();
    cleanup();

    const real = api.admin.settings;
    vi.spyOn(api.admin, "settings").mockImplementation(async () => {
      const s = await real();
      return { ...s, switches: s.switches.map((x) => ({ ...x, server: false })) };
    });
    show(<AdminSettingsPage />);
    const off = await screen.findByRole("switch", { name: new RegExp(`^${def.label}`) });
    expect(off).toBeDisabled();
    expect(off).not.toBeChecked();
    expect(off).toHaveAccessibleDescription(new RegExp(def.env));
    vi.restoreAllMocks();
  });

  it("a caption language off: customers can't pick it any more, who uses it keeps it; the last one stays on", async () => {
    show(<AdminSettingsPage />);
    const italian = await screen.findByRole("switch", { name: /^Italian/ });
    await userEvent.click(italian);
    await withReason("Weak captions for now", "Turn off");
    await waitFor(() => expect(screen.getByRole("switch", { name: /^Italian/ })).not.toBeChecked());
    expect((await api.system.settings()).captionLanguages).not.toContain("it");
    // the default market pack always stays
    expect(screen.getByText(/The default pack stays on/)).toBeInTheDocument();
    cleanup();

    const all = (await api.admin.settings()).captionLanguages.filter((l) => l.state !== "coming").map((l) => l.code);
    await api.admin.updateSettings({ captionsOff: all.slice(1), reason: "only one left" });
    show(<AdminSettingsPage />);
    const languages = await screen.findByRole("region", { name: "Caption languages" });
    const on = within(languages).getAllByRole("switch").filter((s) => s.getAttribute("aria-checked") === "true");
    expect(on).toHaveLength(1);
    expect(on[0]).toBeDisabled();
  });

  it("the AI warnings: an amount or nothing; a wrong one is refused in place", async () => {
    show(<AdminSettingsPage />);
    const one = await screen.findByLabelText("One workspace, a day");
    const save = screen.getByRole("button", { name: "Save warnings" });
    expect(save).toBeDisabled();
    await retype(one, "0");
    expect(one).toHaveAttribute("aria-invalid", "true");
    expect(save).toBeDisabled();
    await retype(one, "");
    await userEvent.click(save);
    await withReason("Too many warnings", "Save warnings");
    await waitFor(async () => expect((await api.admin.settings()).aiAlerts).toEqual({ workspaceDailyUsd: null, totalDailyUsd: 10 }));
    // no workspace warning: the busy workspace isn't over anything now
    expect((await api.admin.overview()).aiAlerts).toEqual([]);
  });
});

describe("announcements", () => {
  it("write one for a plan with its preview, change it, delete it; the customer's app gets exactly that", async () => {
    show(<AdminSettingsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "New announcement" }));
    const dialog = () => screen.getByRole("dialog");
    const add = () => within(dialog()).getByRole("button", { name: "Add announcement" });
    await userEvent.type(within(dialog()).getByLabelText(/^Reason/), "Planned work");
    expect(add()).toBeDisabled(); // no message yet
    await userEvent.type(within(dialog()).getByLabelText("Message"), "Maintenance tonight at 22:00 UTC.");
    expect(within(within(dialog()).getByRole("group", { name: "What customers see" })).getByTestId("announcement")).toHaveTextContent("Maintenance tonight at 22:00 UTC.");
    await userEvent.selectOptions(within(dialog()).getByLabelText("How urgent"), "warning");
    await userEvent.selectOptions(within(dialog()).getByLabelText("Who sees it"), "plan");
    expect(add()).toBeDisabled(); // which plan?
    await waitFor(() => expect(within(dialog()).getByRole("option", { name: "Growth" })).toBeInTheDocument());
    await userEvent.selectOptions(within(dialog()).getByLabelText("Plan"), demoPlanId());
    // it ends before it starts: refused in place
    const start = within(dialog()).getByLabelText("Starts") as HTMLInputElement;
    expect(start.value).toMatch(/^2026-04-06T/); // the API's clock, not this computer's
    await userEvent.type(within(dialog()).getByLabelText("Ends (optional)"), "2026-04-01T10:00");
    expect(within(dialog()).getByLabelText("Ends (optional)")).toHaveAttribute("aria-invalid", "true");
    await userEvent.clear(within(dialog()).getByLabelText("Ends (optional)"));
    await userEvent.click(add());
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await screen.findByText("Announcement added.")).toBeInTheDocument();
    expect(await api.system.announcements()).toEqual([{ id: expect.any(String), text: "Maintenance tonight at 22:00 UTC.", level: "warning" }]);

    const [{ id }] = await api.system.announcements();
    const row = () => screen.getByTestId(`announcement-${id}`);
    expect(row()).toHaveTextContent("Showing now");
    await userEvent.click(within(row()).getByRole("button", { name: "Edit" }));
    expect(within(dialog()).getByLabelText("Message")).toHaveValue("Maintenance tonight at 22:00 UTC.");
    await userEvent.selectOptions(within(dialog()).getByLabelText("How urgent"), "critical");
    await withReason("More urgent", "Save announcement");
    expect(await api.system.announcements()).toEqual([{ id, text: "Maintenance tonight at 22:00 UTC.", level: "critical" }]);

    await userEvent.click(within(row()).getByRole("button", { name: "Delete" }));
    await withReason("Work is done", "Delete announcement");
    await waitFor(() => expect(screen.queryByTestId(`announcement-${id}`)).not.toBeInTheDocument());
    expect(await api.system.announcements()).toEqual([]);
    expect((await api.admin.audit({ target: id })).items.map((r) => r.action)).toEqual(["announcement.deleted", "announcement.changed", "announcement.created"]);
  });

  it("for one workspace: find it by name; the others don't see it", async () => {
    show(<AdminSettingsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "New announcement" }));
    const dialog = within(screen.getByRole("dialog"));
    await userEvent.type(dialog.getByLabelText("Message"), "We fixed your calendar.");
    await userEvent.selectOptions(dialog.getByLabelText("Who sees it"), "workspace");
    await userEvent.type(dialog.getByLabelText("Workspace"), "harbor{Enter}");
    await userEvent.click(await dialog.findByRole("button", { name: /^Harbor Books/ }));
    expect(dialog.getByText("Harbor Books")).toBeInTheDocument();
    await withReason("Ticket 14", "Add announcement");
    expect(await screen.findByText("Only Harbor Books")).toBeInTheDocument();
    expect(await api.system.announcements()).toEqual([]); // the demo shop isn't Harbor Books
  });
});
