/* Billing emails where no real sender is wired (the worker in development): written to the log, never sent. */
import type { Log, Mailer } from "./core";

export function consoleMailer(log: Log): Mailer {
  return {
    async send(m) {
      log.info({ to: m.to.replace(/^(.).*@/, "$1…@"), subject: m.subject, kind: m.kind }, `email (console): ${m.subject}\n${m.text}`);
    },
  };
}
