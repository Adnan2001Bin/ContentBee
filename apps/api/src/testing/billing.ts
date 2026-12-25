/* (B11a/AD2) Paying in the API tests: fresh test cards and the fake provider's hosted checkout. */
import { expect } from "vitest";
import { Agent, signUp, type Harness } from "./harness";

let cardN = 0;
let ipN = 1;
/** A fresh test card that pays (one trial per card: each test owner gets their own). */
export function card(): string {
  const body = `4${String(Date.now() % 1e8).padStart(8, "0")}${String(++cardN).padStart(6, "0")}`;
  for (let d = 0; d < 10; d++) {
    const n = body + d;
    let sum = 0;
    for (let i = 0; i < n.length; i++) {
      let x = Number(n[n.length - 1 - i]);
      if (i % 2 === 1) x = x * 2 > 9 ? x * 2 - 9 : x * 2;
      sum += x;
    }
    if (sum % 10 === 0) return n;
  }
  throw new Error("no card");
}

/** `h` is read at each call: the harness is made in `beforeAll`. */
export function billingTools(h: () => Harness) {
  /** Opens the checkout and pays on the fake hosted page. */
  async function subscribe(a: Agent, o: { plan?: string; card?: string; trial?: boolean; cycle?: "month" | "year" } = {}) {
    const res = await a.post("/v1/billing/checkout", { plan: o.plan ?? "growth", cycle: o.cycle ?? "month", trial: o.trial ?? true });
    if (res.statusCode !== 200) return { res, pay: null };
    const url = new URL(res.json().url);
    expect(url.pathname).toBe("/checkout/fake");
    const id = url.searchParams.get("session")!;
    // (the hosted page is limited per IP: each test payer comes from its own)
    const pay = await new Agent(h().app).post(`/v1/billing/fake/sessions/${id}/pay`, { card: o.card ?? card(), exp: "12/30", cvc: "123" }, { ip: `10.9.${(ipN >> 8) & 255}.${ipN++ & 255}` });
    return { res, pay, id };
  }
  /** A new owner with the trial started (card paid), onboarding not done yet. */
  async function trialOwner(o: { plan?: string; card?: string; name?: string } = {}) {
    const me = await signUp(h().app, o.name ? { name: o.name } : {});
    const { pay } = await subscribe(me.agent, o);
    expect(pay!.statusCode).toBe(200);
    return me;
  }
  return { subscribe, trialOwner };
}
