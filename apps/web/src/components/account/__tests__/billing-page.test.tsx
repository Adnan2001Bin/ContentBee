/* (B11a) The Billing page and the plan flows on the mock API (the same function names as the real API): sign-up goes to
   the plan page, the test checkout takes a test card and starts the 14-day trial, the page shows days left and usage,
   the post limit offers its three choices, a top-up adds posts, cancel → read-only → resubscribe, and Starter shows
   Growth's features locked with an upgrade link. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BillingPage } from "@/components/account/billing-page";
import { ClientsPage } from "@/components/agency/clients-page";
import { FakeCheckoutPage } from "@/components/billing/fake-checkout-page";
import { mockApi as api } from "@/mocks/api";
import { resetDemo } from "@/mocks/scenario";
import { getDb } from "@/mocks/state";
import { TRIAL } from "@contentbee/shared/rules/billing";

let search = new URLSearchParams();
vi.mock("next/navigation", () => ({ usePathname: () => "/app/billing", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }), useSearchParams: () => search }));

const withQuery = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

const assign = vi.fn();
beforeEach(() => {
  resetDemo();
  search = new URLSearchParams();
  assign.mockReset();
  Object.defineProperty(window, "location", { configurable: true, value: { ...window.location, assign } });
});

/** A new owner: sign up, pick Growth with the trial, pay with a test card on the mock's test checkout. */
async function startTrial(plan: "starter" | "growth" | "agency" = "growth") {
  getDb().clients = getDb().clients.slice(0, 1);
  const r = await api.auth.signUp({ name: "Sam", email: "sam@new.example", password: "longenough1" });
  expect(r.next).toBe("/start");
  expect((await api.workspace.get()).access).toMatchObject({ state: "checkout", readOnly: true });
  const { url } = await api.billing.checkout({ plan, cycle: "month", trial: true });
  const id = new URL(url, "http://x").searchParams.get("session")!;
  return id;
}

