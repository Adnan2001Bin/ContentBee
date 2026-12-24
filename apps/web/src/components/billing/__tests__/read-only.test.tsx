/* A workspace nothing goes out of, on screen. An unnamed one (setup never finished) gets a label and letters everywhere;
   while it is read-only (the plan ended) Home says so instead of "everything is on track", and every main button for a
   change is off with the reason. The same buttons are off while ContentBee staff view a workspace as the customer. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast, Toaster } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApprovalsPage } from "@/components/approve/approvals-page";
import { AutomationPage } from "@/components/approve/automation-page";
import { BrandPage } from "@/components/brand/brand-page";
import { HomePage } from "@/components/home/home-page";
import { BottomNav } from "@/components/layout/mobile-nav";
import { Topbar } from "@/components/layout/topbar";
import { WorkspaceSwitcher } from "@/components/layout/workspace-switcher";
import { CalendarPage } from "@/components/planning/calendar-page";
import { CampaignsPage } from "@/components/planning/campaigns-page";
import { NewPost } from "@/components/studio/new-post";
import { PostEditor } from "@/components/studio/post-editor";
import { SettingsPage } from "@/components/account/settings-page";
import { api } from "@/lib/api";
import { viewAs } from "@/lib/view-as";
import { mockSub } from "@/mocks/api/billing";
import { getDb } from "@/mocks/state";
import { ADMIN_TEXT } from "@contentbee/shared/rules/admin-permissions";
import { CHECKOUT_TEXT, READ_ONLY_TEXT } from "@contentbee/shared/rules/billing";
import type { Role } from "@contentbee/shared/types";

const push = vi.fn();
let search = new URLSearchParams();
vi.mock("next/navigation", () => ({ usePathname: () => "/app", useRouter: () => ({ push, replace: vi.fn(), prefetch: vi.fn() }), useSearchParams: () => search }));

const show = (ui: React.ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      {ui}
      <Toaster />
    </QueryClientProvider>,
  );
const readOnly = () => void (mockSub().state = "read_only");
const signInAs = (role: Role) => void (getDb().meId = getDb().members.find((m) => m.role === role)!.id);
const off = (el: HTMLElement) => expect(el).toHaveAttribute("aria-disabled", "true");
/** The message a click shows (sonner's own list, not the tooltip). */
const toastText = () => waitFor(() => {
  const t = document.querySelector("[data-sonner-toast]");
  expect(t).not.toBeNull();
  return t as HTMLElement;
});

beforeEach(() => {
  push.mockReset();
  search = new URLSearchParams();
  window.history.replaceState(null, "", "/app"); // the Business brain keeps its tab in the address
  viewAs.end();
  toast.dismiss(); // sonner keeps its list outside React: nothing of the test before
  Element.prototype.scrollIntoView = vi.fn();
  // the tooltip measures its button (jsdom has no ResizeObserver)
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});

