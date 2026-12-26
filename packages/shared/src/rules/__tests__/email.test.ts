import { describe, expect, it } from "vitest";
import { BRAND } from "../../brand";
import { languages } from "../../markets/languages";
import { emailBrand, emailHtml } from "../email";

const ORIGIN = "https://app.example";
const link = `${ORIGIN}/reset?token=a&b=1`;
const words = { subject: `Reset your ${BRAND.name} password`, text: `Someone asked to reset the password.\nIf it was you, open this link:\n\n${link}\n\nIf it wasn't you, ignore this email.`, link, button: "Set a new password" };

describe("what an email looks like", () => {
  it("comes from the product, and an answer goes to support", () => {
    const m = emailBrand(words, ORIGIN);
    expect(m.from).toBe("TrendBerry <hello@trendberry.tech>");
    expect(m.replyTo).toBe("support@trendberry.tech");
    expect(m.html).toBe(emailHtml(words, ORIGIN));
  });

  it("has the logo, the words in order, and the link as one button in its place", () => {
    const html = emailHtml(words, ORIGIN);
    expect(html).toContain(`<img src="${ORIGIN}${BRAND.logo.email}"`);
    expect(html).toContain(`alt="${BRAND.name}"`);
    expect(html).toContain("Someone asked to reset the password.<br>If it was you, open this link:");
    expect(html).toContain('href="https://app.example/reset?token=a&amp;b=1"');
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html.indexOf("Set a new password</a>")).toBeGreaterThan(html.indexOf("open this link:"));
    expect(html.indexOf("Set a new password</a>")).toBeLessThan(html.indexOf("ignore this email"));
    expect(html).toContain(BRAND.colors.primary);
  });

  it("puts the button last when the link isn't on a line of its own, and leaves it out without a link", () => {
    const inline = emailHtml({ subject: "s", text: `Open ${link} today.`, link }, ORIGIN);
    expect(inline).toContain(`Open ${BRAND.name}</a>`);
    expect(emailHtml({ subject: "s", text: "Payment received." }, ORIGIN)).not.toContain("<a ");
  });

  it("says which language it is in, from the language registry", () => {
    const ui = languages.uiLanguages()[0];
    expect(emailHtml({ subject: "Hello", text: "Hello" }, ORIGIN)).toContain(`<html lang="${ui.code}" dir="ltr">`);
  });

  it("shows what a person typed as words, never as HTML", () => {
    const html = emailHtml({ subject: "<b>Hi</b>", text: `<img src=x onerror=alert(1)> invited you to "Tom & Co"` }, ORIGIN);
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<b>Hi");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt; invited you to &quot;Tom &amp; Co&quot;");
  });
});
