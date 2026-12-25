/* (AD1/AD2) ContentBee staff in the API tests: a new person with a staff role, their two-step login set up through the
   admin's own routes, and the audit rows about one target. */
import { expect } from "vitest";
import { grantStaff, totpFromUri } from "@contentbee/db";
import { AdminAuditPageSchema, AdminMeSchema, TwoFactorSetupSchema } from "@contentbee/shared/contract";
import { PASSWORD, signUp, type Agent, type Harness } from "./harness";

/** `h` is read at each call: the harness is made in `beforeAll`. */
export function staffTools(h: () => Harness) {
  /** A new person made staff with a role (by the command line's own function), signed in. */
  async function staffMember(role: string) {
    const p = await signUp(h().app, { name: `Staff ${role}` });
    await grantStaff(h().db.db, { email: p.email, role }, h().clock.now());
    return p;
  }
  /** Sets up two-step login through the admin routes; returns the authenticator link. */
  async function twoStep(a: Agent) {
    const setup = await a.post("/v1/admin/2fa/setup", { password: PASSWORD });
    expect(setup.statusCode, setup.body).toBe(200);
    const s = TwoFactorSetupSchema.parse(setup.json());
    const ok = await a.post("/v1/admin/2fa/confirm", { code: totpFromUri(s.totpUri) });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(AdminMeSchema.parse(ok.json()).twoFactor).toMatchObject({ enabled: true, verified: true });
    return s;
  }
  async function readyStaff(role: string) {
    const p = await staffMember(role);
    const s = await twoStep(p.agent);
    return { ...p, totpUri: s.totpUri, backupCodes: s.backupCodes };
  }
  const auditFor = async (a: Agent, target: string) => AdminAuditPageSchema.parse((await a.get(`/v1/admin/audit?target=${encodeURIComponent(target)}`)).json()).items;
  return { staffMember, twoStep, readyStaff, auditFor };
}
