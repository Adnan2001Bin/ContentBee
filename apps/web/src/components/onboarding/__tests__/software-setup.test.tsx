/* BT1: setting up a software business. The choices, words and fields come from the business type's data: plans and
   features with a link, an optional price and its billing period, shown by screenshots or a short video, and nothing a
   shop would say. A shop's setup keeps its own. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Toaster } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { getDb } from "@/mocks/state";
import { shopWording } from "@/test/software";
import { businessKind } from "@contentbee/shared/rules/business-kind";
import type { OnboardingDraft } from "@contentbee/shared/types";
import { manualProduct, newDraft, productsFrom, type ObData } from "../context";
import { OnboardingFlow } from "../onboarding-flow";

vi.mock("next/navigation", () => ({ usePathname: () => "/onboarding", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }), useSearchParams: () => new URLSearchParams() }));

const SOFTWARE = "Software / app / online service";
const words = businessKind("software").words;

/** Opens setup at a step with a saved draft of this business type. */
async function open(step: number, starterId: string, patch: Partial<OnboardingDraft> = {}) {
  const data = (await api.onboarding.get()) as ObData;
  const k = data.starters.find((s) => s.id === starterId)!;
  getDb().onboardingDraft = { ...newDraft(data, await api.workspace.get()), step, starterId, name: starterId === "software" ? "Plainboard" : "Corner Bakery", tone: "Friendly", special: [k.special[0]], buyers: [k.buyers[0]], ...patch };
  window.history.replaceState(null, "", `/onboarding?step=${step}`);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <OnboardingFlow />
      <Toaster />
    </QueryClientProvider>,
  );
  await screen.findByRole("navigation", { name: "Setup steps" });
  return { main: within(screen.getByRole("main")), k, data };
}
const plan = (over = {}) => ({ ...manualProduct("k1", "Plans", "#4F46E5"), ...over });
const saved = () => getDb().onboardingDraft!.products[0];

beforeEach(() => {
  sessionStorage.clear();
  window.scrollTo = vi.fn() as never;
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => window.history.replaceState(null, "", "/"));

describe("step 1: the business type", () => {
  it("software is one of the types; picking it brings its own choices and words", async () => {
    const { data } = await open(1, "food", { name: "" });
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "What do you sell?" }), SOFTWARE);
    const k = data.starters.find((s) => s.id === "software")!;
    expect(screen.getByText(words.setup.special)).toBeInTheDocument();
    expect(screen.getByText(words.setup.buyers)).toBeInTheDocument();
    expect(screen.getByText(words.setup.where)).toBeInTheDocument();
    for (const t of [...k.special, ...k.buyers]) expect(screen.getByRole("button", { name: t }), t).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Business name" })).toHaveValue(k.name);
    expect(screen.queryByText("What makes your shop special?")).not.toBeInTheDocument();
    await waitFor(() => expect(getDb().onboardingDraft).toMatchObject({ starterId: "software" }));
    expect(screen.getByRole("button", { name: "Step 3: Plans" })).toBeInTheDocument();
  });

  it("a shop's step 1 is as before", async () => {
    await open(1, "food");
    for (const t of ["Where do you sell?", "What makes your shop special?", "Who buys from you?"]) expect(screen.getByText(t)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Step 3: Products" })).toBeInTheDocument();
  });
});

