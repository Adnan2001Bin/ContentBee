/* B8 on the real API: connecting Facebook and Instagram through the REAL Meta plug-ins (recorded Graph responses):
   Meta's own login URL, the code exchanged on the server, no token in any answer, refused access, a state used twice;
   Meta's data-deletion and deauthorize callbacks (signature, no session, no CSRF, the status page); and public media
   links streamed through the API for a tunnel. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { uuidv7 } from "@contentbee/config";
import { schema, withSystem } from "@contentbee/db";
import { publicLink } from "@contentbee/media";
import { signRequest } from "@contentbee/platforms-server";
import { FAKE_APP, FAKE_IDS, fakeMeta } from "@contentbee/platforms-server/testing";
import { ConnectOutSchema, OAuthCandidateSchema } from "@contentbee/shared/contract";
import { eq } from "drizzle-orm";
import { Agent, makeHarness, ORIGIN, signUp, teamWorkspace, type Harness, type Role } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";
const META = { appId: FAKE_APP.appId, appSecret: FAKE_APP.appSecret, graphVersion: "v27.0" };

describe.skipIf(!run)("Meta on the real API (B8)", () => {
  let h: Harness;
  let people: Record<Role, Awaited<ReturnType<typeof signUp>>>;
  beforeAll(async () => {
    h = await makeHarness({ config: { meta: META } });
    const meta = fakeMeta({ appOrigin: ORIGIN });
    h.engine.adapters.register(meta.facebook);
    h.engine.adapters.register(meta.instagram);
    people = { owner: await signUp(h.app), editor: await signUp(h.app), approver: await signUp(h.app), viewer: await signUp(h.app) };
  });
  afterAll(async () => h?.close());

  const owner = async () => {
    const t = await teamWorkspace(h.db.db, people, { planId: "growth", timezone: "UTC" });
    const a = new Agent(h.app);
    a.cookies = new Map(people.owner.agent.cookies);
    a.workspace = t.ws.id;
    return { ws: t.ws, a };
  };

  async function connect(a: Agent, platform: "facebook" | "instagram", pick: string) {
    const c = ConnectOutSchema.parse((await a.post("/v1/accounts/connect", { platform })).json());
    const url = new URL(c.redirectUrl);
    expect(url.origin + url.pathname).toBe("https://www.facebook.com/v27.0/dialog/oauth");
    expect(url.searchParams.get("state")).toBe(c.state);
    expect(url.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/app/oauth/${platform}`);
    const done = await a.post("/v1/accounts/connect/complete", { platform, state: c.state, code: "AQB-real-code" });
    expect(done.statusCode, done.body).toBe(200);
    expect(done.body).not.toMatch(/PAGE-TOKEN|USER-TOKEN|secret|ownerId/);
    const cands = done.json().map((x: unknown) => OAuthCandidateSchema.parse(x));
    const chosen = cands.find((x: { id: string }) => x.id === pick)!;
    const add = await a.post("/v1/accounts", { platform, pendingId: chosen.pendingId, externalId: chosen.id });
    expect(add.statusCode, add.body).toBe(200);
    expect(add.body).not.toMatch(/PAGE-TOKEN|platformUserId|10000000000000001/);
    return { cands, account: add.json() as { id: string; name: string } };
  }

  it("connects a Page and an Instagram account through Meta's own login; tokens never leave the server", async () => {
    const { ws, a } = await owner();
    const fb = await connect(a, "facebook", FAKE_IDS.page);
    expect(fb.cands.map((c: { name: string }) => c.name)).toEqual(["Fashion Store Test Page", "Second Test Page"]);
    const ig = await connect(a, "instagram", FAKE_IDS.ig);
    expect(ig.cands).toHaveLength(1);
    const list = await a.get("/v1/accounts");
    expect(list.json().map((x: { platform: string; health: string }) => [x.platform, x.health]).sort()).toEqual([["facebook", "connected"], ["instagram", "connected"]]);
    expect(list.body).not.toMatch(/PAGE-TOKEN|platformUserId/);
    const rows = await withSystem(h.db.db, (s) => s.tx.select().from(schema.socialAccounts).where(eq(schema.socialAccounts.workspaceId, ws.id)));
    expect(rows.every((r) => r.platformUserId === FAKE_IDS.user && r.tokenCiphertext)).toBe(true);
  });

  it("refused access connects nothing; a login state works once", async () => {
    const { a } = await owner();
    const c = ConnectOutSchema.parse((await a.post("/v1/accounts/connect", { platform: "facebook" })).json());
    const denied = await a.post("/v1/accounts/connect/complete", { platform: "facebook", state: c.state, code: "denied" });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error.code).toBe("permission_denied");
    const again = await a.post("/v1/accounts/connect/complete", { platform: "facebook", state: c.state, code: "AQB-real-code" });
    expect(again.statusCode).toBe(422);
    expect(again.json().error.code).toBe("invalid");
    expect((await a.get("/v1/accounts")).json()).toEqual([]);
  });

  /** What Meta sends: a form with signed_request, from Meta's servers (no session, no CSRF header, another origin). */
  const fromMeta = (path: string, signed: string) =>
    h.app.inject({ method: "POST", url: path, headers: { "content-type": "application/x-www-form-urlencoded", origin: "https://www.facebook.com" }, payload: `signed_request=${encodeURIComponent(signed)}` });

  it("Meta's data-deletion callback: verified, every account of that login disconnected and wiped, a status page to check", async () => {
    const { ws, a } = await owner();
    await connect(a, "facebook", FAKE_IDS.page);
    const res = await fromMeta("/v1/webhooks/meta/data-deletion", signRequest({ user_id: FAKE_IDS.user, issued_at: 1775487600 }, FAKE_APP.appSecret));
    expect(res.statusCode, res.body).toBe(200);
    const { url, confirmation_code } = res.json() as { url: string; confirmation_code: string };
    expect(confirmation_code).toMatch(/^[A-F0-9]{18}$/);
    expect(url).toBe(`${ORIGIN}/data-deletion?code=${confirmation_code}`);
    expect((await a.get("/v1/accounts")).json()).toEqual([]);
    const rows = await withSystem(h.db.db, (s) => s.tx.select().from(schema.socialAccounts).where(eq(schema.socialAccounts.workspaceId, ws.id)));
    expect(rows.every((r) => !r.tokenCiphertext && r.name === "Removed account" && !r.platformUserId)).toBe(true);
    const [req] = await withSystem(h.db.db, (s) => s.tx.select().from(schema.platformDataRequests).where(eq(schema.platformDataRequests.confirmationCode, confirmation_code)));
    expect(req).toMatchObject({ kind: "deletion", status: "done" });
    expect(req.platformUserHash).not.toContain(FAKE_IDS.user);

    const status = await h.app.inject({ method: "GET", url: `/v1/public/data-deletion/${confirmation_code}` });
    expect(status.json()).toMatchObject({ code: confirmation_code, status: "done" });
    expect(status.body).not.toMatch(/facebook|Fashion|account/i);
    expect((await h.app.inject({ method: "GET", url: "/v1/public/data-deletion/0123456789ABCDEF01" })).statusCode).toBe(404);
  });

  it("refuses a callback that isn't signed with our app secret, or isn't signed at all", async () => {
    expect((await fromMeta("/v1/webhooks/meta/data-deletion", signRequest({ user_id: FAKE_IDS.user }, "someone-elses-secret"))).statusCode).toBe(403);
    expect((await fromMeta("/v1/webhooks/meta/data-deletion", "not.signed")).statusCode).toBe(403);
    const json = await h.app.inject({ method: "POST", url: "/v1/webhooks/meta/data-deletion", payload: { signed_request: "x" } });
    expect(json.statusCode).toBe(403);
  });

  it("Meta's deauthorize callback disconnects the accounts but keeps the profile", async () => {
    const { ws, a } = await owner();
    await connect(a, "instagram", FAKE_IDS.ig);
    const res = await fromMeta("/v1/webhooks/meta/deauthorize", signRequest({ user_id: FAKE_IDS.user }, FAKE_APP.appSecret));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    const rows = await withSystem(h.db.db, (s) => s.tx.select().from(schema.socialAccounts).where(eq(schema.socialAccounts.workspaceId, ws.id)));
    expect(rows.every((r) => r.disconnectedAt && !r.tokenCiphertext && r.name === "Fashion Store")).toBe(true);
  });
});

