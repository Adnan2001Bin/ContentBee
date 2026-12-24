/* (V1, 2026-12-20) Billing and plans without a video quota: no video credits, no "add video credits" top-up, no video
   usage meter; each plan says the owner's own product videos are posted; prices unchanged. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BillingPage } from "@/components/account/billing-page";
import { PlanGrid } from "@/components/marketing/plans";
import { mockApi as api } from "@/mocks/api";
import { resetDemo } from "@/mocks/scenario";

vi.mock("next/navigation", () => ({ usePathname: () => "/app/account/billing", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }), useSearchParams: () => new URLSearchParams() }));

const withQuery = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

describe("billing without video credits", () => {
  beforeEach(() => resetDemo());

  it("the billing page has usage for posts only (no AI images since I1), and no video credits or video top-up", async () => {
    withQuery(<BillingPage />);
    expect(await screen.findByText(/Usage this period/i)).toBeInTheDocument();
    const page = document.body.textContent ?? "";
    expect(page).not.toMatch(/video credit/i);
    expect(screen.queryByRole("button", { name: /video credits/i })).toBeNull();
    const { usage } = await api.billing.get();
    expect(usage.map((u) => u.key).join(" ")).not.toMatch(/video/i);
  });

  it("every plan card says the owner's own product videos are posted, and has no video quota", async () => {
    withQuery(<PlanGrid period="month" />);
    const { plans } = await api.billing.get();
    for (const p of plans) {
      const card = await screen.findByTestId(`plan-${p.id}`);
      expect(within(card).getByText("Your own photos and videos, posted as uploaded")).toBeInTheDocument();
      expect(within(card).queryByText(/video credits|videos a month|AI video/i)).toBeNull();
    }
  });
});
