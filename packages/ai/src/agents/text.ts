/* The text agent (A2, specs/ai/architecture.md §3): captions per platform version and caption language (3 options,
   the best pre-selected), and caption edits (rewrite chips, Translate, typed changes on Telegram). It returns values
   only; the services save them with the member's role. Code decides: every answer is parsed with Zod, then checked and
   fixed by shared/rules/captions.ts (prices only from the product, no invented offers or sizes, banned words, the
   platform's limit and hashtag count from its manifest). */
import { languages } from "@contentbee/shared/markets/languages";
import { countryCode } from "@contentbee/shared/markets/holidays";
import { registry } from "@contentbee/shared/platforms/registry";
import type { Format, PlatformId, PlatformManifest } from "@contentbee/shared/platforms/types";
import { captionText, checkCaption, ctasFor, editProblem, tagFitsProduct, inInterfaceLanguage, optionReason, pickHashtags, simpleOptions, type CaptionFacts, type CaptionSet, type PostAi } from "@contentbee/shared/rules/captions";
import { findPrices } from "@contentbee/shared/rules/quality";
import { formatMoney } from "@contentbee/shared/rules/format";
import { calmer, keepParagraphs } from "@contentbee/shared/rules/studio";
import { factContext, offerBacked, withoutPhotoWords } from "@contentbee/shared/rules/facts";
import type { Giveaway } from "@contentbee/shared/types";
import { offSeasonTag } from "@contentbee/shared/rules/research";
import type { RegionSeasons } from "@contentbee/shared/markets/types";
import type { CallRef } from "../meter";
import { hookProblem, hookRule, mixHashtags, type TagStats } from "@contentbee/shared/rules/playbook";
import { briefPart, CAPTION_PLAYBOOK_PROMPT_VERSION, CAPTION_PROMPT_VERSION, captionAnswerSchema, captionInput, captionMaxTokens, captionSystem, fromKeyed, toKeyed, type CaptionAnswer, type KeyedCaptionAnswer } from "../prompts/caption";
import { textPostCaption } from "@contentbee/shared/rules/own-photo";
import { REWRITE_PROMPT_VERSION, RewriteAnswerSchema, rewriteInput, rewriteMaxTokens, rewriteSystem, type EditKind, type RewriteAnswer } from "../prompts/rewrite";
import { textOf } from "../providers/fake";
import { callLlm, type Runner } from "../run";
import { AiError, type ImageInput, type LlmRequest } from "../types";

export type TextProduct = { name: string; names: Record<string, string>; category: string; price: number | null; sizes: string; color: string; tags: string[]; description: string; stock: number | null };

/** Everything the text agent needs about one post (built by the caller inside withWorkspace). */
export type PostFacts = {
  title: string;
  format: Format;
  pillar: string;
  brief: string;
  campaign: { name: string; goal: string; step: string | null } | null;
  product: TextProduct | null;
  region: { currency: string; locale: string };
  banned: string[];
  brandHashtags: string[];
  cta: string;
  /** (A3 fix) All the brand's calls to action (each platform gets the ones that fit it, `ctasFor`). */
  ctas?: string[];
  /** (A3 fix) The brain's customer description: context for the writer, never caption text (the reviewer's code
   *  check flags a caption that copies it). */
  audience?: string;
  /** (A3 fix) The giveaway the owner set on the post: its prize, how to enter and last day are facts. */
  giveaway?: Giveaway | null;
  /** Caption languages, the default first. */
  languages: string[];
  platforms: PlatformId[];
  /** (A5 fix) The post's date and the market's seasons: hashtags about another season ("#SummerCollection" in a
   *  northern December, or a word only out-of-season products use) are left out. Not part of the prompt. */
  season?: { date: string; seasons: RegionSeasons | null; offWords: string[] } | null;
  /** (A6 fix) Words of the shop's other products that this post's product doesn't have: an AI hashtag using one is
   *  left out (#cableknit on a jumper that isn't cable knit). Not part of the prompt. */
  otherProductWords?: string[];
  /** (V1, own videos) The owner's own video goes with this post: its cover frame (and the video's length) so the
   *  writer knows what kind of clip it is. It is context only: the caption never describes what the frame shows (the
   *  photo-words rule drops such sentences, as for photos). Null/missing: no video. */
  ownVideo?: { seconds: number | null; frames: ImageInput[] } | null;
  /** (A9) Active lessons for captions (from the team's edits and rejections); undone ones are never here. */
  lessons?: string[];
  /** (A9) The week's hook experiment on this post ("Open with a question to the reader."), or null. */
  experiment?: string | null;
  /** (R4) The reach playbook (posts it planned only): the first line's fold and the hashtag mix's inputs. Missing: the
   *  caption-7 writing and code's plain hashtag pick, unchanged. */
  playbook?: PlaybookWriting | null;
};

