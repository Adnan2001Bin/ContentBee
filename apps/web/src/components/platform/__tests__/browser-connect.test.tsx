/* (LI1) Connecting a platform that has no official login: the platform's own notice comes first and can be refused,
   then only the steps that are still missing (pair, open the browser, update the extension, look, pick), and a look
   that finds nothing says why. LinkedIn is the first such platform; the test reads names and labels from the registry. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { getDb } from "@/mocks/state";
import type { BrowserStatus } from "@contentbee/shared/contract";
import { registry } from "@contentbee/shared/platforms/registry";
import { PLATFORM_MIN_VERSION, type BrowserPlatform } from "@contentbee/shared/rules/browser-protocol";
import { accountLabelFor, browserOnly } from "@contentbee/shared/rules/browser-route";
import { browserTexts, fill } from "@contentbee/shared/rules/browser-texts";
import { useConnectFlow } from "../connect-flow";

const m = registry.enabled().find(browserOnly)!;
const t = browserTexts();
const say = (s: string) => fill(s, { platform: m.name, min: PLATFORM_MIN_VERSION[m.id as BrowserPlatform]! });
const NOTICE = say(t.notice.title);
const CONNECT = say(t.connect.title);
const user = userEvent.setup();

function Flow({ onSaved }: { onSaved?: (a: unknown) => void }) {
  const flow = useConnectFlow({ onSaved });
  return (<><button onClick={() => flow.open(m.id)}>Open it</button>{flow.dialog}</>);
}
const show = async (onSaved?: (a: unknown) => void) => {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Flow onSaved={onSaved} /></QueryClientProvider>);
  await user.click(screen.getByRole("button", { name: "Open it" }));
};
const dialog = (name: string) => screen.findByRole("dialog", { name });

const device = { id: "d1", name: "Chrome on the shop computer", browser: "chrome", extVersion: PLATFORM_MIN_VERSION[m.id as BrowserPlatform]!, online: true, outdated: false, lastSeenAt: "2026-04-06T09:00", pairedAt: "2026-04-01T09:00", loggedIn: {}, accountsAt: null };
const page = { platform: m.id, id: "100", name: "Shop Page", handle: "shop-page", avatarUrl: null, deviceIds: ["d1"], linked: false, accountType: "page" as const };
const look = (id: string, state: string, errorCode: string | null = null) => ({ id, kind: "listAccounts", platform: m.id, state, errorCode, at: "2026-04-06T09:00" }) as BrowserStatus["jobs"][number];

/** The status the page reads: a base with the notice accepted before this dialog, changed by the test. */
let now: BrowserStatus;
const answers = (patch: Partial<BrowserStatus>) => { now = { ...now, ...patch }; };
async function stub(patch: Partial<BrowserStatus> = {}) {
  now = { ...(await api.browser.status()), ...patch };
  vi.spyOn(api.browser, "status").mockImplementation(async () => structuredClone(now));
  vi.spyOn(api.browser, "acceptNotice").mockImplementation(async () => { answers({ notices: { [m.id]: "2026-04-06T09:00" } }); return structuredClone(now); });
}
const accept = async () => {
  const d = await dialog(NOTICE);
  await user.click(within(d).getByRole("checkbox", { name: say(t.notice.checkbox) }));
  await user.click(within(d).getByRole("button", { name: t.notice.confirm }));
};