describe("a workspace that never finished setup (no name, no city)", () => {
  beforeEach(() => {
    Object.assign(getDb().workspace, { name: "", initials: "", city: "" });
  });

  it("the switcher: \"Your workspace\" with its letters, the plan alone (no dangling dot), and the list finds it", async () => {
    show(<WorkspaceSwitcher />);
    const button = await screen.findByRole("button", { name: "Workspace: Your workspace. Switch workspace" });
    expect(button).toHaveTextContent("YW");
    // the second line is just the plan
    expect(within(button).getByText("Growth")).toBeInTheDocument();
    expect(button.textContent).not.toContain("·");
    await userEvent.click(button);
    const row = () => screen.findByRole("button", { name: /^Your workspace/ });
    expect(await row()).toHaveAttribute("aria-current", "true");
    await userEvent.type(screen.getByRole("textbox", { name: "Find a client" }), "your work");
    expect(await row()).toBeInTheDocument();
  });

  it("the top bar's chip", async () => {
    show(<Topbar onMenu={() => undefined} />);
    const chip = await screen.findByTitle("You are working in this workspace");
    expect(chip).toHaveTextContent("Your workspace");
    expect(chip).toHaveTextContent("YW");
  });

  it("deleting it: the label is what to type, and it is deleted", async () => {
    search = new URLSearchParams({ tab: "danger" });
    show(<SettingsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Delete workspace" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByRole("heading", { name: "Delete Your workspace?" })).toBeInTheDocument();
    const del = dialog.getByRole("button", { name: "Delete forever" });
    expect(del).toBeDisabled();
    await userEvent.type(dialog.getByRole("textbox"), "Your workspace");
    await waitFor(() => expect(del).toBeEnabled());
    await userEvent.click(del);
    expect(await toastText()).toHaveTextContent(/Your workspace was deleted/);
  });
});

describe("Home while the plan has ended", () => {
  const heading = () => screen.findByRole("heading", { level: 1 });

  it("the owner: the plan ended, Resubscribe, no post keeps its time, and nothing is \"on track\"", async () => {
    readOnly();
    show(<HomePage />);
    expect(await screen.findByText("Your plan has ended. Nothing is planned, written or published until you resubscribe.")).toBeInTheDocument();
    expect((await heading()).closest("div")!.parentElement).toContainElement(screen.getByRole("link", { name: /Resubscribe/ }));
    expect(screen.getByRole("link", { name: /Resubscribe/ })).toHaveAttribute("href", "/app/billing?resubscribe=1");
    expect(screen.queryByRole("button", { name: /^Pause$/ })).not.toBeInTheDocument();
    await screen.findByText("Planned, on hold");
    expect(screen.getAllByText("Nothing goes out until you resubscribe.").length).toBeGreaterThan(0);
    expect(document.body).not.toHaveTextContent(/on track|Next up|goes out (today|tomorrow)|All caught up|still publishing/);
    screen.getAllByRole("button", { name: /^Approve/ }).forEach(off);
  });

  it("nothing waiting: \"No posts are waiting\" instead of \"All caught up\"", async () => {
    readOnly();
    getDb().posts.forEach((p) => p.status === "review" && (p.status = "scheduled"));
    show(<HomePage />);
    expect(await screen.findByRole("heading", { name: "No posts are waiting" })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/All caught up|Next up/);
  });

  it("someone who can't resubscribe: the owner has to, Pause is off with the reason", async () => {
    readOnly();
    signInAs("editor");
    show(<HomePage />);
    expect(await screen.findByText("The plan has ended. Nothing is planned, written or published until the owner resubscribes.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Resubscribe/ })).not.toBeInTheDocument();
    const pause = await screen.findByRole("button", { name: /^Pause$/ });
    off(pause);
    await userEvent.click(pause);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(await toastText()).toHaveTextContent(READ_ONLY_TEXT);
    expect(getDb().workspace.pausedUntil).toBeNull();
  });

  it("no card yet: Choose a plan; a healthy workspace still says everything is on track, with Pause on", async () => {
    mockSub().state = "checkout";
    show(<HomePage />);
    expect(await screen.findByRole("link", { name: /Choose a plan/ })).toHaveAttribute("href", "/start");
    expect(screen.getByText(/^Nothing is planned, written or published yet\. Add a card/)).toBeInTheDocument();
    cleanup();
    mockSub().state = "active";
    show(<HomePage />);
    expect(await screen.findByText(/on track/)).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /^Pause$/ })).not.toHaveAttribute("aria-disabled");
  });
});

/** Opens a screen and checks its main buttons: off, with the reason, and a click changes nothing. */
async function buttonsOff(ui: React.ReactNode, names: RegExp[], why: string) {
  show(ui);
  for (const name of names) {
    // off as soon as the workspace is loaded
    const found = await waitFor(() => {
      const all = screen.getAllByRole("button", { name });
      all.forEach(off);
      return all;
    });
    // the reason is a tooltip on the button (Radix puts it in a hidden copy for screen readers)
    await userEvent.hover(found[0]);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(why);
    await userEvent.unhover(found[0]);
    await userEvent.click(found[0]);
    expect(await toastText()).toHaveTextContent(why);
  }
  cleanup();
}

