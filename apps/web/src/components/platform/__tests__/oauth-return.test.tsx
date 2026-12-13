/* B8: the trip to a real platform's login page and back. The flow notes what it started, the return page records the
   platform's answer only for that login, and the flow picks up at the account picker on the page it started from. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { useConnectFlow } from "../connect-flow";
import { pendingLogin, recordLoginResult, savePendingLogin, takeLoginResult } from "../oauth-return";

const META_URL = (state: string) => `https://www.facebook.com/v27.0/dialog/oauth?client_id=1&state=${state}`;

beforeEach(() => sessionStorage.clear());
afterEach(() => vi.useRealTimers());

describe("the login hand-off", () => {
  it("records the platform's answer only for the login this tab started, then hands it back once", () => {
    savePendingLogin({ pid: "facebook", state: "s-123", reconnect: true, returnTo: "/onboarding?step=4" });
    expect(recordLoginResult("instagram", new URLSearchParams("code=c&state=s-123"))).toBeNull(); // another platform
    expect(recordLoginResult("facebook", new URLSearchParams("code=c&state=forged"))).toBeNull(); // another state
    expect(recordLoginResult("facebook", new URLSearchParams("code=AQB&state=s-123"))).toBe("/onboarding?step=4");
    expect(takeLoginResult()).toEqual({ pid: "facebook", state: "s-123", code: "AQB", reconnect: true });
    expect(takeLoginResult()).toBeNull();
    expect(pendingLogin()).toBeNull();
  });

  it("turns a refusal on the platform's page into the 'denied' code", () => {
    savePendingLogin({ pid: "instagram", state: "s-9", reconnect: false, returnTo: "/app/accounts" });
    recordLoginResult("instagram", new URLSearchParams("error=access_denied&error_reason=user_denied&state=s-9"));
    expect(takeLoginResult()?.code).toBe("denied");
  });

  it("forgets a login left unfinished for more than 15 minutes", () => {
    vi.useFakeTimers({ now: new Date("2026-04-06T10:00:00Z") });
    savePendingLogin({ pid: "facebook", state: "s-1", reconnect: false, returnTo: "/app/accounts" });
    vi.setSystemTime(new Date("2026-04-06T10:16:00Z"));
    expect(recordLoginResult("facebook", new URLSearchParams("code=c&state=s-1"))).toBeNull();
  });
});

function Flow() {
  const flow = useConnectFlow({ returnTo: () => "/app/accounts?from=test" });
  return (
    <>
      <button onClick={() => flow.open("facebook")}>Connect</button>
      {flow.dialog}
    </>
  );
}
const renderFlow = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Flow /></QueryClientProvider>);

describe("the connect flow with a real platform", () => {
  it("leaves for the platform's own login page instead of the in-app Allow step, noting where to come back", async () => {
    vi.spyOn(api.accounts, "connect").mockResolvedValue({ redirectUrl: META_URL("st-abc"), state: "st-abc" });
    renderFlow();
    await act(async () => screen.getByRole("button", { name: "Connect" }).click());
    expect(await screen.findByText(/Opening Facebook/)).toBeInTheDocument();
    expect(pendingLogin()).toMatchObject({ pid: "facebook", state: "st-abc", returnTo: "/app/accounts?from=test" });
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
  });

  it("back from the platform: continues at the account picker with what the server got", async () => {
    savePendingLogin({ pid: "facebook", state: "st-xyz", reconnect: false, returnTo: "/app/accounts" });
    recordLoginResult("facebook", new URLSearchParams("code=AQB-code&state=st-xyz"));
    const complete = vi.spyOn(api.accounts, "completeConnect").mockResolvedValue([
      { id: "200000000000001", platform: "facebook", name: "Fashion Store Test Page", handle: "@fashionstoretest", accountType: "page", followers: 1840, token: { state: "ok", expiresAt: null }, pendingId: "p-1" },
    ] as never);
    renderFlow();
    expect(await screen.findByText("Fashion Store Test Page")).toBeInTheDocument();
    expect(complete).toHaveBeenCalledWith("facebook", "st-xyz", "AQB-code");
    expect(screen.getByRole("button", { name: "Connect this one" })).toBeEnabled();
  });
});
