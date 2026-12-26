/* What every email looks like (BR1). A service writes an email's words once, as plain text with its one link on a line
   of its own; this puts the brand around them: who it is from, where an answer goes, and an HTML version with the logo,
   the words and a button. A provider sends both versions and adds nothing. Pure: no I/O. */
import { BRAND, BRAND_LINE } from "../brand";
import { languages } from "../markets/languages";

/** `link` is the one link the email is about; `button` is what its button says in the HTML version. */
export type EmailWords = { subject: string; text: string; link?: string; button?: string };
export type EmailBrand = { from: string; replyTo: string; html: string };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** The HTML version: tables and inline styles only, as mail programs want it. `appOrigin` serves the logo. */
export function emailHtml({ subject, text, link, button = `Open ${BRAND.name}` }: EmailWords, appOrigin: string): string {
  const { primary, ink, background } = BRAND.colors;
  const font = "font-family:Inter,'Segoe UI',Helvetica,Arial,sans-serif";
  // the words are in the interface's language (one for now; a second one comes with the words)
  const ui = languages.uiLanguages()[0];
  const press = link
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px"><tr><td style="border-radius:12px;background:${primary}"><a href="${esc(link)}" style="display:inline-block;padding:13px 22px;${font};font-size:15px;font-weight:600;color:#FFFFFF;text-decoration:none">${esc(button)}</a></td></tr></table>`
    : "";
  const parts = text.trim().split(/\n{2,}/).map((p) => (link && p.trim() === link ? press : `<p style="margin:0 0 16px">${esc(p).replace(/\n/g, "<br>")}</p>`));
  if (press && !parts.includes(press)) parts.push(press);
  return `<!doctype html>
<html lang="${ui?.code ?? ""}" dir="${ui?.rtl ? "rtl" : "ltr"}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:${background}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${background}"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FFFFFF;border-radius:16px">
<tr><td style="padding:28px 32px 20px"><img src="${esc(appOrigin)}${BRAND.logo.email}" width="210" height="47" alt="${BRAND.name}" style="display:block;border:0"></td></tr>
<tr><td style="padding:0 32px 12px;${font};font-size:15px;line-height:24px;color:${ink}">
${parts.join("\n")}
</td></tr>
</table>
<p style="margin:20px 0 0;${font};font-size:12px;line-height:18px;color:#566A6C">${BRAND.name} · ${BRAND_LINE}</p>
</td></tr></table>
</body>
</html>`;
}

/** The brand on one email: the sender an inbox shows, where a reply goes, and the HTML version. */
export function emailBrand(words: EmailWords, appOrigin: string): EmailBrand {
  return { from: `${BRAND.email.senderName} <${BRAND.email.sender}>`, replyTo: BRAND.email.support, html: emailHtml(words, appOrigin) };
}
