/* The brain agent (A1): reads product photos and the business's website. It returns suggestions only; the services
   save them (or the owner confirms them) inside withWorkspace, with the member's role (specs/ai/README.md §4).
   Code decides: the answers are parsed with Zod, then cleaned (cleanPhotoReading), and website choices are kept only
   when they are in the lists we offered. */
import { createHash } from "node:crypto";
import { cleanPhotoReading, shapeFor, type PhotoReading } from "@contentbee/shared/rules/ai";
import { businessKinds } from "@contentbee/shared/fixtures/business-kinds";
import type { CallRef } from "../meter";
import { PHOTO_PROMPT_VERSION, PHOTO_SCREEN_PROMPT_VERSION, PhotoAnswerSchema, photoInputText, photoSystem, ScreenAnswerSchema, screenInputText, screenSystem, type PhotoAnswer, type ScreenAnswer } from "../prompts/photo";
import { WEBSITE_PROMPT_VERSION, WebsiteAnswerSchema, websiteInputText, websiteSystem, type WebsiteAnswer } from "../prompts/website";
import { textOf } from "../providers/fake";
import { callLlm, type Runner } from "../run";
import type { ImageInput, LlmRequest } from "../types";
import type { Page } from "../web";

export type PhotoSuggestion = PhotoReading & { shape: string; isProduct: boolean; unsure: boolean };

/** Reads up to 3 photos of one product; (BT1) `software`: up to 3 screenshots of one plan or feature. */
export async function readProductPhoto(rt: Runner, ref: CallRef, input: { images: ImageInput[]; language: string; categories: string[]; software?: boolean }): Promise<{ suggestion: PhotoSuggestion; model: string; provider: string }> {
  const images = input.images.slice(0, 3);
  if (input.software) {
    const res = await callLlm(rt, ref, {
      task: "photo.read",
      promptVersion: PHOTO_SCREEN_PROMPT_VERSION,
      model: "fast",
      effort: "low",
      system: screenSystem(input.language),
      input: [{ text: screenInputText(input.categories, images.length) }, ...images.map((image) => ({ image }))],
      schema: ScreenAnswerSchema,
      maxOutputTokens: 1500,
    });
    return { suggestion: toScreenSuggestion(res.value), model: res.model, provider: res.provider };
  }
  const res = await callLlm(rt, ref, {
    task: "photo.read",
    promptVersion: PHOTO_PROMPT_VERSION,
    model: "fast",
    effort: "low",
    system: photoSystem(input.language),
    input: [{ text: photoInputText(input.categories, images.length) }, ...images.map((image) => ({ image }))],
    schema: PhotoAnswerSchema,
    maxOutputTokens: 2000,
  });
  return { suggestion: toSuggestion(res.value), model: res.model, provider: res.provider };
}

export function toSuggestion(a: PhotoAnswer): PhotoSuggestion {
  const clean = cleanPhotoReading({ name: a.name, category: a.category, type: a.type, colorHex: a.colorHex, colorName: a.colorName, material: a.material, description: a.description, tags: a.tags });
  return { ...clean, shape: shapeFor(clean.type, clean.category), isProduct: a.isProduct, unsure: a.unsure || !a.isProduct };
}

/** (BT1) What a screenshot shows, as a plan or feature: no colour or material, the software drawing, and no web address or
 *  email that was on the screen. */
export function toScreenSuggestion(a: ScreenAnswer): PhotoSuggestion {
  const bare = (s: string) => s.replace(/\S+@\S+\.\S+/g, "").replace(/\b(?:https?:\/\/|www\.)\S+/gi, "").replace(/\s{2,}/g, " ").trim();
  const clean = cleanPhotoReading({ name: bare(a.name), category: bare(a.category), type: "", colorHex: "", colorName: "", material: null, description: bare(a.description), tags: a.tags.map(bare) });
  return { ...clean, shape: businessKinds.software.product.art, isProduct: a.isScreen, unsure: a.unsure || !a.isScreen };
}

export type WebsiteSuggestion = {
  url: string;
  about: string;
  audience: string;
  special: string[];
  buyers: string[];
  who: string | null;
  ages: string[];
  tone: string | null;
  categories: string[];
};

const PRICEY = /[$€£¥₹৳]\s?\d|\d+\s?%|\b\d[\d.,]*\s?(?:off|usd|eur|gbp)\b/i;
const short = (list: string[], n: number, len: number) => [...new Set(list.map((x) => x.trim()).filter((x) => x && x.length <= len && !PRICEY.test(x)))].slice(0, n);

