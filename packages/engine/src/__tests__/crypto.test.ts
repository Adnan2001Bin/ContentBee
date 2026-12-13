import { describe, expect, it } from "vitest";
import { accountAad, open, openJson, reseal, seal, sealJson } from "../crypto";

const k1 = { id: "k1", key: Buffer.alloc(32, 1) };
const k2 = { id: "k2", key: Buffer.alloc(32, 2) };
const aad = accountAad("ws-1", "instagram", "acc-9");

describe("token encryption (security.md §6)", () => {
  it("round-trips and never stores the plaintext", () => {
    const s = seal([k1], "EAAB-secret-token", aad);
    expect(s.keyId).toBe("k1");
    expect(s.nonce.length).toBe(12);
    expect(s.ciphertext.toString("utf8")).not.toContain("secret");
    expect(open([k1], s, aad)).toBe("EAAB-secret-token");
  });
  it("uses a new nonce every time", () => {
    expect(seal([k1], "x", aad).nonce.equals(seal([k1], "x", aad).nonce)).toBe(false);
  });
  it("refuses another owner (aad), a changed byte or an unknown key", () => {
    const s = seal([k1], "token", aad);
    expect(() => open([k1], s, accountAad("ws-2", "instagram", "acc-9"))).toThrow();
    const bad = { ...s, ciphertext: Buffer.from(s.ciphertext) };
    bad.ciphertext[0] ^= 1;
    expect(() => open([k1], bad, aad)).toThrow();
    expect(() => open([k2], s, aad)).toThrow(/unknown token key k1/);
  });
  it("rotates: the newest key encrypts, older ones still open, reseal moves to the newest", () => {
    const old = seal([k1], "token", aad);
    const keys = [k2, k1];
    expect(open(keys, old, aad)).toBe("token");
    const moved = reseal(keys, old, aad)!;
    expect(moved.keyId).toBe("k2");
    expect(open(keys, moved, aad)).toBe("token");
    expect(reseal(keys, moved, aad)).toBeNull();
  });
  it("seals JSON (pending connections)", () => {
    const s = sealJson([k1], [{ id: "a", secret: { access: "t" } }], "pending:ws:hash");
    expect(openJson<{ id: string }[]>([k1], s, "pending:ws:hash")[0].id).toBe("a");
  });
});
