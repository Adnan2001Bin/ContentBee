/* Runs one job in the browser (service worker side): downloads its media from ContentBee's API with the device token,
   opens a minimised window (or a background tab) on the platform's own page, injects the driver runner, runs the
   driver step by step (each step may open the next page of the same platform), then closes what it opened. */
import { BRAND } from "@contentbee/shared/brand";
import { BROWSER_PLATFORMS, isPlatformUrl, PACE, type AccountsData, type BrowserPlatform, type Job } from "@contentbee/shared/rules/browser-protocol";
import { pageGap } from "@contentbee/shared/rules/trends";
import type { StepResult } from "./drivers/common";
import { accountsStep, firstStep, MAX_ACCOUNT_STEPS, MAX_STEPS, type Step } from "./drivers/plan";
import type { ExecuteCtx, Outcome } from "./lib/queue";
import { K, type DevSettings, type KV } from "./lib/store";
import { CHUNK_BYTES, type PortIn, type PortOut } from "./runner/port";

/** Ports from driver runners, waited for per tab. background.ts wires chrome.runtime.onConnect to `portArrived`. */
const portWaiters = new Map<number, (port: chrome.runtime.Port) => void>();
export function portArrived(port: chrome.runtime.Port) {
  const tabId = port.sender?.tab?.id;
  if (port.name !== "cb-driver" || tabId === undefined) return;
  const w = portWaiters.get(tabId);
  if (w) {
    portWaiters.delete(tabId);
    w(port);
  } else port.disconnect();
}

type Media = { name: string; mime: string; bytes: Uint8Array };
type Fail = Extract<Outcome, { ok: false }>;
class StepFailed extends Error {
  constructor(readonly fail: Fail) {
    super(fail.message);
  }
}

export type ExecutorDeps = { kv: KV; apiOrigin: string };

