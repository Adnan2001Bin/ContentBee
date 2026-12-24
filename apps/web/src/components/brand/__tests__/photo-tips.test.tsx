/* (A8 re-test 3) By the product photo upload: a short tip on what photos make the best posts, in the interface
   language from the language registry (never written in the component). */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { photoTipsFor } from "@contentbee/shared/rules/photo-tips";
import { getDb } from "@/mocks/state";
import { PhotoTips } from "../photo-tips";
import { ProductSheet } from "../product-sheet";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }) }));

const en = photoTipsFor("en");

describe("the photo tip", () => {
  it("lists the registry's tips under its title", () => {
    render(<PhotoTips />);
    const list = screen.getByRole("list", { name: en.title });
    expect(within(list).getAllByRole("listitem").map((li) => li.textContent?.replace(" · ", ""))).toEqual(en.items);
    expect(list).toHaveTextContent(/plain background/i);
    expect(list).toHaveTextContent(/other brands/i);
  });

  it("reads another language from the registry", () => {
    const es = photoTipsFor("es");
    render(<PhotoTips lang="es" />);
    expect(screen.getByRole("list", { name: es.title })).toHaveTextContent(es.items[0]);
  });

  it("shows under Photos in the product sheet", () => {
    const db = getDb();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ProductSheet open="new" ws={db.workspace} categories={[]} usedIn={[]} products={db.products} onClose={() => {}} onDelete={() => {}} deleting={false} />
      </QueryClientProvider>,
    );
    expect(screen.getByRole("dialog")).toContainElement(screen.getByTestId("photo-tips"));
    expect(screen.getByRole("list", { name: en.title })).toBeInTheDocument();
  });
});
