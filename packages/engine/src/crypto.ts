/* Token encryption (security.md §6): AES-256-GCM, a random 96-bit nonce per value, authenticated data that binds the
   value to what it belongs to (so a ciphertext copied onto another row does not open), and the key id stored next to
   it so keys can rotate. The plaintext never leaves the code that calls the platform. */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { TokenKey } from "@contentbee/config";

export type Sealed = { ciphertext: Buffer; nonce: Buffer; keyId: string };

const TAG = 16;

/** Encrypts with the newest key. `aad` names the owner of the value (e.g. "account:<ws>:<platform>:<external id>"). */
export function seal(keys: TokenKey[], plaintext: string, aad: string): Sealed {
  const k = keys[0];
  if (!k) throw new Error("seal: no token key");
  const nonce = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k.key, nonce);
  c.setAAD(Buffer.from(aad, "utf8"));
  const body = Buffer.concat([c.update(plaintext, "utf8"), c.final()]);
  return { ciphertext: Buffer.concat([body, c.getAuthTag()]), nonce, keyId: k.id };
}

/** Decrypts with the key it was sealed with. Throws on a wrong key, wrong `aad` or a changed byte (never returns garbage). */
export function open(keys: TokenKey[], s: Sealed, aad: string): string {
  const k = keys.find((x) => x.id === s.keyId);
  if (!k) throw new Error(`open: unknown token key ${s.keyId}`);
  const d = createDecipheriv("aes-256-gcm", k.key, s.nonce);
  d.setAAD(Buffer.from(aad, "utf8"));
  d.setAuthTag(s.ciphertext.subarray(s.ciphertext.length - TAG));
  return Buffer.concat([d.update(s.ciphertext.subarray(0, s.ciphertext.length - TAG)), d.final()]).toString("utf8");
}

export const sealJson = (keys: TokenKey[], value: unknown, aad: string) => seal(keys, JSON.stringify(value), aad);
export const openJson = <T>(keys: TokenKey[], s: Sealed, aad: string): T => JSON.parse(open(keys, s, aad)) as T;

/** Re-encrypts under the newest key when an older one was used (key rotation). Null when it already uses the newest. */
export function reseal(keys: TokenKey[], s: Sealed, aad: string): Sealed | null {
  return s.keyId === keys[0]?.id ? null : seal(keys, open(keys, s, aad), aad);
}

/** The authenticated data of an account's tokens. */
export const accountAad = (workspaceId: string, platform: string, externalId: string) => `account:${workspaceId}:${platform}:${externalId}`;
/** The authenticated data of a pending connection's candidates. */
export const pendingAad = (workspaceId: string, stateHash: string) => `pending:${workspaceId}:${stateHash}`;
