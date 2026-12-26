/* (AD1) The admin tables: built-in roles, no privilege for cb_app, an append-only admin audit, the admin:grant command
   (the only way to make the first Super admin), the dev-only code helper and the schedules skipping suspended workspaces. */
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { symmetricEncrypt } from "better-auth/crypto";
import { BUILT_IN_ROLES } from "@contentbee/shared/rules/admin-permissions";
import { base32Decode, devTotp, grantStaff, parseFlags, totpCode, totpFromUri } from "../admin-cli";
import { adminRepo, systemRepo } from "../repos";
import * as schema from "../schema";
import { STAFF_TABLES } from "../schema";
import { withSystem, withWorkspace } from "../scope";
import { createTestDatabase, makeMember, makePost, makeUser, makeWorkspace, pgFailure, type TestDb } from "../testing";

const run = process.env.TEST_INFRA === "1";
const NOW = new Date("2026-04-06T15:00:00Z");

describe("admin CLI helpers (no database)", () => {
  it("parses flags, skipping pnpm's literal --", () => {
    expect(parseFlags(["--", "--email", "a@b.c", "--role=super_admin"])).toEqual({ email: "a@b.c", role: "super_admin" });
  });
  it("TOTP matches the RFC 6238 test vector (SHA-1, 8 digits at 59 s → 94287082)", () => {
    const key = Buffer.from("12345678901234567890", "ascii");
    expect(totpCode(key, 59_000, 30, 8)).toBe("94287082");
    expect(totpCode(key, 1_111_111_109_000, 30, 8)).toBe("07081804");
  });
  it("reads the key of an otpauth link (base32)", () => {
    expect(base32Decode("GEZDGNBVGY3TQOJQ").toString("ascii")).toBe("1234567890");
    const uri = "otpauth://totp/TrendBerry:a%40b.c?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=TrendBerry";
    expect(totpFromUri(uri, 59_000)).toBe(totpCode(Buffer.from("12345678901234567890", "ascii"), 59_000));
  });
});