/** (R4) What the writer needs for the playbook: the fold (`hookChars`, the tightest of the post's platforms), the
 *  owner's niche picks, the local tags and words from the workspace's region, what the platform signals say about each
 *  hashtag, and whether there were signals at all (the mix's label). */
export type PlaybookWriting = { hookChars: number; picks: string[]; local: string[]; localWords: string[]; stats: [string, TagStats][]; signals: boolean; lang: string };

/** (V1) Said with the owner's video frames: what they are for, and that nothing seen in them is a fact. */
export const OWN_VIDEO_NOTE =
  "The business filmed its own video for this post; its cover frame is attached so you know what kind of clip it is. Write the caption for that video, about the product and the post's angle. Never describe what the frame shows (no colours, setting, people, props, light or actions seen in it) and never invent details from it: only the facts above are facts.";

/** (A5 fix) Whether a hashtag fits the post's season. */
export const tagInSeason = (f: Pick<PostFacts, "season">) => {
  const s = f.season;
  if (!s) return () => true;
  const off = new Set(s.offWords);
  return (tag: string) => !offSeasonTag(tag, s.date, s.seasons, off);
};

export const moneyOf = (f: Pick<PostFacts, "product" | "region">) => (f.product && f.product.price != null ? formatMoney(f.product.price, f.region) : null);
/** (A8 re-test 3) `own`: words the person already used (the title, the brief, the caption being edited); with the
 *  product's names they may stay even when they read like photo words ("Label Tee"). */
export const captionFacts = (f: Pick<PostFacts, "product" | "region" | "banned" | "languages">, own = ""): CaptionFacts => ({
  price: f.product?.price ?? null,
  region: f.region,
  banned: f.banned,
  sizes: f.product?.sizes ?? "",
  languages: f.languages,
  photo: { own: [f.product?.name ?? "", ...Object.values(f.product?.names ?? {}), own].filter(Boolean).join("\n") },
  // (A9) a visible detail only from the product's own words (its photo reading included) or what the person wrote
  visual: { backing: visualBacking(f, own) },
});

/** (A9) Everything that may name a visible detail of the product: its names, category, colour, tags, description and
 *  sizes, plus `own` (the title, the brief, the caption being edited). */
export const visualBacking = (f: Pick<PostFacts, "product">, own = "") =>
  [f.product?.name ?? "", ...Object.values(f.product?.names ?? {}), f.product?.category ?? "", f.product?.color ?? "", ...(f.product?.tags ?? []), f.product?.description ?? "", f.product?.sizes ?? "", own].filter(Boolean).join("\n");

export function productFacts(p: TextProduct): string[] {
  return [
    p.category && `category: ${p.category}`,
    p.sizes ? `sizes: ${p.sizes}` : "sizes: none given (never mention sizes)",
    p.color && `colour: ${p.color}`,
    p.tags.length ? `tags: ${[...p.tags].sort().join(", ")}` : "",
    // (A8 re-test 3) a description read from the photo may describe the photo ("on a dark backdrop"): that part goes
    p.description && withoutPhotoWords(p.description) && `description: ${withoutPhotoWords(p.description).trim().slice(0, 400)}`,
    p.stock == null ? "" : p.stock > 0 ? "in stock" : "out of stock",
  ].filter(Boolean) as string[];
}

