import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthPage } from "@/components/marketing/auth-page";
import { FaqList, FaqSection } from "@/components/marketing/landing-sections";
import { PlanGrid, PeriodToggle, type Period } from "@/components/marketing/plans";
import { PlatformStrip } from "@/components/marketing/landing-hero";
import { api, ApiError } from "@/lib/api";
import { formatMoney } from "@contentbee/shared/rules/format";
import { languages } from "@contentbee/shared/markets/languages";
import { useScenario } from "@/mocks/scenario";
import { registry } from "@contentbee/shared/platforms/registry";
import { useState } from "react";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const renderWithQuery = (ui: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>{ui}</QueryClientProvider>);

beforeEach(() => push.mockReset());

describe("mock auth API", () => {
  it("any login works and the password 'wrong' fails", async () => {
    await expect(api.auth.logIn({ email: "someone@shop.example", password: "secret123" })).resolves.toMatchObject({ next: "/app" });
    await expect(api.auth.logIn({ email: "someone@shop.example", password: "wrong" })).rejects.toMatchObject({ code: "invalid" });
  });

  it("sign-up refuses an email that already has an account", async () => {
    const [owner] = await api.members.list();
    await expect(api.auth.signUp({ name: "A", email: owner.email.toUpperCase(), password: "longenough1" })).rejects.toBeInstanceOf(ApiError);
    await expect(api.auth.signUp({ name: "Sam", email: "sam@new.example", password: "longenough1" })).resolves.toEqual({ name: "Sam", next: "/start" });
  });

  it("the scenario panel can force an auth error", async () => {
    useScenario.setState({ forced: "error" });
    await expect(api.auth.sendLink("a@b.example")).rejects.toMatchObject({ code: "network" });
  });
});

describe("registry placeholders in marketing copy", () => {
  it("plans and FAQ read platform names and caption languages from the registries", async () => {
    const { plans } = await api.billing.get();
    const faq = await api.faq.list();
    const text = JSON.stringify([plans, faq]);
    expect(text).not.toMatch(/\{[a-zA-Z]+\}/);
    expect(text).toContain(`Captions in ${languages.captionLanguages().length} languages`);
    for (const p of registry.enabled()) expect(text).toContain(p.name);
  });
});

describe("marketing components", () => {
  it("the platform strip lists live and coming-soon platforms from the registry", () => {
    render(<PlatformStrip />);
    const strip = screen.getByRole("region", { name: "Posts through the official APIs of" });
    for (const p of registry.enabled()) expect(within(strip).getAllByText(p.name)[0]).toBeInTheDocument();
    for (const p of registry.comingSoon()) expect(within(strip).getAllByText(p.name)[0]).toBeInTheDocument();
    expect(within(strip).getAllByText("Live").length).toBeGreaterThanOrEqual(registry.enabled().length);
  });

  it("plan prices switch between monthly and yearly in the billing currency", async () => {
    function Harness() {
      const [period, setPeriod] = useState<Period>("month");
      return (
        <>
          <PeriodToggle period={period} onChange={setPeriod} />
          <PlanGrid period={period} />
        </>
      );
    }
    renderWithQuery(<Harness />);
    const { plans, billing } = await api.billing.get();
    const growth = plans.find((p) => p.popular)!;
    const card = await screen.findByTestId(`plan-${growth.id}`);
    expect(within(card).getByText(formatMoney(growth.month, billing))).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "Yearly" }));
    expect(within(card).getByText(formatMoney(growth.year, billing))).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: `Start 14-day free trial on ${growth.name}` })).toHaveAttribute("href", `/signup?plan=${growth.id}`);
  });

  it("plans show an error with a retry when billing can't load", async () => {
    useScenario.setState({ forced: "error" });
    renderWithQuery(<PlanGrid period="month" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't load the plans");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("the FAQ accordion opens one answer at a time", async () => {
    render(
      <FaqList
        items={[
          { q: "One?", a: "First answer" },
          { q: "Two?", a: "Second answer" },
        ]}
      />
    );
    const one = screen.getByRole("button", { name: "One?" });
    const two = screen.getByRole("button", { name: "Two?" });
    expect(one).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(two);
    expect(two).toHaveAttribute("aria-expanded", "true");
    expect(one).toHaveAttribute("aria-expanded", "false");
  });

  it("the landing FAQ shows an empty state when there are no questions", async () => {
    useScenario.setState({ forced: "empty" });
    renderWithQuery(<FaqSection />);
    expect(await screen.findByText("No questions yet")).toBeInTheDocument();
  });
});

