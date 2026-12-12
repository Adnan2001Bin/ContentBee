import { createClock, createLogger, loadConfig, ConfigError } from "@contentbee/config";
import { buildApp } from "./app";
import { createChecks } from "./checks";

async function main() {
  let config;
  try {
    config = loadConfig();
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }

  const clock = createClock(config.pinnedClock);
  const { checks, close } = createChecks(config);
  const app = await buildApp({ config, clock, checks });
  if (config.pinnedClock) app.log.warn({ pinned: config.pinnedClock }, "the clock is pinned (never use this in production)");

  // Stop taking requests, finish the ones in flight, then close connections.
  let stopping = false;
  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    app.log.info({ signal }, "shutting down");
    try {
      await app.close();
      await close();
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, "error while shutting down");
      process.exit(1);
    }
  };
  process.on("SIGTERM", () => void stop("SIGTERM"));
  process.on("SIGINT", () => void stop("SIGINT"));

  try {
    await app.listen({ host: config.api.host, port: config.api.port });
  } catch (err) {
    createLogger(config, "api").fatal({ err }, "could not start");
    process.exit(1);
  }
}

void main();
