/* BT1: Business brain for a software business. "Plans & features" instead of products: a link and what it opens, an
   optional price with its billing period, screenshots or a short video, and no stock, sizes or colours. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Toaster } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { getDb } from "@/mocks/state";
import { shopWording, softwareWorkspace } from "@/test/software";
import { businessKind } from "@contentbee/shared/rules/business-kind";
import { photoTipsFor } from "@contentbee/shared/rules/photo-tips";
import { BrandPage } from "../brand-page";

vi.mock("next/navigation", () => ({ usePathname: () => "/app/brand", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }), useSearchParams: () => new URLSearchParams() }));

const w = businessKind("software").words;

function open(tab: "products" | "kit" | "profile" = "products") {
  window.history.replaceState(null, "", `/app/brand?tab=${tab}`);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <BrandPage />
      <Toaster />
    </QueryClientProvider>,
  );
}
const list = async () => within(await screen.findByRole("list", { name: w.name }));
const sheet = async () => within(await screen.findByRole("dialog"));

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => window.history.replaceState(null, "", "/"));

describe("the list of plans and features", () => {
  it("shows prices with their period, Free, or no price, and what each link opens; no stock or sizes anywhere", async () => {
    softwareWorkspace();
    open();
    const l = await list();
    expect(screen.getByRole("tab", { name: /^Plans & features/ })).toHaveAttribute("aria-selected", "true");
    const card = (name: string) => l.getByRole("button", { name: `Edit ${name}` });
    expect(card("Team plan")).toHaveTextContent(/\$39 \/ month.*Free trial/);
    expect(card("Free plan")).toHaveTextContent(/Free.*Sign-up page/);
    expect(card("Shared calendar")).toHaveTextContent("No price");
    expect(screen.getByRole("textbox", { name: "Search plans and features" })).toHaveAttribute("placeholder", "Search 3 plans and features");
    expect(screen.queryByRole("combobox", { name: "Stock" })).not.toBeInTheDocument();
    expect(shopWording(screen.getByRole("tabpanel"))).toEqual([]);

    await userEvent.click(screen.getByRole("radio", { name: "Table" }));
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Picture", "Plan or feature", "Category", "Price", "The link opens", "In posts", "Edit"]);
    const row = screen.getByRole("row", { name: /Shared calendar/ });
    expect(within(row).getAllByText("–")).toHaveLength(2); // no price, no link of its own
  });

  it("an empty list asks for the first plan or feature", async () => {
    softwareWorkspace([]);
    open();
    expect(await screen.findByRole("heading", { name: "Add your first plan or feature" })).toBeInTheDocument();
    expect(shopWording(screen.getByRole("tabpanel"))).toEqual([]);
  });

  it("the page's card and the profile use the same words", async () => {
    softwareWorkspace();
    open("profile");
    const brain = within(await screen.findByRole("region", { name: "What the AI knows about you" }));
    expect(await brain.findByRole("link", { name: "Edit plans & features" })).toHaveAttribute("href", "/app/brand?tab=products");
    expect(brain.getByText(/3 plans and features/)).toBeInTheDocument();
    expect(await screen.findByText("Support hours")).toBeInTheDocument();
    expect(shopWording(screen.getByRole("tabpanel"))).toEqual([]);
  });

  it("a shop's list keeps its stock, sizes and words", async () => {
    open();
    expect(await screen.findByRole("list", { name: "Products" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Stock" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "Table" }));
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Photo", "Product", "Category", "Price", "Sizes", "Stock", "In posts", "Edit"]);
    expect(screen.getByRole("button", { name: "Add product" })).toBeInTheDocument();
  });
});

describe("the drawer of a plan or feature", () => {
  it("edits the price, its period and the link; there is no field for sizes, stock or colour", async () => {
    softwareWorkspace();
    open();
    await userEvent.click((await list()).getByRole("button", { name: "Edit Team plan" }));
    const s = await sheet();
    expect(s.getByText("Edit plan or feature")).toBeInTheDocument();
    expect(s.getByRole("combobox", { name: "Billed" })).toHaveDisplayValue("Every month");
    expect(s.getByRole("combobox", { name: "The link opens" })).toHaveDisplayValue("Free trial");
    expect(s.getByRole("textbox", { name: "What it does" })).toHaveValue("A shared calendar and roles for up to ten people.");
    expect(s.getByRole("switch", { name: /^Promote this/ })).toBeChecked();
    expect(s.queryByLabelText(/sizes|stock|colou?r/i)).not.toBeInTheDocument();
    expect(s.getByRole("list", { name: photoTipsFor("en", "software").title })).toBeInTheDocument();
    expect(shopWording(screen.getByRole("dialog"))).toEqual([]);

    await userEvent.selectOptions(s.getByRole("combobox", { name: "Billed" }), "Every year");
    const price = s.getByRole("textbox", { name: /^Price, optional/ });
    await userEvent.clear(price);
    await userEvent.type(price, "390");
    const link = s.getByRole("textbox", { name: "Sign-up or trial link" });
    await userEvent.clear(link);
    await userEvent.type(link, "ask us");
    await userEvent.click(s.getByRole("button", { name: "Save" }));
    expect(s.getByText(/web address/)).toBeInTheDocument(); // not saved yet
    expect(getDb().products[0]).toMatchObject({ price: 39 });
    await userEvent.clear(link);
    await userEvent.type(link, "plainboard.example/yearly");
    await userEvent.click(s.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(getDb().products[0]).toMatchObject({ name: "Team plan", price: 390, billingPeriod: "year", linkKind: "trial", url: "https://plainboard.example/yearly", stock: null, sizes: "" }));
    expect(await screen.findByText("Saved. Planned posts use the new details.")).toBeInTheDocument();
  });

  it("without a price it is saved as having none, and shows it", async () => {
    softwareWorkspace();
    open();
    await userEvent.click((await list()).getByRole("button", { name: "Edit Team plan" }));
    const s = await sheet();
    await userEvent.clear(s.getByRole("textbox", { name: /^Price, optional/ }));
    expect(s.getByRole("combobox", { name: "Billed" })).toBeDisabled();
    await userEvent.click(s.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(getDb().products[0]).toMatchObject({ price: 0, priceKnown: false, billingPeriod: null, linkKind: "trial" }));
    // opened again, the price is empty, not 0
    await userEvent.click((await list()).getByRole("button", { name: "Edit Team plan" }));
    expect((await sheet()).getByRole("textbox", { name: /^Price, optional/ })).toHaveValue("");
  });

  it("adds a short video; a shop's drawer refuses one", async () => {
    softwareWorkspace();
    const upload = vi.spyOn(api.media, "upload").mockImplementation(async (f, kind) => ({ id: "m1", kind, src: "https://files.example/m1.mp4", thumb: "https://files.example/m1.jpg", name: f.name, bytes: f.size, mime: f.type, width: 720, height: 1280, createdAt: "2026-04-01T09:00" }) as never);
    open();
    await userEvent.click((await list()).getByRole("button", { name: "Edit Shared calendar" }));
    const s = await sheet();
    const clip = new File(["x"], "tour.mp4", { type: "video/mp4" });
    fireEvent.change(s.getByLabelText("Screenshot and video files"), { target: { files: [clip] } });
    const tile = await s.findByRole("button", { name: "Main picture: tour.mp4" });
    expect(within(tile).getByText("Video")).toBeInTheDocument();
    expect(tile.querySelector("img")).toHaveAttribute("src", "https://files.example/m1.jpg"); // its cover, never the video itself
    expect(upload).toHaveBeenCalledWith(clip, "video");
    await userEvent.click(s.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(getDb().products.find((p) => p.id === "p-calendar")!.images).toMatchObject([{ id: "m1", kind: "video" }]));
  });

  it("a shop's product drawer has none of the new fields, and takes photos only", async () => {
    open();
    const first = getDb().products[0];
    await userEvent.click(within(await screen.findByRole("list", { name: "Products" })).getByRole("button", { name: `Edit ${first.name}` }));
    const s = await sheet();
    for (const l of ["Sizes", "In stock"]) expect(s.getByLabelText(l), l).toBeInTheDocument();
    for (const l of ["Billed", "The link opens", "Sign-up or trial link", "What it does"]) expect(s.queryByLabelText(l), l).not.toBeInTheDocument();
    const upload = vi.spyOn(api.media, "upload");
    fireEvent.change(s.getByLabelText("Product photo files"), { target: { files: [new File(["x"], "tour.mp4", { type: "video/mp4" })] } });
    expect(await screen.findByText(/JPG, PNG or WebP/)).toBeInTheDocument();
    expect(upload).not.toHaveBeenCalled();
  });
});
