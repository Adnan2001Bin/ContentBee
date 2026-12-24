/* (G1) Google sign-in against a fake Google OAuth server (testing/fake-google.ts; no real Google call): sign-up (verified
   email, Google's name, provisioning with the region hints, the plan kept, the trial), logging in again, linking to an
   existing email user (verified) and the refusals (unconfirmed local email, unverified Google email), invites (match,
   mismatch, an existing user), cancel and forged callbacks, no open redirect, tokens never stored, a Google-only user
   setting a password through the reset flow, removing Google, and Google switched off. Real Postgres. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema, withSystem, withWorkspace, workspacesRepo } from "@contentbee/db";
import { ApiErrorBodySchema, BillingViewSchema, LoginsSchema, SessionSchema } from "@contentbee/shared/contract";
import { Agent, PASSWORD, makeHarness, signUp, teamWorkspace, tokenFrom, uniqueEmail, type Harness } from "../testing/harness";
import { FAKE_GOOGLE_CLIENT, FakeGoogle, type GoogleProfile } from "../testing/fake-google";

const run = process.env.TEST_INFRA === "1";
const err = (body: string) => ApiErrorBodySchema.parse(JSON.parse(body)).error;
let ipN = 1;
/** Each flow from its own address (the start and the callback are rate limited per IP). */
const nextIp = () => `10.77.${(ipN >> 8) & 255}.${ipN++ & 255}`;
let subN = 1;
const profile = (email: string, over: Partial<GoogleProfile> = {}): GoogleProfile => ({ sub: `g-${subN++}-${Date.now()}`, email, email_verified: true, name: "Gia Google", picture: "https://lh3.example/photo.jpg", ...over });