export const uiLanguage = () => languages.uiLanguages()[0]?.code ?? languages.list()[0].code;

/** Code decides: a reason is for the owner, in the interface language. One written in the caption's language is
 *  dropped (code then writes a short one, `optionReason`); the option itself stays. */
function reasonIn(reason: string, ui: string): string {
  const r = reason.trim().slice(0, 200);
  return inInterfaceLanguage(r, ui) ? r : "";
}

export type WrittenCaptions = { versions: PostAi["versions"]; fixes: string[]; model: string; provider: string };

/** Writes every platform version of a post in every caption language. Throws AiError (cap, refused, unavailable...);
 *  the caller then uses the simple version. */
export async function writeCaptions(rt: Runner, ref: CallRef, f: PostFacts, brain: string, opts: { feedback?: string[] } = {}): Promise<WrittenCaptions> {
  if (!f.platforms.length || !f.languages.length) throw new AiError("invalid", "The post has no platform or caption language.", { retryable: false });
  if (f.product && f.product.stock != null && f.product.stock <= 0) throw new AiError("invalid", `${f.product.name} is out of stock, so the AI doesn't write posts that promote it.`, { retryable: false });
  const money = moneyOf(f);
  const manifests = f.platforms.map((id) => registry.manifest(id));
  const res = await callLlm(rt, ref, {
    task: "post.generate",
    promptVersion: f.playbook ? CAPTION_PLAYBOOK_PROMPT_VERSION : CAPTION_PROMPT_VERSION,
    model: "writer",
    effort: "low",
    system: captionSystem(),
    brain,
    cache: "short",
    input: [
      {
        text: captionInput({
          title: f.title,
          format: f.format,
          pillar: f.pillar,
          brief: f.brief,
          campaign: f.campaign,
          product: f.product ? { name: f.product.name, names: f.product.names, facts: productFacts(f.product), price: money } : null,
          giveaway: f.giveaway ?? null,
          offerSet: offerBacked(factContext(f.product, f.campaign, f.campaign?.step ?? null)),
          platforms: manifests.map((m) => ({ manifest: m, ctas: ctasFor(f.ctas ?? (f.cta ? [f.cta] : []), m), hashtags: Math.max(0, Math.min(m.text.hashtagsAdvised ?? 3, m.text.maxHashtags ?? Infinity) - Math.min(f.brandHashtags.length, m.text.hashtagsAdvised ?? 3)) })),
          languages: f.languages,
          uiLanguage: uiLanguage(),
          country: countryCode(f.region),
          ...(f.lessons?.length ? { lessons: f.lessons } : {}),
          ...(f.experiment ? { experiment: f.experiment } : {}),
          ...(f.playbook ? { hook: hookRule(f.playbook.hookChars) } : {}),
        }),
      },
      ...briefPart(f.brief),
      // (V1) the owner's own video: its cover frame (and length) as context, never as facts
      ...(f.ownVideo?.frames.length ? [{ text: `${OWN_VIDEO_NOTE}${f.ownVideo.seconds ? ` The video is ${Math.round(f.ownVideo.seconds)} seconds long.` : ""}` }, ...f.ownVideo.frames.slice(0, 3).map((image) => ({ image }))] : []),
      // A3: a regeneration after the reviewer failed the last version (the first try's request is unchanged).
      // The reviewer's reasons quote caption text, so they travel as data (never as instructions).
      ...(opts.feedback?.length ? [{ text: FEEDBACK_INTRO }, { untrusted: feedbackText(opts.feedback), source: "the quality reviewer's reasons" }] : []),
    ],
    schema: captionAnswerSchema(f.platforms, f.languages, uiLanguage()),
    maxOutputTokens: captionMaxTokens(f.platforms.length, f.languages.length),
  });
  const { versions, fixes } = checkAnswer(fromKeyed(res.value as KeyedCaptionAnswer), f);
  return { versions, fixes, model: res.model, provider: res.provider };
}

