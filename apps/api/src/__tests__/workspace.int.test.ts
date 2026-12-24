/* Workspace (core) and agency workspaces: read in the mock's shape, autosave, posting modes, pause/resume, the
   switcher list, a new client workspace (region, plan limit, approver invite), switching by X-Workspace, audit rows,
   and no secret ever in a response. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditRepo, runSeed, DEMO, SEED_SIGN_IN, withWorkspace } from "@contentbee/db";
import { makePost, makeWorkspace } from "@contentbee/db/testing";
import { ClientWorkspaceSchema, ClientsOverviewSchema, SessionSchema, WorkspaceSchema } from "@contentbee/shared/contract";
import * as F from "@contentbee/shared/fixtures";
import { Agent, makeHarness, signUp, teamWorkspace, uniqueEmail, type Harness, type Role } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";

describe.skipIf(!run)("workspace and clients", () => {
  let h: Harness;
  let people: Record<Role, Awaited<ReturnType<typeof signUp>>>;
  beforeAll(async () => {
    h = await makeHarness();
    people = { owner: await signUp(h.app, { name: "Olive Owner" }), editor: await signUp(h.app), approver: await signUp(h.app), viewer: await signUp(h.app) };
  });
  afterAll(async () => h?.close());

  const team = async (over: Parameters<typeof teamWorkspace>[2] = {}) => {
    const t = await teamWorkspace(h.db.db, people, { planId: "growth", ...over });
    const as = (role: Role) => {
      const a = new Agent(h.app);
      a.cookies = new Map(people[role].agent.cookies);
      a.workspace = t.ws.id;
      return a;
    };
    return { ...t, as };
  };
  const audits = async (ws: string) => (await withWorkspace(h.db.db, ws, (s) => auditRepo.list(s))).map((e) => (e.detail as { what: string }).what);

  describe("the demo workspace through the real API", () => {
    it("matches the mock's fixture workspace field for field", async () => {
      await runSeed(h.db.db, "demo", "test");
      const a = new Agent(h.app);
      const login = await a.post("/v1/auth/sign-in/email", { email: F.members[0].email, password: SEED_SIGN_IN });
      expect(login.statusCode).toBe(200);
      a.workspace = DEMO.workspaceId;
      const ws = WorkspaceSchema.parse((await a.get("/v1/workspace")).json());
      const { id: _id, hours: _hours, ...fixture } = F.workspace;
      const { id, hours: _h2, ...real } = ws;
      expect(id).toBe(DEMO.workspaceId);
      // (I1) imageEngine is the server's IMAGE_ENGINE_ENABLED, not workspace data
      // (B11a) access is the plan's (unbilled here: billing is off in this harness)
      expect(real).toEqual({ ...fixture, pausedUntil: real.pausedUntil, imageEngine: real.imageEngine, access: real.access });
      const me = SessionSchema.parse((await a.get("/v1/session")).json());
      expect(me.member).toMatchObject({ name: F.members[0].name, role: "owner", email: F.members[0].email });
      expect(me.workspaces.map((w) => w.id)).toEqual(expect.arrayContaining([DEMO.workspaceId, ...DEMO.clientWorkspaceIds]));
    });
  });

  describe("workspace", () => {
    it("autosaves a partial change, refuses an empty name and recomputes the initials", async () => {
      const t = await team();
      const empty = await t.as("owner").patch("/v1/workspace", { name: "   " });
      expect(empty.statusCode).toBe(422);
      expect(empty.json().error.message).toBe("The workspace needs a name.");
      const res = await t.as("owner").patch("/v1/workspace", { name: "Blue Bakery", city: "Porto", openingHours: [{ label: "Mon–Fri", open: "08:00", close: "18:00", isOpen: true }] });
      const ws = WorkspaceSchema.parse(res.json());
      expect(ws).toMatchObject({ name: "Blue Bakery", initials: "BB", city: "Porto", hours: "Mon–Fri 08:00–18:00" });
      expect(await audits(t.ws.id)).toContain("Changed name, city, opening hours");
    });

    it("saves the brand kit and keeps colour roles by position", async () => {
      const t = await team();
      const ws = WorkspaceSchema.parse((await t.as("owner").patch("/v1/workspace", { brand: { tone: "Friendly", colors: ["#112233", "#445566"], hashtags: ["#bread"] } })).json());
      expect(ws.brand).toMatchObject({ tone: "Friendly", colors: ["#112233", "#445566"], hashtags: ["#bread"] });
      const again = WorkspaceSchema.parse((await t.as("owner").patch("/v1/workspace", { brand: { colors: ["#AABBCC", "#445566", "#000000"] } })).json());
      expect(again.brand.colors).toEqual(["#AABBCC", "#445566", "#000000"]);
      expect(again.brand.tone).toBe("Friendly");
    });

    it("refuses unknown fields and caption languages the AI can't write", async () => {
      const t = await team();
      expect((await t.as("owner").patch("/v1/workspace", { plan: "agency" })).statusCode).toBe(422);
      expect((await t.as("owner").patch("/v1/workspace", { languages: { captions: [], default: "en" } })).json().error.message).toBe("Keep at least one caption language.");
      expect((await t.as("owner").patch("/v1/workspace", { languages: { captions: ["xx"], default: "xx" } })).statusCode).toBe(422);
    });

    it("sets a posting mode for an enabled platform only", async () => {
      const t = await team();
      const ws = WorkspaceSchema.parse((await t.as("owner").put("/v1/workspace/modes/facebook", { mode: "autopilot" })).json());
      expect(ws.modes.facebook).toBe("autopilot");
      const soon = await t.as("owner").put("/v1/workspace/modes/tiktok", { mode: "autopilot" });
      expect(soon.statusCode).toBe(422);
      expect(soon.json().error.message).toMatch(/coming soon/);
      expect((await t.as("owner").put("/v1/workspace/modes/myspace", { mode: "autopilot" })).statusCode).toBe(422);
    });

    it("pauses until a time (workspace wall time) or forever, and resumes", async () => {
      const t = await team();
      const until = WorkspaceSchema.parse((await t.as("owner").post("/v1/workspace/pause", { until: "2026-04-07T09:00" })).json());
      expect(until.pausedUntil).toBe("2026-04-07T09:00");
      const forever = WorkspaceSchema.parse((await t.as("owner").post("/v1/workspace/pause", { until: "forever" })).json());
      expect(forever.pausedUntil).toBe("forever");
      const back = WorkspaceSchema.parse((await t.as("owner").del("/v1/workspace/pause")).json());
      expect(back.pausedUntil).toBeNull();
      expect(await audits(t.ws.id)).toEqual(expect.arrayContaining(["Paused all posting", "Resumed posting"]));
      expect((await t.as("owner").post("/v1/workspace/pause", { until: "tomorrow" })).statusCode).toBe(422);
    });
  });

  describe("clients (agency)", () => {
    it("lists every workspace the person belongs to with waiting and failed counts", async () => {
      const t = await team();
      await makePost(h.db.db, t.ws.id, "review");
      await makePost(h.db.db, t.ws.id, "failed");
      await makePost(h.db.db, t.ws.id, "reconnect");
      const list = ClientWorkspaceSchema.array().parse((await t.as("editor").get("/v1/clients")).json());
      const mine = list.find((c) => c.id === t.ws.id)!;
      expect(mine).toMatchObject({ waiting: 1, failed: 2, health: "danger" });
      expect(list.some((c) => c.id === people.editor.ownWorkspace)).toBe(true);
    });

    it("creates a client workspace with its region, makes the caller its owner and invites the approver", async () => {
      const t = await team({ planId: "agency" });
      const approver = uniqueEmail("client-approver");
      const res = await t.as("owner").post("/v1/clients", { name: "Spice Route", color: "#E36B00", category: "food", country: "United Kingdom", approverEmail: approver });
      expect(res.statusCode).toBe(200);
      const ws = WorkspaceSchema.parse(res.json());
      expect(ws).toMatchObject({ name: "Spice Route", initials: "SR", category: "food" });
      expect(ws.region).toMatchObject({ country: "United Kingdom", currency: "GBP", timezone: "Europe/London" });
      expect(h.email.last(approver, "invite")).toBeDefined();

      // Switching = sending the new id in X-Workspace; the owner can work there at once.
      const owner = t.as("owner");
      const there = await owner.get("/v1/members", { workspace: ws.id });
      expect(there.json().map((m: { role: string; invited: boolean }) => [m.role, m.invited])).toEqual([["owner", false], ["approver", true]]);
      // Nobody else from the agency team is in it.
      expect((await t.as("editor").get("/v1/workspace", { workspace: ws.id })).statusCode).toBe(403);
      expect(await audits(t.ws.id)).toContain("Created the client workspace Spice Route");

      const overview = ClientsOverviewSchema.parse((await owner.get("/v1/clients/overview")).json());
      expect(overview.limit).toBe(5);
      expect(overview.clients.some((c) => c.id === ws.id)).toBe(true);
    });

    it("refuses a country without a region and a plan that is full", async () => {
      const t = await team({ planId: "growth" });
      expect((await t.as("owner").post("/v1/clients", { name: "X", color: "#E36B00", category: "food", country: "Atlantis" })).statusCode).toBe(422);
      // Growth allows 1 workspace: the agency workspace itself.
      const full = await t.as("owner").post("/v1/clients", { name: "X", color: "#E36B00", category: "food", country: "Canada" });
      expect(full.statusCode).toBe(402);
      expect(full.json().error.code).toBe("plan_limit");
    });

    it("X-Workspace for a workspace you are not in is refused, and the session falls back to your own", async () => {
      const other = await makeWorkspace(h.db.db);
      const me = await people.viewer.agent.get("/v1/session", { workspace: other.id });
      expect(SessionSchema.parse(me.json()).workspace.id).not.toBe(other.id);
      expect((await people.viewer.agent.get("/v1/workspace", { workspace: other.id })).statusCode).toBe(403);
      expect((await people.viewer.agent.get("/v1/workspace", { workspace: "not-a-uuid" })).statusCode).toBe(403);
    });
  });

  it("no response carries a password, a hash, a token or a session id", async () => {
    const t = await team();
    const owner = t.as("owner");
    await owner.post("/v1/members/invites", { email: uniqueEmail(), role: "viewer" });
    const bodies = [
      (await owner.get("/v1/session")).body,
      (await owner.get("/v1/members")).body,
      (await owner.get("/v1/workspace")).body,
      (await owner.get("/v1/clients")).body,
      (await owner.get("/v1/clients/overview")).body,
    ].join("\n");
    for (const bad of ["password", "inviteTokenHash", "invite_token", "token", "secret", "scrypt", "session_token"]) expect(bodies.toLowerCase()).not.toContain(bad.toLowerCase());
  });
});
