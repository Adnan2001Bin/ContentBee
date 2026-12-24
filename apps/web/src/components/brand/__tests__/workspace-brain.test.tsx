/* The onboarding "business brain" card outside onboarding (owner 2026-12-24): "What the AI knows about you" on the Business
   brain page, filled from the saved workspace. And Brand kit: logo and colours only while the image engine is on. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { workspaceBrain } from "@/lib/brain";
import { getDb } from "@/mocks/state";
import type { Role } from "@contentbee/shared/types";
import { BrandPage } from "../brand-page";

vi.mock("next/navigation", () => ({ usePathname: () => "/app/brand", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }), useSearchParams: () => new URLSearchParams() }));

const TITLE = "What the AI knows about you";

function open(path = "/app/brand") {
  window.history.replaceState(null, "", path);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <BrandPage />
    </QueryClientProvider>,
  );
}
const card = async () => within(await screen.findByRole("region", { name: TITLE }));
/** A workspace as setup leaves it when everything optional was skipped. */
function emptyWorkspace() {
  const db = getDb();
  Object.assign(db.workspace, { brand: { ...db.workspace.brand, tone: "" } });
  Object.assign(db, { products: [], accounts: [], members: db.members.map((m) => ({ ...m, telegramLinked: false })) });
}
const signInAs = (role: Role) => {
  getDb().meId = getDb().members.find((m) => m.role === role)!.id;
};

afterEach(() => window.history.replaceState(null, "", "/"));

describe("the summary card on the Business brain page", () => {
  it("shows the saved workspace, with an Edit link on every row to where it is changed", async () => {
    open();
    const c = await card();
    expect(c.getByRole("heading", { level: 2, name: TITLE })).toBeInTheDocument();
    // the business, then its account of the same name
    expect(c.getAllByText(getDb().workspace.name)).toHaveLength(2);
    expect(c.getByText("Friendly")).toBeInTheDocument();
    expect(await c.findByText(/.{20,}/, { selector: "[lang=en]" })).toBeInTheDocument(); // the tone's sample caption
    expect(c.getByText(getDb().products[0].name)).toBeInTheDocument();
    expect(c.getByText("12 products · 12 photos · 9 more")).toBeInTheDocument();
    expect(c.getByText("Connected")).toBeInTheDocument();
    expect(c.getByText("Expiring soon")).toBeInTheDocument();
    expect(c.getByText("Telegram linked · Nadia and 1 more")).toBeInTheDocument();
    await waitFor(() =>
      expect(c.getAllByRole("link").map((a) => [a.getAttribute("aria-label"), a.getAttribute("href")])).toEqual([
        ["Edit tone and voice", "/app/brand?tab=kit"],
        ["Edit products", "/app/brand?tab=products"],
        ["Edit accounts", "/app/accounts"],
        ["Edit approvals", "/app/settings?tab=telegram"],
      ]),
    );
    expect(c.getByText("All set")).toBeInTheDocument();
    expect(c.getAllByText("Brain 100% ready").length).toBeGreaterThan(0);
    // setup's own words don't leak out of setup
    expect(c.queryByText(/Waiting for step|^Live$/)).not.toBeInTheDocument();
  });

  it("a missing row says Not added yet, with an Add link to the same place", async () => {
    emptyWorkspace();
    open();
    const c = await card();
    await waitFor(() =>
      expect(c.getAllByRole("link").map((a) => [a.getAttribute("aria-label"), a.getAttribute("href")])).toEqual([
        ["Add your tone of voice", "/app/brand?tab=kit"],
        ["Add products", "/app/brand?tab=products"],
        ["Add an account", "/app/accounts"],
        ["Add Telegram", "/app/settings?tab=telegram"],
      ]),
    );
    expect(c.getAllByRole("link").map((a) => a.textContent)).toEqual(["Add", "Add", "Add", "Add"]);
    expect(c.getAllByText(/^Not added yet/)).toHaveLength(4);
    expect(c.getAllByText("Brain 20% ready").length).toBeGreaterThan(0); // only the business itself
  });

  it("links to this page's tabs open them in place and put the focus there", async () => {
    open();
    const c = await card();
    await userEvent.click(await c.findByRole("link", { name: "Edit products" }));
    const tab = screen.getByRole("tab", { name: /^Products/ });
    expect(tab).toHaveAttribute("aria-selected", "true");
    expect(tab).toHaveFocus();
    expect(window.location.search).toBe("?tab=products");
    await userEvent.click(c.getByRole("link", { name: "Edit tone and voice" }));
    expect(screen.getByRole("tab", { name: "Brand kit" })).toHaveAttribute("aria-selected", "true");
  });

  it("offers only what this person may change", async () => {
    signInAs("editor");
    open();
    const c = await card();
    expect(await c.findByRole("link", { name: "Edit products" })).toBeInTheDocument();
    expect(c.getAllByRole("link")).toHaveLength(1);
  });

  it("a viewer sees the card without links", async () => {
    signInAs("viewer");
    emptyWorkspace();
    const me = vi.spyOn(api.session, "me");
    open();
    const c = await card();
    await waitFor(() => expect(me).toHaveBeenCalled());
    await me.mock.results[0].value;
    expect(c.getAllByText("Not added yet")).toHaveLength(4);
    expect(c.queryByRole("link")).not.toBeInTheDocument();
  });

  it("a list that didn't load is never called missing; Try again brings the card back", async () => {
    const list = vi.spyOn(api.accounts, "list").mockRejectedValueOnce(new Error("offline"));
    open();
    const c = await card();
    expect(c.getByRole("alert")).toHaveTextContent("We couldn't load this summary.");
    expect(c.queryByText(/Not added yet/)).not.toBeInTheDocument();
    await userEvent.click(c.getByRole("button", { name: "Try again" }));
    expect(list).toHaveBeenCalledTimes(2);
    expect(await (await card()).findByText("Connected")).toBeInTheDocument();
  });

  it("starts as one line on smaller screens; Show opens it", async () => {
    open();
    const c = await card();
    const body = document.getElementById(c.getByRole("button", { name: "Show" }).getAttribute("aria-controls")!)!;
    expect(body).toHaveClass("max-xl:hidden");
    await userEvent.click(c.getByRole("button", { name: "Show" }));
    expect(body).not.toHaveClass("max-xl:hidden");
    expect(c.getByRole("button", { name: "Hide" })).toHaveAttribute("aria-expanded", "true");
  });

  it("a workspace that has no colour yet (setup not finished) still shows readable initials", async () => {
    Object.assign(getDb().workspace, { color: "" });
    open();
    const initials = (await card()).getByText(getDb().workspace.initials);
    expect(initials.getAttribute("style")).toContain("var(--muted-foreground)");
  });

  it("100% means nothing is missing, whichever parts are filled", () => {
    const { workspace: ws, products, accounts, members } = getDb();
    expect(workspaceBrain(ws, products, accounts, members)).toMatchObject({ pct: 100, missing: [] });
    const none = members.map((m) => ({ ...m, telegramLinked: false }));
    expect(workspaceBrain(ws, [], accounts, none)).toMatchObject({ pct: 60, missing: [{ id: "products" }, { id: "telegram" }] });
    expect(workspaceBrain({ ...ws, brand: { ...ws.brand, tone: " " } }, products, accounts, members).missing.map((r) => r.id)).toEqual(["tone"]);
  });
});