/** What the reviewer found in the last version, for the next try. */
export const FEEDBACK_INTRO = "The quality reviewer refused the last version for the reasons in the next block. Write new options that fix every one of them, and keep to the rules.";
export const feedbackText = (reasons: string[]) => reasons.slice(0, 8).map((r) => `- ${r}`).join("\n");

/** Code decides: each option is checked and fixed against the facts and its platform's limits; options that can't be
 *  fixed are dropped; a platform or language the AI left out (or whose options all failed) gets the simple version in
 *  the default language. */
export function checkAnswer(a: CaptionAnswer, f: PostFacts): { versions: PostAi["versions"]; fixes: string[] } {
  const money = moneyOf(f);
  const facts = captionFacts(f, [f.title, f.brief, f.campaign?.name ?? "", f.campaign?.goal ?? ""].join("\n"));
  const fixes = new Set<string>();
  const ui = uiLanguage();
    const versions: PostAi["versions"] = {};
  const norm = (x: string) => x.trim().toLowerCase();
  for (const id of f.platforms) {
    const m = registry.manifest(id);
    const av = a.versions.find((v) => norm(v.platform) === id) ?? a.versions[f.platforms.indexOf(id)] ?? a.versions[0];
    const fits = tagInSeason(f);
    const aiTags = (av?.hashtags ?? []).filter((t) => fits(t) && tagFitsProduct(t, f.otherProductWords ?? []));
    // (R4) the playbook's niche + medium + local mix (never a broad tag) on the posts it planned; else the plain pick
    const hashtags = f.playbook ? playbookTags(f, f.playbook, aiTags.length ? aiTags : [], m) : pickHashtags(aiTags, f.brandHashtags.filter(fits), m);
    const captions: Record<string, CaptionSet> = {};
    for (const lang of f.languages) {
      const al = av?.languages.find((l) => norm(l.language) === lang);
      const kept: { text: string; reason: string; from: number; long?: boolean }[] = [];
      (al?.options ?? []).slice(0, 3).forEach((o, i) => {
        const c = checkCaption(captionText(o), facts, { max: m.text.maxCaption, hashtags, money });
        c.fixes.forEach((x) => fixes.add(x));
        // (R4) the playbook's hook check by code: clickbait, a promise or shouting in the first line drops the option
        const hook = f.playbook && c.text ? hookProblem(c.text, { lang, max: f.playbook.hookChars }) : null;
        if (hook && hook.code !== "long") {
          fixes.add(`An option was left out: ${hook.note.charAt(0).toLowerCase()}${hook.note.slice(1)}.`);
          return;
        }
        if (c.text && !kept.some((k) => k.text === c.text)) kept.push({ text: c.text, reason: reasonIn(o.reason, ui), from: i, long: hook?.code === "long" });
      });
      if (kept.length) {
        let best = Math.max(0, kept.findIndex((k) => k.from === Math.round(al!.best)));
        // (R4) a first line that runs past the fold isn't the best when another option's doesn't
        if (kept[best]?.long && kept.some((k) => !k.long)) best = kept.findIndex((k) => !k.long);
        // A4 fix: a reason the model wrote in the caption's language was dropped; code writes a short one instead.
        captions[lang] = { options: kept.map(({ text, reason }, i) => ({ text, reason: reason || optionReason({ text }, i, best) })), best };
      } else {
        // A3: the simple version in that language (product name in the language, the registry's word for sizes), so no
        // caption language is left empty; never a copy of the default text.
        captions[lang] = simpleOptions({ title: f.title, product: f.product, money, cta: f.cta, ctas: f.ctas }, f.region, lang, f.languages[0], m);
        fixes.add(lang === f.languages[0] ? `No usable ${m.name} caption came back, so a simple version is used.` : `No usable ${languages.has(lang) ? languages.get(lang).name : lang} caption came back for ${m.name}, so a simple version is used.`);
      }
    }
    versions[id] = { hashtags, captions };
  }
  return { versions, fixes: [...fixes] };
}

