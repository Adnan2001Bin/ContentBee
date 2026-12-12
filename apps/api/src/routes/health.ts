import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "@fastify/type-provider-zod";
import { z } from "zod";
import { runChecks, type Checks } from "../checks";

const CheckResult = z.object({ ok: z.boolean(), ms: z.number() });

/** `/health` = the process is up. `/ready` = it can reach Postgres, Redis and storage. Both are public and never leak details. */
export async function healthRoutes(app: FastifyInstance, opts: { checks: Checks; startedAt: number; now: () => number }) {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    "/health",
    { schema: { response: { 200: z.object({ status: z.literal("ok"), uptimeSec: z.number() }) } } },
    async () => ({ status: "ok" as const, uptimeSec: Math.floor((opts.now() - opts.startedAt) / 1000) }),
  );

  r.get(
    "/ready",
    {
      schema: {
        response: {
          200: z.object({ status: z.literal("ready"), checks: z.record(z.string(), CheckResult) }),
          503: z.object({ status: z.literal("not_ready"), checks: z.record(z.string(), CheckResult) }),
        },
      },
    },
    async (_req, reply) => {
      const checks = await runChecks(opts.checks);
      const ready = Object.values(checks).every((c) => c.ok);
      return reply.status(ready ? 200 : 503).send(ready ? { status: "ready" as const, checks } : { status: "not_ready" as const, checks });
    },
  );
}
