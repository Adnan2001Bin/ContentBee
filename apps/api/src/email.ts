/* Email sending behind an interface (specs/backend/architecture.md §4). The real provider arrives in B11; until then
   development logs the message (links included, so you can click them) and tests record it. */
import type { FastifyBaseLogger } from "fastify";

export type EmailMessage = { to: string; subject: string; text: string; /** The one link the email is about (tests click it). */ link?: string; kind: "verify-email" | "reset-password" | "invite" | "billing" };

export interface EmailSender {
  send(msg: EmailMessage): Promise<void>;
}

/** Development: writes the email to the log. Never used in production (the API refuses to start without a real sender from B11). */
export class ConsoleEmailSender implements EmailSender {
  constructor(private readonly log: Pick<FastifyBaseLogger, "info">) {}
  async send(msg: EmailMessage) {
    this.log.info({ email: { to: msg.to, subject: msg.subject, kind: msg.kind, link: msg.link } }, "email (development: not sent)");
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