export function createExecutor(d: ExecutorDeps) {
  return async function execute(job: Job, ctx: ExecuteCtx): Promise<Outcome> {
    const b = job.body;
    const dev = __DEV__ ? ((await d.kv.get<DevSettings>(K.dev)) ?? {}) : {};
    const pace = dev.fastPace ? { min: 20, max: 60 } : { min: PACE.actionMinMs, max: PACE.actionMaxMs };
    const scale = dev.fastPace ? 0.25 : 1;
    let submitted = false;
    const flags = { submitted: () => submitted, markSubmitted: () => ((submitted = true), ctx.submitted()) };

    if (b.kind === "ping") return { ok: true, data: { at: new Date().toISOString() } };

    let media: Media[] = [];
    if (b.kind === "publish" && b.mode === "post" && b.media.length) {
      ctx.progress("download_media");
      try {
        media = await download(d, b.media, ctx.signal);
      } catch {
        return { ok: false, code: "upload_failed", message: `The photos or video couldn't be downloaded from ${BRAND.name}. Nothing was posted.`, stage: "before_submit" };
      }
    }

    // (R1) a trend read never clicks or types, and its window never comes to the front (it never steals focus)
    // (R2) and the same for an own-insights read
    // (R4) and the same for a comment read; an approved reply types (trusted, into its reply box only)
    const reading = b.kind === "readTrends" || b.kind === "readInsights" || b.kind === "readComments";
    const tab = await openTab(dev.windowMode ?? "window", ctx, !dev.noDebugger, !dev.noTrustedClick && !reading, !reading);
    const stop = () => void tab.close();
    ctx.signal.addEventListener("abort", stop, { once: true });
    try {
      if (b.kind === "listAccounts") {
        const merged: AccountsData = { accounts: [], loggedIn: {} };
        let lastFail: Fail | null = null;
        for (const p of b.platforms) {
          try {
            // (LI1) some platforms show the accounts on more than one page (a short, fixed list of pages)
            let step = accountsStep(p);
            let r = await runStep(tab, step, b, [], { pace, scale }, flags, ctx);
            for (let i = 1; "next" in r && i < MAX_ACCOUNT_STEPS && isPlatformUrl(r.next.url, p); i++) {
              step = { platform: p, ...r.next };
              r = await runStep(tab, step, b, [], { pace, scale }, flags, ctx);
            }
            if (!("done" in r)) throw new StepFailed({ ok: false, code: "ui_changed", message: "The accounts page looked different.", stage: "before_submit" });
            const got = r.done as AccountsData;
            merged.accounts.push(...got.accounts);
            merged.loggedIn[p] = true;
          } catch (err) {
            if (!(err instanceof StepFailed)) throw err;
            merged.loggedIn[p] = false;
            if (err.fail.code !== "not_logged_in") lastFail = err.fail;
          }
        }
        if (!merged.accounts.length && lastFail) return lastFail;
        return { ok: true, data: merged };
      }

      let step: Step = firstStep(b);
      for (let i = 0; i < MAX_STEPS; i++) {
        if (!isPlatformUrl(step.url, step.platform)) return { ok: false, code: "ui_changed", message: "A driver asked to open a page outside the platform, so the browser stopped.", stage: submitted ? "after_submit" : "before_submit" };
        // (R1) a trend read: never more pages than the job allows, and a random pause (seconds to about a minute)
        // before every page after the first, like a person reading
        if (b.kind === "readTrends" || b.kind === "readInsights" || b.kind === "readComments") {
          if (i >= b.maxPages) return { ok: false, code: "internal", message: "The read asked for more pages than allowed, so the browser stopped.", stage: "before_submit" };
          if (i > 0) await pause(pageGap(Math.random(), b.pauseMs.min, b.pauseMs.max) * (dev.fastPace ? 0.25 : 1), ctx.signal);
        }
        const r = await runStep(tab, step, b, media, { pace, scale }, flags, ctx);
        if ("done" in r) return { ok: true, data: r.done };
        step = { platform: step.platform, url: r.next.url, action: r.next.action, data: r.next.data };
      }
      return { ok: false, code: "ui_changed", message: "The page needed too many steps, so the browser stopped.", stage: submitted ? "after_submit" : "before_submit" };
    } catch (err) {
      if (err instanceof StepFailed) return err.fail;
      if (ctx.signal.aborted) return { ok: false, code: "cancelled", message: "Stopped.", stage: submitted ? "after_submit" : "before_submit" };
      return { ok: false, code: "ui_changed", message: "The page couldn't be opened or read, so the browser stopped.", stage: submitted ? "after_submit" : "before_submit" };
    } finally {
      ctx.signal.removeEventListener("abort", stop);
      await tab.close();
    }
  };
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error("aborted"));
    const t = setTimeout(done, ms);
    function done() {
      signal.removeEventListener("abort", stop);
      resolve();
    }
    function stop() {
      clearTimeout(t);
      reject(new Error("aborted"));
    }
    signal.addEventListener("abort", stop, { once: true });
  });
}