describe.each([
  { mode: "read-only", why: READ_ONLY_TEXT, start: readOnly },
  { mode: "no card yet", why: CHECKOUT_TEXT, start: () => void (mockSub().state = "checkout") },
  { mode: "view as customer", why: ADMIN_TEXT.viewAsOff, start: () => viewAs.start("ws1") },
])("the main buttons for a change: $mode", ({ why, start }) => {
  beforeEach(start);

  it("the calendar's Generate next week, and New campaign", async () => {
    const before = JSON.stringify(getDb().posts);
    await buttonsOff(<CalendarPage />, [/^Generate next week$/], why);
    await buttonsOff(<CampaignsPage />, [/New campaign/], why);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(JSON.stringify(getDb().posts)).toBe(before);
  });

  it("Approve and Reject, on Home and in the approvals inbox", async () => {
    await buttonsOff(<HomePage />, [/^Approve “/], why);
    const waiting = getDb().posts.filter((p) => p.status === "review").length;
    show(<ApprovalsPage />);
    const detail = within(await screen.findByRole("region", { name: "Post details" }));
    for (const name of [/^Approve$/, /^Reject$/]) {
      const b = await detail.findByRole("button", { name });
      off(b);
      await userEvent.click(b);
      expect(await toastText()).toHaveTextContent(why);
    }
    // the keyboard shortcuts say the same
    await userEvent.keyboard("a");
    expect(getDb().posts.filter((p) => p.status === "review")).toHaveLength(waiting);
  });

  it("Pause all and the approval rules on Automation", async () => {
    show(<AutomationPage />);
    const pause = (await screen.findAllByRole("button", { name: /^Pause/ }))[0];
    off(pause);
    await userEvent.click(pause);
    expect(await toastText()).toHaveTextContent(why);
    for (const s of screen.getAllByRole("switch")) expect(s).toBeDisabled();
    for (const r of screen.queryAllByRole("radio")) expect(r).toBeDisabled();
    expect(getDb().workspace.pausedUntil).toBeNull();
  });

  it("Save and Send in the editor, and New post's Start writing", async () => {
    const p = getDb().posts.find((x) => x.status === "draft" || x.status === "review")!;
    const caption = structuredClone(p.captions);
    show(<PostEditor postId={p.id} />);
    for (const name of [/^Save$/, /Send|Schedule|approval/]) {
      const [b] = await screen.findAllByRole("button", { name });
      off(b);
      await userEvent.click(b);
      expect(await toastText()).toHaveTextContent(why);
    }
    expect(p.captions).toEqual(caption);
    cleanup();

    const posts = getDb().posts.length;
    show(<NewPost />);
    await userEvent.click(await screen.findByRole("radio", { name: /Write it yourself/ }));
    const start = screen.getByRole("button", { name: /Start writing/ });
    off(start);
    await userEvent.click(start);
    expect(getDb().posts).toHaveLength(posts);
  });

  it("the Business brain: fields off, no autosave, products can be opened but not added or saved", async () => {
    show(<BrandPage />);
    const name = await screen.findByRole("textbox", { name: "Business name" });
    expect(name).toBeDisabled();
    expect(screen.getByRole("textbox", { name: /What makes|special|About/i })).toBeDisabled();
    expect(await screen.findByText("Changes are off")).toHaveAttribute("title", why);
    expect(screen.queryByText("All changes saved")).not.toBeInTheDocument();
    // links still work
    expect(screen.getByRole("link", { name: "Settings" })).toBeInTheDocument();
    cleanup();

    show(<BrandPage />);
    await userEvent.click(await screen.findByRole("tab", { name: /^Products/ }));
    const add = (await screen.findAllByRole("button", { name: /^Add (a )?product/i }))[0];
    off(add);
    await userEvent.click(add);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const p = getDb().products[0];
    await userEvent.click((await screen.findAllByRole("button", { name: new RegExp(p.name) }))[0]);
    const sheet = within(await screen.findByRole("dialog"));
    for (const box of sheet.getAllByRole("textbox")) expect(box).toBeDisabled();
    off(sheet.getByRole("button", { name: "Save" }));
    off(sheet.getByRole("button", { name: /Delete/ }));
    await userEvent.click(sheet.getByRole("button", { name: "Save" }));
    expect(await toastText()).toHaveTextContent(why);
    expect(getDb().products[0]).toEqual(p);
  });
});

describe("the top bar and the phone menu", () => {
  it("read-only: Create is off with Resubscribe in the message; the mode chip says Read-only and offers no pause", async () => {
    readOnly();
    show(<Topbar onMenu={() => undefined} />);
    const create = await screen.findByRole("button", { name: "Create" });
    off(create);
    expect(screen.queryByRole("link", { name: "Create" })).not.toBeInTheDocument();
    await userEvent.click(create);
    const t = await toastText();
    expect(t).toHaveTextContent(READ_ONLY_TEXT);
    await userEvent.click(within(t).getByRole("button", { name: "Resubscribe" }));
    expect(push).toHaveBeenCalledWith("/app/billing?resubscribe=1");

    await userEvent.click(screen.getByRole("button", { name: /^Read-only: nothing goes out/ }));
    const menu = within(await screen.findByRole("dialog"));
    expect(menu.getByText(READ_ONLY_TEXT)).toBeInTheDocument();
    expect(menu.queryByText(/Pause all posting|Resume posting/)).not.toBeInTheDocument();
    expect(menu.getByRole("link", { name: "Resubscribe" })).toBeInTheDocument();
  });

  it("view as customer: the reason without a fix (support can't resubscribe for them)", async () => {
    viewAs.start("ws1");
    show(<Topbar onMenu={() => undefined} />);
    await userEvent.click(await screen.findByRole("button", { name: "Create" }));
    const t = await toastText();
    expect(t).toHaveTextContent(ADMIN_TEXT.viewAsOff);
    expect(within(t).queryByRole("button", { name: "Resubscribe" })).not.toBeInTheDocument();
  });

  it("the phone's Create: a link normally; off with the reason when read-only", async () => {
    show(<BottomNav onMore={() => undefined} />);
    expect(await screen.findByRole("link", { name: "Create" })).toHaveAttribute("href", "/app/studio/new");
    cleanup();
    readOnly();
    show(<BottomNav onMore={() => undefined} />);
    const create = await screen.findByRole("button", { name: "Create" });
    off(create);
    await userEvent.click(create);
    expect(await toastText()).toHaveTextContent(READ_ONLY_TEXT);
  });

  it("a healthy workspace: Create is a normal link and the chip shows the mode", async () => {
    show(<Topbar onMenu={() => undefined} />);
    expect(await screen.findByRole("button", { name: /^Mode: / })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Create" })).toHaveAttribute("href", "/app/studio/new");
  });
});

it("the API agrees: a read-only write is refused with the same sentence", async () => {
  readOnly();
  await expect(api.workspace.pause("tomorrow")).rejects.toMatchObject({ message: READ_ONLY_TEXT });
});
