/* (AD2) The site's plan and trial texts come from the plan data and the product settings, so they follow what staff change
   in Admin → Plans and pricing: the trial's length on every button and in the billing questions, its reminders, what a
   yearly plan saves (worked out from the prices, no badge when it saves nothing), prices with cents, and how many caption
   languages there are. With nothing changed, the site reads as before. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StartPage } from "@/components/billing/start-page";
import { Hero } from "@/components/marketing/landing-hero";
import { Features } from "@/components/marketing/landing-sections";
import { yearlyPitch } from "@/components/marketing/plans";
import { PricingPage } from "@/components/marketing/pricing-page";
import { api } from "@/lib/api";
import { getDb } from "@/mocks/state";
import { systemDb } from "@/mocks/system";
import { languages } from "@contentbee/shared/markets/languages";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }), usePathname: () => "/pricing", useSearchParams: () => new URLSearchParams() }));

const show = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const setTrial = (over: object) => {
  systemDb().rows.trial = { value: { days: 30, posts: 1, workspaces: 1, seats: 1, researchRuns: 3, weekPlans: 1, aiCapUsd: 2, remindDays: [7, 1], ...over }, at: getDb().nowMs };
};
const setPrices = (id: string, month: number, year: number) => Object.assign(getDb().plans.find((p) => p.id === id)!, { month, year });

beforeEach(() => vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} }));

describe("the site follows the plans and the free trial", () => {
  it("with nothing changed: 14 days, reminders 3 days and 1 day before, 2 months free on a yearly plan", async () => {
    show(<PricingPage />);
    expect(await screen.findAllByRole("link", { name: /^Start 14-day free trial on / })).toHaveLength(getDb().plans.length);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("14 days free");
    expect(screen.getByText(/We'll remind you 3 days and 1 day before your trial ends\./)).toBeInTheDocument();
    expect(screen.getByText(/Pay yearly for 2 months free\./)).toBeInTheDocument();
    expect(screen.getAllByText("2 months free").length).toBeGreaterThan(0);
  });

  it("a 30-day trial: the pricing page, its billing questions, the first screen and the plan page after sign-up", async () => {
    setTrial({});
    const { unmount } = show(<PricingPage />);
    expect(await screen.findAllByRole("link", { name: /^Start 30-day free trial on / })).toHaveLength(getDb().plans.length);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("30 days free");
    expect(screen.getByText(/Yes: 30 days free, with up to 1 post\. /)).toBeInTheDocument();
    expect(screen.getByText(/We'll remind you 7 days and 1 day before your trial ends\./)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/14[ -]day/);
    unmount();

    const hero = show(<Hero />);
    expect(await screen.findByText("30 days free")).toBeInTheDocument();
    hero.unmount();

    // a new owner (the demo shop already had its trial)
    getDb().clients = getDb().clients.slice(0, 1);
    await api.auth.signUp({ name: "Sam", email: "sam@new.example", password: "longenough1" });
    show(<StartPage />);
    expect(await screen.findByRole("heading", { level: 1, name: "Start your 30-day free trial" })).toBeInTheDocument();
    expect(screen.getByText(/up to 1 post, 3 research runs and 1 week plan, 1 workspace and 1 team seat/)).toBeInTheDocument();
  });

  it("other prices: the yearly saving is worked out, prices with cents are shown to the cent; a yearly plan that saves nothing isn't praised", async () => {
    setPrices("growth", 59.5, 595);
    const { unmount } = show(<PricingPage />);
    const card = await screen.findByTestId("plan-growth");
    expect(card).toHaveTextContent("59.50");
    unmount();

    setPrices("growth", 60, 600); // 2 months free too: the same offer on every plan
    expect(yearlyPitch(getDb().plans)).toBe("Pay yearly for 2 months free.");
    setPrices("growth", 60, 540); // 3 months free: they differ now
    expect(yearlyPitch(getDb().plans)).toBe("Pay yearly and save up to 25%.");
    for (const p of getDb().plans) p.year = p.month * 12;
    expect(yearlyPitch(getDb().plans)).toBe("");
    show(<PricingPage />);
    await screen.findAllByRole("link", { name: /^Start / });
    expect(screen.queryByText(/months free|save/i)).not.toBeInTheDocument();
  });

  it("a caption language that is off: the features count one less", async () => {
    const n = languages.captionLanguages().length;
    systemDb().rows.captions_off = { value: [languages.captionLanguages()[n - 1].code], at: getDb().nowMs };
    show(<Features />);
    await waitFor(() => expect(within(document.body).getAllByText(new RegExp(`${n - 1} languages`)).length).toBeGreaterThan(0));
    expect(document.body).not.toHaveTextContent(new RegExp(`\\b${n} languages`));
  });
});