async function download(d: ExecutorDeps, refs: Extract<Job["body"], { kind: "publish" }>["media"], signal: AbortSignal): Promise<Media[]> {
  const token = await d.kv.get<string>(K.token);
  const out: Media[] = [];
  for (const m of refs) {
    const res = await fetch(`${d.apiOrigin}/v1/extension/media/${encodeURIComponent(m.token)}`, { headers: { authorization: `Bearer ${token ?? ""}` }, signal, credentials: "omit", cache: "no-store" });
    if (!res.ok) throw new Error(`media ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!bytes.length) throw new Error("empty media");
    out.push({ name: m.name || (m.kind === "video" ? "video.mp4" : "photo.jpg"), mime: m.mime, bytes });
  }
  return out;
}

type OpenTab = { id: () => number; navigate: (url: string) => Promise<void>; close: () => Promise<void>; typeText: (text: string) => Promise<boolean>; pressEnter: () => Promise<boolean>; clickAt: (x: number, y: number) => Promise<boolean> };

/** A real left click at a viewport point of the job tab. */
async function clickTrusted(tabId: number, x: number, y: number): Promise<void> {
  const at = { x, y };
  await cdp(tabId, "Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
  await cdp(tabId, "Input.dispatchMouseEvent", { type: "mousePressed", ...at, button: "left", buttons: 1, clickCount: 1 });
  await new Promise((r) => setTimeout(r, 60));
  await cdp(tabId, "Input.dispatchMouseEvent", { type: "mouseReleased", ...at, button: "left", buttons: 0, clickCount: 1 });
}

/** Types text into the focused element of the job tab with trusted input: each line with Input.insertText, Enter
 *  between lines. */
/** (R4) One Enter in the focused element of the job tab (sends an approved reply from its reply box). */
async function enterTrusted(tabId: number): Promise<void> {
  const key = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
  await cdp(tabId, "Input.dispatchKeyEvent", { type: "keyDown", ...key, text: "\r", unmodifiedText: "\r" });
  await cdp(tabId, "Input.dispatchKeyEvent", { type: "keyUp", ...key });
}

async function typeTrusted(tabId: number, text: string): Promise<void> {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) {
      const key = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
      await cdp(tabId, "Input.dispatchKeyEvent", { type: "keyDown", ...key, text: "\r", unmodifiedText: "\r" });
      await cdp(tabId, "Input.dispatchKeyEvent", { type: "keyUp", ...key });
    }
    if (lines[i]) await cdp(tabId, "Input.insertText", { text: lines[i] });
    await new Promise((r) => setTimeout(r, 30));
  }
}

/* Debugger mode (owner decision 2026-12-22): the job's OWN tab only gets chrome.debugger attached, and only these
   commands are sent, so the page draws and acts as focused while its window is behind other windows: focus
   emulation, an "active" page lifecycle and a "user is active" idle override. Never Network.*, Storage.*, cookies or
   Runtime.evaluate. Detached when the job ends (also on errors and aborts). Chrome shows "ContentBee started
   debugging this browser" while it is attached. */
const CDP_VERSION = "1.3";
// Input.* (owner, round 7, 2026-12-22): only to type the approved caption into the job tab's focused caption box.
// Input.dispatchMouseEvent (round 9): a real click on the job tab's caption box and post button only (the driver checks
// the point is on that element).
const ALLOWED_CDP = ["Emulation.setFocusEmulationEnabled", "Emulation.setIdleOverride", "Page.setWebLifecycleState", "Input.insertText", "Input.dispatchKeyEvent", "Input.dispatchMouseEvent"] as const;
/** The longest text the driver may have typed (a caption; the platforms' own limits are lower). */
const MAX_TYPE = 5_000;
function cdp(tabId: number, method: (typeof ALLOWED_CDP)[number], params: Record<string, unknown>) {
  if (!(ALLOWED_CDP as readonly string[]).includes(method)) return Promise.reject(new Error("not an allowed command"));
  return chrome.debugger.sendCommand({ tabId }, method, params);
}

/** Attaches to the job tab and makes it act focused; false when it can't (another debugger, e.g. DevTools, is on it). */
async function keepActive(tabId: number): Promise<boolean> {
  try {
    await chrome.debugger.attach({ tabId }, CDP_VERSION);
  } catch {
    return false;
  }
  try {
    await cdp(tabId, "Emulation.setFocusEmulationEnabled", { enabled: true });
  } catch {
    await chrome.debugger.detach({ tabId }).catch(() => {});
    return false;
  }
  await cdp(tabId, "Emulation.setIdleOverride", { isUserActive: true, isScreenUnlocked: true }).catch(() => {});
  await cdp(tabId, "Page.setWebLifecycleState", { state: "active" }).catch(() => {});
  return true;
}

/** A normal 1280×900 window that stays behind (debugger mode keeps it rendering), or a background tab (tests). Without
 *  debugger mode the window is brought to the front instead, and the job's log line says so. */
async function openTab(mode: "window" | "tab", ctx: Pick<ExecuteCtx, "note" | "progress">, useDebugger = true, mouse = true, mayFocus = true): Promise<OpenTab> {
  let tabId = -1;
  let windowId: number | null = null;
  if (mode === "window") {
    try {
      // Live 2026-12-21: a minimized window has no layout, and an unfocused window covered by the browser's main window
      // counts as hidden (Chrome's occlusion tracking), so Instagram's menu never drew. Debugger mode fixes that.
      const w = await chrome.windows.create({ url: "about:blank", focused: false, state: "normal", width: 1280, height: 900, type: "normal" });
      windowId = w?.id ?? null;
      tabId = w?.tabs?.[0]?.id ?? -1;
    } catch {
      tabId = -1;
    }
    if (tabId < 0) mode = "tab";
  }
  // (R4 fix 1) a background tab without debugger mode may never finish loading (Chrome throttles hidden tabs; seen as
  // "The page didn't open" in the driver tests under load): then the tab is opened in front, like the window is
  if (mode === "tab") tabId = (await chrome.tabs.create({ url: "about:blank", active: !useDebugger && mayFocus })).id!;
  let attached = useDebugger ? await keepActive(tabId) : false;
  if (!attached) {
    ctx.note?.(mayFocus ? "debugger mode unavailable: window brought to the front" : "debugger mode unavailable: window kept behind");
    ctx.progress("debugger_unavailable");
    if (windowId !== null && mayFocus) await chrome.windows.update(windowId, { focused: true }).catch(() => {});
  }
  // The person may cancel the "started debugging" bar: bring the window forward so the job can still finish.
  const onDetach = (source: chrome.debugger.Debuggee) => {
    if (source.tabId !== tabId) return;
    attached = false;
    if (windowId !== null && mayFocus) void chrome.windows.update(windowId, { focused: true }).catch(() => {});
  };
  chrome.debugger.onDetach.addListener(onDetach);
  let closed = false;
  return {
    id: () => tabId,
    navigate: async (url) => {
      await navigate(tabId, url);
      // A new document starts its own lifecycle: ask for "active" again.
      if (attached) await cdp(tabId, "Page.setWebLifecycleState", { state: "active" }).catch(() => {});
    },
    clickAt: async (x, y) => {
      if (!mouse || !attached || closed || !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > 10_000 || y > 10_000) return false;
      try {
        await clickTrusted(tabId, x, y);
        return true;
      } catch {
        return false;
      }
    },
    typeText: async (text) => {
      if (!mayFocus || !attached || closed || text.length > MAX_TYPE) return false;
      try {
        await typeTrusted(tabId, text);
        return true;
      } catch {
        return false;
      }
    },
    pressEnter: async () => {
      if (!mayFocus || !attached || closed) return false;
      try {
        await enterTrusted(tabId);
        return true;
      } catch {
        return false;
      }
    },
    close: async () => {
      if (closed) return;
      closed = true;
      chrome.debugger.onDetach.removeListener(onDetach);
      if (attached) await chrome.debugger.detach({ tabId }).catch(() => {});
      if (windowId !== null) await chrome.windows.remove(windowId).catch(() => {});
      else await chrome.tabs.remove(tabId).catch(() => {});
    },
  };
}

function navigate(tabId: number, url: string, timeoutMs = 60_000): Promise<void> {
  return new Promise((resolve, reject) => {
    let started = false;
    // A fresh tab's first load sometimes never gets its answer (seen in the driver tests: the request is sent, no
    // response, no "complete"). Ask once more after 30 s; nothing has run on the page yet, so this repeats no action.
    const again = setTimeout(() => {
      chrome.tabs.update(tabId, { url }).catch(() => {});
    }, Math.min(30_000, timeoutMs / 2));
    const timer = setTimeout(() => done(new Error("page load timeout")), timeoutMs);
    const listener = (id: number, info: chrome.tabs.OnUpdatedInfo) => {
      if (id !== tabId) return;
      if (info.status === "loading" || info.url) started = true;
      if (info.status === "complete" && started) done();
    };
    const gone = (id: number) => id === tabId && done(new Error("tab closed"));
    // (R4 fix 1) a missed "complete" event (a busy browser) must not fail the job: look at the tab now and then
    let target = "";
    try {
      target = new URL(url).origin;
    } catch {
      target = "";
    }
    const poll = setInterval(() => {
      chrome.tabs
        .get(tabId)
        .then((t) => {
          if (started && t.status === "complete" && !!target && (t.url ?? "").startsWith(target)) done();
        })
        .catch(() => {});
    }, 2_000);
    function done(err?: Error) {
      clearTimeout(timer);
      clearTimeout(again);
      clearInterval(poll);
      chrome.tabs.onUpdated.removeListener(listener);
      chrome.tabs.onRemoved.removeListener(gone);
      if (err) reject(err);
      else resolve();
    }
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.onRemoved.addListener(gone);
    chrome.tabs.update(tabId, { url }).catch((e: Error) => done(e));
  });
}

async function runStep(tab: OpenTab, step: Step, body: Job["body"], media: Media[], opts: { pace: { min: number; max: number }; scale: number }, flags: { submitted(): boolean; markSubmitted(): void }, ctx: ExecuteCtx): Promise<StepResult> {
  const fail = (code: Fail["code"], message: string) => new StepFailed({ ok: false, code, message, stage: flags.submitted() ? "after_submit" : "before_submit" });
  if (!(BROWSER_PLATFORMS as readonly string[]).includes(step.platform)) throw fail("internal", "Unknown platform.");
  try {
    await tab.navigate(step.url);
  } catch {
    throw fail("ui_changed", "The page didn't open, so the browser stopped.");
  }
  ctx.progress(`open_${step.action}`);
  const tabId = tab.id();
  // The page-world file-picker hook (inert until a driver arms it; see runner/hook.ts). A page that refuses it only
  // loses the hook: a driver that needs it stops before clicking anything.
  await chrome.scripting.executeScript({ target: { tabId }, world: "MAIN", files: ["hook.js"] }).catch(() => {});
  const port = await new Promise<chrome.runtime.Port>((resolve, reject) => {
    const timer = setTimeout(() => {
      portWaiters.delete(tabId);
      reject(fail("ui_changed", "The page didn't let the extension in, so it stopped."));
    }, 20_000);
    portWaiters.set(tabId, (p) => {
      clearTimeout(timer);
      resolve(p);
    });
    chrome.scripting.executeScript({ target: { tabId }, files: ["driver.js"] }).catch(() => {
      clearTimeout(timer);
      portWaiters.delete(tabId);
      reject(fail("ui_changed", "The page didn't let the extension in, so it stopped."));
    });
  });

  const chunksOf = (m: Media) => Math.max(1, Math.ceil(m.bytes.length / CHUNK_BYTES));
  return new Promise<StepResult>((resolve, reject) => {
    let settled = false;
    let onLeave: { url: string; action: string; data?: unknown } | null = null;
    const end = (fn: () => void) => {
      if (settled) return;
      settled = true;
      port.disconnect();
      fn();
    };
    // The page went away: the driver's "if this page goes away" step when it gave one (e.g. the site moved on after
    // Publish), else a stop.
    port.onDisconnect.addListener(() => end(() => (onLeave ? resolve({ next: onLeave }) : reject(fail("ui_changed", "The page changed while the extension worked, so it stopped.")))));
    ctx.signal.addEventListener("abort", () => end(() => reject(fail("cancelled", "Stopped."))), { once: true });
    port.onMessage.addListener((m: PortOut) => {
      if (m.t === "ready") {
        const run: PortIn = { t: "run", platform: step.platform, action: step.action, body, data: step.data, pace: opts.pace, scale: opts.scale, submitted: flags.submitted(), media: media.map((x) => ({ name: x.name, mime: x.mime, chunks: chunksOf(x) })) };
        port.postMessage(run);
      } else if (m.t === "progress") ctx.progress(m.step);
      else if (m.t === "submitted") flags.markSubmitted();
      else if (m.t === "leave") onLeave = m.next;
      else if (m.t === "chunk") {
        const file = media[m.m];
        if (!file || m.c < 0 || m.c >= chunksOf(file)) return;
        const msg: PortIn = { t: "chunk", m: m.m, c: m.c, b64: toBase64(file.bytes.subarray(m.c * CHUNK_BYTES, (m.c + 1) * CHUNK_BYTES)) };
        port.postMessage(msg);
      } else if (m.t === "click") {
        const id = m.id;
        void tab.clickAt(Number(m.x), Number(m.y)).then((ok) => !settled && port.postMessage({ t: "clicked", id, ok } satisfies PortIn));
      } else if (m.t === "type") {
        const id = m.id;
        void tab.typeText(String(m.text)).then((ok) => !settled && port.postMessage({ t: "typed", id, ok } satisfies PortIn));
      } else if (m.t === "enter") {
        const id = m.id;
        void tab.pressEnter().then((ok) => !settled && port.postMessage({ t: "typed", id, ok } satisfies PortIn));
      } else if (m.t === "step") end(() => resolve(m.result));
      else if (m.t === "fail") end(() => reject(new StepFailed({ ok: false, code: m.code, message: m.message, stage: m.stage === "after_submit" || flags.submitted() ? "after_submit" : "before_submit" })));
    });
  });
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export type { BrowserPlatform };