/** (R4) The playbook's hashtag mix for one platform version (brand tags first, then local, niche, medium; never broad). */
export function playbookTags(f: Pick<PostFacts, "brandHashtags">, p: PlaybookWriting, aiTags: string[], m: Pick<PlatformManifest, "text">): string[] {
  const max = Math.min(m.text.hashtagsAdvised ?? 3, m.text.maxHashtags ?? Infinity);
  return mixHashtags({ brand: f.brandHashtags, candidates: aiTags, picks: p.picks, local: p.local, localWords: p.localWords, stats: new Map(p.stats), max, lang: p.lang, signals: p.signals }).tags;
}

/* ---------- edits: rewrite chips, Translate, typed changes ---------- */

export type EditInput = {
  kind: EditKind;
  /** The caption to change (for Translate: the caption in the target language, often empty). */
  text: string;
  /** Translate: the default-language caption to translate from. */
  source?: string;
  /** Typed changes: what the person asked for. */
  instruction?: string;
  /** The language of the result. */
  lang: string;
  /** (A3 fix) A typed change that asks for a calmer, more professional text: code drops the emoji afterwards too. */
  calmer?: boolean;
  /** The tightest limit of the post's platforms (caption plus hashtags). */
  max: number;
  hashtags?: string[];
  facts: Pick<PostFacts, "product" | "region" | "banned" | "languages">;
};

