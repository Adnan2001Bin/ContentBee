/* The service worker: pairing, the WebSocket to ContentBee (hello → welcome, heartbeat, reconnect with backoff,
   token rotation, update/revoke), the job queue, and the popup's buttons. Chrome ≥ 116 keeps a service worker alive
   while WebSocket messages flow within 30 s, so the heartbeat (20 s) keeps it running while paired; an alarm every
   minute reconnects after Chrome stopped it anyway. */
import { BRAND } from "@contentbee/shared/brand";
import {
  CLOSE,
  HEARTBEAT_MS,
  PairOutput,
  parseServer,
  PROTOCOL_VERSION,
  type ClientMsg,
  type ServerMsg,
} from "@contentbee/shared/rules/browser-protocol";
import { backoffMs } from "./lib/backoff";
import { JobQueue } from "./lib/queue";
import { chromeKV, K, type DevSettings, type Status } from "./lib/store";
import { createExecutor, portArrived } from "./tabs";

const kv = chromeKV;
let ws: WebSocket | null = null;
let heartbeat: ReturnType<typeof setInterval> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let attempt = 0;
let welcomed = false;
/** Results waiting for the socket (sent after the next welcome). */
const outbox: ClientMsg[] = [];

const setStatus = (s: Status) => kv.set(K.status, s);

function send(msg: ClientMsg) {
  if (ws && ws.readyState === WebSocket.OPEN && (welcomed || msg.t === "hello")) ws.send(JSON.stringify(msg));
  else if (msg.t === "result" || msg.t === "error") outbox.push(msg);
}

const queue = new JobQueue({
  kv,
  execute: createExecutor({ kv, apiOrigin: __API_ORIGIN__ }),
  send,
  betweenJobsMs: async () => (__DEV__ ? ((await kv.get<DevSettings>(K.dev))?.betweenJobsMs ?? undefined) : undefined) ?? 20_000,
});

async function browserName(): Promise<"chrome" | "brave" | "edge" | "other"> {
  try {
    const nav = navigator as Navigator & { brave?: { isBrave?: () => Promise<boolean> }; userAgentData?: { brands?: { brand: string }[] } };
    if (nav.brave?.isBrave && (await nav.brave.isBrave())) return "brave";
    const brands = nav.userAgentData?.brands?.map((b) => b.brand) ?? [];
    if (brands.includes("Microsoft Edge")) return "edge";
    if (brands.includes("Google Chrome") || brands.includes("Chromium")) return "chrome";
  } catch {
    /* fall through */
  }
  return /Chrome\//.test(navigator.userAgent) ? "chrome" : "other";
}

/* One connect at a time: at browser start the top-level call, onStartup and the alarm all ask at once, and two sockets
   from one browser made the server swap them back and forth. */
let connecting: Promise<void> | null = null;
function connect(): Promise<void> {
  connecting ??= openSocket().finally(() => (connecting = null));
  return connecting;
}

async function openSocket() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  const token = await kv.get<string>(K.token);
  const status = await kv.get<Status>(K.status);
  if (!token) return setStatus(status === "revoked" ? "revoked" : "unpaired");
  if (status === "update") return; // stays stopped until the extension is updated (a new version starts fresh)
  await setStatus("connecting");
  welcomed = false;
  const sock = new WebSocket(`${__WS_ORIGIN__}/v1/extension/socket`);
  ws = sock;
  sock.onopen = async () => {
    const hello: ClientMsg = { t: "hello", v: PROTOCOL_VERSION, token, ext: { version: __VERSION__, browser: await browserName() } };
    // Only the current socket says hello, on itself; a socket that is no longer current is closed.
    if (ws === sock && sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify(hello));
    else sock.close();
  };
  sock.onmessage = (ev) => void onServer(typeof ev.data === "string" ? parseServer(ev.data) : null);
  sock.onclose = (ev) => void onClose(sock, ev.code);
  sock.onerror = () => {
    /* onclose follows */
  };
}

async function onClose(sock: WebSocket, code: number) {
  if (ws !== sock) return;
  ws = null;
  welcomed = false;
  if (heartbeat) clearInterval(heartbeat);
  heartbeat = null;
  if (code === CLOSE.auth) {
    await kv.remove(K.token);
    await setStatus("revoked");
    return;
  }
  if (code === CLOSE.update) {
    await setStatus("update");
    return;
  }
  if (!(await kv.get<string>(K.token))) return setStatus("unpaired");
  if ((await kv.get<Status>(K.status)) === "update") return;
  await setStatus("offline");
  const wait = backoffMs(attempt++);
  retryTimer = setTimeout(() => void connect(), wait);
}

