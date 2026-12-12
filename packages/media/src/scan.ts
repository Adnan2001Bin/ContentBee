/* Virus scan for uploads that are kept as uploaded (videos; images are re-encoded instead). ClamAV's clamd over TCP
   with the INSTREAM command (https://docs.clamav.net/manual/Usage/Scanning.html#clamd). Off unless CLAMAV_HOST is set. */
import { Socket } from "node:net";

export type ScanResult = { clean: true } | { clean: false; signature: string };

export interface Scanner {
  readonly enabled: boolean;
  scan(body: Buffer): Promise<ScanResult>;
}

/** Used when no ClamAV is configured: everything passes (images are re-encoded anyway). */
export const noScanner: Scanner = { enabled: false, scan: async () => ({ clean: true }) };

export class ClamAvScanner implements Scanner {
  readonly enabled = true;
  constructor(private readonly host: string, private readonly port = 3310, private readonly timeoutMs = 60_000) {}

  scan(body: Buffer): Promise<ScanResult> {
    return new Promise((resolve, reject) => {
      const sock = new Socket();
      let reply = "";
      sock.setTimeout(this.timeoutMs, () => sock.destroy(new Error("ClamAV timed out")));
      sock.on("error", reject);
      sock.on("data", (d) => (reply += d.toString("utf8")));
      sock.on("close", () => {
        const text = reply.replace(/\0/g, "").trim();
        if (/OK$/.test(text)) return resolve({ clean: true });
        const m = text.match(/stream: (.+) FOUND$/);
        if (m) return resolve({ clean: false, signature: m[1] });
        reject(new Error(`ClamAV answered: ${text || "nothing"}`));
      });
      sock.connect(this.port, this.host, () => {
        sock.write("zINSTREAM\0");
        const CHUNK = 64 * 1024;
        for (let i = 0; i < body.length; i += CHUNK) {
          const part = body.subarray(i, i + CHUNK);
          const len = Buffer.alloc(4);
          len.writeUInt32BE(part.length);
          sock.write(len);
          sock.write(part);
        }
        sock.end(Buffer.alloc(4)); // a zero-length chunk ends the stream
      });
    });
  }
}

/** The scanner from the environment: CLAMAV_HOST (and CLAMAV_PORT) switch it on. */
export function scannerFrom(cfg: { clamavHost?: string; clamavPort?: number }): Scanner {
  return cfg.clamavHost ? new ClamAvScanner(cfg.clamavHost, cfg.clamavPort) : noScanner;
}