describe("B11a billing on the mock API", () => {
  it("the trial: test checkout refuses a declined card, a test card starts it; no charge, days left and the trial's limits", async () => {
    const id = await startTrial();
    search = new URLSearchParams({ session: id });
    withQuery(<FakeCheckoutPage />);
    expect(await screen.findByText(/Test checkout\./)).toBeInTheDocument();
    expect(await screen.findByText(new RegExp(`Free for ${TRIAL.days} days`))).toBeInTheDocument();
    const number = screen.getByLabelText("Card number");
    await userEvent.type(number, "4000000000000002");
    await userEvent.click(screen.getByRole("button", { name: /Start free trial/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/declined/);
    await userEvent.clear(number);
    await userEvent.type(number, "4242424242424242");
    await userEvent.click(screen.getByRole("button", { name: /Start free trial/ }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/onboarding?checkout=done"));

    const v = await api.billing.get();
    expect(v.state).toBe("trialing");
    expect(v.trial).toMatchObject({ daysLeft: TRIAL.days, posts: { of: TRIAL.posts } });
    expect(v.usage.find((u) => u.key === "Posts")?.of).toBe(TRIAL.posts);
    expect(v.usage.find((u) => u.key === "Team seats")?.of).toBe(TRIAL.seats);
    expect(v.billing.method?.label).toMatch(/4242$/);
    expect((await api.workspace.get()).access).toMatchObject({ state: "trialing", trialDaysLeft: TRIAL.days });
    // one trial per account
    await expect(api.billing.checkout({ plan: "growth" })).rejects.toMatchObject({ code: "conflict" });
  });

  it("the Billing page in the trial: days left, first charge, the post limit's three choices, a top-up, start now", async () => {
    const id = await startTrial();
    await api.billing.fakePay(id, { card: "4242424242424242", exp: "12/30", cvc: "123" });
    withQuery(<BillingPage />);
    expect(await screen.findByText(`${TRIAL.days} days left`)).toBeInTheDocument();
    expect(screen.getByText(/First charge:/)).toBeInTheDocument();
    expect(screen.getByText("Free trial")).toBeInTheDocument();
    expect(screen.getByText(/Nothing is charged during the free trial/)).toBeInTheDocument();

    await api.billing.devPosts(TRIAL.posts);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    document.body.innerHTML = "";
    render(<QueryClientProvider client={qc}><BillingPage /></QueryClientProvider>);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(`All ${TRIAL.posts} posts are used`);
    expect(within(alert).getByRole("button", { name: "Start my plan now" })).toBeInTheDocument();
    expect(alert).toHaveTextContent(/add a pack below, or wait until/);

    const pack = screen.getAllByRole("button", { name: /posts ·/ })[0];
    await userEvent.click(pack);
    await waitFor(() => expect(screen.queryByText(/posts are used/)).toBeNull());
    expect(screen.getByText(/from top-ups/)).toBeInTheDocument();
    expect(getDb().invoices[0]).toMatchObject({ kind: "topup" });

    await userEvent.click(screen.getAllByRole("button", { name: "Start my plan now" })[0]);
    await waitFor(() => expect(screen.getByText("Active · paid")).toBeInTheDocument());
    expect(getDb().invoices[0]).toMatchObject({ kind: "subscription" });
  });

  it("cancel the trial → it ends with nothing charged → read-only (writes refused, export works) → resubscribe without a trial", async () => {
    const id = await startTrial();
    await api.billing.fakePay(id, { card: "4242424242424242", exp: "12/30", cvc: "123" });
    const invoices = getDb().invoices.length;
    withQuery(<BillingPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Cancel trial" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(/nothing is charged/);
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel trial" }));
    expect((await screen.findAllByText(/^Ends /)).length).toBeGreaterThan(0);

    await api.billing.devAdvance(TRIAL.days);
    const v = await api.billing.get();
    expect(v.state).toBe("read_only");
    expect(getDb().invoices.length).toBe(invoices);
    await expect(api.campaigns.create({} as never)).rejects.toMatchObject({ code: "plan_limit", message: expect.stringMatching(/read-only/) });
    await expect(api.settings.exportAll()).resolves.toBeTruthy();

    // no second trial: the plan starts today and is charged
    const again = await api.billing.checkout({ plan: "starter", cycle: "month", trial: false });
    const s2 = new URL(again.url, "http://x").searchParams.get("session")!;
    expect((await api.billing.fakeSession(s2)).amountToday).toBeGreaterThan(0);
    await api.billing.fakePay(s2, { useSaved: true });
    expect((await api.billing.get()).state).toBe("active");
    expect(getDb().invoices.length).toBe(invoices + 1);
  });

  it("Starter (after the trial) has Growth's and Agency's features locked with an upgrade link; the trial has Growth's on", async () => {
    const id = await startTrial("starter");
    await api.billing.fakePay(id, { card: "4242424242424242", exp: "12/30", cvc: "123" });
    // the trial: every Growth feature, but not Agency's client workspaces
    expect((await api.workspace.get()).access?.gates).toEqual(expect.arrayContaining(["autopilot", "campaigns", "trend_check", "insights", "learning_report"]));
    expect((await api.workspace.get()).access?.gates).not.toContain("clients");
    await api.billing.startNow();
    const g = (await api.workspace.get()).access!.gates;
    expect(g).not.toContain("autopilot");
    await expect(api.workspace.setMode(getDb().accounts[0].platform, "autopilot")).rejects.toMatchObject({ code: "plan_limit", fields: { gate: "autopilot" } });
    withQuery(<ClientsPage />);
    const lock = await screen.findByRole("note", { name: /locked on your plan/ });
    await waitFor(() => expect(lock).toHaveTextContent("Client workspaces are part of Agency"));
    expect(within(lock).getByRole("link", { name: "See plans" })).toHaveAttribute("href", "/app/billing?upgrade=1");
  });

  it("the demo (billed as Agency): change plan dialog shows what's charged; cancel and keep", async () => {
    withQuery(<BillingPage />);
    expect(await screen.findByText("Active · paid")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Change plan" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("radio", { name: /Growth/ }));
    expect(dialog).toHaveTextContent(/Starts on .* Until then nothing changes/);
    await userEvent.click(within(dialog).getByRole("button", { name: "Confirm change" }));
    expect(await screen.findByText("Changes to")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel plan" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel plan" }));
    await userEvent.click(await screen.findByRole("button", { name: /^Keep / }));
    await waitFor(() => expect(screen.getByText("Active · paid")).toBeInTheDocument());
  });
});