describe("connecting a platform through the person's own browser", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("says the risk plainly first: Continue needs the tick, and Not now changes nothing", async () => {
    const saved = vi.fn();
    await show(saved);
    const d = await dialog(NOTICE);
    for (const p of t.notice.body) expect(within(d).getByText(say(p))).toBeInTheDocument();
    expect(within(d).getByRole("link", { name: new RegExp(say(t.notice.rules)) })).toHaveAttribute("href", m.browser!.rulesUrl);
    expect(within(d).getByRole("button", { name: t.notice.confirm })).toBeDisabled();
    await user.click(within(d).getByRole("button", { name: t.notice.decline }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const s = await api.browser.status();
    expect(s.notices).toEqual({});
    expect(s.jobs).toEqual([]);
    expect(saved).not.toHaveBeenCalled();
    expect(getDb().accounts.some((a) => a.platform === m.id)).toBe(false);
  });

  it("goes from nothing to a connected account: notice, pairing code, look, pick, done", async () => {
    const saved = vi.fn();
    await show(saved);
    await accept();
    const d = await dialog(CONNECT);
    await within(d).findByText(t.connect.pairTitle);
    await user.click(within(d).getByRole("button", { name: t.newCode }));
    expect(await within(d).findByTestId("connect-pair-code")).toHaveTextContent(/^TB-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    // the demo's fake extension pairs, and the dialog goes on by itself
    await within(d).findByText(say(t.connect.lookTitle), {}, { timeout: 10_000 });
    await user.click(within(d).getByRole("button", { name: t.connect.look }));
    const list = await within(d).findByRole("list", { name: t.connect.pickTitle }, { timeout: 10_000 });
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((x) => m.accountTypes.find((type) => x.textContent!.includes(accountLabelFor(m, type))))).toEqual(m.accountTypes);
    await user.click(within(rows[0]).getByRole("button", { name: new RegExp(`^${t.connect.pick}: `) }));
    expect(await screen.findByText(/is connected$/)).toBeInTheDocument();
    expect(saved).toHaveBeenCalledTimes(1);
    expect(saved.mock.calls[0][0]).toMatchObject({ platform: m.id, accountType: m.accountTypes[0], note: accountLabelFor(m, m.accountTypes[0] as "page") });
    const acc = getDb().accounts.find((a) => a.platform === m.id)!;
    expect(acc).toMatchObject({ link: "browser", accountType: accountLabelFor(m, "page") });
    await user.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  }, 30_000);

  it("asks only for what is missing: open the browser, update the extension, then look", async () => {
    await stub({ devices: [{ ...device, online: false }] });
    await show();
    await accept();
    const d = await dialog(CONNECT);
    await within(d).findByText(t.connect.offlineTitle);
    expect(within(d).getByRole("list", { name: t.devicesTitle })).toHaveTextContent(`${device.name}${t.offline}`);
    answers({ devices: [{ ...device, extVersion: "1.0.24" }] });
    await within(d).findByText(t.connect.updateTitle, {}, { timeout: 5_000 });
    expect(within(d).getByText(say(t.connect.updateBody))).toBeInTheDocument();
    answers({ devices: [device] });
    await within(d).findByText(say(t.connect.lookTitle), {}, { timeout: 5_000 });
    // a second browser can be paired from the "update" and "open it" steps, and Back returns
    answers({ devices: [{ ...device, online: false }] });
    await user.click(await within(d).findByRole("button", { name: t.connect.anotherBrowser }, { timeout: 5_000 }));
    await within(d).findByText(t.connect.pairTitle);
    await user.click(within(d).getByRole("button", { name: "Back" }));
    await within(d).findByText(t.connect.offlineTitle);
  }, 20_000);

  it.each([
    ["the browser is logged out", { errorCode: null, state: "done", loggedIn: { [m.id]: false } }, t.connect.failed.loggedOut],
    ["it found no account", { errorCode: null, state: "done", loggedIn: { [m.id]: true } }, t.connect.failed.nothing],
    ["the platform asked for a check", { errorCode: "blocked_by_platform", state: "failed", loggedIn: {} }, t.connect.failed.blocked_by_platform],
    ["the browser never answered", { errorCode: null, state: "expired", loggedIn: {} }, t.connect.failed.other],
  ])("a look that ends without an account says why: %s", async (_name, r, text) => {
    await stub({ devices: [device], jobs: [look("old", "failed", "ui_changed")] });
    vi.spyOn(api.browser, "scan").mockImplementation(async () => {
      answers({ jobs: [look("new", r.state, r.errorCode), ...now.jobs], devices: [{ ...device, loggedIn: r.loggedIn as Record<string, boolean> }] });
      return { started: 1 };
    });
    await show();
    await accept();
    const d = await dialog(CONNECT);
    const go = await within(d).findByRole("button", { name: t.connect.look });
    // what an earlier look said is not this one's answer
    expect(within(d).queryByRole("alert")).not.toBeInTheDocument();
    await user.click(go);
    expect(await within(d).findByText(say(text), {}, { timeout: 5_000 })).toBeInTheDocument();
    expect(within(d).getByRole("button", { name: t.connect.lookAgain })).toBeEnabled();
  }, 15_000);

  it("changing the account of a connected platform goes straight to the list; the notice was read when it was connected", async () => {
    const other = { ...page, id: "in:maya", name: "Maya Example", handle: "maya", accountType: "profile" as const };
    await stub({ devices: [device], candidates: [{ ...page, linked: true }, other], notices: { [m.id]: "2026-04-01T09:00" } });
    const link = vi.spyOn(api.browser, "link").mockResolvedValue({ id: "acc9", platform: m.id, name: other.name, handle: other.handle, accountType: accountLabelFor(m, "profile"), followers: 0, back: ["Launch day", "Tip of the week"] } as never);
    await show();
    const d = await dialog(CONNECT);
    const rows = within(await within(d).findByRole("list", { name: t.connect.pickTitle })).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent(t.linked);
    expect(within(rows[0]).queryByRole("button")).not.toBeInTheDocument();
    await user.click(within(rows[1]).getByRole("button", { name: `${t.connect.pick}: ${other.name}` }));
    expect(link).toHaveBeenCalledWith({ platform: m.id, externalId: other.id });
    expect(await screen.findByText(`${other.name} is connected`)).toBeInTheDocument();
    // posts that waited for this account say so
    expect(screen.getByText(/“Launch day” and 1 more are back on schedule\.$/)).toBeInTheDocument();
  });
});
