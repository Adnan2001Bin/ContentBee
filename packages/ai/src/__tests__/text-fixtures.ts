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