async function onServer(msg: ServerMsg | null) {
  if (!msg) return; // anything that isn't a valid protocol message is ignored
  switch (msg.t) {
    case "welcome": {
      welcomed = true;
      attempt = 0;
      await kv.set(K.deviceId, msg.deviceId);
      await kv.set(K.workspaces, msg.workspaces);
      await kv.set(K.dailyCap, msg.dailyCap);
      await kv.set(K.serverPaused, msg.paused);
      await kv.remove(K.updateMin);
      await setStatus("online");
      if (heartbeat) clearInterval(heartbeat);
      heartbeat = setInterval(() => send({ t: "ping" }), Math.min(HEARTBEAT_MS, msg.heartbeatMs));
      for (const m of outbox.splice(0)) send(m);
      return;
    }
    case "update_required":
      await kv.set(K.updateMin, msg.min);
      await setStatus("update");
      ws?.close();
      return;
    case "rotate":
      await kv.set(K.token, msg.token);
      send({ t: "rotated" });
      return;
    case "revoked":
      await kv.remove(K.token);
      await setStatus("revoked");
      ws?.close();
      return;
    case "job":
      queue.push(msg.job);
      return;
    case "cancel":
      queue.cancel(msg.jobId);
      return;
    case "pong":
      return;
  }
}

type PopupMsg = { t: "pair"; code: string; deviceName: string } | { t: "setPaused"; paused: boolean } | { t: "disconnect" } | { t: "reconnect" };

async function pair(code: string, deviceName: string): Promise<{ ok: true; workspace: string } | { ok: false; message: string }> {
  const token = await kv.get<string>(K.token);
  let res: Response;
  try {
    res = await fetch(`${__API_ORIGIN__}/v1/extension/pair`, {
      method: "POST",
      credentials: "omit",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ code: code.trim(), deviceName: deviceName.trim().slice(0, 60) || "My browser", browser: await browserName(), extVersion: __VERSION__, v: PROTOCOL_VERSION }),
    });
  } catch {
    return { ok: false, message: chrome.i18n.getMessage("errNoServer") || `${BRAND.name} couldn't be reached. Check your internet and try again.` };
  }
  const body = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    const m = (body as { error?: { message?: string } } | null)?.error?.message;
    return { ok: false, message: typeof m === "string" && m ? m.slice(0, 200) : chrome.i18n.getMessage("errPair") };
  }
  const out = PairOutput.safeParse(body);
  if (!out.success) return { ok: false, message: chrome.i18n.getMessage("errPair") };
  if (out.data.token) await kv.set(K.token, out.data.token);
  await kv.set(K.deviceId, out.data.deviceId);
  await kv.remove(K.updateMin);
  await setStatus("connecting");
  ws?.close();
  ws = null;
  attempt = 0;
  void connect();
  return { ok: true, workspace: out.data.workspace.name };
}

chrome.runtime.onMessage.addListener((raw: PopupMsg, sender, reply) => {
  // only our own popup page (content scripts on the platforms can never send these)
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL("popup.html"))) return false;
  void (async () => {
    if (raw.t === "pair") reply(await pair(raw.code, raw.deviceName));
    else if (raw.t === "setPaused") {
      await kv.set(K.paused, !!raw.paused);
      reply({ ok: true });
    } else if (raw.t === "disconnect") {
      await kv.remove(K.token);
      for (const k of [K.workspaces, K.accounts, K.deviceId, K.updateMin]) await kv.remove(k);
      await setStatus("unpaired");
      ws?.close();
      ws = null;
      reply({ ok: true });
    } else if (raw.t === "reconnect") {
      attempt = 0;
      await connect();
      reply({ ok: true });
    }
  })();
  return true;
});

chrome.runtime.onConnect.addListener(portArrived);
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "cb-keepalive") void connect();
});
chrome.runtime.onStartup.addListener(() => void connect());
chrome.runtime.onInstalled.addListener(async (d) => {
  // A new version may meet the server's minimum: try again.
  if (d.reason === "update" && (await kv.get<Status>(K.status)) === "update") await setStatus("offline");
  void connect();
});
void chrome.alarms.create("cb-keepalive", { periodInMinutes: 1 });
void connect();