describe("Brand kit and the image engine", () => {
  it("while the engine is off: no logo and no colours, everything about the voice stays", async () => {
    open("/app/brand?tab=kit");
    expect(await screen.findByRole("radiogroup", { name: "Tone of voice" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Caption languages" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Banned words" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Your hashtags" })).toBeInTheDocument();
    expect(document.querySelectorAll('input[type="file"], input[type="color"]')).toHaveLength(0);
    expect(document.body.textContent).not.toMatch(/logo|colou?r/i);
  });

  it("while it is on: they are back, with what was saved", async () => {
    Object.assign(getDb().workspace, { imageEngine: true });
    open("/app/brand?tab=kit");
    expect(await screen.findByRole("heading", { name: "Logo" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Shop colours" })).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "Logo on post images" })).toBeInTheDocument();
    const saved = getDb().workspace.brand.colors;
    const pickers = [...document.querySelectorAll<HTMLInputElement>('input[type="color"][aria-label*="colour, #"]')];
    expect(pickers.map((i) => i.value.toUpperCase())).toEqual(saved.map((x) => x.toUpperCase()));
  });

  it("changing the tone while they are hidden keeps the saved logo and colours", async () => {
    const before = structuredClone(getDb().workspace);
    open("/app/brand?tab=kit");
    await userEvent.click(await screen.findByRole("radio", { name: /^Playful/ }));
    await waitFor(() => expect(getDb().workspace.brand.tone).toBe("Playful"), { timeout: 3000 });
    expect(getDb().workspace).toMatchObject({ color: before.color, logoOnPosts: before.logoOnPosts, brand: { ...before.brand, tone: "Playful" } });
    expect(await (await card()).findByText("Playful")).toBeInTheDocument(); // the card follows once it is saved
  });
});
