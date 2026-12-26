/* (LI1) "How ContentBee posts" with a browser that was paired for one platform only: the card lists only what the
   accepted notices cover, and asks for the general notice before anything about the other platforms. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import type { BrowserStatus } from "@contentbee/shared/contract";
import { registry } from "@contentbee/shared/platforms/registry";
import { browserOnly, needsNotice, riskPlatformNames } from "@contentbee/shared/rules/browser-route";
import { browserTexts, fill } from "@contentbee/shared/rules/browser-texts";
import { BrowserRouteSection } from "../browser-route";

const own = registry.enabled().find((m) => browserOnly(m) && needsNotice(m.id))!;
const others = registry.enabled().filter((m) => m.routes?.includes("browser") && !needsNotice(m.id));
const t = browserTexts();
const user = userEvent.setup();

const device = { id: "d1", name: "Chrome on the shop computer", browser: "chrome", extVersion: "9.9.9", online: true, outdated: false, lastSeenAt: "2026-04-06T09:00", pairedAt: "2026-04-01T09:00", loggedIn: {}, accountsAt: null };
const linked = { platform: own.id, id: "100", name: "Shop Page", handle: "shop-page", avatarUrl: null, deviceIds: ["d1"], linked: true, accountType: "page" as const };

async function show(patch: Partial<BrowserStatus>) {
  const base = await api.browser.status();
  const now: BrowserStatus = { ...base, devices: [device], notices: { [own.id]: "2026-04-01T09:00" }, candidates: [linked], health: base.health.map((h) => (h.platform === own.id ? { ...h, accountId: "acc1", state: "ok" as const } : { ...h, accountId: null, state: "noAccount" as const })), ...patch };
  vi.spyOn(api.browser, "status").mockImplementation(async () => structuredClone(now));
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><BrowserRouteSection /></QueryClientProvider>);
  return screen.findByRole("region", { name: t.routeTitle });
}

describe("How TrendBerry posts", () => {
  it("only the owner chooses, and nobody can click before the role is known (a click would be lost)", async () => {
    const me = await api.session.me();
    let answer!: (m: typeof me) => void;
    vi.spyOn(api.session, "me").mockImplementation(() => new Promise((ok) => { answer = ok; }));
    const card = await show({ route: "api", ackAt: null });
    const choice = () => within(card).getByRole("radio", { name: t.routeBrowser });
    expect(choice()).toBeDisabled();
    answer({ ...me, role: "owner" });
    await waitFor(() => expect(choice()).toBeEnabled());
    await user.click(choice());
    expect(await screen.findByRole("dialog", { name: t.riskTitle })).toBeInTheDocument();
  });

  it("lists only the platform whose notice was accepted, and says its posts always go out from the browser", async () => {
    const code = vi.spyOn(api.browser, "pairCode").mockResolvedValue({ code: "TB-AAAA-BBBB", expiresAt: "2026-04-06T09:10" });
    const card = await show({ route: "api", ackAt: null });
    expect(await within(card).findByRole("group", { name: own.name })).toHaveTextContent("Shop Page");
    for (const m of others) expect(within(card).queryByRole("group", { name: m.name })).not.toBeInTheDocument();
    expect(card).toHaveTextContent(fill(t.alwaysBrowser, { platforms: own.name }));
    // nothing is asked while the others use their official connection; another browser can be paired for this one
    expect(within(card).queryByRole("button", { name: t.riskOpen })).not.toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: t.newCode }));
    expect(code).toHaveBeenCalledTimes(1);
    expect(await within(card).findByTestId("pair-code")).toHaveTextContent("TB-AAAA-BBBB");
  });

  it("on the browser route the general notice comes first: it is offered, and a code asks for it too", async () => {
    const code = vi.spyOn(api.browser, "pairCode").mockResolvedValue({ code: "TB-AAAA-BBBB", expiresAt: "2026-04-06T09:10" });
    const card = await show({ route: "browser", defaultRoute: "browser", ackAt: null });
    expect(await within(card).findByText(fill(t.riskFirst, { platforms: riskPlatformNames() }))).toBeInTheDocument();
    for (const m of others) expect(within(card).queryByRole("group", { name: m.name })).not.toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: t.newCode }));
    const risk = await screen.findByRole("dialog", { name: t.riskTitle });
    expect(code).not.toHaveBeenCalled();
    await user.click(within(risk).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await user.click(within(card).getByRole("button", { name: t.riskOpen }));
    const again = await screen.findByRole("dialog", { name: t.riskTitle });
    const accept = vi.spyOn(api.browser, "setRoute").mockImplementation(async () => (await api.browser.status()));
    await user.click(within(again).getByRole("checkbox"));
    await user.click(within(again).getByRole("button", { name: t.riskConfirm }));
    expect(accept).toHaveBeenCalledWith({ route: "browser", understood: true });
  });

  it("with the general notice accepted the others show too; a pause is said also when only this one goes through the browser", async () => {
    const card = await show({ route: "browser", ackAt: "2026-04-01T09:00" });
    for (const m of [own, ...others]) expect(await within(card).findByRole("group", { name: m.name })).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: t.riskOpen })).not.toBeInTheDocument();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
    const paused = await show({ route: "api", ackAt: null, paused: true });
    expect(await within(paused).findByText(t.pausedNote)).toBeInTheDocument();
  });
});
