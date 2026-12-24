/* The compact business brain card on Home (owner 2026-12-24): only while something is missing, up to 3 Add links, gone when
   everything is filled, and hidden for 7 days on request. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { getDb } from "@/mocks/state";
import type { Role } from "@contentbee/shared/types";
import { HomePage } from "../home-page";

vi.mock("next/navigation", () => ({ usePathname: () => "/app", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }), useSearchParams: () => new URLSearchParams() }));

const DAY = 86_400_000;
const CARD = /^Your business brain is \d+% ready$/;

/** Opens Home and waits for the dashboard (the card and the tiles come from the same page state). */
async function openHome() {
  const calls = [vi.spyOn(api.session, "me"), vi.spyOn(api.accounts, "list"), vi.spyOn(api.members, "list"), vi.spyOn(api.products, "list")];
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <HomePage />
    </QueryClientProvider>,
  );
  const dashboard = getDb().posts.length > 0;
  await screen.findByRole("heading", { level: 2, name: dashboard ? "This week" : "No posts yet" });
  // a card that stays away must stay away with everything loaded, not because something is still loading
  if (dashboard) await waitFor(() => calls.forEach((c) => expect(c).toHaveBeenCalled()));
  await Promise.allSettled(calls.flatMap((c) => c.mock.results.map((r) => r.value)));
}
const links = () => within(screen.getByRole("region", { name: CARD })).getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")]);
const unlinkTelegram = () => getDb().members.forEach((m) => (m.telegramLinked = false));
const signInAs = (role: Role) => {
  getDb().meId = getDb().members.find((m) => m.role === role)!.id;
};

describe("the business brain card on Home", () => {
  it("isn't there when everything is filled", async () => {
    await openHome();
    expect(screen.queryByRole("region", { name: CARD })).not.toBeInTheDocument();
  });

  it("shows how far along it is and a link for what is missing", async () => {
    unlinkTelegram();
    await openHome();
    const card = within(await screen.findByRole("region", { name: "Your business brain is 80% ready" }));
    expect(card.getByRole("meter", { name: "Business brain ready" })).toHaveAttribute("aria-valuenow", "80");
    expect(links()).toEqual([["Add Telegram", "/app/settings?tab=telegram"]]);
  });

  it("names at most three things, in the order of the setup steps", async () => {
    const db = getDb();
    unlinkTelegram();
    db.workspace.brand.tone = "";
    Object.assign(db, { products: [], accounts: [] });
    await openHome();
    await screen.findByRole("region", { name: "Your business brain is 20% ready" });
    expect(links()).toEqual([
      ["Add your tone of voice", "/app/brand?tab=kit"],
      ["Add products", "/app/brand?tab=products"],
      ["Add an account", "/app/accounts"],
    ]);
  });

  it("goes away by itself once the last thing is added", async () => {
    unlinkTelegram();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><HomePage /></QueryClientProvider>);
    await screen.findByRole("region", { name: CARD });
    getDb().members[0].telegramLinked = true;
    await client.invalidateQueries({ queryKey: ["members"] });
    await waitFor(() => expect(screen.queryByRole("region", { name: CARD })).not.toBeInTheDocument());
  });

  it("Hide for 7 days: gone, still gone on the next visit, back after the week; another workspace isn't affected", async () => {
    unlinkTelegram();
    await openHome();
    await userEvent.click(await screen.findByRole("button", { name: "Hide for 7 days" }));
    expect(screen.queryByRole("region", { name: CARD })).not.toBeInTheDocument();

    const now = Date.now();
    const clock = vi.spyOn(Date, "now");
    cleanup();
    clock.mockReturnValue(now + 7 * DAY - 60_000);
    await openHome();
    expect(screen.queryByRole("region", { name: CARD })).not.toBeInTheDocument();

    cleanup();
    clock.mockReturnValue(now + 7 * DAY + 60_000);
    await openHome();
    expect(await screen.findByRole("region", { name: CARD })).toBeInTheDocument();

    cleanup();
    clock.mockReturnValue(now + 60_000);
    getDb().workspace.id = "ws-other";
    await openHome();
    expect(await screen.findByRole("region", { name: CARD })).toBeInTheDocument();
  });

  it("works when the browser blocks storage: Hide still hides it", async () => {
    unlinkTelegram();
    await openHome();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    await userEvent.click(await screen.findByRole("button", { name: "Hide for 7 days" }));
    expect(screen.queryByRole("region", { name: CARD })).not.toBeInTheDocument();
  });

  it("is for people who can add what is missing", async () => {
    unlinkTelegram(); // an approver links their own Telegram; an editor has nothing to add here
    signInAs("editor");
    await openHome();
    expect(screen.queryByRole("region", { name: CARD })).not.toBeInTheDocument();
    cleanup();
    signInAs("approver");
    await openHome();
    expect(await screen.findByRole("region", { name: CARD })).toBeInTheDocument();
  });

  it("a list that didn't load is never called missing", async () => {
    vi.spyOn(api.accounts, "list").mockRejectedValue(new Error("offline"));
    await openHome();
    expect(screen.queryByRole("region", { name: CARD })).not.toBeInTheDocument();
  });

  it("a workspace without posts gets the setup checklist alone, which lists the same things", async () => {
    unlinkTelegram();
    Object.assign(getDb(), { posts: [] });
    await openHome();
    expect(screen.getByText("Link Telegram for approvals")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: CARD })).not.toBeInTheDocument();
  });
});
