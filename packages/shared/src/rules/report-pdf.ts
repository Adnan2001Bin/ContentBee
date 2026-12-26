/* The weekly report as a one-page PDF (B10). Built with pdf-lib, so the server and the demo make the same file. The
   standard font covers Latin text only: emoji are dropped and other characters become "?" until market packs bring
   their own fonts (DECISIONS 2026-12-15). */
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import type { Kpi, WeeklyReport } from "../types";
import { BRAND } from "../brand";

export type ReportPdfInput = {
  workspace: string;
  report: WeeklyReport;
  kpis: readonly Kpi[];
  /** KPI value and change text in the workspace locale (see rules/kpi.ts). */
  value: (k: Kpi) => string;
  delta: (k: Kpi) => string;
  /** "Made on 15 Dec 2026, 21:00" in the workspace locale. */
  madeOn: string;
};

const EMOJI = /\p{Extended_Pictographic}|\p{Emoji_Modifier}|\u{FE0F}|\u{200D}/gu;

/** Text the standard font can draw: emoji removed, other characters it lacks replaced by "?". */
export function pdfSafe(text: string, font: PDFFont): string {
  const known = new Set(font.getCharacterSet());
  return [...text.replace(EMOJI, "")]
    .map((ch) => (ch === "\n" || known.has(ch.codePointAt(0)!) ? ch : "?"))
    .join("")
    .replace(/ {2,}/g, " ")
    .trim();
}

export async function weeklyReportPdf(i: ReportPdfInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  doc.setTitle(pdfSafe(`${i.report.title} · ${i.workspace}`, font));
  doc.setCreator(BRAND.name);
  doc.setProducer(BRAND.name);
  const page = doc.addPage([595, 842]); // A4
  const ink = rgb(0.1, 0.1, 0.12);
  const muted = rgb(0.42, 0.42, 0.47);
  const line = rgb(0.88, 0.88, 0.9);
  let y = 780;

  page.drawText(`${BRAND.name.toUpperCase()} · WEEKLY REPORT`, { x: 50, y, size: 9, font: bold, color: muted });
  y -= 30;
  page.drawText(pdfSafe(i.workspace, bold), { x: 50, y, size: 22, font: bold, color: ink, maxWidth: 495 });
  y -= 24;
  page.drawText(pdfSafe(i.report.title, font), { x: 50, y, size: 13, font, color: muted, maxWidth: 495 });
  y -= 34;

  // KPI tiles, two rows of three.
  const w = 495 / 3;
  i.kpis.forEach((k, n) => {
    const x = 50 + (n % 3) * w;
    const top = y - Math.floor(n / 3) * 70;
    page.drawRectangle({ x, y: top - 58, width: w - 10, height: 58, borderColor: line, borderWidth: 1 });
    page.drawText(pdfSafe(k.label, font), { x: x + 10, y: top - 18, size: 9, font, color: muted });
    page.drawText(pdfSafe(i.value(k), bold), { x: x + 10, y: top - 38, size: 16, font: bold, color: ink });
    page.drawText(pdfSafe(i.delta(k), font), { x: x + 10, y: top - 51, size: 8, font, color: k.up ? rgb(0.05, 0.5, 0.3) : rgb(0.7, 0.2, 0.15) });
  });
  y -= Math.ceil(i.kpis.length / 3) * 70 + 20;

  page.drawText("This week", { x: 50, y, size: 12, font: bold, color: ink });
  y -= 22;
  for (const l of i.report.lines) {
    const text = pdfSafe(l, font);
    if (!text) continue;
    const lines = Math.max(1, Math.ceil(font.widthOfTextAtSize(text, 11) / 480));
    page.drawText(`•  ${text}`, { x: 50, y, size: 11, font, color: ink, maxWidth: 495, lineHeight: 15 });
    y -= 15 * lines + 6;
  }
  page.drawText(pdfSafe(i.madeOn, font), { x: 50, y: 40, size: 8, font, color: muted });
  return doc.save();
}
