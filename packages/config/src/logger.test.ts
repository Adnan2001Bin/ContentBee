import { Writable } from "node:stream";
import pino from "pino";
import { describe, expect, it } from "vitest";
import { loggerOptions, redactUrl } from "./logger";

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

  it("(G1) cuts one-time secrets out of logged URLs: OAuth codes and states, verify/reset tokens, public media links", () => {
    expect(redactUrl("/v1/auth/callback/google?state=abc&code=4%2F0secret&scope=email")).toBe("/v1/auth/callback/google?state=[redacted]&code=[redacted]&scope=email");
    expect(redactUrl("/v1/auth/verify-email?token=eyJhbGci&callbackURL=%2Fapp")).toBe("/v1/auth/verify-email?token=[redacted]&callbackURL=%2Fapp");
    expect(redactUrl("/v1/auth/reset-password/tok123?callbackURL=/reset-password")).toBe("/v1/auth/reset-password/[redacted]?callbackURL=/reset-password");
    expect(redactUrl("/v1/public/media/xyz")).toBe("/v1/public/media/[redacted]");
    expect(redactUrl("/v1/posts?status=review")).toBe("/v1/posts?status=review");
    const { log, lines } = capture();
    log.info({ req: { method: "GET", url: "/v1/auth/callback/google?code=SECRETCODE&state=SECRETSTATE" } }, "incoming request");
    const out = lines.join("");
    expect(out).not.toContain("SECRETCODE");
    expect(out).not.toContain("SECRETSTATE");
    expect(out).toContain("/v1/auth/callback/google");
  });

  it("is silent in test", () => {
    expect(loggerOptions({ env: "test", logLevel: "debug" }).level).toBe("silent");
  });
});
