/* UUIDv7 ids: time-sortable strings (specs/backend/architecture.md §4). The mock's short ids are seed data only. */
import type { Clock } from "./clock";
import { systemClock } from "./clock";

let lastMs = 0;

export function uuidv7(clock: Clock = systemClock): string {
  // Keep ids strictly increasing within this process, even inside the same millisecond.
  const now = clock.now().getTime();
  const ms = now > lastMs ? now : lastMs + 1;
  lastMs = ms;

  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  b[0] = Math.floor(ms / 2 ** 40) & 0xff;
  b[1] = Math.floor(ms / 2 ** 32) & 0xff;
  b[2] = Math.floor(ms / 2 ** 24) & 0xff;
  b[3] = Math.floor(ms / 2 ** 16) & 0xff;
  b[4] = Math.floor(ms / 2 ** 8) & 0xff;
  b[5] = ms & 0xff;
  b[6] = (b[6] & 0x0f) | 0x70; // version 7
  b[8] = (b[8] & 0x3f) | 0x80; // variant 10
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
