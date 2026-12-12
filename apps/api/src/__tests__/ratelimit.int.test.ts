/* Rate limits live in Redis, so two API instances share them (production runs two; security.md §5). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Redis } from "ioredis";
import { Agent, makeHarness, uniqueEmail, type Harness } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";

describe.skipIf(!run)("rate limits in Redis", () => {
  let redis: Redis;
  let one: Harness;
  let two: Harness;
  beforeAll(async () => {
    redis = new Redis(process.env.REDIS_URL ?? "redis://127.0.0.1:6380", { maxRetriesPerRequest: 1 });
    one = await makeHarness({ redis });
    two = await makeHarness({ redis });
  });
  afterAll(async () => {
    await one?.close();
    await two?.close();
    await redis?.quit();
  });

  it("counts sign-in tries across instances", async () => {
    const email = uniqueEmail("shared");
    const ip = `198.51.100.${Math.floor(Math.random() * 200) + 1}`;
    for (let i = 0; i < 5; i++) await new Agent(one.app).post("/v1/auth/sign-in/email", { email, password: "wrong wrong wrong" }, { ip });
    for (let i = 0; i < 5; i++) await new Agent(two.app).post("/v1/auth/sign-in/email", { email, password: "wrong wrong wrong" }, { ip });
    const res = await new Agent(one.app).post("/v1/auth/sign-in/email", { email, password: "wrong wrong wrong" }, { ip });
    expect(res.statusCode).toBe(429);
    expect(res.json().error.code).toBe("rate_limited");
  });
});
