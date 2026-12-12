/* The Fastify app. `buildApp` takes its dependencies (config, clock, checks) so tests can pass fakes and call `app.inject`. */
import Fastify, { type FastifyInstance } from "fastify";
import { serializerCompiler, validatorCompiler } from "@fastify/type-provider-zod";
import { loggerOptions, uuidv7, type Clock, type Config } from "@contentbee/config";
import type { Checks } from "./checks";
import { errorHandler, notFoundHandler } from "./errors";
import { healthRoutes } from "./routes/health";

export type AppDeps = {
  config: Pick<Config, "env" | "logLevel">;
  clock: Clock;
  checks: Checks;
};

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: loggerOptions(deps.config, "api"),
    // We always make our own request id (the header is not trusted), and send it back for support.
    genReqId: () => uuidv7(deps.clock),
    bodyLimit: 1_048_576,
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler(notFoundHandler);

  app.addHook("onSend", async (req, reply) => {
    reply.header("x-request-id", req.id);
    reply.header("x-content-type-options", "nosniff");
    reply.header("cache-control", "no-store");
  });

  const startedAt = deps.clock.now().getTime();
  await app.register(healthRoutes, { checks: deps.checks, startedAt, now: () => deps.clock.now().getTime() });

  // Route-contract routes (shared/contract) are registered here from B3 on.
  return app;
}