describe.skipIf(!run)("without a Meta app, and with streamed media links (B8)", () => {
  let h: Harness;
  beforeAll(async () => {
    h = await makeHarness({ config: { publicMediaStream: true } });
  });
  afterAll(async () => h?.close());

  it("Meta's callbacks don't exist when no Meta app is configured", async () => {
    const res = await h.app.inject({ method: "POST", url: "/v1/webhooks/meta/data-deletion", headers: { "content-type": "application/x-www-form-urlencoded" }, payload: "signed_request=x.y" });
    expect(res.statusCode).toBe(404);
  });

  it("a public media link sends the file itself while it lasts (tunnel testing), then not_found", async () => {
    const people = { owner: await signUp(h.app), editor: await signUp(h.app), approver: await signUp(h.app), viewer: await signUp(h.app) };
    const t = await teamWorkspace(h.db.db, people);
    const id = uuidv7();
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    await h.store.put(`media/${id}.jpg`, bytes, "image/jpeg");
    await withSystem(h.db.db, (s) => s.tx.insert(schema.mediaAssets).values({ id, workspaceId: t.ws.id, kind: "image", source: "upload", storageKey: `media/${id}.jpg`, mime: "image/jpeg", bytes: bytes.length, width: 1080, height: 1350, status: "ready" }));
    const { url } = await publicLink({ db: h.db.db, store: h.store, clock: h.clock, appOrigin: ORIGIN }, t.ws.id, id);
    const path = new URL(url).pathname;
    const res = await h.app.inject({ method: "GET", url: path });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("image/jpeg");
    expect(res.rawPayload.equals(bytes)).toBe(true);
    h.clock.tick(31 * 60_000);
    expect((await h.app.inject({ method: "GET", url: path })).statusCode).toBe(404);
  });
});
