/* The storyboard (A8, specs/ai/architecture.md §22): the words on screen for each scene of a short product video, a
   subtitle line, how long each scene is, the camera move and the music mood. Code decides the scenes (which product,
   what each is for, where the price shows) from the template; the price is never written by the AI (code shows the
   product's own price). The model only picks moves and moods from the lists given. */
import { z } from "zod";
import { MOTIONS, MUSIC_MOODS } from "@contentbee/shared/rules/video";

export const STORYBOARD_PROMPT_VERSION = "storyboard-4";

export const StoryboardAnswerSchema = z.object({
  scenes: z
    .array(
      z.object({
        text: z.string().describe("the words on screen: 2 to 6 words (may be empty on a close-up), no price, no hashtags, no emoji"),
        sub: z.string().describe("one short subtitle sentence for this scene (up to 12 words), no price"),
        seconds: z.number().describe("how long the scene shows, in seconds"),
        motion: z.enum(MOTIONS).describe("the camera move for this scene"),
      }),
    )
    .describe("exactly one entry per scene, in the order given"),
  mood: z.enum(MUSIC_MOODS).describe("the music mood that fits the brand and the video"),
});
export type StoryboardAnswer = z.infer<typeof StoryboardAnswerSchema>;

export function storyboardSystem(): string {
  return [
    "You write the storyboard of a short vertical product video for a small business's social media.",
    "The video shows the business's real product photos with gentle camera moves. You write only the words on screen, a subtitle line per scene, each scene's length, its camera move and the music mood.",
    "Rules:",
    "- Exactly one entry per scene, in the order given. Follow each scene's purpose.",
    "- Words on screen: 2 to 6 words, easy to read in one second. Subtitle: one short sentence.",
    "- Every scene's words on screen are different. Put the product's name on screen at most twice; the other scenes say something about it from the facts (what it is, a detail, how it is used) or invite people to look closer.",
    "- Never write a price, an amount, a discount, a percentage, a size or a colour the facts don't give, a hashtag or an emoji. Code shows the price itself on the scene that has it.",
    "- Never claim awards, reviews, materials or results the facts don't state.",
    "- The first scene is the hook: a few words that make people stop scrolling, true to the facts.",
    "- A call to action may only name a way to order from the list \"Ways to order\" (or use one of the business's own calls to action, as written). With none listed, invite people to look closer without naming a way to order: never \"link in bio\", \"tap the link\", \"order on our website\", \"DM us\" or \"visit us\" unless that way is listed. Name at most one way to order in the whole video.",
    "- Never say what the product is made for, what moment, mood or person it suits, or an occasion, holiday or season (no \"made for slow evenings\", \"perfect for the holidays\", \"made to be noticed\", \"the perfect gift\") unless the product facts say exactly that.",
    "- Write in the language given, in the brand's voice.",
    "- Scene lengths: between the limits given, adding up to about the total given.",
    "- Pick motions and the mood only from the lists given.",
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
    `Ways to order: ${f.orderWays?.length ? f.orderWays.join(", ") : "none given"}`,
    ...(f.ownCtas?.length ? [`The business's own calls to action: ${f.ownCtas.join(" | ")}`] : []),
    "Products:",
    ...f.products.map((p) => `- ${p.name}${p.description ? `: ${p.description}` : ""}${p.tags.length ? ` (tags: ${p.tags.join(", ")})` : ""}`),
    "Scenes:",
    ...f.scenes.map((s, i) => `${i + 1}. ${s.purpose}: ${s.product}${s.price ? " (code shows the price here)" : ""}`),
  ].join("\n");
}
