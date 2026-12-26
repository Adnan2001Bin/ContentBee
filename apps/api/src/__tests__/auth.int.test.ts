/* Sign-up, log in, log out, email verification, password reset, session expiry, CSRF and auth rate limits
   (specs/backend/testing.md §4, B3). Real Postgres; email and clock are fakes. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema, withSystem, withWorkspace, workspacesRepo } from "@contentbee/db";
import { BRAND } from "@contentbee/shared/brand";
import { ApiErrorBodySchema, SessionSchema } from "@contentbee/shared/contract";
import { Agent, PASSWORD, makeHarness, signUp, tokenFrom, uniqueEmail, type Harness } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";

describe.skipIf(!run)("auth", () => {
  let h: Harness;
  beforeAll(async () => {
    h = await makeHarness();
  });
  afterAll(async () => h?.close());

  const errorOf = (body: string) => ApiErrorBodySchema.parse(JSON.parse(body)).error;

  describe("sign up", () => {
    it("creates the user, a setup workspace with a region guessed from the browser, the owner member, and sends a verification email", async () => {
      const email = uniqueEmail("owner");
      const { agent, ownWorkspace } = await signUp(h.app, { email, name: "Ada Shop", timezone: "Europe/Berlin", locale: "de-DE" });
      const me = SessionSchema.parse((await agent.get("/v1/session")).json());
      expect(me.user.email).toBe(email);
      expect(me.user.emailVerified).toBe(false);
      expect(me.member.role).toBe("owner");
      expect(me.workspace.status).toBe("setup");
      expect(me.workspaces).toHaveLength(1);
      const ws = await withWorkspace(h.db.db, ownWorkspace, (s) => workspacesRepo.getCurrent(s));
      expect(ws?.timezone).toBe("Europe/Berlin");
      expect(ws?.currency).toBe("EUR");
      expect(ws?.captionLanguages).toEqual(["de"]);
      const mail = h.email.last(email, "verify-email")!;
      expect(mail.link).toContain("/v1/auth/verify-email");
      // (BR1) the app puts the brand on every email it sends: the sender, and an HTML version with the link as a button
      expect(mail.from).toBe(`${BRAND.name} <${BRAND.email.sender}>`);
      expect(mail.html).toContain("Confirm your email</a>");
    });

    it("falls back to the first region when the browser says nothing useful", async () => {
      const { ownWorkspace } = await signUp(h.app, { timezone: "Not/AZone", locale: "xx" });
      const ws = await withWorkspace(h.db.db, ownWorkspace, (s) => workspacesRepo.getCurrent(s));
      expect(ws?.timezone).toBeTruthy();
      expect(ws?.status).toBe("setup");
    });

    it("refuses weak passwords with the same message the form shows", async () => {
      const a = new Agent(h.app);
      const short = await a.post("/v1/auth/sign-up/email", { name: "X", email: uniqueEmail(), password: "short" });
      expect(short.statusCode).toBe(422);
      expect(errorOf(short.body)).toMatchObject({ code: "invalid", message: "Use 10 or more characters." });
      const common = await a.post("/v1/auth/sign-up/email", { name: "X", email: uniqueEmail(), password: "password123" });
      expect(errorOf(common.body).message).toMatch(/too easy to guess/);
    });

    it("answers conflict for an email that already has an account", async () => {
      const email = uniqueEmail();
      await signUp(h.app, { email });
      const again = await new Agent(h.app).post("/v1/auth/sign-up/email", { name: "Y", email: email.toUpperCase(), password: PASSWORD });
      expect(again.statusCode).toBe(409);
      expect(errorOf(again.body)).toMatchObject({ code: "conflict", message: "There's already an account with this email." });
    });
  });

  describe("log in and out", () => {
    it("logs in with the right password, and gives the same answer for a wrong password and an unknown email", async () => {
      const { email } = await signUp(h.app);
      const a = new Agent(h.app);
      const ok = await a.post("/v1/auth/sign-in/email", { email, password: PASSWORD });
      expect(ok.statusCode).toBe(200);
      expect([...a.cookies.keys()].some((k) => k.startsWith("cb.") && k.includes("session_token"))).toBe(true);
      expect((await a.get("/v1/session")).statusCode).toBe(200);

      const wrong = await new Agent(h.app).post("/v1/auth/sign-in/email", { email, password: "not the password" });
      const unknown = await new Agent(h.app).post("/v1/auth/sign-in/email", { email: uniqueEmail("nobody"), password: PASSWORD });
      expect(wrong.statusCode).toBe(422);
      expect(errorOf(wrong.body)).toEqual(errorOf(unknown.body).message === errorOf(wrong.body).message ? errorOf(wrong.body) : { never: true });
      expect(errorOf(wrong.body).message).toBe("That email and password don't match.");
    });

    it("the session cookie is HttpOnly and SameSite=Lax", async () => {
      const { email } = await signUp(h.app);
      const res = await new Agent(h.app).post("/v1/auth/sign-in/email", { email, password: PASSWORD });
      const cookie = ([] as string[]).concat(res.headers["set-cookie"] ?? []).find((c) => c.includes("session_token"))!;
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=Lax/i);
    });

    it("log out ends the session", async () => {
      const { agent } = await signUp(h.app);
      expect((await agent.post("/v1/auth/sign-out")).statusCode).toBe(200);
      const after = await agent.get("/v1/session");
      expect(after.statusCode).toBe(401);
      expect(errorOf(after.body).code).toBe("unauthenticated");
    });

    it("an expired session is refused", async () => {
      const { agent, userId } = await signUp(h.app);
      await withSystem(h.db.db, (s) => s.tx.update(schema.sessions).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.sessions.userId, userId)));
      expect((await agent.get("/v1/session")).statusCode).toBe(401);
    });

    it("no cookie means 401 on every member route", async () => {
      const a = new Agent(h.app);
      for (const url of ["/v1/session", "/v1/members", "/v1/workspace", "/v1/clients"]) expect((await a.get(url, { workspace: "019d0000-0000-7000-8000-000000000000" })).statusCode).toBe(401);
    });
  });

  describe("email verification", () => {
    it("the emailed link verifies the email", async () => {
      const { agent, email } = await signUp(h.app);
      const link = h.email.last(email, "verify-email")!.link!;
      const u = new URL(link);
      const res = await agent.get(u.pathname + u.search);
      expect(res.statusCode).toBeLessThan(400);
      expect(SessionSchema.parse((await agent.get("/v1/session")).json()).user.emailVerified).toBe(true);
    });

    it("a made-up token is refused", async () => {
      const res = await new Agent(h.app).get("/v1/auth/verify-email?token=nonsense");
      expect(res.statusCode).toBeGreaterThanOrEqual(300);
      expect(res.statusCode).not.toBe(200);
    });
  });

  describe("password reset", () => {
    it("always answers 'sent' (no account enumeration) and only emails real accounts", async () => {
      const nobody = uniqueEmail("ghost");
      const res = await new Agent(h.app).post("/v1/auth/request-password-reset", { email: nobody, redirectTo: "/reset-password" });
      expect(res.statusCode).toBe(200);
      expect(h.email.last(nobody)).toBeUndefined();
    });

    it("resets with the emailed token, signs out every session, and the old password stops working", async () => {
      const { agent, email } = await signUp(h.app);
      await new Agent(h.app).post("/v1/auth/request-password-reset", { email, redirectTo: "https://evil.example/steal" });
      const link = h.email.last(email, "reset-password")!.link!;
      expect(link).not.toContain("evil.example");
      const token = tokenFrom(link, "token");

      const weak = await new Agent(h.app).post("/v1/auth/reset-password", { token, newPassword: "1234567890" });
      expect(errorOf(weak.body).code).toBe("invalid");

      const reset = await new Agent(h.app).post("/v1/auth/reset-password", { token, newPassword: "a brand new sentence" });
      expect(reset.statusCode).toBe(200);
      expect((await agent.get("/v1/session")).statusCode).toBe(401);
      expect((await new Agent(h.app).post("/v1/auth/sign-in/email", { email, password: PASSWORD })).statusCode).toBe(422);
      expect((await new Agent(h.app).post("/v1/auth/sign-in/email", { email, password: "a brand new sentence" })).statusCode).toBe(200);

      const reused = await new Agent(h.app).post("/v1/auth/reset-password", { token, newPassword: "yet another sentence" });
      expect(errorOf(reused.body).code).toBe("invalid");
    });
  });

  describe("CSRF", () => {
    it("refuses a change without the CSRF header or from another origin", async () => {
      const { agent } = await signUp(h.app);
      const noHeader = await agent.post("/v1/auth/sign-out", {}, { noCsrf: true });
      expect(noHeader.statusCode).toBe(403);
      const otherSite = await agent.post("/v1/auth/sign-out", {}, { headers: { origin: "https://evil.example" } });
      expect(otherSite.statusCode).toBe(403);
      expect((await agent.get("/v1/session")).statusCode).toBe(200);
    });
  });

  describe("rate limits", () => {
    it("blocks the 11th sign-in try for the same email within 10 minutes, with Retry-After", async () => {
      const { email } = await signUp(h.app);
      const a = new Agent(h.app);
      const ip = "203.0.113.9";
      for (let i = 0; i < 10; i++) expect((await a.post("/v1/auth/sign-in/email", { email, password: "wrong wrong wrong" }, { ip })).statusCode).toBe(422);
      const blocked = await a.post("/v1/auth/sign-in/email", { email, password: PASSWORD }, { ip });
      expect(blocked.statusCode).toBe(429);
      expect(errorOf(blocked.body).code).toBe("rate_limited");
      expect(blocked.headers["retry-after"]).toBeDefined();
      // Another email from the same place is still fine.
      const other = await signUp(h.app);
      expect((await new Agent(h.app).post("/v1/auth/sign-in/email", { email: other.email, password: PASSWORD }, { ip })).statusCode).toBe(200);
    });
  });
});