describe("step 3: plans and features", () => {
  it("asks for a link, what it opens, an optional price and how it is billed; nothing of a shop", async () => {
    const { main } = await open(3, "software", { products: [plan({ name: "Team plan" })] });
    expect(main.getByRole("heading", { level: 1, name: words.step.title })).toBeInTheDocument();
    const price = main.getByRole("textbox", { name: /^Price, optional/ });
    expect(price).toHaveAttribute("placeholder", "No price");
    expect(main.getByText(words.item.priceHint)).toBeInTheDocument();
    // no price needed: the plan is ready as it is
    expect(main.getByText("Details ready")).toBeInTheDocument();
    expect(main.queryByText(/without a price/)).not.toBeInTheDocument();
    expect(main.queryByLabelText(/size|colour|stock|sku|material/i)).not.toBeInTheDocument();
    expect(main.queryByText(/size|colour|stock|sku|material|photo/i)).not.toBeInTheDocument();
    expect(shopWording(screen.getByRole("main"))).toEqual([]);

    // the billing period waits for a price
    const billed = main.getByRole("combobox", { name: "Billed" });
    expect(billed).toBeDisabled();
    await userEvent.type(price, "39");
    expect(billed).toBeEnabled();
    expect([...billed.querySelectorAll("option")].map((o) => o.textContent)).toEqual(["Not set", "Every month", "Every year"]);
    await userEvent.selectOptions(billed, "Every month");
    const opens = main.getByRole("combobox", { name: "The link opens" });
    expect([...opens.querySelectorAll("option")].map((o) => o.textContent)).toEqual(["Not set", "Sign-up page", "Free trial", "Demo booking"]);
    await userEvent.selectOptions(opens, "Free trial");
    await userEvent.type(main.getByRole("textbox", { name: "Sign-up or trial link" }), "plainboard.example/trial");
    await waitFor(() => expect(saved()).toMatchObject({ name: "Team plan", price: 39, billingPeriod: "month", linkKind: "trial", url: "plainboard.example/trial" }));
    expect(main.getByText("Details ready")).toBeInTheDocument();
  });

  it("a link that is no web address is said once the owner leaves the field, and on the card", async () => {
    const { main } = await open(3, "software", { products: [plan({ name: "Team plan" })] });
    const link = main.getByRole("textbox", { name: "Sign-up or trial link" });
    expect(link).toHaveAccessibleDescription(words.item.linkHint);
    await userEvent.type(link, "ask us");
    expect(link).not.toHaveAttribute("aria-invalid");
    await userEvent.tab();
    expect(link).toHaveAttribute("aria-invalid", "true");
    expect(link).toHaveAccessibleDescription(/web address/);
    expect(main.getByText("Check the link")).toBeInTheDocument();
    await userEvent.clear(link);
    await userEvent.tab();
    expect(link).not.toHaveAttribute("aria-invalid");
    expect(main.getByText("Details ready")).toBeInTheDocument();
  });

  it("takes a short video next to screenshots; its files are named as such", async () => {
    const { main } = await open(3, "software");
    const input = main.getByLabelText(words.step.input);
    expect(input.getAttribute("accept")).toMatch(/image\/png.*video\/mp4/);
    const upload = vi.spyOn(api.onboarding, "uploadPhoto").mockImplementation(async (f) => ({ id: `m-${f.name}`, src: null, name: f.name, ...(f.type.startsWith("video/") ? { kind: "video" as const } : {}) }));
    const read = vi.spyOn(api.onboarding, "recognisePhotos").mockImplementation(async (_, groups) => groups.map((g) => ({ key: g.key, name: "Team plan", category: "Plans", description: "", tags: [], color: g.color ?? "#4F46E5", shape: "team", ai: { type: "Plans", colorName: "", material: null, fields: ["name", "category"] } })));
    fireEvent.change(input, { target: { files: [new File(["x"], "tour.mp4", { type: "video/mp4" })] } });
    await waitFor(() => expect(main.getByText("1 of 1 file ready")).toBeInTheDocument(), { timeout: 12_000 });
    expect(upload).toHaveBeenCalledOnce();
    await userEvent.click(main.getByRole("button", { name: "Add 1 plan or feature" }));
    await waitFor(() => expect(saved()).toMatchObject({ name: "Team plan", images: [{ id: "m-tour.mp4", kind: "video" }], price: null }), { timeout: 4000 });
    expect(read).toHaveBeenCalledOnce();
  }, 20_000);

  it("the example plans bring no price, billing or link: only the owner says those", async () => {
    const { main, k } = await open(3, "software");
    await userEvent.click(main.getByRole("button", { name: words.step.examples }));
    await waitFor(() => expect(getDb().onboardingDraft!.products.map((p) => p.name)).toEqual(k.products.map((p) => p.name)));
    for (const p of getDb().onboardingDraft!.products) expect(p).toMatchObject({ price: null, url: "" });
    for (const p of getDb().onboardingDraft!.products) for (const f of ["billingPeriod", "linkKind"]) expect(p).not.toHaveProperty(f);
    // opened with ?step=, setup fills what the step would have had: the example plans with their price and period
    expect(productsFrom(k, true)[0]).toMatchObject({ price: 12, billingPeriod: "month", linkKind: "trial" });
  });

  it("a shop's product card is as before: its price is needed, with sizes, colours, stock and code; no billing or video", async () => {
    const { main } = await open(3, "food", { products: [plan({ name: "Sourdough loaf", category: "Bread" })] });
    expect(main.getByRole("heading", { level: 1, name: "Let's get to know your products" })).toBeInTheDocument();
    expect(main.getByText("Add a price")).toBeInTheDocument();
    expect(main.getByText("1 without a price")).toBeInTheDocument();
    await userEvent.click(main.getByRole("button", { name: /^More product details/ }));
    for (const l of ["Available sizes", "Available colours", "Stock availability", "SKU / product code", "Product URL"]) expect(main.getByLabelText(l), l).toBeInTheDocument();
    expect(main.queryByLabelText("Billed")).not.toBeInTheDocument();
    expect(main.queryByLabelText("The link opens")).not.toBeInTheDocument();
    expect(main.getByLabelText("Product photos").getAttribute("accept")).not.toContain("video");
    fireEvent.change(main.getByLabelText("Product photos"), { target: { files: [new File(["x"], "tour.mp4", { type: "video/mp4" })] } });
    expect(await main.findByText(/^Use a JPG, PNG or WebP/)).toBeInTheDocument();
  });
});

describe("the end of setup", () => {
  it("the first plan and the preview are in the software's words", async () => {
    await open(6, "software", { products: [plan({ name: "Team plan", price: 39, billingPeriod: "month", linkKind: "trial", url: "plainboard.example/trial" })] });
    const preview = screen.getByRole("region", { name: "Your business brain, live preview" });
    expect(within(preview).getByText(words.name)).toBeInTheDocument();
    expect(within(preview).getByText("Team plan")).toBeInTheDocument();
    expect(shopWording(preview)).toEqual([]);
  });

  it("finishing keeps the plans, their links and the software's own calls to action", async () => {
    const data = (await api.onboarding.get()) as ObData;
    const d = { ...newDraft(data, await api.workspace.get()), step: 7, starterId: "software", name: "Plainboard", captions: ["en" as const], website: "https://plainboard.example", products: [plan({ name: "Team plan", price: 39, billingPeriod: "month", linkKind: "trial", url: "plainboard.example/trial" })] };
    const week = await api.onboarding.firstPlan(d);
    expect(week).toHaveLength(7);
    expect(week.map((p) => p.pillar)).toContain("How-to");
    getDb().products = [];
    await api.onboarding.finish(d);
    const { workspace, products } = getDb();
    expect(workspace).toMatchObject({ category: "software", website: "https://plainboard.example" });
    expect(workspace.brand.ctas).toEqual(["Start your free trial"]);
    expect(products).toMatchObject([{ name: "Team plan", price: 39, billingPeriod: "month", linkKind: "trial", url: "https://plainboard.example/trial", stock: null, sizes: "" }]);
  });
});
