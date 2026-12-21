/* The page-world file-picker hook (injected with world "MAIN" into a platform tab the extension opened for a job; inert
   until a driver arms it). Facebook's Business Suite makes a DETACHED <input type=file> and calls its click() (checked
   live 2026-12-21): no input enters the page and the extension's own (isolated) world can't see or stop it. While
   armed, this hook replaces HTMLInputElement.prototype.click and showPicker for file inputs only: the computer's file
   window never opens, the input is kept, and the driver's files (sent with window.postMessage, structured clone) are
   set on it with a DataTransfer, then `input` and `change` are fired. Disarming restores both methods. It reads and
   sends nothing else. */
type In = { __cb: "in"; nonce: string; kind: "arm" | "files" | "disarm"; files?: File[] };

declare global {
  interface Window {
    __cbHook?: boolean;
  }
}

if (!window.__cbHook) {
  window.__cbHook = true;
  const proto = HTMLInputElement.prototype;
  const origClick = proto.click;
  const origPicker = proto.showPicker;
  let armed: string | null = null;
  let caught: HTMLInputElement | null = null;
  const out = (nonce: string, kind: string, extra: Record<string, unknown> = {}) => window.postMessage({ __cb: "out", nonce, kind, ...extra }, "*");
  const grab = (input: HTMLInputElement): boolean => {
    if (!armed || input.type !== "file") return false;
    caught = input;
    out(armed, "caught", { attached: input.isConnected, multiple: input.multiple });
    return true;
  };
  const patch = () => {
    proto.click = function (this: HTMLInputElement) {
      if (grab(this)) return;
      return origClick.call(this);
    };
    if (origPicker)
      proto.showPicker = function (this: HTMLInputElement) {
        if (grab(this)) return;
        return origPicker.call(this);
      };
  };
  const restore = () => {
    proto.click = origClick;
    if (origPicker) proto.showPicker = origPicker;
  };
  window.addEventListener("message", (e: MessageEvent) => {
    const m = e.data as In | undefined;
    if (e.source !== window || !m || m.__cb !== "in" || typeof m.nonce !== "string") return;
    if (m.kind === "arm") {
      armed = m.nonce;
      caught = null;
      patch();
      out(m.nonce, "armed");
      return;
    }
    if (m.nonce !== armed) return;
    if (m.kind === "files") {
      if (!caught || !Array.isArray(m.files)) return out(m.nonce, "nofiles");
      const dt = new DataTransfer();
      for (const f of m.files) if (f instanceof File) dt.items.add(f);
      caught.files = dt.files;
      caught.dispatchEvent(new Event("input", { bubbles: true }));
      caught.dispatchEvent(new Event("change", { bubbles: true }));
      out(m.nonce, "set", { count: caught.files?.length ?? 0 });
    } else if (m.kind === "disarm") {
      armed = null;
      caught = null;
      restore();
      out(m.nonce, "disarmed");
    }
  });
}

export {};
