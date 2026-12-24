/* (B11a) The fake provider's pure parts: the webhook signature (secret, body, timestamp window), event parsing and the
   billing period's end. The flows run end to end in apps/api (billing.int.test.ts). */
import { describe, expect, it } from "vitest";
import { addCycle, FAKE_SIGNATURE_HEADER, FakeBillingProvider, signFake, SIGNATURE_TOLERANCE_MS, verifyFake } from "../fake";
import { FakeClock } from "@contentbee/config";

const SECRET = "unit-test-fake-billing-secret";

describe("fake provider", () => {
  const now = new Date("2026-04-06T15:00:00Z");
  const body = JSON.stringify({ id: "evt_1", type: "payment.succeeded" });

  it("signs with HMAC-SHA256 over the timestamp and the raw body; anything changed is refused", () => {
    const sig = signFake(SECRET, body, now);
    expect(sig).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
    expect(verifyFake(SECRET, body, sig, now)).toBe(true);
    expect(verifyFake("another-secret", body, sig, now)).toBe(false);
    expect(verifyFake(SECRET, body.replace("evt_1", "evt_2"), sig, now)).toBe(false);
    expect(verifyFake(SECRET, body, undefined, now)).toBe(false);
    expect(verifyFake(SECRET, body, "t=abc,v1=xyz", now)).toBe(false);
    expect(verifyFake(SECRET, body, sig.replace(/v1=[0-9a-f]+/, `v1=${"0".repeat(64)}`), now)).toBe(false);
  });

  it("refuses an old (replayed) or future signature", () => {
    const sig = signFake(SECRET, body, now);
    expect(verifyFake(SECRET, body, sig, new Date(now.getTime() + SIGNATURE_TOLERANCE_MS - 1000))).toBe(true);
    expect(verifyFake(SECRET, body, sig, new Date(now.getTime() + SIGNATURE_TOLERANCE_MS + 1000))).toBe(false);
    expect(verifyFake(SECRET, body, sig, new Date(now.getTime() - SIGNATURE_TOLERANCE_MS - 1000))).toBe(false);
  });

  it("the provider verifies its header and parses events; a body that isn't an event is refused", () => {
    const p = new FakeBillingProvider({ db: null as never, clock: new FakeClock(now), secret: SECRET, appOrigin: "http://app.test" });
    expect(p.verify(body, { [FAKE_SIGNATURE_HEADER]: signFake(SECRET, body, now) })).toBe(true);
    expect(p.verify(body, {})).toBe(false);
    expect(p.parse(body)).toMatchObject({ id: "evt_1", type: "payment.succeeded" });
    expect(() => p.parse("{}")).toThrow();
    expect(() => p.parse("not json")).toThrow();
  });

  it("a period ends a calendar month or year later (the 31st renews on a shorter month's last day)", () => {
    expect(addCycle(new Date("2026-01-31T10:00:00Z"), "month").toISOString()).toBe("2026-02-28T10:00:00.000Z");
    expect(addCycle(new Date("2028-02-29T10:00:00Z"), "year").toISOString()).toBe("2029-02-28T10:00:00.000Z");
    expect(addCycle(new Date("2026-04-06T15:00:00Z"), "month").toISOString()).toBe("2026-05-06T15:00:00.000Z");
    expect(addCycle(new Date("2026-04-06T15:00:00Z"), "year").toISOString()).toBe("2027-04-06T15:00:00.000Z");
  });
});