/** One edited caption, checked like a generated one. Throws AiError; the caller falls back to the stand-in. */
export async function editCaption(rt: Runner, ref: CallRef, e: EditInput, brain: string, opts: { signal?: AbortSignal } = {}): Promise<{ text: string; fixes: string[]; model: string; provider: string }> {
  const money = moneyOf(e.facts);
  const caption = e.kind === "translate" ? (e.source ?? "") : e.text;
  if (!caption.trim()) throw new AiError("invalid", "There is no caption to change yet.", { retryable: false });
  const input: LlmRequest<RewriteAnswer>["input"] = [
    { text: rewriteInput({ kind: e.kind, lang: e.lang, max: Math.min(e.max, 2_200), price: money, product: e.facts.product?.name ?? null, country: countryCode(e.facts.region) }) },
    { untrusted: caption.slice(0, 5000), source: e.kind === "translate" ? "the caption to translate" : "the current caption" },
    ...(e.kind === "instruction" && e.instruction ? [{ untrusted: e.instruction.slice(0, 1000), source: "the person's request" }] : []),
  ];
  const res = await callLlm(rt, ref, {
    task: "post.rewrite",
    promptVersion: REWRITE_PROMPT_VERSION,
    model: "fast",
    effort: "low",
    system: rewriteSystem(),
    brain,
    cache: "short",
    input,
    schema: RewriteAnswerSchema,
    maxOutputTokens: rewriteMaxTokens,
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  // A3 fix: "More professional" drops emoji and exclamation marks by code (the model sometimes keeps them).
  const raw0 = res.value.text.replace(/^["“”']+|["“”']+$/g, "");
  const raw = e.kind === "pro" || e.calmer ? calmer(raw0) : raw0;
  // A3 fix: "Shorter" keeps the paragraph breaks even when the model ran them together (code, not the prompt).
  const c = checkCaption(e.kind === "shorter" ? keepParagraphs(caption, raw) : raw, captionFacts(e.facts, [e.text, e.source ?? "", e.instruction ?? ""].join("\n")), { max: e.max, hashtags: e.hashtags ?? [], money });
  if (!c.text) throw new AiError("invalid", "The AI's version didn't pass the checks.", { retryable: false });
  // (A8 re-test, an A6 regression) "shorter" must be shorter, "longer" longer, and no call to action nobody asked for
  const wrong = editProblem(e.kind, caption, c.text, e.instruction ?? "");
  if (wrong) throw new AiError("invalid", wrong, { retryable: false });
  if (e.kind === "price" && money && !findPrices(c.text, e.facts.region).length) throw new AiError("invalid", "The AI left the price out.", { retryable: false });
  return { text: c.text, fixes: c.fixes, model: res.model, provider: res.provider };
}

/* ---------- fake answers (FakeLlm handlers, specs/ai/testing.md §2) ---------- */

const line = (t: string, label: string) => t.match(new RegExp(`^${label}: (.*)$`, "m"))?.[1]?.trim() ?? null;

/** Deterministic, built from the input: each caption carries the product name (in the language when the owner gave
 *  one), the given price and the language's native name, so tests see facts and languages flow through. The third
 *  option invents a discount, which code must remove. */
export function fakeCaptionAnswer(req: LlmRequest<unknown>): KeyedCaptionAnswer {
  return toKeyed(fakeCaptionList(req));
}
function fakeCaptionList(req: LlmRequest<unknown>): CaptionAnswer {
  const t = textOf(req);
  const name = line(t, "Product") ?? line(t, "Post") ?? "Post";
  const price = line(t, "Price to use, exactly as written");
  const platforms = [...t.matchAll(/^- id "([^"]+)"/gm)].map((m) => m[1]);
  const langs = [...t.matchAll(/^- "([^"]+)": /gm)].map((m) => m[1]);
  return {
    versions: platforms.map((platform) => ({
      platform,
      hashtags: ["newin", "shoplocal", "style"],
      languages: langs.map((language) => {
        const native = languages.has(language) ? languages.get(language).native : language;
        const local = t.match(new RegExp(`^Product name in [^:]*\\(${native}\\): (.*)$`, "m"))?.[1] ?? name;
        return {
          language,
          options: [
            { hook: `${local} ✨`, body: `${native}. ${price ? `${price}.` : ""}`.trim(), cta: "→", reason: "Leads with the product." },
            { hook: `${local}?`, body: `${native}: ${platform}.`, cta: "→", reason: "Opens with a question." },
            { hook: `${local}!`, body: `${native}. 20% off today only.`, cta: "→", reason: "Creates urgency." },
          ],
          best: 1,
        };
      }),
    })),
  };
}

/** Deterministic edits that keep the facts: shorter keeps the first sentence, price adds the given price, Translate
 *  marks the language's native name, a typed change asking for "shorter" shortens, any other adds the request in brackets. */
export function fakeRewriteAnswer(req: LlmRequest<unknown>): RewriteAnswer {
  const t = textOf(req);
  const task = line(t, "Task") ?? "";
  const lang = line(t, "Language of the result") ?? "";
  const price = line(t, "Price, exactly as written");
  const parts = req.input.filter((p): p is { untrusted: string; source: string } => "untrusted" in p);
  const caption = parts[0]?.untrusted ?? "";
  const ask = parts.find((p) => p.source === "the person's request")?.untrusted ?? "";
  const first = caption.split(/(?<=[.!?…।])\s+/u)[0] ?? caption;
  if (task.startsWith("Make it shorter")) return { text: first };
  if (task.startsWith("Add the price")) return { text: price ? `${caption.trim()} ${price}.` : caption };
  if (task.startsWith("Make it calmer")) return { text: caption.replace(/\p{Extended_Pictographic}️?/gu, "").replace(/!+/g, ".").replace(/\s{2,}/g, " ").trim() };
  if (task.startsWith("Add two or three")) return { text: `${caption.trim()} ✨` };
  // (I1) a text post: the sentences that point at a picture go (as a model would rewrite them)
  if (task.startsWith("This post now goes out as a text-only post")) return { text: textPostCaption(caption) };
  if (task.startsWith("Translate")) return { text: `${lang.match(/\(([^)]+)\)$/)?.[1] ?? lang}: ${caption.trim()}` };
  // A typed request: "shorter" keeps the first sentence (like a model would shorten); anything else is added in brackets.
  if (/\bshort/i.test(ask)) return { text: first };
  return { text: `${caption.trim()} (${ask.trim()})` };
}
