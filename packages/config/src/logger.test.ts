import { Writable } from "node:stream";
import pino from "pino";
import { describe, expect, it } from "vitest";
import { loggerOptions } from "./logger";

function capture() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _e, cb) {
      lines.push(String(chunk));
      cb();
    },
  });
  const log = pino(loggerOptions({ env: "development", logLevel: "info" }, "test"), stream);
  return { log, lines };
}

describe("logger", () => {
  it("redacts secrets and tokens", () => {
    const { log, lines } = capture();
    log.info(
      { req: { headers: { authorization: "Bearer abc123", cookie: "sid=xyz" } }, account: { accessToken: "EAAB-secret" }, password: "hunter2" },
      "hello",
    );
    const out = lines.join("");
    for (const s of ["abc123", "sid=xyz", "EAAB-secret", "hunter2"]) expect(out).not.toContain(s);
    expect(out).toContain("[redacted]");
    expect(out).toContain('"level":"info"');
  });

  it("is silent in test", () => {
    expect(loggerOptions({ env: "test", logLevel: "debug" }).level).toBe("silent");
  });
});
