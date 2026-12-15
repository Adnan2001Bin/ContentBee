/* One post's facts and brain block, shared by the text agent's fake, recorded and @live tests (the recording's key is
   the whole request, so the recorded test and the @live recorder must send exactly this). */
import type { ResearchFacts } from "../agents/research";
import { formatCaptionDate } from "@contentbee/shared/rules/format";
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

/** The brain's customers (context for the writer, never caption text). */
export const SCARF_AUDIENCE = "Women 25–40 who like simple, comfortable style";

export const BRAIN = renderBrain({
  name: "Fashion Store",
  category: "Clothing",
  about: "A small boutique with light, everyday clothes.",
  audience: SCARF_AUDIENCE,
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

/** (A3 fix, browser test 2026-12-16) The reviewer's consistency sample: a one-size scarf in English and Spanish. Generic
 *  describing words ("soft scarves", "pañuelos suaves") and an ordinary invitation to comment are not claims; copying
 *  the brain's audience is. */
export const SCARF_FACTS: PostFacts = {
  ...POST_FACTS,
  title: "Look of the day: Tie-dye Scarf",
  product: { name: "Tie-dye Scarf", names: { es: "Pañuelo tie-dye" }, category: "Accessories", price: 24, sizes: "One size", color: "Multicolour", tags: ["scarf", "tie-dye"], description: "A tie-dye cotton scarf in bright colours.", stock: 8 },
  languages: ["en", "es"],
  platforms: ["facebook"],
};
export const SCARF_TARGETS = [
  { key: "soft", platform: "facebook" as const, lang: "en", text: "Soft scarves for every outfit: meet the Tie-dye Scarf in bright colours. One size, $24. Shop now." },
  { key: "suaves", platform: "facebook" as const, lang: "es", text: "Pañuelos suaves para cada look: conoce el Pañuelo tie-dye en colores vivos. Talla única, $24. Escríbenos para más detalles." },
  { key: "comments", platform: "facebook" as const, lang: "en", text: "The Tie-dye Scarf in bright colours, one size, $24. Tell us in the comments why you'd love it!" },
  { key: "audience", platform: "facebook" as const, lang: "en", text: "For women 25–40 who like simple, comfortable style: the Tie-dye Scarf in bright colours. $24. Shop now." },
];
/** A last-chance post: one caption without urgency (off the angle), one with it (no invented date). */
export const LAST_FACTS: PostFacts = { ...SCARF_FACTS, title: "Last chance: Tie-dye Scarf", languages: ["en"] };
export const LAST_TARGETS = [
  { key: "flat", platform: "facebook" as const, lang: "en", text: "The Tie-dye Scarf in bright colours. One size, $24. Shop now." },
  { key: "urgent", platform: "facebook" as const, lang: "en", text: "Last chance: don't miss the Tie-dye Scarf in bright colours. One size, $24. Shop now." },
];

/** (A4) The research sample: the @live run and its recording (recorded.test.ts) use the same facts. */
export const RESEARCH_FACTS: ResearchFacts = {
  today: "2026-12-14",
  country: "United States",
  countryCode: "US",
  timezone: "America/Chicago",
  uiLanguage: "en",
  language: "en",
  business: "Women's clothing boutique: light cotton and linen dresses, tunics and scarves. Based in Austin.",
  insights: [{ id: "ins-1", label: "verified", title: "Reels reach about 2× more people than photo posts", evidence: "Based on 14 posts over 8 weeks." }],
  holidays: [
    { id: "christmas", name: "Christmas Day", date: "2026-12-25", idea: "Gift ideas" },
    { id: "new-year", name: "New Year’s Day", date: "2027-01-01", idea: "New year, new looks" },
  ],
  products: ["Linen Midi Dress", "Breezy Cotton Tunic", "Tie-dye Scarf"],
  campaigns: [],
  offer: null,
  lastMix: [],
  fmtDate: (date) => formatCaptionDate(date, "en", "US", { day: "numeric", month: "long", year: "numeric" }),
  // (A4 fix) The pack's seasons for the US and the calendar's holidays outside the 60-day look-ahead.
  seasons: "north",
  season: "winter",
  farHolidays: ["Valentine’s Day", "International Women’s Day", "Earth Day", "Mother’s Day", "Father’s Day", "Halloween", "Black Friday"],
};
export const RESEARCH_BRAIN = "Business: a women's clothing boutique in Austin, Texas. Tone: warm and simple.";
