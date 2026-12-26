/* (BR1) Every email leaves with the brand on it: the sender's name and address, and an HTML version next to the text. */
import { describe, expect, it } from "vitest";
import { BRAND } from "@contentbee/shared/brand";
import { brandedEmail, ConsoleEmailSender, MemoryEmailSender } from "../email";

const ORIGIN = "https://app.example";
const msg = { to: "maria@shop.example", subject: "Olive invited you", text: `Olive invited you to join Olive Shop.\n\n${ORIGIN}/signup?invite=t`, link: `${ORIGIN}/signup?invite=t`, button: "Accept the invite", kind: "invite" as const };

describe("branded emails", () => {
  it("adds the sender, the reply address and the HTML, and leaves the words alone", async () => {
    const memory = new MemoryEmailSender();
    await brandedEmail(memory, ORIGIN).send(msg);
    const [sent] = memory.sent;
    expect(sent).toMatchObject(msg);
    expect(sent.from).toBe(`${BRAND.name} <${BRAND.email.sender}>`);
    expect(sent.replyTo).toBe(BRAND.email.support);
    expect(sent.html).toContain("Accept the invite</a>");
    expect(sent.html).toContain(`${ORIGIN}${BRAND.logo.email}`);
  });

  it("the development log names the sender, and never holds the HTML", async () => {
    const lines: unknown[] = [];
    await brandedEmail(new ConsoleEmailSender({ info: (o: unknown) => void lines.push(o) } as never), ORIGIN).send(msg);
    expect(lines).toEqual([{ email: { from: `${BRAND.name} <${BRAND.email.sender}>`, to: msg.to, subject: msg.subject, kind: "invite", link: msg.link } }]);
  });
});
