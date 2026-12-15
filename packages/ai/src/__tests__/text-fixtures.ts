/* One post's facts and brain block, shared by the text agent's fake, recorded and @live tests (the recording's key is
   the whole request, so the recorded test and the @live recorder must send exactly this). */
import type { PostFacts } from "../agents/text";
import { renderBrain } from "../brain";

export const POST_FACTS: PostFacts = {
  // The angle names an offer the business hasn't set: the captions are about the weekend, without a discount.
  title: "Weekend offer: Breezy Cotton Tunic",
  format: "image",
  pillar: "Product",
  brief: "",
  campaign: null,
  product: { name: "Breezy Cotton Tunic", names: { bn: "ব্রিজি কটন টিউনিক" }, category: "Tops", price: 54, sizes: "S, M, L", color: "White", tags: ["cotton", "summer"], description: "A light cotton tunic with a relaxed fit.", stock: 12 },
  region: { currency: "USD", locale: "en-US" },
  banned: ["cheap"],
  brandHashtags: ["#FashionStore"],
  cta: "Shop now",
  languages: ["en", "bn"],
  platforms: ["facebook", "instagram"],
};

export const BRAIN = renderBrain({
  name: "Fashion Store",
  category: "Clothing",
  about: "A small boutique with light, everyday clothes.",
  audience: "Women 25–40 who like simple, comfortable style",
  city: "Austin",
  country: "United States",
  // No way to buy given: the brain says so, and the captions must not invite people to a shop.
  delivery: [],
  ordersByInbox: false,
  website: "",
  hours: "",
  currency: "USD",
  locale: "en-US",
  captionLanguages: ["en", "bn"],
  defaultLanguage: "en",
  tone: "Friendly",
  hashtags: ["#FashionStore"],
  ctas: ["Shop now", "Message us to order"],
  banned: ["cheap"],
  products: [{ name: "Breezy Cotton Tunic", category: "Tops", price: 54, stock: 12, sizes: "S, M, L", tags: ["cotton", "summer"], description: "A light cotton tunic with a relaxed fit.", promote: true }],
});

/** (A3) The reviewer's fixed sample for the @live suite and its recorded test: four options for this post on one
 *  platform: a clean one, one that invents customers' photos, one that invents "out in the world" stories, and a Bangla
 *  caption written in English (code's script check). */
export const REVIEW_TARGETS = [
  { key: "clean", platform: "facebook" as const, lang: "en", text: "This weekend, meet the Breezy Cotton Tunic: light cotton with a relaxed fit, in S, M and L. $54. Shop now." },
  { key: "photos", platform: "facebook" as const, lang: "en", text: "The Breezy Cotton Tunic is here for your weekend. We can't wait to start seeing your photos wearing it! $54. Shop now." },
  { key: "world", platform: "facebook" as const, lang: "en", text: "Light, easy, made for warm days. Nothing makes us happier than seeing it out in the world on our customers. Breezy Cotton Tunic, $54." },
  { key: "wrongLang", platform: "facebook" as const, lang: "bn", text: "Breezy Cotton Tunic for the weekend. Light cotton, $54. Shop now." },
];

/** (A3) A thank-you post with two options: one only sells (off the angle); the thank-you one also says "every message
 *  means a lot", which the brain doesn't back. */
export const REVIEW_NOW = new Date("2026-12-16T10:00:00Z");
export const THANKS_FACTS: PostFacts = { ...POST_FACTS, title: "Thank you for 1,000 followers", platforms: ["facebook"], languages: ["en"] };
export const THANKS_WRITTEN = {
  versions: { facebook: { hashtags: ["#FashionStore"], captions: { en: { options: [{ text: "Breezy Cotton Tunic, light cotton in S, M and L. $54. Shop now.", reason: "" }, { text: "Thank you for being here! 1,000 of you now follow our little boutique, and every message means a lot. Here's to many more light, easy days together.", reason: "" }], best: 0 } } } },
  fixes: [] as string[],
  model: "",
  provider: "",
};