describe.skipIf(!run)("admin tables", () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDatabase(inject("dbTemplate"));
  });
  afterAll(async () => db?.drop());

  const has = async (role: string, table: string, priv: string) =>
    (await db.pool.query<{ ok: boolean }>("select has_table_privilege($1, $2, $3) as ok", [role, `public.${table}`, priv])).rows[0].ok;

  it("migrate seeds the built-in roles (Super admin stored empty: its permissions are computed)", async () => {
    const roles = await withSystem(db.db, (s) => adminRepo.roles(s));
    expect(roles.map((r) => r.id)).toEqual(BUILT_IN_ROLES.map((r) => r.id));
    expect(roles.every((r) => r.builtIn)).toBe(true);
    expect(roles.find((r) => r.id === "super_admin")!.permissions).toEqual([]);
    expect(roles.find((r) => r.id === "support")!.permissions).toContain("workspaces.view_as");
  });

  it("cb_app has no privilege on the staff tables; the admin audit is append-only for cb_system too", async () => {
    for (const t of STAFF_TABLES) for (const p of ["SELECT", "INSERT", "UPDATE", "DELETE"]) expect(await has("cb_app", t, p), `cb_app ${p} ${t}`).toBe(false);
    expect(await has("cb_system", "admin_audit", "INSERT")).toBe(true);
    expect(await has("cb_system", "admin_audit", "SELECT")).toBe(true);
    expect(await has("cb_system", "admin_audit", "UPDATE")).toBe(false);
    expect(await has("cb_system", "admin_audit", "DELETE")).toBe(false);
    // a workspace transaction (cb_app) can't read staff or make anyone staff
    const w = await makeWorkspace(db.db);
    expect(await pgFailure(withWorkspace(db.db, w.id, (s) => s.tx.execute(sql`select * from staff`)))).toMatch(/permission denied/);
    expect(await pgFailure(withWorkspace(db.db, w.id, (s) => s.tx.execute(sql`insert into staff (id, user_id, role_id) values (gen_random_uuid(), 'x', 'super_admin')`)))).toMatch(/permission denied/);
    // audit rows can't be changed or removed
    const row = await withSystem(db.db, (s) => adminRepo.record(s, { staffUserId: null, staffLabel: "test", permission: "audit.view", action: "test", targetType: "none", at: NOW }));
    expect(await pgFailure(withSystem(db.db, (s) => s.tx.execute(sql`update admin_audit set reason = 'x' where id = ${row.id}`)))).toMatch(/permission denied/);
    expect(await pgFailure(withSystem(db.db, (s) => s.tx.execute(sql`delete from admin_audit where id = ${row.id}`)))).toMatch(/permission denied/);
  });

  it("grantStaff: the account must exist and the role too; grants, audits as the command line, re-grants", async () => {
    await expect(grantStaff(db.db, { email: "nobody@test.example", role: "super_admin" }, NOW)).rejects.toThrow(/signs up first/);
    const u = await makeUser(db.db, { email: "Boss@Test.example" });
    await expect(grantStaff(db.db, { email: "boss@test.example", role: "emperor" }, NOW)).rejects.toThrow(/no role "emperor"/);
    const r = await grantStaff(db.db, { email: "boss@test.example", role: "super_admin" }, NOW);
    expect(r).toMatchObject({ role: "super_admin", roleName: "Super admin", created: true });
    const st = await withSystem(db.db, (s) => adminRepo.staffFor(s, u.id));
    expect(st).toMatchObject({ roleId: "super_admin", disabledAt: null });
    const audit = await withSystem(db.db, (s) => adminRepo.auditPage(s, { target: u.id }, 1, 10));
    expect(audit.items[0]).toMatchObject({ staffUserId: null, staffLabel: "Command line", action: "staff.added", permission: "staff.manage", targetId: u.id });
    expect(audit.items[0].reason).toMatch(/command line/);
    // disabled, then granted again: back on, new role
    await withSystem(db.db, (s) => adminRepo.setStaffDisabled(s, u.id, NOW, NOW));
    expect(await grantStaff(db.db, { email: u.email, role: "support" }, NOW)).toMatchObject({ created: false, role: "support" });
    expect(await withSystem(db.db, (s) => adminRepo.staffFor(s, u.id))).toMatchObject({ roleId: "support", disabledAt: null });
  });

  it("the admin:grant command works end to end (a new process, the test database)", async () => {
    const u = await makeUser(db.db, { email: `cli-${Date.now()}@test.example` });
    const pkg = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
    const out = execFileSync(process.execPath, ["--import", "tsx", "src/cli.ts", "admin:grant", "--", "--email", u.email, "--role", "super_admin"], {
      cwd: pkg,
      env: { ...process.env, DATABASE_URL: db.url, DATABASE_ADMIN_URL: db.url, NODE_ENV: "test" },
      encoding: "utf8",
    });
    expect(out).toMatch(/is staff with the role Super admin/);
    expect(await withSystem(db.db, (s) => adminRepo.staffFor(s, u.id))).toMatchObject({ roleId: "super_admin" });
  }, 60_000);

  it("admin:totp (development only) reads the stored secret and gives the current code", async () => {
    const u = await makeUser(db.db, { email: `totp-${Date.now()}@test.example` });
    const secret = "abcdefghijklmnopqrstuvwxyz012345";
    const enc = await symmetricEncrypt({ key: "test-secret-0123456789-0123456789", data: secret });
    await withSystem(db.db, (s) => s.tx.insert(schema.twoFactors).values({ id: `tf-${u.id}`, userId: u.id, secret: enc, backupCodes: "x", verified: true }));
    const code = await devTotp(db.db, u.email, "test-secret-0123456789-0123456789");
    expect([totpCode(Buffer.from(secret), Date.now()), totpCode(Buffer.from(secret), Date.now() - 30_000)]).toContain(code);
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      await expect(devTotp(db.db, u.email, "x")).rejects.toThrow(/refused in production/);
    } finally {
      process.env.NODE_ENV = prev;
    }
  });

  it("the schedules skip a suspended workspace (due posts)", async () => {
    const w = await makeWorkspace(db.db, { status: "active", timezone: "UTC", currency: "EUR", locale: "en", defaultLanguage: "en", captionLanguages: ["en"] });
    await makeMember(db.db, w.id, "owner");
    const p = await makePost(db.db, w.id, "approved", { scheduledAt: new Date(NOW.getTime() - 60_000) });
    const due = () => withSystem(db.db, (s) => systemRepo.duePosts(s, NOW));
    expect((await due()).some((d) => d.postId === p.id)).toBe(true);
    await withSystem(db.db, (s) => adminRepo.setWorkspaceSuspended(s, w.id, NOW, NOW));
    expect((await due()).some((d) => d.postId === p.id)).toBe(false);
    await withSystem(db.db, (s) => adminRepo.setWorkspaceSuspended(s, w.id, null, NOW));
    expect((await due()).some((d) => d.postId === p.id)).toBe(true);
  });
});
