/* The popup: paired status and version, pairing with a code, the workspaces and accounts it serves, the last jobs
   (kind, platform, time, result; never captions), Pause/Resume, Disconnect. Every string comes from _locales. */
import { chromeKV, K, type LogEntry, type Status } from "./lib/store";

const t = (key: string, sub?: string) => chrome.i18n.getMessage(key, sub ? [sub] : undefined) || key;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const kv = chromeKV;

for (const el of document.querySelectorAll<HTMLElement>("[data-i18n]")) el.textContent = t(el.dataset.i18n!);
$("version").textContent = t("version", __VERSION__);

function defaultDeviceName(): string {
  const ua = navigator.userAgent;
  const os = /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "Mac" : /CrOS/.test(ua) ? "ChromeOS" : /Linux/.test(ua) ? "Linux" : "computer";
  const brave = (navigator as Navigator & { brave?: unknown }).brave ? "Brave" : "Chrome";
  return `${brave} on ${os}`;
}
$<HTMLInputElement>("deviceName").value = defaultDeviceName();

const STATUS_TEXT: Record<Status, string> = { unpaired: "statusUnpaired", connecting: "statusConnecting", online: "statusOnline", offline: "statusOffline", update: "statusUpdate", revoked: "statusRevoked" };
const JOB_TEXT: Record<string, string> = { publish: "jobPublish", readMetrics: "jobReadMetrics", listAccounts: "jobListAccounts", ping: "jobPing", readTrends: "jobReadPages", readInsights: "jobReadPages", readComments: "jobReadComments", postReply: "jobPostReply" };
/** A platform's own name (the server's ids are lower case). */
const platformText = (id: string) => chrome.i18n.getMessage(`platform_${id}`) || id;
let forcePair = false;

function list(el: HTMLElement, items: string[], empty: string) {
  el.replaceChildren(...(items.length ? items : [empty]).map((s) => Object.assign(document.createElement("li"), { textContent: s })));
}

async function render() {
  const status = (await kv.get<Status>(K.status)) ?? "unpaired";
  const token = await kv.get<string>(K.token);
  const statusEl = $("status");
  statusEl.textContent = t(STATUS_TEXT[status]);
  statusEl.className = status === "online" ? "ok" : status === "update" || status === "revoked" ? "err" : "";
  const min = await kv.get<string>(K.updateMin);
  $("update").hidden = status !== "update";
  $("update").textContent = min ? t("statusUpdateMin", min) : t("statusUpdate");

  const paired = !!token && status !== "revoked";
  $("pairBox").hidden = paired && !forcePair;
  $("pairedBox").hidden = !paired;
  if (!paired) return;

  const ws = (await kv.get<{ id: string; name: string; paused: boolean }[]>(K.workspaces)) ?? [];
  list($("workspaces"), ws.map((w) => w.name), "—");
  const accounts = (await kv.get<{ accounts: { platform: string; name: string; handle: string }[] }>(K.accounts))?.accounts ?? [];
  list($("accounts"), accounts.map((a) => `${a.name}${a.handle && a.handle !== a.name ? ` (@${a.handle})` : ""} · ${platformText(a.platform)}`), t("noAccounts"));
  const log = (await kv.get<LogEntry[]>(K.log)) ?? [];
  list(
    $("jobs"),
    log.map((j) => `${new Date(j.at).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })} · ${t(JOB_TEXT[j.kind] ?? j.kind)}${j.platform ? ` · ${platformText(j.platform)}` : ""} · ${j.ok ? t("jobOk") : j.code === "window_hidden" ? t("jobWindowHidden") : j.code}${j.note ? ` · ${j.note}` : ""}`),
    t("noJobs"),
  );
  const paused = !!(await kv.get<boolean>(K.paused));
  const serverPaused = !!(await kv.get<boolean>(K.serverPaused));
  $("pauseButton").textContent = t(paused ? "resume" : "pause");
  $("pausedNote").hidden = !paused && !serverPaused;
  $("pausedNote").textContent = t(paused ? "pausedNote" : "serverPausedNote");
}

$("pairForm").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const msg = $("pairMsg");
  const btn = $<HTMLButtonElement>("pairButton");
  btn.disabled = true;
  msg.textContent = t("pairing");
  msg.className = "";
  const r = (await chrome.runtime.sendMessage({ t: "pair", code: $<HTMLInputElement>("code").value, deviceName: $<HTMLInputElement>("deviceName").value })) as { ok: boolean; workspace?: string; message?: string };
  btn.disabled = false;
  msg.textContent = r.ok ? t("paired", r.workspace) : (r.message ?? t("errPair"));
  msg.className = r.ok ? "ok" : "err";
  if (r.ok) {
    $<HTMLInputElement>("code").value = "";
    forcePair = false;
  }
  await render();
});
$("pauseButton").addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ t: "setPaused", paused: !(await kv.get<boolean>(K.paused)) });
  await render();
});
$("reconnectButton").addEventListener("click", () => void chrome.runtime.sendMessage({ t: "reconnect" }));
$("anotherButton").addEventListener("click", () => {
  forcePair = true;
  void render();
});
$("disconnectButton").addEventListener("click", async () => {
  if (!confirm(t("disconnectConfirm"))) return;
  await chrome.runtime.sendMessage({ t: "disconnect" });
  await render();
});
chrome.storage.onChanged.addListener(() => void render());
void render();
