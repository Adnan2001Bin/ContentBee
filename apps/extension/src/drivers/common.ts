/* What every driver uses inside the platform's page (the content script): waiting with step timeouts, finding
   elements by role/aria-label/text, typing into rich editors, attaching files, clicking like a person, and stopping
   with a clear error code. A driver never guesses: when what it expects isn't there in time it throws `ui_changed`. */
import { BRAND } from "@contentbee/shared/brand";
import type { ErrorCode } from "@contentbee/shared/rules/browser-protocol";

export type Stage = "before_submit" | "after_submit";

export class DriverError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly stage: Stage = "before_submit",
  ) {
    super(message);
    this.name = "DriverError";
  }
}

/** A driver step either finishes the job or asks the runner to open another page of the same platform next. */
export type StepResult = { done: unknown } | { next: { url: string; action: string; data?: unknown } };

export type DriverCtx = {
  /** A short random wait between actions (human pacing). */
  pace(): Promise<void>;
  progress(step: string): void;
  /** Must be called right before the button that makes the post public is pressed. */
  submitted(): void;
  isSubmitted(): boolean;
  /** From now on, if this page goes away (the site moves the tab elsewhere, e.g. after Publish), the job goes on with
   *  this step instead of stopping. */
  onLeave(next: { url: string; action: string; data?: unknown }): void;
  /** Types into the focused element with the browser's own trusted input (debugger mode: CDP Input.insertText, Enter
   *  between lines). false = not available (no debugger on this tab), nothing was typed. */
  trustedType?(text: string): Promise<boolean>;
  /** (R4) Presses Enter once in the focused element with the browser's own key event (debugger mode), to send an
   *  approved reply when the reply box has no send button. false = not available. */
  trustedEnter?(): Promise<boolean>;
  /** A real mouse click at a viewport point (debugger mode: CDP Input.dispatchMouseEvent). false = not available. */
  trustedClick?(x: number, y: number): Promise<boolean>;
  /** The job's media as Files (downloaded by the service worker, passed in chunks). */
  files(): Promise<File[]>;
  /** Shorter step timeouts in tests. */
  scale: number;
};

export type Matcher = { selector: string; text?: RegExp; aria?: RegExp };

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

export function visible(el: Element): boolean {
  const h = el as HTMLElement;
  if (h.hidden || h.closest("[hidden],[aria-hidden='true']")) return false;
  const style = getComputedStyle(h);
  return style.display !== "none" && style.visibility !== "hidden";
}

/** All visible elements matching the selector and (when given) whose aria-label or own text matches. */
export function findAll(m: Matcher, root: ParentNode = document): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(m.selector)].filter((el) => {
    if (!visible(el)) return false;
    if (!m.text && !m.aria) return true;
    const aria = clean(el.getAttribute("aria-label"));
    const text = clean(el.textContent);
    return (m.aria && aria && m.aria.test(aria)) || (m.text && text && m.text.test(text)) || false;
  });
}
export const find = (m: Matcher, root: ParentNode = document): HTMLElement | null => findAll(m, root)[0] ?? null;

export const WINDOW_HIDDEN = `The ${BRAND.name} posting window was hidden or covered. Keep it open until it finishes.`;

/** Polls `get` until it returns something, or throws `ui_changed` naming what wasn't found. */
export async function waitFor<T>(get: () => T | null | undefined | false, what: string, ms: number, ctx: Pick<DriverCtx, "scale" | "isSubmitted">): Promise<T> {
  const until = Date.now() + Math.max(1_000, ms * ctx.scale);
  for (;;) {
    const v = get();
    if (v) return v;
    if (Date.now() > until) {
      const stage = ctx.isSubmitted() ? "after_submit" : "before_submit";
      // A hidden or covered window stops drawing menus and dialogs: say so instead of "the page changed".
      if (document.visibilityState === "hidden") throw new DriverError("window_hidden", WINDOW_HIDDEN, stage);
      throw new DriverError("ui_changed", `The page didn't show ${what} as expected, so nothing more was done.${pageNote()}`, stage);
    }
    await sleep(150);
  }
}

/** Words a dialog's name may be told by; any other name (a chat's, a person's) is only counted. */
const DIALOG_WORDS = /\b(post|posts|create|edit|crop|media|photo|photos|video|reel|cover|upload|share|sharing|settings|audience|schedule|save|discard|draft|comment|reply|security|check|confirm|log in|sign in|welcome|notifications?|try|premium|get the app)\b/i;

/** A short, content-free note on what the page showed when a wait ran out: counts and control names only (no post
 *  text, no personal data), so a live failure says which step's layout differed. Parts with nothing to say are left
 *  out (an error's message is cut at 300 characters). */
