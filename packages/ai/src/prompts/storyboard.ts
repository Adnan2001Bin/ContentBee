/* The storyboard (A8, specs/ai/architecture.md §22): the words on screen for each scene of a short product video, a
   subtitle line, how long each scene is, the camera move and the music mood. Code decides the scenes (which product,
   what each is for, where the price shows) from the template; the price is never written by the AI (code shows the
   product's own price). The model only picks moves and moods from the lists given. */
import { z } from "zod";
import { MOTIONS, MUSIC_MOODS } from "@contentbee/shared/rules/video";
import { LOOK_STYLES } from "@contentbee/shared/rules/looks";

export const STORYBOARD_PROMPT_VERSION = "storyboard-6";

export const StoryboardAnswerSchema = z.object({
  scenes: z
    .array(
      z.object({
        text: z.string().describe("the words on screen: one short line of 2 to 4 words within the letter limit given (12 to 18 letters is best) (may be empty on a close-up); what the product is or does for the buyer, never the photo; no price, no hashtags, no emoji"),
        sub: z.string().describe("one short subtitle sentence for this scene (up to 12 words), no price"),
        seconds: z.number().describe("how long the scene shows, in seconds"),
        motion: z.enum(MOTIONS).describe("the camera move for this scene"),
      }),
    )
    .describe("exactly one entry per scene, in the order given"),
  mood: z.enum(MUSIC_MOODS).describe("the music mood that fits the brand and the video"),
  style: z.enum(LOOK_STYLES).describe("(A8.5) the visual style that fits this product and brand best, only from the styles given (code decides the look; this is a suggestion)"),
});
export type StoryboardAnswer = z.infer<typeof StoryboardAnswerSchema>;

export function storyboardSystem(): string {
  return [
    "You write the storyboard of a short vertical product video for a small business's social media.",
    "The video shows the business's real product photos with gentle camera moves. You write only the words on screen, a subtitle line per scene, each scene's length, its camera move and the music mood.",
    "Rules:",
    "- Exactly one entry per scene, in the order given. Follow each scene's purpose.",
    "- Words on screen: ONE short line of 2 to 4 words, within the letter limit given; shorter is better (most lines 12 to 18 letters, counting spaces), easy to read in one second. Never cut a phrase to fit: write a shorter one. Subtitle: one short sentence.",
    "- Sell the product: every line says what it is, what it is like to use or own, or why to want it, taken from the product facts and the business's notes (its benefits, how it is made, what customers like). Never describe the photo: no background, backdrop, surface, table, lighting, shadow, reflection, label, sticker, \"in the photo\" or where the product stands. The video puts the product on other scenes, so such words are wrong there.",
    "- Good lines (when the facts back them): \"Rose and warm amber\", \"Lasts from day to night\", \"Steel that keeps its shine\", \"Hand-poured soy wax\", \"Burns clean for 40 hours\". Bad lines: \"Light surface, soft backdrop\", \"Against a blurred background\", \"Small beige label\", \"Look 3\".",
    "- One product in several scenes: each scene shows another side of the same product (a detail, a benefit, how it is used); never number them as looks.",
    "- Every scene's words on screen are different. Put the product's name on screen at most twice; the other scenes say something about it from the facts (what it is, a detail, how it is used) or invite people to look closer.",
    "- Never write a price, an amount, a discount, a percentage, a size or a colour the facts don't give, a hashtag or an emoji. Code shows the price itself on the scene that has it.",
    "- Never claim awards, reviews, materials or results the facts don't state.",
    "- The first scene is the hook: a few words that make people stop scrolling, true to the facts.",
    "- A call to action may only name a way to order from the list \"Ways to order\" (or use one of the business's own calls to action, as written). With none listed, invite people to look closer without naming a way to order: never \"link in bio\", \"tap the link\", \"order on our website\", \"DM us\" or \"visit us\" unless that way is listed. Name at most one way to order in the whole video.",
    "- Never say what the product is made for, what moment, mood or person it suits, or an occasion, holiday or season (no \"made for slow evenings\", \"perfect for the holidays\", \"made to be noticed\", \"the perfect gift\") unless the product facts say exactly that.",
    "- Write in the language given, in the brand's voice.",
    "- Scene lengths: between the limits given, adding up to about the total given.",
    "- Pick motions from the list given, and the mood only from the moods given (they fit the business and its voice; choose the one that fits this product best).",
    "- Suggest one visual style only from the styles given: the one that fits this product, its price and the brand's voice best.",
  ].join("\n");
}

export type StoryboardFacts = {
  language: string;
  title: string;
  template: { key: string; description: string };
  scenes: { purpose: string; product: string; price: boolean }[];
  products: { name: string; description: string; tags: string[] }[];
  lengthSec: number;
  sceneSec: { min: number; max: number };
  motions: readonly string[];
  moods: readonly string[];
  /** (A8.5) The visual styles the look may take for this business (rules/looks.ts stylesFor), best first. */
  styles?: readonly string[];
  /** (A8 re-test 2) The most letters a line of words on screen may have (the language's, from the registry). */
  headlineMax?: number;
  /** (A8 fix) The ways to order the business has ("link", "website", "message", "store"), and its own calls to action. */
  orderWays?: readonly string[];
  ownCtas?: readonly string[];
};

export function storyboardInput(f: StoryboardFacts): string {
  return [
    `Language: ${f.language}`,
    `Video title: ${f.title}`,
    `Template: ${f.template.key} (${f.template.description})`,
    `Total length: about ${f.lengthSec} seconds; each scene ${f.sceneSec.min}–${f.sceneSec.max} seconds`,
    `Motions: ${f.motions.join(" | ")}`,
    `Moods: ${f.moods.join(" | ")}`,
    ...(f.styles?.length ? [`Styles: ${f.styles.join(" | ")}`] : []),
    ...(f.headlineMax ? [`Words on screen: at most ${f.headlineMax} letters each (one line)`] : []),
    `Ways to order: ${f.orderWays?.length ? f.orderWays.join(", ") : "none given"}`,
    ...(f.ownCtas?.length ? [`The business's own calls to action: ${f.ownCtas.join(" | ")}`] : []),
    "Products:",
    ...f.products.map((p) => `- ${p.name}${p.description ? `: ${p.description}` : ""}${p.tags.length ? ` (tags: ${p.tags.join(", ")})` : ""}`),
    "Scenes:",
    ...f.scenes.map((s, i) => `${i + 1}. ${s.purpose}: ${s.product}${s.price ? " (code shows the price here)" : ""}`),
  ].join("\n");
}
