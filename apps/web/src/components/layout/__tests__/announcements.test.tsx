/* (AD2) The banners from ContentBee staff on top of the app: only the ones meant for this workspace now, the most urgent
   first and at most three; closing one hides it in this browser until staff change what it says; plain text only. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Announcements } from "@/components/layout/announcements";
import { api } from "@/lib/api";
import { demoPlanId } from "@/mocks/api/billing";
import { getDb } from "@/mocks/state";
import { systemDb, type MockAnnouncement } from "@/mocks/system";

const HOUR = 3600_000;
const iso = (offset: number) => new Date(getDb().nowMs + offset).toISOString();
const banner = (id: string, over: Partial<MockAnnouncement> = {}): MockAnnouncement => ({ id, text: `Message ${id}`, level: "info", audience: "all", audienceId: null, startsAt: iso(-HOUR), endsAt: null, updatedAt: iso(-HOUR), ...over });
const put = (...list: MockAnnouncement[]) => {
  systemDb().announcements = list;
};
const show = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Announcements />
      <p>the page</p>
    </QueryClientProvider>,
  );
const texts = () => screen.queryAllByTestId("announcement").map((b) => b.textContent);

describe("announcement banners", () => {
  it("the demo starts with none for this workspace; only messages meant for it now show, the most urgent first, three at most", async () => {
    expect(await api.system.announcements()).toEqual([]);
    const mine = getDb().workspace.id;
    put(
      banner("everyone"),
      banner("over", { endsAt: iso(-1) }),
      banner("later", { startsAt: iso(HOUR) }),
      banner("other-plan", { audience: "plan", audienceId: demoPlanId() === "starter" ? "agency" : "starter" }),
      banner("my-plan", { audience: "plan", audienceId: demoPlanId(), level: "warning" }),
      banner("other-shop", { audience: "workspace", audienceId: "ws-g1", level: "critical" }),
      banner("my-shop", { audience: "workspace", audienceId: mine, level: "critical" }),
      banner("everyone-older", { startsAt: iso(-2 * HOUR) }),
    );
    show();
    await waitFor(() => expect(texts()).toEqual(["Urgent: Message my-shop", "Warning: Message my-plan", "Info: Message everyone"]));
    // an urgent one is read out at once, the others when there is time
    expect(screen.getByRole("alert")).toHaveTextContent("my-shop");
    expect(screen.getAllByRole("status")).toHaveLength(2);
  });

  it("closing one hides it in this browser, also after a reload; a changed text shows again", async () => {
    put(banner("a", { text: "Publishing is slow today." }), banner("b", { text: "New: week plans on Mondays.", startsAt: iso(-2 * HOUR) }));
    show();
    const first = await screen.findByText("Publishing is slow today.");
    await userEvent.click(within(first.closest<HTMLElement>("[data-testid=announcement]")!).getByRole("button", { name: "Close this message" }));
    expect(texts()).toEqual(["Info: New: week plans on Mondays."]);
    cleanup();

    show();
    expect(await screen.findByText("New: week plans on Mondays.")).toBeInTheDocument();
    expect(screen.queryByText("Publishing is slow today.")).not.toBeInTheDocument();
    cleanup();

    systemDb().announcements[0].text = "Publishing works again.";
    show();
    expect(await screen.findByText("Publishing works again.")).toBeInTheDocument();
  });

  it("text is only text: no links, no HTML; a broken list of closed messages is ignored", async () => {
    localStorage.setItem("cb.announcements.closed", "{not json");
    put(banner("x", { text: "<b>Hello</b> https://example.com" }));
    show();
    expect(await screen.findByText("<b>Hello</b> https://example.com")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});
