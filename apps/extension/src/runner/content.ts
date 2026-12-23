/* The driver runner, injected by the service worker into a platform tab it opened itself (never into other tabs).
   It connects a port to the service worker, gets one step to run (platform, action, job body), pulls the job's media
   in chunks, runs the driver and answers with the step's result or a DriverError's code. It sends nothing else. */
import { DriverError, type DriverCtx, type StepResult } from "../drivers/common";
import { ACTIONS } from "../drivers/index";
import type { PortIn, PortOut } from "./port";

declare global {
  interface Window {
    __cbDriver?: boolean;
  }
}

if (!window.__cbDriver) {
  window.__cbDriver = true;
  const port = chrome.runtime.connect({ name: "cb-driver" });
  const send = (m: PortOut) => port.postMessage(m);
  const waiting = new Map<string, (b64: string) => void>();
  const typing = new Map<number, (ok: boolean) => void>();
  let typeId = 0;
  let submitted = false;

  port.onMessage.addListener((m: PortIn) => {
    if (m.t === "chunk") {
      waiting.get(`${m.m}:${m.c}`)?.(m.b64);
      waiting.delete(`${m.m}:${m.c}`);
      return;
    }
    if (m.t === "typed" || m.t === "clicked") {
      typing.get(m.id)?.(m.ok);
      typing.delete(m.id);
      return;
    }
    if (m.t !== "run") return;
    const action = ACTIONS[m.platform]?.[m.action];
    if (!action) {
      send({ t: "fail", code: "internal", message: "Unknown driver step.", stage: "before_submit" });
      return;
    }
    const chunk = (mi: number, ci: number) =>
      new Promise<string>((resolve) => {
        waiting.set(`${mi}:${ci}`, resolve);
        send({ t: "chunk", m: mi, c: ci });
      });
    const ctx: DriverCtx = {
      scale: m.scale,
      pace: () => new Promise((r) => setTimeout(r, m.pace.min + Math.random() * (m.pace.max - m.pace.min))),
      progress: (step) => send({ t: "progress", step }),
      submitted: () => {
        submitted = true;
        send({ t: "submitted" });
      },
      isSubmitted: () => submitted || m.submitted,
      onLeave: (next) => send({ t: "leave", next }),
      trustedClick: (x, y) =>
        new Promise<boolean>((resolve) => {
          const id = ++typeId;
          const timer = setTimeout(() => {
            typing.delete(id);
            resolve(false);
          }, 10_000);
          typing.set(id, (ok) => {
            clearTimeout(timer);
            resolve(ok);
          });
          send({ t: "click", id, x, y });
        }),
      trustedEnter: () =>
        new Promise<boolean>((resolve) => {
          const id = ++typeId;
          const timer = setTimeout(() => {
            typing.delete(id);
            resolve(false);
          }, 10_000);
          typing.set(id, (ok) => {
            clearTimeout(timer);
            resolve(ok);
          });
          send({ t: "enter", id });
        }),
      trustedType: (text) =>
        new Promise<boolean>((resolve) => {
          const id = ++typeId;
          const timer = setTimeout(() => {
            typing.delete(id);
            resolve(false);
          }, 30_000);
          typing.set(id, (ok) => {
            clearTimeout(timer);
            resolve(ok);
          });
          send({ t: "type", id, text });
        }),
      files: async () => {
        const out: File[] = [];
        for (let i = 0; i < m.media.length; i++) {
          const meta = m.media[i];
          const parts: Uint8Array<ArrayBuffer>[] = [];
          for (let c = 0; c < meta.chunks; c++) {
            const bin = atob(await chunk(i, c));
            const bytes = new Uint8Array(bin.length);
            for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
            parts.push(bytes);
          }
          out.push(new File(parts, meta.name, { type: meta.mime }));
        }
        return out;
      },
    };
    action(m.body, ctx, m.data)
      .then((r: StepResult) => send({ t: "step", result: r }))
      .catch((err: unknown) => {
        const stage = submitted || m.submitted ? "after_submit" : "before_submit";
        if (err instanceof DriverError) send({ t: "fail", code: err.code, message: err.message, stage: err.stage === "after_submit" ? "after_submit" : stage });
        else send({ t: "fail", code: "ui_changed", message: "The page did something the extension didn't expect, so it stopped.", stage });
      });
  });
  send({ t: "ready" });
}