function pageNote(): string {
  try {
    const words = (list: (string | null | undefined)[], re: RegExp) => [...new Set(list.map((t) => clean(t).toLowerCase()).filter((t) => re.test(t)))].join("|");
    const texts = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].map((e) => e.innerText);
    const labels = (selector: string) => [...document.querySelectorAll(selector)].map((e) => e.getAttribute("aria-label"));
    const dialogs = deepAll('[role="dialog"], dialog[open]').map((d) => clean(d.getAttribute("aria-label") || d.querySelector("h1,h2,[role=heading]")?.textContent).slice(0, 30)).map((n) => (DIALOG_WORDS.test(n) ? n : "other"));
    const parts: [string, string | number][] = [
      ["dialogs", dialogs.length ? `${dialogs.length} (${dialogs.join("|")})` : 0],
      // (LI1) the controls and text boxes a driver looks for, also inside shadow roots
      ["controls", words(deepAll('button, [role="button"], [role="menuitem"]').map((b) => b.getAttribute("aria-label") || b.innerText), /^(start a post|create|create a post|add media|next|done|post|view post|me|upload from computer|save|reply|comment)$/)],
      ["boxes", deepAll('[contenteditable="true"]').length],
      ["shadow roots", roots().length - 1],
      ["menus", document.querySelectorAll('[role="menu"],[role="listbox"]').length],
      ["menu links", words(texts('a[role="link"],[role="menuitem"]'), /^(post|live video|ad|create)$/)],
      ["icons", words(labels("svg[aria-label]"), /^(new post|create|post)$/)],
      // (R3 follow-up) post units and the post buttons' generic names (counts and fixed words only)
      ["articles", document.querySelectorAll('[role="article"]').length],
      ["units", document.querySelectorAll("[aria-posinset]").length],
      ["buttons", words(labels('[role="button"][aria-label]'), /^(like|remove like|leave a comment|comment|share|reply|send)$/)],
    ];
    const shown = parts.filter(([, v]) => v).map(([k, v]) => `, ${k} ${v}`);
    return ` [page: ${document.visibilityState}, ${innerWidth}x${innerHeight}, path ${location.pathname.split("/")[1]?.slice(0, 12) || "/"}${shown.join("")}]`;
  } catch {
    return "";
  }
}

/* ---------- (LI1) pages that draw their dialogs inside a shadow root ---------- */

/** The page and every open shadow root in it. A dialog drawn in one is invisible to a plain querySelector. */
export function roots(root: ParentNode = document): ParentNode[] {
  const out: ParentNode[] = [root];
  for (const el of root.querySelectorAll<HTMLElement>("*")) if (el.shadowRoot) out.push(...roots(el.shadowRoot));
  return out;
}
/** Like querySelectorAll, also inside open shadow roots. */
export const deepAll = <T extends HTMLElement = HTMLElement>(selector: string, root: ParentNode = document): T[] => roots(root).flatMap((r) => [...r.querySelectorAll<T>(selector)]);

/** The element that has the focus, also when it sits inside a shadow root. */
export function activeElement(): Element | null {
  let a = document.activeElement;
  while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
  return a;
}
/** Whether this element (or something in it) has the focus. */
export const hasFocus = (el: HTMLElement) => {
  const a = activeElement();
  return !!a && (el === a || el.contains(a));
};
/** The element drawn at a viewport point, also when it sits inside a shadow root. */
function atPoint(x: number, y: number): Element | null {
  let hit = document.elementFromPoint(x, y);
  while (hit?.shadowRoot) {
    const inner = hit.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === hit) break;
    hit = inner;
  }
  return hit;
}

/** A click the way a person's click arrives (pointer, mouse, click). */
export function click(el: HTMLElement) {
  el.scrollIntoView?.({ block: "center" });
  const opts = { bubbles: true, cancelable: true, view: window };
  el.dispatchEvent(new PointerEvent("pointerdown", opts));
  el.dispatchEvent(new MouseEvent("mousedown", opts));
  el.dispatchEvent(new PointerEvent("pointerup", opts));
  el.dispatchEvent(new MouseEvent("mouseup", opts));
  el.click();
}

export const isEnabled = (el: HTMLElement) => el.getAttribute("aria-disabled") !== "true" && !(el as HTMLButtonElement).disabled;

/** Types text into a rich editor (contenteditable): the browser's own insertText first (rich editors listen to it),
 *  then a paste event; the text must show in the box afterwards. */
export async function typeInto(box: HTMLElement, text: string, ctx: DriverCtx): Promise<void> {
  box.focus();
  await ctx.pace();
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    if (i > 0) document.execCommand("insertParagraph");
    if (line) document.execCommand("insertText", false, line);
  });
  if (!textShows(box, text)) {
    const dt = new DataTransfer();
    dt.setData("text/plain", text);
    box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    await sleep(200);
  }
  if (!textShows(box, text)) throw new DriverError("ui_changed", "The text box didn't take the caption, so nothing was posted.");
}

/** Clicks an element with the browser's own mouse (debugger mode), like a person: focus moves, the text box loses it
 *  (live round 9: a synthetic click on Instagram's Share left the caption editor focused and the post went out without
 *  its caption). Only when the point really is on the element. false = not done (no debugger, covered, off screen). */
