/* Core API wiring without a database: the contract must have a handler for every route (and no extra ones), and the
   CSRF guard stops changes before anything else runs. */
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { FakeClock } from "@contentbee/config";
import type { Db } from "@contentbee/db";
import { defineRoute } from "@contentbee/shared/contract";
import { buildApp, type App } from "../app";
import { MemoryObjectStore } from "@contentbee/media";
import { MemoryEmailSender } from "../email";
import { makeTestEngine } from "@contentbee/engine/testing";

const ORIGIN = "http://app.test";
const config = { env: "test" as const, logLevel: "silent" as const, appOrigin: ORIGIN, authSecret: "unit-test-session-signing-secret-0123456789" };
// Nothing in these tests reaches the database.
const db = {} as Db;
const engine = makeTestEngine(db).e;
let app: App | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe("core API wiring", () => {
  it("refuses to start when a contract route has no handler, or a handler has no route", async () => {
    const orphan = defineRoute({ id: "orphan.route", area: "orphan", method: "GET", path: "/v1/orphan", access: "member", out: z.null(), errors: ["not_found"] });
    await expect(buildApp({ config, clock: new FakeClock(), checks: {}, core: { db, email: new MemoryEmailSender(), store: new MemoryObjectStore(), engine, extra: { routes: [orphan], handlers: {} } } })).rejects.toThrow(/without a handler: orphan.route/);
    await expect(buildApp({ config, clock: new FakeClock(), checks: {}, core: { db, email: new MemoryEmailSender(), store: new MemoryObjectStore(), engine, extra: { routes: [], handlers: { "ghost.route": async () => null } } } })).rejects.toThrow(/not in the contract: ghost.route/);
  });

  it("needs an origin and a session secret", async () => {
    await expect(buildApp({ config: { env: "test", logLevel: "silent" }, clock: new FakeClock(), checks: {}, core: { db, email: new MemoryEmailSender(), store: new MemoryObjectStore(), engine } })).rejects.toThrow(/appOrigin/);
  });

  it("CSRF: a change without X-CB-CSRF or from another origin is refused before it runs", async () => {
    app = await buildApp({ config, clock: new FakeClock(), checks: {}, core: { db, email: new MemoryEmailSender(), store: new MemoryObjectStore(), engine } });
    const noHeader = await app.inject({ method: "POST", url: "/v1/auth/sign-in/email", headers: { origin: ORIGIN }, payload: {} });
    expect(noHeader.statusCode).toBe(403);
    expect(noHeader.json().error.code).toBe("permission_denied");
    const otherOrigin = await app.inject({ method: "DELETE", url: "/v1/members/x", headers: { origin: "https://evil.example", "x-cb-csrf": "1" } });
    expect(otherOrigin.statusCode).toBe(403);
    const noOrigin = await app.inject({ method: "PATCH", url: "/v1/workspace", headers: { "x-cb-csrf": "1" }, payload: {} });
    expect(noOrigin.statusCode).toBe(403);
  });

  it("health stays public and unlimited next to the core routes", async () => {
    app = await buildApp({ config, clock: new FakeClock(), checks: {}, core: { db, email: new MemoryEmailSender(), store: new MemoryObjectStore(), engine } });
    expect((await app.inject("/health")).statusCode).toBe(200);
  });
});
