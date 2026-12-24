/* BT1: no main page speaks of products, stock, delivery or a shop to a software business. Every page is opened as a new
   software client of the demo (its own plans and features, nothing connected yet). */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsPage } from "@/components/account/settings-page";
import { AnalyticsPage } from "@/components/analytics/analytics-page";
import { ApprovalsPage } from "@/components/approve/approvals-page";
import { AutomationPage } from "@/components/approve/automation-page";
import { BrandPage } from "@/components/brand/brand-page";
import { HomePage } from "@/components/home/home-page";
import { CalendarPage } from "@/components/planning/calendar-page";
import { CampaignsPage } from "@/components/planning/campaigns-page";
import { ResearchPage } from "@/components/planning/research-page";
import { AccountsPage } from "@/components/publish/accounts-page";
import { QueuePage } from "@/components/publish/queue-page";
import { mockApi } from "@/mocks/api";
import { getDb } from "@/mocks/state";
import { shopWording } from "@/test/software";

vi.mock("next/navigation", () => ({ usePathname: () => "/app", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }), useSearchParams: () => new URLSearchParams() }));

const PAGES = { HomePage, CalendarPage, CampaignsPage, ResearchPage, ApprovalsPage, AutomationPage, AnalyticsPage, SettingsPage, AccountsPage, QueuePage, BrandPage };

beforeEach(async () => {
  Element.prototype.scrollIntoView = vi.fn();
  await mockApi.clients.create({ name: "Plainboard", color: "#4F46E5", category: "software", country: "United States" });
  getDb().research.findings = []; // the demo's sample report is the demo shop's own
});

describe("the main pages of a software business", () => {
  it.each(Object.entries(PAGES))("%s", async (_, Page) => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Page />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("heading", { level: 1 })).toBeInTheDocument();
    await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull(), { timeout: 5000 });
    await act(() => new Promise((r) => setTimeout(r, 100)));
    expect(shopWording(document.body)).toEqual([]);
  });
});
