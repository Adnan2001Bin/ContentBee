/* The page-world file-picker hook (injected with world "MAIN" into a platform tab the extension opened for a job; inert
   until a driver arms it). Facebook's Business Suite makes a DETACHED <input type=file> and calls its click() (checked
   live 2026-12-21): no input enters the page and the extension's own (isolated) world can't see or stop it. While
   armed, this hook replaces HTMLInputElement.prototype.click and showPicker for file inputs only: the computer's file
   window never opens, the input is kept, and the driver's files (sent with window.postMessage, structured clone) are
   set on it with a DataTransfer, then `input` and `change` are fired. Disarming restores both methods. It reads and
   sends nothing else. */
/** Files cross from the extension's world as plain bytes (ArrayBuffer + name + type) and are made into File objects
 *  here, in the page's own world (a File cloned across worlds isn't reliably a File of this page: live 2026-12-21). */
type Bytes = { name: string; type: string; buffer: ArrayBuffer };
type In = { __cb: "in"; nonce: string; kind: "arm" | "files" | "disarm"; files?: Bytes[] };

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
      const input = caught;
      const dt = new DataTransfer();
      // The bytes can arrive as an ArrayBuffer of the other world, so `instanceof ArrayBuffer` fails here (live
      // 2026-12-22: "took 0 of 1 files"). Copy them through a typed array, which works for any buffer-like value.
      const kinds: string[] = [];
      for (const f of m.files) {
        const buf = f?.buffer as unknown;
        kinds.push(Object.prototype.toString.call(buf));
        let bytes: Uint8Array<ArrayBuffer> | null = null;
        try {
          if (buf && typeof (buf as ArrayBuffer).byteLength === "number") bytes = new Uint8Array(buf as ArrayBuffer).slice() as Uint8Array<ArrayBuffer>;
        } catch {
          bytes = null;
        }
        if (bytes && bytes.byteLength > 0) dt.items.add(new File([bytes], String(f.name), { type: String(f.type) }));
      }
      input.files = dt.files;
      // Count BEFORE the events: Business Suite reads the files in its change handler and then empties the input at
      // once (live 2026-12-22: the photo was taken, yet the count afterwards was 0).
      const count = input.files?.length ?? 0;
      // Proof the change reached the same input the page made (its own listener runs before ours only if added first).
      let changeSeen = false;
      input.addEventListener("change", () => (changeSeen = true), { once: true });
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      out(m.nonce, "set", { count, changeSeen, same: input === caught, attached: input.isConnected, kinds: kinds.join(",") });
    } else if (m.kind === "disarm") {
      armed = null;
      caught = null;
      restore();
      out(m.nonce, "disarmed");
    }
  });
}

export {};
