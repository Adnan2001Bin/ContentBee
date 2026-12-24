/* BT1: campaigns of a software business. The types, goals and texts come from what the business sells: a launch, a free
   trial or a webinar instead of a sale, new arrivals or a restock; a shop keeps its list. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Toaster } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDb } from "@/mocks/state";
import { PLANS, shopWording, softwareWorkspace } from "@/test/software";
import type { CampaignType } from "@contentbee/shared/rules/campaign-plan";
import { CampaignsPage } from "../campaigns-page";
import { NewCampaignSheet, TYPE_ICON } from "../new-campaign";

vi.mock("next/navigation", () => ({ usePathname: () => "/app/campaigns", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }), useSearchParams: () => new URLSearchParams() }));

const SOFTWARE_TYPES = ["Launch", "New feature", "Free trial", "Discount", "Webinar or event", "Holiday", "Giveaway", "Something else"];
const SHOP_TYPES = ["Sale", "New arrivals", "Holiday", "Giveaway", "Restock", "Something else"];

const show = (ui: React.ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      {ui}
      <Toaster />
    </QueryClientProvider>,
  );
async function drawer(type?: CampaignType) {
  show(<NewCampaignSheet open type={type} onClose={() => {}} />);
  await screen.findByRole("radiogroup", { name: "Type" });
  return within(screen.getByRole("dialog"));
}
const types = (d: ReturnType<typeof within>) => within(d.getByRole("radiogroup", { name: "Type" })).getAllByRole("radio").map((r) => r.textContent);
const picked = (d: ReturnType<typeof within>) => within(d.getByRole("radiogroup", { name: "Type" })).getAllByRole("radio").find((r) => r.getAttribute("aria-checked") === "true")?.textContent;

afterEach(() => window.history.replaceState(null, "", "/"));

describe("the new campaign drawer", () => {
  it("offers the software types with their goals and a hint for those that need one", async () => {
    softwareWorkspace();
    const d = await drawer();
    expect(types(d)).toEqual(SOFTWARE_TYPES);
    expect(picked(d)).toBe("Launch");
    expect([...d.getByRole("combobox", { name: "Goal" }).querySelectorAll("option")].map((o) => o.textContent)).toEqual(["Get more sign-ups", "Get more people on the free trial", "Show what's new", "Get more followers"]);
    expect(d.queryByTestId("type-hint")).not.toBeInTheDocument();
    await userEvent.click(d.getByRole("radio", { name: "Free trial" }));
    expect(d.getByTestId("type-hint")).toHaveTextContent("Pick a plan whose link opens a free trial.");
    await userEvent.click(d.getByRole("radio", { name: "Webinar or event" }));
    expect(d.getByTestId("type-hint")).toHaveTextContent("It takes place on the last day.");
    expect(shopWording(screen.getByRole("dialog"))).toEqual([]);
  });

  it("a type of a shop from a link or an idea falls back to the first one of this business", async () => {
    softwareWorkspace();
    const d = await drawer("Restock");
    expect(picked(d)).toBe("Launch");
  });

  it("every type has its picture", () => {
    for (const t of [...SOFTWARE_TYPES, ...SHOP_TYPES]) expect(TYPE_ICON[t as CampaignType], t).toBeTruthy();
  });

  it("a free trial campaign needs a plan people can try: it is said in step 2, then the plan is made and saved", async () => {
    softwareWorkspace();
    // a business that never says it has a trial, and one plan with a trial link
    Object.assign(getDb().workspace.brand, { ctas: [] });
    const d = await drawer("Free trial");
    await userEvent.type(d.getByRole("textbox", { name: "Name" }), "Try Plainboard");
    await userEvent.click(d.getByRole("button", { name: "Continue" }));
    expect(d.getByText("Plans and platforms")).toBeInTheDocument();
    // every plan can be picked: nothing runs out of stock
    const pick = (name: string) => d.getByRole("button", { name });
    for (const p of PLANS) expect(pick(p.name)).toBeEnabled();
    await userEvent.click(pick("Free plan"));
    await userEvent.click(d.getByRole("button", { name: "Plan it with AI" }));
    expect(d.getByRole("alert")).toHaveTextContent(/free trial/i);
    expect(shopWording(screen.getByRole("dialog"))).toEqual([]);
    await userEvent.click(pick("Free plan"));
    await userEvent.click(pick("Team plan"));
    expect(d.queryByRole("alert")).not.toBeInTheDocument();
    await userEvent.click(d.getByRole("button", { name: "Plan it with AI" }));
    const posts = await d.findByRole("list", { name: "Proposed posts" }, { timeout: 8000 });
    expect(within(posts).getAllByRole("listitem").length).toBeGreaterThanOrEqual(3);
    expect(posts).not.toHaveTextContent("Last chance"); // a free trial doesn't end
    expect(shopWording(posts)).toEqual([]);
    await userEvent.click(d.getByRole("button", { name: /^Create \d+ posts$/ }));
    await waitFor(() => expect(getDb().campaigns).toMatchObject([{ name: "Try Plainboard", goal: "Get more sign-ups", platforms: ["facebook", "instagram"] }]));
    expect(getDb().posts.every((p) => p.productId === "p-team")).toBe(true);
  }, 20_000);

  it("a shop keeps its own types, goals and texts", async () => {
    const d = await drawer();
    expect(types(d)).toEqual(SHOP_TYPES);
    expect(picked(d)).toBe("Sale");
    expect(d.getByRole("textbox", { name: "Name" })).toHaveAttribute("placeholder", "e.g. Weekend sale");
    expect(d.queryByTestId("type-hint")).not.toBeInTheDocument();
  });
});

describe("the campaigns page", () => {
  /** The idea cards once the workspace is known (invisible until then). */
  const ideas = async () => {
    const section = (await screen.findByRole("heading", { name: "Start from an idea" })).closest("section")!;
    await waitFor(() => expect(section).not.toHaveClass("invisible"));
    return within(section).getAllByRole("button").map((b) => b.textContent!);
  };
  it("suggests the kind's own first types", async () => {
    softwareWorkspace();
    show(<CampaignsPage />);
    const cards = await ideas();
    for (const [i, t] of ["Launch", "New feature", "Free trial", "Discount"].entries()) expect(cards[i]).toContain(t);
    expect(cards.join(" ")).not.toMatch(/Sale|New arrivals|Restock/);
    expect(shopWording(document.body)).toEqual([]);
  });
  it("a shop's are the ones it always had", async () => {
    show(<CampaignsPage />);
    const cards = await ideas();
    for (const [i, t] of ["Sale", "New arrivals", "Holiday", "Giveaway"].entries()) expect(cards[i]).toContain(t);
  });
});