/** The login form prefills the demo owner's email once the demo data arrives. */
async function loginWithPrefill() {
  renderWithQuery(<AuthPage initialMode="login" />);
  const [owner] = await api.members.list();
  // a loaded CI runner can take over 1 s to prefill: give it 5 s
  await waitFor(() => expect(screen.getByLabelText("Email")).toHaveValue(owner.email), { timeout: 5000 });
  return screen.getByLabelText("Email");
}

describe("log in / sign up", () => {
  it("checks the fields before sending anything", async () => {
    const email = await loginWithPrefill();
    await userEvent.clear(email);
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));
    expect(screen.getByText("Enter an email like name@shop.com")).toBeInTheDocument();
    expect(screen.getByText("Enter your password")).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it("a wrong password shows the error; a good one goes to the app", async () => {
    await userEvent.clear(await loginWithPrefill());
    await userEvent.type(screen.getByLabelText("Email"), "owner@shop.example");
    await userEvent.type(screen.getByLabelText("Password"), "wrong");
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));
    expect(await screen.findByTestId("auth-error")).toHaveTextContent("That email and password don't match.");
    await userEvent.clear(screen.getByLabelText("Password"));
    await userEvent.type(screen.getByLabelText("Password"), "correct-horse");
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/app"));
  });

  it("(A7.5 browser test) the demo's sign-in hint shows only on the mock, never against the real backend", () => {
    const { unmount } = renderWithQuery(<AuthPage initialMode="signup" />);
    expect(screen.getByText(/any login works/)).toBeInTheDocument();
    unmount();
    vi.stubEnv("NEXT_PUBLIC_API_MODE", "real");
    try {
      renderWithQuery(<AuthPage initialMode="signup" />);
      expect(screen.queryByText(/any login works/)).not.toBeInTheDocument();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("sign-up rates the password, needs the terms, then goes to the plan page (B11a: card for the trial before onboarding)", async () => {
    renderWithQuery(<AuthPage initialMode="signup" />);
    expect(screen.getByRole("heading", { level: 1, name: "Create your account" })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Your name"), "Sam Lee");
    await userEvent.type(screen.getByLabelText("Email"), "sam@new.example");
    await userEvent.type(screen.getByLabelText("Password"), "Longer-pass-42");
    expect(screen.getByText("Password strength: Very strong")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(screen.getByText("Please agree to the Terms to continue")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/start"));
  });

  it("the email link shows the 'check your email' screen with a resend countdown", async () => {
    await userEvent.clear(await loginWithPrefill());
    await userEvent.type(screen.getByLabelText("Email"), "owner@shop.example");
    await userEvent.click(screen.getByRole("button", { name: "Email me a link to set a new password" }));
    const sent = await screen.findByTestId("link-sent");
    expect(sent).toHaveTextContent("owner@shop.example");
    expect(within(sent).getByRole("button", { name: /Resend link in/ })).toBeDisabled();
  });

  it("switching to sign-up keeps what was typed and changes the form", async () => {
    await userEvent.clear(await loginWithPrefill());
    await userEvent.type(screen.getByLabelText("Email"), "kept@shop.example");
    await userEvent.click(screen.getByRole("radio", { name: "Sign up" }));
    expect(screen.getByLabelText("Your name")).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toHaveValue("kept@shop.example");
    expect(screen.queryByRole("button", { name: "Forgot password?" })).not.toBeInTheDocument();
  });
});
