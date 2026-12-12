/* The team: invites (send, accept by sign-up and by a signed-in user, wrong email, expired, resend), roles, the last
   owner, removing someone (access ends at once), ownership transfer, Telegram unlink and the audit rows. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditRepo, schema, withSystem, withWorkspace } from "@contentbee/db";
import { makeMember, makeWorkspace } from "@contentbee/db/testing";
import { ApiErrorBodySchema, MemberSchema, SessionSchema } from "@contentbee/shared/contract";
import { Agent, makeHarness, membersOf, signUp, teamWorkspace, tokenFrom, uniqueEmail, type Harness, type Role } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";

describe.skipIf(!run)("members", () => {
  let h: Harness;
  let people: Record<Role, Awaited<ReturnType<typeof signUp>>>;
  beforeAll(async () => {
    h = await makeHarness();
    people = {
      owner: await signUp(h.app, { name: "Olive Owner" }),
      editor: await signUp(h.app, { name: "Eddie Editor" }),
      approver: await signUp(h.app, { name: "Ada Approver" }),
      viewer: await signUp(h.app, { name: "Vic Viewer" }),
    };
  });
  afterAll(async () => h?.close());

  const err = (body: string) => ApiErrorBodySchema.parse(JSON.parse(body)).error;
  /** A fresh team (growth plan: enough seats) and the owner's browser pointed at it. */
  const team = async (plan = "growth") => {
    const t = await teamWorkspace(h.db.db, people, { planId: plan });
    const as = (role: Role) => {
      const a = new Agent(h.app);
      a.cookies = new Map(people[role].agent.cookies);
      a.workspace = t.ws.id;
      return a;
    };
    return { ...t, as };
  };
  const auditWhat = async (ws: string) => (await withWorkspace(h.db.db, ws, (s) => auditRepo.list(s))).map((e) => (e.detail as { what: string }).what);

  it("lists the team in the mock's Member shape, with the user's own name", async () => {
    const t = await team();
    const res = await t.as("viewer").get("/v1/members");
    expect(res.statusCode).toBe(200);
    const list = MemberSchema.array().parse(res.json());
    expect(list.map((m) => m.role)).toEqual(["owner", "editor", "approver", "viewer"]);
    expect(list[0].name).toBe("Olive Owner");
    expect(list[0].initials).toBe("OO");
    expect(list.every((m) => !m.invited)).toBe(true);
  });

  describe("invites", () => {
    it("invites by email, emails a link, and the new person joins by signing up with it", async () => {
      const t = await team();
      const email = uniqueEmail("newbie");
      const res = await t.as("owner").post("/v1/members/invites", { email: email.toUpperCase(), role: "editor", telegram: false });
      expect(res.statusCode).toBe(200);
      const m = MemberSchema.parse(res.json());
      expect(m).toMatchObject({ email, role: "editor", invited: true });
      const mail = h.email.last(email, "invite")!;
      expect(mail.subject).toContain("Olive Owner");
      const token = tokenFrom(mail.link, "invite");
      // The token is never stored, only its hash.
      const rows = await withSystem(h.db.db, (s) => s.tx.select().from(schema.members));
      expect(JSON.stringify(rows)).not.toContain(token);

      const joined = await signUp(h.app, { email, invite: token });
      const me = SessionSchema.parse((await joined.agent.get("/v1/session")).json());
      expect(me.workspace.id).toBe(t.ws.id);
      expect(me.member).toMatchObject({ role: "editor", invited: false });
      expect(me.workspaces).toHaveLength(1); // no setup workspace of their own
      expect(me.user.emailVerified).toBe(true); // the invite link proved the email
      expect(await auditWhat(t.ws.id)).toEqual(expect.arrayContaining([`Invited ${email} as editor`, expect.stringMatching(/joined the team as editor/)]));
    });

    it("a signed-in person accepts with the token; a wrong email, a used token and an expired one are refused", async () => {
      const t = await team("agency");
      const email = uniqueEmail("later");
      const existing = await signUp(h.app, { email });
      await t.as("owner").post("/v1/members/invites", { email, role: "approver", telegram: true });
      const token = tokenFrom(h.email.last(email, "invite")!.link, "invite");

      const stranger = await signUp(h.app);
      const wrong = await stranger.agent.post("/v1/invites/accept", { token });
      expect(wrong.statusCode).toBe(409);
      expect(err(wrong.body).message).toContain(email);

      const ok = await existing.agent.post("/v1/invites/accept", { token });
      expect(ok.statusCode).toBe(200);
      expect(ok.json().workspaceId).toBe(t.ws.id);
      const again = await existing.agent.post("/v1/invites/accept", { token });
      expect(again.statusCode).toBe(404);

      const email2 = uniqueEmail("slow");
      const slow = await signUp(h.app, { email: email2 });
      await t.as("owner").post("/v1/members/invites", { email: email2, role: "viewer" });
      const token2 = tokenFrom(h.email.last(email2, "invite")!.link, "invite");
      h.clock.tick("8d");
      try {
        expect((await slow.agent.post("/v1/invites/accept", { token: token2 })).statusCode).toBe(404);
      } finally {
        h.clock.set("2026-04-06T15:00:00Z");
      }
    });

    it("signing up with a bad invite still works: the person gets their own workspace", async () => {
      const p = await signUp(h.app, { invite: "x".repeat(43) });
      const me = SessionSchema.parse((await p.agent.get("/v1/session")).json());
      expect(me.workspace.status).toBe("setup");
    });

    it("refuses someone already in the team, and a full plan", async () => {
      const t = await team();
      const dup = await t.as("owner").post("/v1/members/invites", { email: people.editor.email, role: "viewer" });
      expect(dup.statusCode).toBe(409);
      expect(err(dup.body).message).toBe("That person is already in the team.");

      const small = await team("starter");
      const seats = (await withSystem(h.db.db, (s) => s.tx.select().from(schema.plans))).find((p) => p.id === "starter")!.limits as { seats: number };
      expect(seats.seats).toBeLessThanOrEqual(4);
      const full = await small.as("owner").post("/v1/members/invites", { email: uniqueEmail(), role: "viewer" });
      expect(full.statusCode).toBe(402);
      expect(err(full.body).code).toBe("plan_limit");
    });

    it("refuses inviting an owner or a bad email", async () => {
      const t = await team();
      expect((await t.as("owner").post("/v1/members/invites", { email: uniqueEmail(), role: "owner" })).statusCode).toBe(422);
      expect((await t.as("owner").post("/v1/members/invites", { email: "not-an-email", role: "viewer" })).statusCode).toBe(422);
    });

    it("sends at most 5 invite emails an hour per person in a workspace", async () => {
      const t = await team("agency");
      for (let i = 0; i < 5; i++) expect((await t.as("owner").post("/v1/members/invites", { email: uniqueEmail("burst"), role: "viewer" })).statusCode).toBe(200);
      const sixth = await t.as("owner").post("/v1/members/invites", { email: uniqueEmail("burst"), role: "viewer" });
      expect(sixth.statusCode).toBe(429);
      expect(err(sixth.body).code).toBe("rate_limited");
      expect(sixth.headers["retry-after"]).toBeDefined();
    });

    it("resend makes a new link and the old one stops working", async () => {
      const t = await team();
      const email = uniqueEmail("resend");
      const m = MemberSchema.parse((await t.as("owner").post("/v1/members/invites", { email, role: "viewer" })).json());
      const first = tokenFrom(h.email.last(email, "invite")!.link, "invite");
      expect((await t.as("owner").post(`/v1/members/${m.id}/resend`)).json()).toEqual({ email });
      const second = tokenFrom(h.email.last(email, "invite")!.link, "invite");
      expect(second).not.toBe(first);
      const p = await signUp(h.app, { email });
      expect((await p.agent.post("/v1/invites/accept", { token: first })).statusCode).toBe(404);
      expect((await p.agent.post("/v1/invites/accept", { token: second })).statusCode).toBe(200);
      expect((await t.as("owner").post(`/v1/members/${m.id}/resend`)).statusCode).toBe(409);
    });
  });

  describe("roles", () => {
    it("changes a role, returns the old one for Undo, and writes the audit", async () => {
      const t = await team();
      const res = await t.as("owner").patch(`/v1/members/${t.members.editor}`, { role: "approver" });
      expect(res.statusCode).toBe(200);
      expect(res.json().before).toBe("editor");
      expect(res.json().member.role).toBe("approver");
      expect(await auditWhat(t.ws.id)).toContain("Changed Eddie Editor's role to approver");
    });

    it("never changes the owner's role here", async () => {
      const t = await team();
      const res = await t.as("owner").patch(`/v1/members/${t.members.owner}`, { role: "editor" });
      expect(res.statusCode).toBe(422);
      expect(err(res.body).message).toBe("Transfer ownership to change the owner's role.");
    });

    it("a role change applies on the next request (roles are not kept in the session)", async () => {
      const t = await team();
      const editor = t.as("editor");
      expect((await editor.patch("/v1/workspace", { city: "Lisbon" })).statusCode).toBe(403);
      await t.as("owner").patch(`/v1/members/${t.members.editor}`, { role: "viewer" });
      const me = SessionSchema.parse((await editor.get("/v1/session")).json());
      expect(me.member.role).toBe("viewer");
    });
  });

  describe("remove", () => {
    it("removes someone and their access ends at once", async () => {
      const t = await team();
      const approver = t.as("approver");
      expect((await approver.get("/v1/members")).statusCode).toBe(200);
      const res = await t.as("owner").del(`/v1/members/${t.members.approver}`);
      expect(res.statusCode).toBe(200);
      const after = await approver.get("/v1/members");
      expect(after.statusCode).toBe(403);
      expect((await membersOf(h.db.db, t.ws.id)).map((m) => m.id)).not.toContain(t.members.approver);
      expect(await auditWhat(t.ws.id)).toContain("Removed Ada Approver from the team");
    });

    it("can't remove the owner", async () => {
      const t = await team();
      const res = await t.as("owner").del(`/v1/members/${t.members.owner}`);
      expect(res.statusCode).toBe(422);
      expect(err(res.body).message).toBe("The owner can't be removed.");
    });

    it("someone removed can be invited again", async () => {
      const t = await team();
      await t.as("owner").del(`/v1/members/${t.members.viewer}`);
      const res = await t.as("owner").post("/v1/members/invites", { email: people.viewer.email, role: "editor" });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ invited: true, role: "editor" });
    });
  });

  describe("ownership", () => {
    it("transfers ownership in one step: the old owner becomes an approver", async () => {
      const t = await team();
      const res = await t.as("owner").post(`/v1/members/${t.members.editor}/transfer-ownership`);
      expect(res.statusCode).toBe(200);
      expect(res.json().role).toBe("owner");
      const list = MemberSchema.array().parse((await t.as("owner").get("/v1/members")).json());
      expect(list.find((m) => m.id === t.members.owner)?.role).toBe("approver");
      expect(list.filter((m) => m.role === "owner")).toHaveLength(1);
      // The old owner can no longer manage.
      expect((await t.as("owner").patch("/v1/workspace", { city: "x" })).statusCode).toBe(403);
      expect((await t.as("editor").patch("/v1/workspace", { city: "x" })).statusCode).toBe(200);
    });

    it("can't hand ownership to someone who hasn't joined", async () => {
      const t = await team();
      const invited = await makeMember(h.db.db, t.ws.id, "viewer", { userId: null, status: "invited", email: uniqueEmail() });
      const res = await t.as("owner").post(`/v1/members/${invited.id}/transfer-ownership`);
      expect(res.statusCode).toBe(422);
      expect(err(res.body).message).toMatch(/has to join first/);
    });
  });

  describe("telegram", () => {
    const link = (ws: string, memberId: string) =>
      withSystem(h.db.db, (s) => s.tx.insert(schema.telegramLinks).values({ id: crypto.randomUUID(), workspaceId: ws, memberId, tgUserId: 1, tgChatId: 1 }));

    it("anyone can unlink their own Telegram; only the owner can unlink someone else's", async () => {
      const t = await team();
      await link(t.ws.id, t.members.editor);
      await link(t.ws.id, t.members.approver);
      expect((await t.as("editor").del(`/v1/members/${t.members.approver}/telegram`)).statusCode).toBe(403);
      const self = await t.as("editor").del(`/v1/members/${t.members.editor}/telegram`);
      expect(self.json()).toMatchObject({ telegramLinked: false });
      const byOwner = await t.as("owner").del(`/v1/members/${t.members.approver}/telegram`);
      expect(byOwner.json()).toMatchObject({ telegramLinked: false });
    });
  });

  it("another workspace's member id is not found, never forbidden", async () => {
    const t = await team();
    const other = await makeWorkspace(h.db.db);
    const stranger = await makeMember(h.db.db, other.id, "editor");
    for (const res of [
      await t.as("owner").patch(`/v1/members/${stranger.id}`, { role: "viewer" }),
      await t.as("owner").del(`/v1/members/${stranger.id}`),
      await t.as("owner").post(`/v1/members/${stranger.id}/resend`),
      await t.as("owner").patch(`/v1/members/not-a-uuid`, { role: "viewer" }),
    ])
      expect(res.statusCode).toBe(404);
    expect((await withWorkspace(h.db.db, other.id, (s) => s.tx.select().from(schema.members))).find((m) => m.id === stranger.id)?.role).toBe("editor");
  });

  it("a workspace you are not in is refused, whatever the route", async () => {
    const t = await team();
    const outsider = await signUp(h.app);
    for (const url of ["/v1/members", "/v1/workspace", "/v1/clients/overview"]) expect((await outsider.agent.get(url, { workspace: t.ws.id })).statusCode).toBe(403);
    expect((await outsider.agent.patch("/v1/workspace", { city: "x" }, { workspace: t.ws.id })).statusCode).toBe(403);
  });
});