/** Reads the business's page and suggests profile answers from it. */
export async function readWebsite(rt: Runner, ref: CallRef, input: { page: Page; brain?: string; options: { tones: string[]; who: string[]; ages: string[] } }): Promise<{ suggestion: WebsiteSuggestion; model: string; provider: string }> {
  const page = [input.page.title && `Title: ${input.page.title}`, input.page.description && `Description: ${input.page.description}`, input.page.text].filter(Boolean).join("\n");
  const res = await callLlm(rt, ref, {
    task: "website.read",
    promptVersion: WEBSITE_PROMPT_VERSION,
    model: "research",
    effort: "low",
    system: websiteSystem(),
    ...(input.brain ? { brain: input.brain } : {}),
    input: [{ text: websiteInputText(input.options) }, { untrusted: page, source: input.page.url }],
    schema: WebsiteAnswerSchema,
    maxOutputTokens: 2000,
  });
  return { suggestion: toWebsiteSuggestion(res.value, input.page.url, input.options), model: res.model, provider: res.provider };
}

export function toWebsiteSuggestion(a: WebsiteAnswer, url: string, o: { tones: string[]; who: string[]; ages: string[] }): WebsiteSuggestion {
  const strip = (s: string, n: number) => s.replace(PRICEY, "").replace(/\s{2,}/g, " ").trim().slice(0, n);
  return {
    url,
    about: strip(a.about, 400),
    audience: strip(a.audience, 200),
    special: short(a.sellingPoints, 4, 40),
    buyers: short(a.buyerTypes, 3, 40),
    who: a.who && o.who.includes(a.who) ? a.who : null,
    ages: a.ages.filter((x, i, all) => o.ages.includes(x) && all.indexOf(x) === i),
    tone: a.toneKey && o.tones.includes(a.toneKey) ? a.toneKey : null,
    categories: short(a.categories, 5, 40),
  };
}

/* ---------- fake answers (FakeLlm handlers, specs/ai/testing.md §2) ---------- */

const FAKE_PRODUCTS = [
  { name: "Linen Shirt", category: "Top", type: "Shirt", colorHex: "#D8C3A5", colorName: "Beige", material: "linen", tags: ["linen", "shirt", "summer"] },
  { name: "Floral Midi Dress", category: "Dress", type: "Dress", colorHex: "#E98BB0", colorName: "Pink", material: null, tags: ["floral", "midi", "dress"] },
  { name: "Ceramic Mug", category: "Kitchen", type: "Cup", colorHex: "#2F6FD0", colorName: "Blue", material: "ceramic", tags: ["mug", "ceramic", "gift"] },
];

/** (BT1) What the fake sees on a screenshot; a price it "reads" is one code must remove. */
const FAKE_SCREENS = [
  { name: "Week planner", category: "Feature", tags: ["planning", "week", "teams"], description: "Plan the week in one place and see who does what. From $9 a month." },
  { name: "Shared calendar", category: "Feature", tags: ["calendar", "sharing", "meetings"], description: "See everyone's plans on one calendar." },
  { name: "Weekly report", category: "Feature", tags: ["report", "progress"], description: "Read what got done this week in one page." },
];

const firstByte = (req: LlmRequest<unknown>) => {
  const img = req.input.find((p) => "image" in p) as { image: ImageInput } | undefined;
  return img ? createHash("sha256").update(img.image.data).digest()[0] : 0;
};
const fakeScreenAnswer = (req: LlmRequest<unknown>): ScreenAnswer => ({ isScreen: true, ...FAKE_SCREENS[firstByte(req) % FAKE_SCREENS.length], unsure: false });

/** The fake's handler for `photo.read`: a photo of a product, or (BT1) a screenshot. */
export const fakePictureAnswer = (req: LlmRequest<unknown>): PhotoAnswer | ScreenAnswer => (req.promptVersion === PHOTO_SCREEN_PROMPT_VERSION ? fakeScreenAnswer(req) : fakePhotoAnswer(req));

/** Deterministic from the image bytes; uses the business's first category when one fits. */
export function fakePhotoAnswer(req: LlmRequest<unknown>): PhotoAnswer {
  const n = firstByte(req);
  const p = FAKE_PRODUCTS[n % FAKE_PRODUCTS.length];
  return { isProduct: true, ...p, description: `${p.colorName} ${p.type.toLowerCase()} seen from the front.`, unsure: false };
}

/** Builds the answer from the page text, so a test can see the page's facts flow through. */
export function fakeWebsiteAnswer(req: LlmRequest<unknown>): WebsiteAnswer {
  const t = textOf(req);
  const list = (label: string) => (t.match(new RegExp(`^${label}: (.*)$`, "m"))?.[1] ?? "").split(" | ").filter(Boolean);
  const page = req.input.find((p) => "untrusted" in p) as { untrusted: string } | undefined;
  const body = page?.untrusted ?? "";
  const title = body.match(/^Title: (.*)$/m)?.[1] ?? "";
  const lines = body.split("\n").filter((l) => l && !/^(Title|Description):/.test(l));
  return {
    about: `${title || "This business"}. ${lines[0] ?? ""}`.trim(),
    audience: "",
    sellingPoints: lines.slice(1, 3).map((l) => l.slice(0, 30)),
    buyerTypes: [],
    who: list("who")[0] ?? null,
    ages: list("ages").slice(1, 3),
    toneKey: list("tones")[0] ?? null,
    categories: [],
  };
}
