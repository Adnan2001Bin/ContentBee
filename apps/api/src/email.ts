/* Email sending behind an interface (specs/backend/architecture.md §4). The real provider arrives in B11b; until then
   development logs the message (links included, so you can click them) and tests record it. The services write the
   words; `brandedEmail` (put around every sender by buildApp) adds the sender's name and address and the HTML version. */
import type { FastifyBaseLogger } from "fastify";
import { emailBrand, type EmailBrand, type EmailWords } from "@contentbee/shared/rules/email";

export type EmailMessage = EmailWords & { to: string; kind: "verify-email" | "reset-password" | "invite" | "billing" } & Partial<EmailBrand>;

export interface EmailSender {
  send(msg: EmailMessage): Promise<void>;
}

/** The brand on every email that leaves the API (rules/email.ts): a provider below it only delivers `from`, `replyTo`,
 *  `subject`, `text` and `html`. */
export const brandedEmail = (inner: EmailSender, appOrigin: string): EmailSender => ({
  send: (msg) => inner.send({ ...msg, ...emailBrand(msg, appOrigin) }),
});

/** Development: writes the email to the log. Never used in production (the API refuses to start without a real sender from B11b). */
export class ConsoleEmailSender implements EmailSender {
  constructor(private readonly log: Pick<FastifyBaseLogger, "info">) {}
  async send(msg: EmailMessage) {
    this.log.info({ email: { from: msg.from, to: msg.to, subject: msg.subject, kind: msg.kind, link: msg.link } }, "email (development: not sent)");
  }
}

/** Tests: keeps every message so a test can read the link. */
export class MemoryEmailSender implements EmailSender {
  readonly sent: EmailMessage[] = [];
  async send(msg: EmailMessage) {
    this.sent.push(msg);
  }
  last(to?: string, kind?: EmailMessage["kind"]): EmailMessage | undefined {
    return [...this.sent].reverse().find((m) => (!to || m.to === to) && (!kind || m.kind === kind));
  }
}