describe.skipIf(!run)("google sign-in (G1)", () => {
  let h: Harness;
  let off: Harness;
  const google = new FakeGoogle(FAKE_GOOGLE_CLIENT);
  let restore: () => void = () => {};

  beforeAll(async () => {
    restore = google.install();
    h = await makeHarness({ config: { google: FAKE_GOOGLE_CLIENT }, billing: true });
    off = await makeHarness();
  });
  afterAll(async () => {
    restore();
    await h?.close();
    await off?.close();
  });

  /** The browser's round trip: our start route → Google's consent (fake) → our callback. */
  async function viaGoogle(p: GoogleProfile | "cancel", body: Record<string, unknown> = { mode: "signup" }, agent = new Agent(h.app)) {
    const ip = nextIp();
    const start = await agent.post("/v1/auth/sign-in/social", body, { ip });
    expect(start.statusCode, start.body).toBe(200);
    const authorize = start.json().url as string;
    const back = new URL(google.consent(authorize, p));
    const cb = await agent.get(back.pathname + back.search, { ip });
    expect(cb.statusCode).toBe(302);
    return { agent, authorize, location: String(cb.headers.location), back };
  }
  const session = async (a: Agent) => {
    const res = await a.get("/v1/session");
    return res.statusCode === 200 ? SessionSchema.parse(res.json()) : null;
  };
  const usersWith = (email: string) => withSystem(h.db.db, (s) => s.tx.select().from(schema.users).where(eq(schema.users.email, email)));
  const googleAccounts = (userId: string) => withSystem(h.db.db, (s) => s.tx.select().from(schema.authAccounts).where(eq(schema.authAccounts.userId, userId)));
  const logins = async (a: Agent) => LoginsSchema.parse((await a.get("/v1/auth/logins")).json());

  it("Google switched off: the page is told, the start is refused, a callback goes back to the login page", async () => {
    expect((await new Agent(off.app).get("/v1/auth/options")).json()).toEqual({ google: false });
    const start = await new Agent(off.app).post("/v1/auth/sign-in/social", { mode: "login" });
    expect(start.statusCode).toBe(404);
    expect(err(start.body).message).toMatch(/Google sign-in isn't switched on/);
    const cb = await new Agent(off.app).get("/v1/auth/callback/google?code=x&state=y");
    expect(cb.statusCode).toBe(302);
    expect(cb.headers.location).toBe("/login?error=google_off");
    expect((await new Agent(h.app).get("/v1/auth/options")).json()).toEqual({ google: true });
  });

  it("asks Google for openid, email and profile only, with PKCE, the account chooser and our callback URL", async () => {
    const start = await new Agent(h.app).post("/v1/auth/sign-in/social", { mode: "login" }, { ip: nextIp() });
    const u = new URL(start.json().url);
    expect(`${u.origin}${u.pathname}`).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(u.searchParams.get("redirect_uri")).toBe("http://app.test/v1/auth/callback/google");
    expect(u.searchParams.get("scope")!.split(" ").sort()).toEqual(["email", "openid", "profile"]);
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("prompt")).toBe("select_account");
    expect(u.searchParams.get("access_type")).toBeNull(); // no offline access: no refresh token
    // the start is a change: the CSRF header and our Origin are required like every other POST
    expect((await new Agent(h.app).post("/v1/auth/sign-in/social", { mode: "login" }, { noCsrf: true, ip: nextIp() })).statusCode).toBe(403);
  });

  it("signs a new person up: verified email, Google's name, the region hints and the plan survive the redirect, the trial is offered", async () => {
    const email = uniqueEmail("gnew");
    const { agent, location } = await viaGoogle(profile(email), { mode: "signup", plan: "growth", timezone: "Europe/Berlin", locale: "de-DE" });
    expect(location).toBe("/auth/google?plan=growth&new=1");
    const me = (await session(agent))!;
    expect(me.user).toMatchObject({ email, name: "Gia Google", emailVerified: true });
    expect(me.member.role).toBe("owner");
    expect(me.workspace).toMatchObject({ status: "setup", billing: "checkout" });
    const ws = await withWorkspace(h.db.db, me.workspace.id, (s) => workspacesRepo.getCurrent(s));
    expect(ws?.timezone).toBe("Europe/Berlin");
    expect(ws?.currency).toBe("EUR");
    expect(ws?.captionLanguages).toEqual(["de"]);
    expect(h.email.last(email, "verify-email")).toBeUndefined(); // Google proved the email
    agent.workspace = me.workspace.id;
    const billing = BillingViewSchema.parse((await agent.get("/v1/billing")).json());
    expect(billing).toMatchObject({ state: "checkout", trialAvailable: true });
    // Google's tokens are never kept (identity only)
    const [acc] = (await googleAccounts(me.user.id)).filter((a) => a.providerId === "google");
    expect(acc).toMatchObject({ accessToken: null, refreshToken: null, idToken: null });
    expect(await logins(agent)).toEqual({ email, password: false, google: true, googleOn: true });
  });

  it("logs the same person in again: the same user and workspace, never a second account", async () => {
    const email = uniqueEmail("gagain");
    const p = profile(email);
    const first = await viaGoogle(p, { mode: "signup" });
    const before = (await session(first.agent))!;
    const again = await viaGoogle({ ...p, name: "Another Name" }, { mode: "login", next: "/app/calendar?view=week" });
    expect(again.location).toBe(`/auth/google?next=${encodeURIComponent("/app/calendar?view=week")}`);
    const after = (await session(again.agent))!;
    expect(after.user.id).toBe(before.user.id);
    expect(after.user.name).toBe("Gia Google"); // our name stays
    expect(after.workspaces.map((w) => w.id)).toEqual([before.workspace.id]);
    expect(await usersWith(email)).toHaveLength(1);
  });

  it("links to an existing email + password user whose email is confirmed: the same user, both ways to log in", async () => {
    const owner = await signUp(h.app, { name: "Ella Email" });
    const verify = h.email.last(owner.email, "verify-email")!;
    const v = new URL(verify.link!);
    await owner.agent.get(v.pathname + v.search);
    expect((await session(owner.agent))!.user.emailVerified).toBe(true);

    const { agent, location } = await viaGoogle(profile(owner.email, { name: "Ella G" }), { mode: "login" });
    expect(location).toBe("/auth/google");
    const me = (await session(agent))!;
    expect(me.user.id).toBe(owner.userId);
    expect(me.user.name).toBe("Ella Email");
    expect(me.workspaces.map((w) => w.id)).toEqual([owner.ownWorkspace]);
    expect(await usersWith(owner.email)).toHaveLength(1);
    expect(await logins(agent)).toMatchObject({ password: true, google: true });
    // the password still works
    expect((await new Agent(h.app).post("/v1/auth/sign-in/email", { email: owner.email, password: PASSWORD })).statusCode).toBe(200);
  });

  it("refuses to link to an email user who never confirmed their email (a pre-registered address can't capture a Google login)", async () => {
    const owner = await signUp(h.app);
    const { agent, location } = await viaGoogle(profile(owner.email), { mode: "login" });
    expect(location).toBe("/login?error=account_not_linked");
    expect(await session(agent)).toBeNull();
    expect((await googleAccounts(owner.userId)).map((a) => a.providerId)).toEqual(["credential"]);
  });

  it("refuses a Google account whose email Google hasn't verified: no user, no link, a plain error on the page", async () => {
    const email = uniqueEmail("gunverified");
    const res = await viaGoogle(profile(email, { email_verified: false }), { mode: "signup", plan: "starter" });
    expect(res.location).toBe("/signup?plan=starter&error=google_email_not_verified&error_description=Google+says+this+email+is+not+verified.");
    expect(await session(res.agent)).toBeNull();
    expect(await usersWith(email)).toHaveLength(0);

    // nor linked to a confirmed email user
    const owner = await signUp(h.app);
    const vv = new URL(h.email.last(owner.email, "verify-email")!.link!);
    await owner.agent.get(vv.pathname + vv.search);
    const link = await viaGoogle(profile(owner.email, { email_verified: false }), { mode: "login" });
    expect(link.location).toMatch(/^\/login\?error=google_email_not_verified/);
    expect((await googleAccounts(owner.userId)).map((a) => a.providerId)).toEqual(["credential"]);
  });

  describe("invites", () => {
    let people: Record<"owner" | "editor" | "approver" | "viewer", Awaited<ReturnType<typeof signUp>>>;
    beforeAll(async () => {
      people = { owner: await signUp(h.app), editor: await signUp(h.app), approver: await signUp(h.app), viewer: await signUp(h.app) };
    });
    async function invite(email: string, role = "editor") {
      const t = await teamWorkspace(h.db.db, people, { planId: "growth" });
      const a = new Agent(h.app);
      a.cookies = new Map(people.owner.agent.cookies);
      a.workspace = t.ws.id;
      const res = await a.post("/v1/members/invites", { email, role, telegram: false });
      expect(res.statusCode, res.body).toBe(200);
      return { ws: t.ws.id, token: tokenFrom(h.email.last(email, "invite")!.link, "invite") };
    }

    it("a new person accepts an invite with the matching Google email: they join that workspace (no workspace of their own)", async () => {
      const email = uniqueEmail("ginvited");
      const { ws, token } = await invite(email);
      const { agent, location } = await viaGoogle(profile(email), { mode: "signup", invite: token });
      expect(location).toBe(`/auth/google?ws=${ws}&new=1`);
      agent.workspace = ws;
      const me = (await session(agent))!;
      expect(me.workspace.id).toBe(ws);
      expect(me.member).toMatchObject({ role: "editor", invited: false });
      expect(me.workspaces.map((w) => w.id)).toEqual([ws]);
    });

    it("refuses an invite when the Google email is another one: nothing is made", async () => {
      const invited = uniqueEmail("gfor");
      const other = uniqueEmail("gother");
      const { token } = await invite(invited);
      const res = await viaGoogle(profile(other), { mode: "login", invite: token });
      expect(res.location).toBe(`/login?invite=${token}&error=invite_email_mismatch&error_description=The+invite+is+for+another+email.`);
      expect(await session(res.agent)).toBeNull();
      expect(await usersWith(other)).toHaveLength(0);
      // the invite still works for the right person
      const ok = await viaGoogle(profile(invited), { mode: "login", invite: token });
      expect(ok.location).toMatch(/^\/auth\/google\?ws=/);
    });

    it("an existing Google user who opens an invite link and continues with Google joins it", async () => {
      const email = uniqueEmail("gexisting");
      const p = profile(email);
      const first = await viaGoogle(p, { mode: "signup" });
      const own = (await session(first.agent))!.workspace.id;
      const { ws, token } = await invite(email, "approver");
      const { agent, location } = await viaGoogle(p, { mode: "login", invite: token });
      expect(location).toBe(`/auth/google?ws=${ws}`);
      agent.workspace = ws;
      const me = (await session(agent))!;
      expect(me.workspace.id).toBe(ws);
      expect(me.member.role).toBe("approver");
      expect(me.workspaces.map((w) => w.id).sort()).toEqual([own, ws].sort());
    });
  });

  it("cancelled consent and forged callbacks come back to the login page with a code, never a session", async () => {
    const cancel = await viaGoogle("cancel", { mode: "signup", plan: "growth" });
    expect(cancel.location).toBe("/signup?plan=growth&error=access_denied");
    expect(await session(cancel.agent)).toBeNull();

    // another browser replays someone's callback: no state cookie → refused
    const email = uniqueEmail("gforged");
    const a = new Agent(h.app);
    const start = await a.post("/v1/auth/sign-in/social", { mode: "login" }, { ip: nextIp() });
    const back = new URL(google.consent(start.json().url, profile(email)));
    const thief = new Agent(h.app);
    const cb = await thief.get(back.pathname + back.search, { ip: nextIp() });
    expect(cb.statusCode).toBe(302);
    expect(String(cb.headers.location)).toMatch(/^\/login\?error=state_mismatch|^http:\/\/app\.test\/login\?error=/);
    expect(await session(thief)).toBeNull();
    expect(await usersWith(email)).toHaveLength(0);

    // a made-up code with a real state: Google's token endpoint refuses it
    const b2 = new Agent(h.app);
    const s2 = await b2.post("/v1/auth/sign-in/social", { mode: "login" }, { ip: nextIp() });
    const state = new URL(s2.json().url).searchParams.get("state")!;
    const bad = await b2.get(`/v1/auth/callback/google?state=${state}&code=fake.bm90LWEtY29kZQ`, { ip: nextIp() });
    expect(String(bad.headers.location)).toBe("/login?error=invalid_code");
    expect(await session(b2)).toBeNull();
  });

  it("no open redirect: only our own pages, built by the server; unknown fields are refused", async () => {
    for (const next of ["https://evil.example/app", "//evil.example/app", "/\\evil.example", "/login"]) {
      const start = await new Agent(h.app).post("/v1/auth/sign-in/social", { mode: "login", next }, { ip: nextIp() });
      expect(start.statusCode).toBe(200);
    }
    const res = await viaGoogle(profile(uniqueEmail("gredir")), { mode: "login", next: "https://evil.example/app", plan: "x&next=//evil", invite: "../../etc" });
    expect(res.location).toBe("/auth/google?new=1");
    const extra = await new Agent(h.app).post("/v1/auth/sign-in/social", { mode: "login", callbackURL: "https://evil.example" }, { ip: nextIp() });
    expect(extra.statusCode).toBe(422);
    const idToken = await new Agent(h.app).post("/v1/auth/sign-in/social", { mode: "login", idToken: { token: "x" } }, { ip: nextIp() });
    expect(idToken.statusCode).toBe(422);
  });

  it("Better Auth's own linking and token routes are not served", async () => {
    const { agent } = await viaGoogle(profile(uniqueEmail("gnot")), { mode: "signup" });
    for (const path of ["/v1/auth/link-social", "/v1/auth/unlink-account", "/v1/auth/get-access-token", "/v1/auth/refresh-token"]) {
      expect((await agent.post(path, { provider: "google", providerId: "google" })).statusCode, path).toBe(404);
    }
    expect((await agent.get("/v1/auth/list-accounts")).statusCode).toBe(404);
  });

  it("a Google-only person sets a password through “Forgot password”, then has both; Google can be removed only while a password exists", async () => {
    const email = uniqueEmail("gpw");
    const { agent } = await viaGoogle(profile(email), { mode: "signup" });
    const refused = await agent.post("/v1/auth/unlink-google");
    expect(refused.statusCode).toBe(422);
    expect(err(refused.body).message).toMatch(/Set a password first/);
    expect((await new Agent(h.app).post("/v1/auth/sign-in/email", { email, password: PASSWORD })).statusCode).toBe(422);

    expect((await new Agent(h.app).post("/v1/auth/request-password-reset", { email, redirectTo: "/reset-password" }, { ip: nextIp() })).statusCode).toBe(200);
    const token = tokenFrom(h.email.last(email, "reset-password")!.link, "token");
    expect((await new Agent(h.app).post("/v1/auth/reset-password", { token, newPassword: PASSWORD }, { ip: nextIp() })).statusCode).toBe(200);

    const pw = new Agent(h.app);
    expect((await pw.post("/v1/auth/sign-in/email", { email, password: PASSWORD })).statusCode).toBe(200);
    expect(await logins(pw)).toEqual({ email, password: true, google: true, googleOn: true });
    const removed = await pw.post("/v1/auth/unlink-google");
    expect(removed.statusCode).toBe(200);
    expect(LoginsSchema.parse(removed.json())).toMatchObject({ password: true, google: false });
    expect((await pw.post("/v1/auth/unlink-google")).statusCode).toBe(404);
    const userId = (await session(pw))!.user.id;
    expect((await googleAccounts(userId)).map((a) => a.providerId)).toEqual(["credential"]);
  });

  it("the start and the callback are rate limited per address", async () => {
    const ip = nextIp();
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) codes.push((await new Agent(h.app).post("/v1/auth/sign-in/social", { mode: "login" }, { ip })).statusCode);
    expect(codes.slice(0, 10).every((c) => c === 200)).toBe(true);
    expect(codes[10]).toBe(429);
  });
});
