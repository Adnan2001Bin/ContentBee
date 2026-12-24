/* (G1) "Continue with Google": shown only when Google sign-in is on, the return pages' plain error messages, what the
   button sends (invite, plan, back-to page), the landing after Google, Settings → Your login, and the real client's
   start (it sends the browser to Google). */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthPage } from "@/components/marketing/auth-page";
import { GoogleDonePage } from "@/components/marketing/google-done-page";
import { LoginTab } from "@/components/account/settings-login";
import { api } from "@/lib/api";
import { realApi } from "@/lib/api/real";
import { resetDb } from "@/mocks/state";

const push = vi.fn();
const replace = vi.fn();
let search = new URLSearchParams();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace, prefetch: vi.fn() }),
  useSearchParams: () => search,
  usePathname: () => "/app/settings",
}));

const renderWithQuery = (ui: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>{ui}</QueryClientProvider>);

beforeEach(() => {
  push.mockReset();
  replace.mockReset();
  search = new URLSearchParams();
});
afterEach(() => vi.restoreAllMocks());

describe("Continue with Google (G1)", () => {
  it("shows the button when Google sign-in is on and the demo logs in with it", async () => {
    const user = userEvent.setup();
    renderWithQuery(<AuthPage initialMode="login" />);
    const button = await screen.findByRole("button", { name: "Continue with Google" });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/app"));
  });

  it("hides the button (and the 'or with email' line) when Google sign-in is off", async () => {
    vi.spyOn(api.auth, "options").mockResolvedValue({ google: false });
    renderWithQuery(<AuthPage initialMode="login" />);
    await screen.findByRole("button", { name: "Log in" });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Continue with Google" })).toBeNull());
    expect(screen.queryByText("or with email")).toBeNull();
  });

  it("sends the invite, the picked plan and the app page to go back to", async () => {
    search = new URLSearchParams("plan=growth&invite=abcDEF0123456789_-xyzQ&next=/app/calendar");
    const google = vi.spyOn(api.auth, "google").mockResolvedValue({ name: "Sam", next: "/start" });
    const user = userEvent.setup();
    renderWithQuery(<AuthPage initialMode="signup" />);
    const button = await screen.findByRole("button", { name: "Continue with Google" });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    expect(google).toHaveBeenCalledWith("signup", { invite: "abcDEF0123456789_-xyzQ", plan: "growth", next: "/app/calendar" });
    await waitFor(() => expect(push).toHaveBeenCalledWith("/start?plan=growth"));
  });

  it("a Google sign-in that came back with an error shows a plain message, gone when switching to sign-up", async () => {
    search = new URLSearchParams("error=access_denied");
    const user = userEvent.setup();
    renderWithQuery(<AuthPage initialMode="login" />);
    expect(await screen.findByTestId("google-error")).toHaveTextContent("Google sign-in was cancelled. Nothing was changed.");
    await user.click(screen.getByRole("radio", { name: "Sign up" }));
    expect(screen.queryByTestId("google-error")).toBeNull();
  });

  it.each([
    ["invite_email_mismatch", /invite is for another email/],
    ["google_email_not_verified", /isn't verified yet/],
    ["account_not_linked", /already an account with this email/],
    ["state_mismatch", /Google sign-in didn't work/],
  ])("error %s reads plainly", async (code, text) => {
    search = new URLSearchParams(`error=${code}`);
    renderWithQuery(<AuthPage initialMode="login" />);
    expect(await screen.findByTestId("google-error")).toHaveTextContent(text);
  });
});

describe("back from Google (G1)", () => {
  it("a new owner goes to the plan page with the plan they picked", async () => {
    search = new URLSearchParams("plan=growth&new=1");
    const done = vi.spyOn(api.auth, "googleDone").mockResolvedValue({ name: "Gia", next: "/start" });
    renderWithQuery(<GoogleDonePage />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/start?plan=growth"));
    expect(done).toHaveBeenCalledWith({ workspace: undefined });
  });

  it("an invite opens that workspace; a returning person goes back to the app page they came from (ours only)", async () => {
    const ws = "0190a0b0-0000-7000-8000-000000000001";
    search = new URLSearchParams(`ws=${ws}&next=/app/approvals`);
    const done = vi.spyOn(api.auth, "googleDone").mockResolvedValue({ name: "Gia", next: "/app" });
    renderWithQuery(<GoogleDonePage />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/app/approvals"));
    expect(done).toHaveBeenCalledWith({ workspace: ws });

    replace.mockReset();
    search = new URLSearchParams("next=https://evil.example/app&ws=not-a-uuid");
    const done2 = vi.spyOn(api.auth, "googleDone").mockResolvedValue({ name: "Gia", next: "/app" });
    renderWithQuery(<GoogleDonePage />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/app"));
    expect(done2).toHaveBeenLastCalledWith({ workspace: undefined });
  });

  it("says so when the session can't be read", async () => {
    vi.spyOn(api.auth, "googleDone").mockRejectedValue(new Error("Please log in again."));
    renderWithQuery(<GoogleDonePage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't finish signing you in with Google.");
    expect(screen.getByRole("link", { name: "Back to log in" })).toHaveAttribute("href", "/login");
  });
});

describe("Settings → Your login (G1)", () => {
  beforeEach(() => resetDb());

  it("shows 'Signed in with Google' after a Google sign-in, and removes it", async () => {
    await api.auth.google("login");
    const user = userEvent.setup();
    renderWithQuery(<LoginTab />);
    expect(await screen.findByTestId("login-google")).toHaveTextContent("Signed in with Google");
    expect(screen.getByTestId("login-password")).toHaveTextContent("Set");
    await user.click(screen.getByRole("button", { name: "Remove Google" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Remove Google" }));
    await waitFor(() => expect(screen.getByTestId("login-google")).toHaveTextContent("Not linked"));
  });

  it("a Google-only person sets a password by email; Remove Google waits for it", async () => {
    vi.spyOn(api.auth, "logins").mockResolvedValue({ email: "gia@shop.example", password: false, google: true, googleOn: true });
    const send = vi.spyOn(api.auth, "sendLink").mockResolvedValue({ sentTo: "gia@shop.example" });
    const user = userEvent.setup();
    renderWithQuery(<LoginTab />);
    expect(await screen.findByRole("button", { name: "Remove Google" })).toBeDisabled();
    expect(screen.getByText(/set a password first/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Set a password" }));
    expect(send).toHaveBeenCalledWith("gia@shop.example");
  });
});

describe("real client: Continue with Google (G1)", () => {
  it("asks the API to start, with the region guess, then sends the browser to Google", async () => {
    const calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ url: "https://accounts.google.com/o/oauth2/v2/auth?x=1", redirect: false }), { status: 200, headers: { "content-type": "application/json" } });
    }));
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, pathname: "/login" });
    void realApi.auth!.google("signup", { plan: "growth", invite: "abcDEF0123456789_-xyzQ" });
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?x=1"));
    expect(calls[0].url).toMatch(/\/v1\/auth\/sign-in\/social$/);
    expect(calls[0].body).toMatchObject({ mode: "signup", plan: "growth", invite: "abcDEF0123456789_-xyzQ" });
    expect(Object.keys(calls[0].body as object)).not.toContain("callbackURL");
    vi.unstubAllGlobals();
  });
});
