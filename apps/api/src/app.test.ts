import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { FakeClock, UUID_RE } from "@contentbee/config";
import { ApiErrorBodySchema } from "@contentbee/shared/contract";
import { buildApp } from "./app";
import { runChecks, type Checks } from "./checks";

const up: Checks = { postgres: async () => {}, redis: async () => {}, storage: async () => {} };
let app: FastifyInstance;

async function make(checks: Checks = up, clock = new FakeClock("2026-04-06T10:00:00Z")) {
  app = await buildApp({ config: { env: "test", logLevel: "silent" }, clock, checks });
  return { app, clock };
}

afterEach(async () => {
  await app?.close();
});

describe("GET /health", () => {
  it("answers ok with the uptime", async () => {
    const { clock } = await make();
    clock.tick("90s");
    const res = await app.inject("/health");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: "ok", uptimeSec: 90 });
  });

  it("sends a request id, security headers and no caching", async () => {
    await make();
    const res = await app.inject("/health");
    expect(res.headers["x-request-id"]).toMatch(UUID_RE);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("ignores a request id sent by the caller", async () => {
    await make();
    const res = await app.inject({ url: "/health", headers: { "x-request-id": "attacker-chosen" } });
    expect(res.headers["x-request-id"]).not.toBe("attacker-chosen");
  });
});

describe("GET /ready", () => {
  it("is ready when every dependency answers", async () => {
    await make();
    const res = await app.inject("/ready");
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.status).toBe("ready");
    expect(Object.keys(body.checks).sort()).toEqual(["postgres", "redis", "storage"]);
    expect(body.checks.postgres.ok).toBe(true);
  });

  it("is not ready (503) when one dependency is down, and shows which", async () => {
    await make({
      ...up,
      redis: async () => {
        throw new Error("connect ECONNREFUSED redis://user:secret@10.0.0.5:6379");
      },
    });
    const res = await app.inject("/ready");
    expect(res.statusCode).toBe(503);
    const body = res.json();
    expect(body.status).toBe("not_ready");
    expect(body.checks.redis.ok).toBe(false);
    expect(body.checks.postgres.ok).toBe(true);
    // The error text (hostnames, credentials) never reaches the response.
    expect(res.body).not.toContain("secret");
    expect(res.body).not.toContain("10.0.0.5");
  });

  it("treats a hanging dependency as down instead of hanging", async () => {
    const result = await runChecks({ slow: () => new Promise(() => {}) }, 50);
    expect(result.slow.ok).toBe(false);
  });
});

describe("errors", () => {
  it("answers unknown paths with the shared error body (404 not_found)", async () => {
    await make();
    const res = await app.inject("/nope");
    expect(res.statusCode).toBe(404);
    const body = ApiErrorBodySchema.parse(res.json());
    expect(body.error.code).toBe("not_found");
    expect(body.error.requestId).toMatch(UUID_RE);
  });

  it("never leaks internals on a crash (500 body is generic)", async () => {
    await make();
    app.get("/boom", async () => {
      throw new Error("db password is hunter2");
    });
    const res = await app.inject("/boom");
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain("hunter2");
    expect(ApiErrorBodySchema.parse(res.json()).error.code).toBe("network");
  });
});