export async function clickTrusted(el: HTMLElement, ctx: DriverCtx): Promise<boolean> {
  if (!ctx.trustedClick) return false;
  el.scrollIntoView?.({ block: "center" });
  await sleep(150);
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return false;
  const x = Math.round(r.left + r.width / 2);
  const y = Math.round(r.top + r.height / 2);
  if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) return false;
  const on = (hit: Element | null) => !!hit && (hit === el || el.contains(hit));
  if (!on(document.elementFromPoint(x, y)) && !on(atPoint(x, y))) return false;
  return ctx.trustedClick(x, y);
}

/** Puts the caret at the end of a text box (focused). */
export function focusEnd(box: HTMLElement) {
  box.focus();
  const root = box.getRootNode() as Document | (ShadowRoot & { getSelection?(): Selection | null });
  const sel = ("getSelection" in root ? root.getSelection?.() : null) ?? window.getSelection();
  if (!sel) return;
  const r = document.createRange();
  r.selectNodeContents(box);
  r.collapse(false);
  sel.removeAllRanges();
  sel.addRange(r);
}

/** Types a caption like a person does: the browser's trusted input when debugger mode is on (editors such as Lexical
 *  only take real input events; live 2026-12-22 Instagram's caption stayed empty after DOM typing), else the DOM way.
 *  Says which way was used. */
export async function typeCaption(box: HTMLElement, text: string, ctx: DriverCtx): Promise<"trusted" | "dom"> {
  click(box);
  focusEnd(box);
  await ctx.pace();
  if (ctx.trustedType && hasFocus(box)) {
    if (await ctx.trustedType(text)) {
      await sleep(300);
      return "trusted";
    }
    // Part of it may have gone in: never type it twice.
    if (clean(box.innerText ?? box.textContent)) throw new DriverError("ui_changed", "The caption was only partly typed, so nothing was posted.");
  }
  await typeInto(box, text, ctx);
  return "dom";
}

export function prefixOf(text: string, n = 40): string {
  return clean(text.split("\n").find((l) => l.trim()) ?? "").slice(0, n);
}
export function textShows(el: Element, text: string): boolean {
  const want = prefixOf(text, 30);
  return !want || clean((el as HTMLElement).innerText ?? el.textContent).includes(want);
}

/** Attaches files to a file input the way a person's pick does. */
export function setFiles(input: HTMLInputElement, files: File[]) {
  const dt = new DataTransfer();
  for (const f of files) dt.items.add(f);
  input.files = dt.files;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

/** The page's UI language ("en" from "en-GB" or "en_US"). */
export const uiLang = () => (document.documentElement.lang || "").toLowerCase().split(/[-_]/)[0];

/** The page text, read only to look for known states (never sent anywhere). */
export const pageText = () => clean(document.body?.innerText ?? "");

export const absUrl = (href: string) => {
  try {
    return new URL(href, location.href).href;
  } catch {
    return "";
  }
};

/** The isolated-world side of the page-world file-picker hook (runner/hook.ts): arm it right before the click that
 *  opens a picker, see whether it caught a file input (attached or not), give it the files, disarm it. Messages carry
 *  a random nonce; the page sees them too, but they hold only the files it is about to receive anyway. */
export function pickerHook() {
  const nonce = crypto.randomUUID();
  const seen = new Map<string, Record<string, unknown>>();
  const on = (e: MessageEvent) => {
    const d = e.data as Record<string, unknown> | null;
    if (e.source === window && d && d.__cb === "out" && d.nonce === nonce && typeof d.kind === "string") seen.set(d.kind, d);
  };
  window.addEventListener("message", on);
  const send = (kind: string, extra: Record<string, unknown> = {}) => window.postMessage({ __cb: "in", nonce, kind, ...extra }, "*");
  const until = async (kinds: string[], ms: number) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const k = kinds.find((x) => seen.has(x));
      if (k) return seen.get(k)!;
      await sleep(50);
    }
    return null;
  };
  let off = false;
  return {
    /** True when the hook answered (it is in the page and armed). */
    arm: async () => {
      send("arm");
      return !!(await until(["armed"], 2_000));
    },
    caught: () => seen.get("caught") ?? null,
    /** Sets the files on the caught input (sent as bytes); says how far it got: the input's file count afterwards and
     *  whether its change event was fired. `answered: false` = the hook never replied. */
    give: async (files: File[]) => {
      const bytes = await Promise.all(files.map(async (f) => ({ name: f.name, type: f.type, buffer: await f.arrayBuffer() })));
      send("files", { files: bytes });
      const r = await until(["set", "nofiles"], 5_000);
      return { answered: !!r, caught: !!r && r.kind === "set", count: r && r.kind === "set" ? Number(r.count) || 0 : 0, changeSeen: !!r?.changeSeen, kinds: r?.kinds };
    },
    disarm: (afterMs = 0) => {
      if (off) return;
      off = true;
      setTimeout(() => {
        send("disarm");
        setTimeout(() => window.removeEventListener("message", on), 1_000);
      }, afterMs);
    },
  };
}
