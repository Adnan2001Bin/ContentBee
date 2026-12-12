/* Deterministic ids for seed data: the same fixture id always becomes the same uuid, so seeds are idempotent
   and e2e tests can name rows. (Real rows use UUIDv7 from @contentbee/config.) */
import { createHash } from "node:crypto";

export function seedId(namespace: string, key: string): string {
  const h = createHash("sha256").update(`contentbee-seed:${namespace}:${key}`).digest();
  h[6] = (h[6] & 0x0f) | 0x80; // version 8 (custom)
  h[8] = (h[8] & 0x3f) | 0x80; // variant 10
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}
