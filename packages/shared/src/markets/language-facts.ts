/* Words the quality gate's fact rules look for, per caption language (A3, specs/ai/architecture.md §10.2): offer words
   ("free", "sale", "limited stock"...), giveaway words (a giveaway is an offer the owner must set, with its prize, how to
   enter and its end date), colour words per basic colour, and the simple version's templates ("Sizes", "One size", a
   neutral call to action). Plus a few very common words, so code can tell two languages of the same script apart (an
   option's reason must be in the interface language), and the phrases that point to "the link in bio".
   They come with the language registry like names and scripts do: a language a market pack adds brings its own list.
   The AI reviewer double-checks what a list can't see (a claim worded another way). Lowercase; matched as whole words
   (a short ending such as a plural or a gender ending is allowed, see `wordHit` in rules/facts.ts). */
import type { Format } from "../platforms/types";
import type { BillingPeriod, LinkKind } from "../types";
import type { LanguageCode } from "./types";

export const COLOR_KEYS = ["black", "white", "grey", "red", "pink", "orange", "yellow", "green", "blue", "purple", "brown", "beige", "gold", "silver"] as const;
export type ColorKey = (typeof COLOR_KEYS)[number];

export type LanguageFacts = {
  /** Words and phrases that announce an offer the business must have set (a discount, a free gift, a sale, scarcity). */
  offers: string[];
  /** Phrases that contain an offer word but are not an offer ("feel free to message us"). */
  notOffers: string[];
  /** Colour words per basic colour. */
  colors: Partial<Record<ColorKey, string[]>>;
  /** "Sizes" as the simple version writes it ("Sizes S–XL."). */
  sizes: string;
  /** Words that announce a giveaway or a contest. They pass only when the owner set the giveaway (prize, how to enter,
   *  end date); a set giveaway also backs `giveawayOk`. */
  giveaways: string[];
  /** Words a giveaway the owner set backs ("win", "prize", "free"...). */
  giveawayOk: string[];
  /** Very common short words of the language (articles, prepositions): tell languages of the same script apart. */
  common: string[];
  /** Phrases that send people to a link in the profile ("link in bio"): only for platforms where caption links can't be
   *  clicked (manifest `text.linksClickable: false`). */
  bioLink: string[];
  /** The simple version: "One size." for a product that comes in one size (any language's `oneSizeWords` in its sizes),
   *  and a neutral call to action when the brand's own are in another language or don't fit the platform. */
  simple: { oneSize: string; cta: string };
  /** How people write "one size" in this language (read in a product's sizes). */
  oneSizeWords: string[];
  /** (A4 fix) Words for the four seasons: research drops a finding about another season than the market's (a summer
   *  trend in December in the north). Which season it is comes from the market pack's region (`seasons`). */
  seasons: Record<Season, string[]>;
  /** (A6 fix) Kinds of products that belong to one season ("swim shorts" in summer, "snow boots" in winter): a
   *  product whose name, tags, category or type is one of them is off season like one named after the season. Only
   *  unmistakable items; a language without the list relies on the season words. */
  seasonItems?: Partial<Record<Season, string[]>>;
  /** (A6 fix) Phrases that say a campaign step's role ("last chance", "now live") and thanks ("thank you"): a campaign
   *  post's title may use its own step's phrases, never another step's or a thanks (a Last chance titled "Thank you"). */
  stepPhrases?: { Teaser?: string[]; Launch?: string[]; "Last chance"?: string[]; thanks?: string[] };
  /** (A5 fix) Words for the business's customers or audience ("customers", "shoppers", "followers"): research must not
   *  state how they behave without evidence, so an unbacked finding that does is dropped or loses that sentence. */
  audience: string[];
  /** (A5 re-test) Words for people in general ("people", "users", "they"): a sentence about them is checked like one
   *  about customers (below). */
  people: string[];
  /** (A5 re-test) Devices ("phone", "laptop"): own results show when posts reach people, never on what device, so a
   *  sentence naming one needs evidence that names it. */
  devices: string[];
  /** (A5 re-test) Words that say why people do something or how they behave ("because", "love", "shop", "online",
   *  "after work"): in a sentence about customers, people or devices, each must be in the cited evidence. */
  motives: string[];
  /** (A5 re-test) How the language names each post format ("reel", "carousel"): a planned post's reason may not name a
   *  format the post isn't. */
  formats: Partial<Record<Format, string[]>>;
  /** (A5 fix) Offers that carry their own value ("free shipping", "buy one get one", "2x1"): with a percentage or an
   *  amount, these make an explicit offer. A campaign named "Holiday Sale" with no value is not an offer. */
  valueOffers: string[];
  /** (A4 fix) How a page credits a figure to someone else ("according to Ofcom"): `before` the name ("according to"),
   *  `after` it (German "zufolge"), and the words that make it the page's own ("our survey"). A figure a page credits to
   *  another organisation is second-hand: research can't call it VERIFIED unless that organisation's own page is the
   *  source. */
  attribution: { before: string[]; after: string[]; own: string[] };
  /** (A8 fix) Calls to action that name a way to order: a link ("link in bio", "tap the link"), a website ("order on our
   *  website"), a message ("DM us") or a visit ("visit our store"). A video's words may use one only when the business
   *  has that channel (its website, orders by message, a shop with opening hours or pickup) or the owner wrote the
   *  phrase in their own calls to action. */
  ctaChannels?: Partial<Record<OrderChannel, string[]>>;
  /** (A8 fix) Phrases that claim what a product is for or the moment it fits ("made for", "perfect for", "made to be
   *  noticed"): a line with one passes only when the product's own words or the post's brief hold the same phrase. */
  madeFor?: string[];
  /** (A8 fix) Occasion words ("holiday", "festive", "gift"): a line may name one only when the product's words or the
   *  post's brief or campaign do. */
  occasions?: string[];
  /** (A8 re-test, an A6 regression) Words of a typed change that ask for a shorter or a longer caption ("a bit
   *  shorter", "longer"): code checks the AI's edit went that way. */
  editLength?: { shorter: string[]; longer: string[] };
  /** (A8 re-test) Words that describe a product photo rather than the product: its backdrop, the surface it stands on,
   *  the light, the photo itself ("soft backdrop", "light surface", "blurred background"). A video's words never use
   *  them (the video puts the product on another scene), and a product description loses the sentence that has one. */
  photoWords?: string[];
  /** (I1) Words that point at a post's picture or video ("swipe", "see the photo", "in this video", "pictured"): a post
   *  approved without media goes out as a text post, and its caption loses the sentence that has one. */
  mediaWords?: string[];
  /** (I1 fix round 1) More single words that name a picture or a video ("pic", "photograph"), besides the language's
   *  `formats.image` and `formats.video` words: a text post's caption never brings one in (code checks the AI's). */
  pictureWords?: string[];
  /** (A8 re-test 3) The tip by a product's photo upload: what photos make the best posts (V1: no videos are made; a plain background, the
   *  product at eye level, good light, only the owner's product). Interface text, read with `photoTipsFor`. */
  photoTips?: { title: string; items: string[] };
  /** (A8.5) Words in a product's description that tell its material or finish (a nudge for the video's look; the
   *  product's pixels decide the rest). Lower case; matched as whole words. Missing: the pixels alone. */
  materialWords?: Partial<Record<"glossy" | "matte" | "transparent" | "metal" | "fabric" | "wood" | "organic" | "food" | "paper" | "plastic" | "ceramic", string[]>>;
  /** (A8 re-test) How many letters a video headline may have on one line in this language (its script's widths). */
  headlineMax?: number;
  /** (A9) Visible details of a product a caption could only know from the product's facts or its photo's reading
   *  ("roman numerals", "stitching", "striped", "buttons", "engraved"): a caption naming one the product's words don't
   *  give loses that sentence (code), and the reviewer flags it. Concrete parts, patterns, markings and decorations only,
   *  never generic describing words ("soft", "lovely"). A language without the list relies on the AI reviewer. */
  visualDetails?: string[];
  /** (A9) Phrases that push people instead of inviting them ("act now", "you need this"): the one tone check code makes
   *  (a tip, never a failure). Urgency a last-chance post needs ("ends soon") is not here; the brand's own calls to
   *  action never count. */
  pushy?: string[];
  /** (A9) Words that don't make a post idea on their own ("post", "idea", "content", "order"): a research idea or a
   *  planned title needs words about what the post shows besides them. */
  ideaFiller?: string[];
  /** (A9) Calls to action that aren't post ideas ("order now", "comment below"), besides `ctaChannels`: an idea titled
   *  after one is not a post idea. */
  ctaPhrases?: string[];
  /** (BT1) What the posts of a software business (rules/business-kind.ts) may and may not say. Lower case, matched as
   *  whole words; "{n}" in a phrase is any number. A language without it checks nothing here by words.
   *  - `trial`: phrases that say there is a trial ("free trial", "{n} days free"): a fact when the plan's link opens a
   *    trial or the business's own words say it has one (with a length only when its own words give it), else an offer
   *    nobody set.
   *  - `free`: words for "costs nothing": a fact only of a plan whose price is 0.
   *  - `cta`: the simple version's call to action, by what the plan's link opens (never "message us" or "visit us").
   *  - `asks`: what a call to action asks people to do (`CtaAsks`): it follows what the post's link opens.
   *  - `per`: how a price's billing period is written after the price ("per month").
   *  - `shop`: words only a shop uses for stock, delivery, pickup and orders ("in stock", "free delivery"): never in a
   *    software business's posts, unless its own facts use the word (a delivery app). A word with an everyday meaning
   *    in the language ("agotado", "consegna") is listed only inside a shop phrase. `visit`: invitations to a physical
   *    shop ("visit our shop"), fine only when its own facts hold the same phrase.
   *  - `fine`: phrases that hold a shop, an offer or a trial word and mean something else ("what's in store for you",
   *    "free up your week", "your sales team", "trial and error").
   *  - `tips`: the tip by a plan's or feature's upload (interface text, like `photoTips`): what screens make the best
   *    posts. */
  software?: { trial: string[]; free: string[]; cta: Record<LinkKind, string>; asks: CtaAsks; per: Record<BillingPeriod, string>; shop: string[]; visit: string[]; fine: string[]; tips: { title: string; items: string[] } };
  /** (A7.5) The photo suitability tip for images (interface text): `good` when nothing is off; otherwise
   *  `visibleBut` ("{issues}" = the problems joined by `and`) or `lead` when the product is hard to see, then one
   *  piece of advice per problem. Keys: rules/still-design.ts TipKey. */
  imageTips?: { good: string; visibleBut: string; lead: string; and: string; issues: Record<"small" | "low_res" | "blurry" | "dark" | "bright" | "uneven" | "cluttered" | "cropped" | "mask" | "extra", string>; advice: Record<"small" | "low_res" | "blurry" | "dark" | "bright" | "uneven" | "cluttered" | "cropped" | "mask" | "extra", string> };
  /** (R4) The reach playbook's and the comment helper's words (rules/playbook.ts, rules/comments.ts). Lower case,
   *  matched as whole words or phrases. A language without them checks only what needs no words (length, "?", links).
   *  - `clickbait`: a first line that baits instead of saying something ("you won't believe", "wait for it").
   *  - `promises`: claims nobody can back (reach, sales, "guaranteed", "go viral"): never in a hook, a reason or a reply.
   *  - `broadTags`: hashtags so general they bury a small business's post (#love, #instagood): never in the mix.
   *  - `spam`, `abuse`: comments that are flagged, never answered.
   *  - `questionWords`: how a question starts when people leave out the "?".
   *  - `praise`: words of a kind comment; `thanks`: short replies code may suggest to one when the AI is off. */
  reach?: { clickbait: string[]; promises: string[]; broadTags: string[]; spam: string[]; abuse: string[]; questionWords: string[]; praise: string[]; thanks: string[] };
};

/** How customers can order (A8 fix): what a call to action may point to. */
export type OrderChannel = "link" | "website" | "message" | "store";

/** (BT1 fix) What a call to action asks people to do, so it can follow what the post's link opens. `signup`, `demo`:
 *  phrases that ask for those two. For a free trial: the `start` verbs, which ask for one up to four words before one
 *  of the language's `trial` phrases ("Start your 14-day free trial"); `trial` phrases that ask by themselves; and
 *  `free` ones ("try it free"), which a plan that costs nothing may say too. In a phrase "{w}" is up to four words, and
 *  "^" counts only at the start of a sentence (a verb that is also a noun: "Prova gratis", "una prova gratuita"). */
export type CtaAsks = { signup: string[]; demo: string[]; start: string[]; trial: string[]; free: string[] };

export type Season = "winter" | "spring" | "summer" | "autumn";

const FACTS: Record<LanguageCode, LanguageFacts> = {
  en: {
    reach: {
      clickbait: ["you won't believe", "you wont believe", "won't believe", "wait for it", "wait till you see", "this one trick", "what happens next", "shocking", "mind blowing", "mind-blowing", "click here", "must see", "must-see", "omg", "insane", "secret they don't want", "nobody talks about", "you've been doing it wrong"],
      promises: ["guaranteed", "guarantee", "go viral", "goes viral", "viral", "100%", "best in the world", "number one", "#1", "will reach", "more followers", "more reach", "more sales", "double your", "triple your", "instant results"],
      broadTags: ["love", "instagood", "photooftheday", "instagram", "follow", "followme", "like4like", "likeforlike", "follow4follow", "f4f", "l4l", "fyp", "foryou", "foryoupage", "viral", "explore", "explorepage", "trending", "happy", "cute", "beautiful", "picoftheday", "instadaily", "style", "fashion", "food", "art", "photography", "reels", "reelsinstagram", "tbt"],
      spam: ["follow me", "follow back", "follow for follow", "check my page", "check out my page", "visit my profile", "dm me for", "dm for promo", "promote your page", "earn money", "make money", "work from home", "crypto", "bitcoin", "forex", "investment opportunity", "free followers", "buy followers", "click my link", "link in my bio", "giveaway winner", "you have won", "claim your prize", "whatsapp me", "telegram me"],
      abuse: ["idiot", "stupid", "moron", "scam", "scammer", "fraud", "garbage", "trash", "hate you", "shut up", "loser", "pathetic", "disgusting", "fuck", "shit", "bitch", "bastard", "asshole", "dumb"],
      questionWords: ["how", "how much", "what", "when", "where", "which", "who", "why", "do you", "does it", "does this", "is it", "is this", "are they", "are these", "can i", "can you", "could you", "will you", "would you", "is there", "any chance"],
      praise: ["love", "lovely", "beautiful", "gorgeous", "amazing", "great", "nice", "stunning", "awesome", "perfect", "wonderful", "cute", "pretty", "fantastic", "delicious", "yum", "wow", "congrats", "congratulations", "thank you", "thanks"],
      thanks: ["Thank you so much!", "Thank you, that means a lot!", "So glad you like it, thank you!"],
    },
    imageTips: {
      good: "Your photo works well: the product is clear, sharp and evenly lit.",
      visibleBut: "Your product is clearly visible, but {issues}.",
      lead: "{issues}.",
      and: " and ",
      issues: { small: "the product is small in the photo", low_res: "the photo is small", blurry: "the photo is a little soft", dark: "the photo is quite dark", bright: "parts of the product are washed out", uneven: "the lighting is uneven", cluttered: "there is a lot around the product", cropped: "part of the product is cut off at the edge", mask: "its outline is hard to separate from the background", extra: "the cut-out also holds things around the product" },
      advice: { small: "A closer photo will look sharper.", low_res: "A larger photo will look sharper.", blurry: "A sharper photo may give a better result.", dark: "A brighter photo may give a better result.", bright: "Softer light may give a better result.", uneven: "A brighter, evenly lit photo may give a better result.", cluttered: "A plain background helps the product stand out.", cropped: "A photo with the whole product in it works best.", mask: "A plain background behind the product helps.", extra: "A photo with only the product in it works best." },
    },
    offers: ["sale", "on sale", "discount", "discounted", "free", "freebie", "deal", "deals", "bogo", "buy one get one", "clearance", "promo", "promo code", "coupon", "voucher", "limited stock", "limited time", "limited offer", "only today", "today only", "while stocks last", "half price", "special price", "cheapest", "free shipping", "free delivery", "price drop", "markdown"],
    notOffers: ["free size", "feel free", "free to", "hands-free", "stress-free", "worry-free", "carefree", "free time", "free spirit"],
    colors: {
      black: ["black"], white: ["white"], grey: ["grey", "gray", "charcoal"], red: ["red", "burgundy", "maroon", "crimson", "scarlet"], pink: ["pink", "blush", "fuchsia", "magenta"], orange: ["orange", "rust", "terracotta", "coral"], yellow: ["yellow", "mustard", "ochre"],
      green: ["green", "olive", "sage", "khaki", "emerald"], blue: ["blue", "navy", "denim", "teal", "turquoise", "indigo"], purple: ["purple", "violet", "lilac", "lavender", "mauve", "plum"], brown: ["brown", "tan", "chocolate", "camel", "taupe"], beige: ["beige", "cream", "ivory", "nude"], gold: ["gold", "golden"], silver: ["silver"],
    },
    sizes: "Sizes",
    giveaways: ["giveaway", "giveaways", "contest", "sweepstakes", "raffle", "enter to win", "chance to win", "win a", "win one"],
    giveawayOk: ["free", "win", "wins", "winner", "winners", "prize", "prizes", "enter", "entry", "entries", "lucky"],
    common: ["the", "and", "with", "for", "this", "that", "your", "you", "it", "is", "are", "of", "to", "in", "on", "a", "an", "its", "it's", "who", "what", "how"],
    bioLink: ["link in bio", "link in our bio", "link in the bio", "link in profile", "bio link"],
    simple: { oneSize: "One size.", cta: "Message us for details." },
    oneSizeWords: ["one size", "one-size", "onesize", "free size", "os"],
    audience: ["customers", "customer", "audience", "followers", "shoppers", "shopper", "buyers", "consumers", "clients"],
    people: ["people", "users", "fans", "everyone", "they", "visitors", "viewers"],
    devices: ["phone", "phones", "mobile", "mobiles", "smartphone", "smartphones", "laptop", "laptops", "computer", "computers", "tablet", "tablets", "desktop", "app"],
    motives: ["because", "love", "loves", "prefer", "prefers", "want", "wants", "enjoy", "enjoys", "like to", "likes to", "shop", "shops", "shopping", "buy", "buys", "buying", "browse", "browses", "browsing", "scroll", "scrolls", "scrolling", "online", "active", "commute", "commuting", "after work", "lunch break", "relax", "relaxing", "bored", "busy", "free time", "at home", "in bed"],
    formats: { image: ["photo", "photos", "image", "images", "picture", "pictures"], carousel: ["carousel", "carousels", "swipe"], video: ["video", "videos"], reel: ["reel", "reels"], story: ["story post", "story posts", "as a story", "in a story"], text: ["text post", "text posts"] },
    visualDetails: ["roman numerals", "numerals", "hour markers", "bezel", "engraved", "engraving", "embossed", "embroidered", "embroidery", "stitching", "stitched", "pattern", "patterned", "striped", "stripes", "polka dot", "polka dots", "floral print", "plaid", "tartan", "houndstooth", "paisley", "leopard print", "animal print", "logo", "monogram", "buttons", "zip", "zipper", "pocket", "pockets", "buckle", "strap", "straps", "lace", "fringe", "tassel", "tassels", "ribbed", "pleated", "quilted", "sequins", "sequined", "beaded", "rhinestones", "studs", "studded", "hood", "hooded", "collar", "cuffs", "spout", "gemstone", "gemstones", "pearl", "pearls", "diamond", "diamonds", "faceted", "hand-painted", "glazed", "marbled", "speckled", "ombre", "two-tone"],
    pushy: ["act now", "don't wait", "dont wait", "what are you waiting for", "you need this", "you need it", "you need one", "grab yours now", "grab it now", "buy it now", "buy now", "order now", "shop now", "you won't regret", "you will not regret", "trust us", "no excuses"],
    ideaFiller: ["post", "posts", "posting", "idea", "ideas", "content", "today", "tonight", "now", "here", "order", "orders", "ordering", "buy", "shop", "us", "at", "via", "time"],
    ctaPhrases: ["order now", "shop now", "buy now", "order today", "comment below", "tag a friend", "call us", "book now", "get yours", "grab yours", "message to order", "dm to order", "dm us", "message us", "link in bio", "visit our store", "visit our shop", "visit us", "order online", "shop online"],
    valueOffers: ["free shipping", "free delivery", "free gift", "bogo", "buy one get one", "half price", "2 for 1", "two for one"],
    seasons: { winter: ["winter", "wintry", "wintertime"], spring: ["spring", "springtime"], summer: ["summer", "summertime", "summery"], autumn: ["autumn", "autumnal", "fall season", "fall collection", "fall fashion", "fall look", "fall trend"] },
    seasonItems: {
      summer: ["swim", "swimwear", "swimsuit", "swimsuits", "swim shorts", "swimming trunks", "bikini", "bikinis", "flip-flops", "flip flops", "sandals", "sun hat", "sunhat", "sunscreen", "beach towel", "beachwear"],
      winter: ["puffer", "parka", "down jacket", "thermal", "thermals", "snow boots", "skiwear", "ski jacket", "ski pants", "mittens", "earmuffs"],
    },
    stepPhrases: {
      Teaser: ["coming soon", "sneak peek", "almost here", "get ready"],
      Launch: ["now live", "out now", "is here", "are here", "starts today", "launch day", "just launched", "just dropped"],
      "Last chance": ["last chance", "last day", "final day", "ends today", "ends tonight", "final hours", "last reminder", "final reminder", "last call", "final call", "last hours", "final countdown"],
      thanks: ["thank you", "thanks", "thankful", "grateful"],
    },
    attribution: { before: ["according to", "data from", "figures from", "research from", "research by", "a survey by", "a survey from", "a study by", "a study from", "a report by", "a report from", "survey by", "study by", "report by", "reported by", "cited by", "source:"], after: [], own: ["our", "we", "us"] },
    ctaChannels: {
      link: ["link in bio", "link in our bio", "link in the bio", "link in profile", "bio link", "tap the link", "click the link", "link below", "link above", "via the link", "swipe up"],
      website: ["our website", "our site", "our web shop", "our webshop", "our online store", "our online shop", "on the website", "website", "shop online", "order online", "buy online"],
      message: ["dm us", "dm to order", "message us", "send us a message", "inbox us", "send a dm", "slide into our dms", "drop us a message"],
      store: ["visit us", "visit our store", "visit our shop", "in store", "in-store", "come by", "drop by", "pop in", "stop by", "our store", "our shop", "pick it up", "pick up in store", "pickup", "pick-up", "store pickup", "click and collect", "try it on"],
    },
    madeFor: ["made for", "made to", "perfect for", "ideal for", "designed for", "crafted for", "meant for", "great for", "built for", "the perfect", "your new favourite", "your new favorite", "must-have", "must have"],
    occasions: ["holiday", "holidays", "holiday season", "festive", "festivities", "gift", "gifts", "gifting", "occasion", "occasions", "celebration", "celebrations", "party season", "date night", "wedding", "weddings"],
    editLength: { shorter: ["shorter", "shorten", "trim", "cut it down", "fewer words", "less text", "more concise", "concise", "too long"], longer: ["longer", "lengthen", "expand", "more detail", "more details", "more words", "add more", "too short"] },
    photoWords: ["backdrop", "background", "on a surface", "on the surface", "light surface", "dark surface", "wet surface", "reflective surface", "white surface", "wooden surface", "marble surface", "tabletop", "table top", "plinth", "pedestal", "studio lighting", "studio light", "lit from", "blurred", "bokeh", "in the photo", "in this photo", "the photo", "the picture", "the image", "the shot", "photographed", "pictured", "beside a", "standing on", "sitting on", "placed on", "resting on", "lying on", "set against", "label", "sticker", "price tag", "watermark"],
    mediaWords: ["swipe", "swipe left", "swipe through", "see the photo", "see the picture", "see the pic", "see the video", "in this video", "in the video", "watch the video", "watch till the end", "tap the photo", "tap to see", "pictured", "pictured here", "shown here", "as shown", "look at this", "check out the photo", "check out this photo", "check out the video", "this photo", "this picture", "this pic", "this shot", "this reel", "this video", "photo dump", "carousel"],
    pictureWords: ["pic", "photograph", "snapshot", "pictured"],
    photoTips: { title: "Photos that make the best posts", items: ["A plain background", "The product at eye level", "Good, even light", "Only your product: no other brands' names or logos"] },
    materialWords: { glossy: ["glossy", "polished", "lacquered", "shiny", "high-gloss"], matte: ["matte", "matt", "brushed", "satin"], transparent: ["glass", "crystal", "clear", "transparent", "acrylic"], metal: ["metal", "steel", "brass", "gold", "silver", "copper", "aluminium", "aluminum", "chrome", "titanium", "iron"], fabric: ["cotton", "linen", "wool", "silk", "knit", "fabric", "denim", "leather", "suede", "cashmere"], wood: ["wood", "wooden", "oak", "walnut", "bamboo", "teak"], organic: ["plant", "leaf", "flower", "natural", "handmade", "soy", "beeswax", "stone", "clay"], food: ["cake", "bread", "chocolate", "honey", "coffee", "tea", "jam", "cheese", "fruit", "baked", "sauce", "spice"], paper: ["paper", "book", "card", "notebook", "print", "poster"], plastic: ["plastic", "silicone", "rubber", "vinyl"], ceramic: ["ceramic", "porcelain", "stoneware", "pottery"] },
    headlineMax: 22,
    software: {
      trial: ["free {n}-day trial", "free {n} day trial", "free {n}-week trial", "free {n}-month trial", "{n}-day free trial", "{n} day free trial", "{n}-week free trial", "{n}-month free trial", "free trial for {n} days", "free trial of {n} days", "{n}-day trial", "{n} day trial", "{n}-week trial", "{n}-month trial", "try it free for {n} days", "try it for free", "try it free", "try us for free", "try us free", "try for free", "try free", "start for free", "start free", "free for {n} days", "free for {n} weeks", "{n} days for free", "{n} days free", "{n} weeks free", "free trial", "trial period", "start your trial", "start a trial", "your trial"],
      free: ["free"],
      cta: { signup: "Sign up to get started.", trial: "Start your free trial.", demo: "Book a demo." },
      asks: {
        signup: ["sign up", "signup", "sign-up", "create {w} account", "get started"],
        demo: ["book {w} demo", "schedule {w} demo", "request {w} demo", "arrange {w} demo", "get {w} demo"],
        start: ["start", "begin", "get", "claim", "grab", "activate", "take", "enjoy", "try", "join", "sign up for"],
        trial: ["start {w} trial", "begin {w} trial"],
        free: ["try it free", "try us free", "try free", "try {w} for free", "start free", "start {w} for free", "get started free", "get started for free"],
      },
      per: { month: "per month", year: "per year" },
      shop: ["in stock", "out of stock", "back in stock", "low stock", "limited stock", "while stocks last", "restock", "restocked", "delivery", "deliveries", "delivered to you", "delivered to your door", "to your door", "to your doorstep", "free shipping", "fast shipping", "worldwide shipping", "international shipping", "shipping included", "ships nationwide", "ships worldwide", "ships today", "pickup", "pick-up", "pick up in store", "pick up your order", "pick it up from", "collect your order", "click and collect", "in all sizes", "in every size", "add to cart", "add to basket", "us to order", "order now", "order today", "order here", "order online", "order yours", "order on our website", "place your order"],
      visit: ["visit our shop", "visit our store", "visit our showroom", "come by the shop", "come by our", "drop by our", "stop by our", "pop in to our", "our shop", "our store", "our showroom", "in the shop", "in store", "in-store", "shop now", "shop the link", "shop the look", "shop the collection", "new arrivals"],
      fine: ["trial and error", "in store for", "what's in store", "what’s in store", "app store", "free up", "frees up", "freeing up", "free your", "frees your", "free time", "free slot", "free slots", "free hour", "free hours", "free day", "free days", "free evening", "free afternoon", "free weekend", "ad-free", "sales", "deal with", "big deal", "close deals", "close more deals", "close the deal"],
      tips: { title: "Screens that make the best posts", items: ["One screen, one message", "Text big enough to read on a phone", "Example data, never a customer's", "No open tabs or notifications"] },
    },
  },
  es: {
    reach: {
      clickbait: ["no vas a creer", "no creerás", "espera a ver", "lo que pasa después", "impactante", "increíble truco", "haz clic", "tienes que ver"],
      promises: ["garantizado", "garantizada", "garantizados", "garantizadas", "viral", "100%", "el mejor del mundo", "número uno", "más seguidores", "más ventas", "más alcance"],
      broadTags: ["amor", "love", "instagood", "photooftheday", "instagram", "follow", "like4like", "fyp", "parati", "viral", "explore", "trending", "feliz", "moda", "comida", "reels"],
      spam: ["sígueme", "sigueme", "sígueme y te sigo", "visita mi perfil", "mira mi página", "gana dinero", "trabaja desde casa", "cripto", "bitcoin", "seguidores gratis", "compra seguidores", "has ganado", "escríbeme al whatsapp"],
      abuse: ["idiota", "estúpido", "estúpida", "imbécil", "estafa", "estafador", "basura", "asco", "cállate", "mierda", "puta"],
      questionWords: ["cómo", "cuánto", "cuánta", "qué", "cuándo", "dónde", "cuál", "quién", "por qué", "tienen", "tienes", "hay", "se puede", "puedo", "hacen", "envían"],
      praise: ["me encanta", "encanta", "precioso", "preciosa", "hermoso", "hermosa", "bonito", "bonita", "increíble", "genial", "maravilloso", "perfecto", "delicioso", "rico", "gracias", "felicidades"],
      thanks: ["¡Muchas gracias!", "¡Gracias, nos alegra mucho!", "¡Qué bien que te guste, gracias!"],
    },
    imageTips: {
      good: "Tu foto funciona bien: el producto se ve claro, nítido y bien iluminado.",
      visibleBut: "Tu producto se ve con claridad, pero {issues}.",
      lead: "{issues}.",
      and: " y ",
      issues: { small: "el producto sale pequeño en la foto", low_res: "la foto es pequeña", blurry: "la foto está un poco desenfocada", dark: "la foto está bastante oscura", bright: "partes del producto están quemadas", uneven: "la luz no es uniforme", cluttered: "hay muchas cosas alrededor del producto", cropped: "una parte del producto queda cortada en el borde", mask: "su contorno se separa mal del fondo", extra: "el recorte incluye también cosas alrededor del producto" },
      advice: { small: "Una foto más cercana se verá más nítida.", low_res: "Una foto más grande se verá más nítida.", blurry: "Una foto más nítida puede dar mejor resultado.", dark: "Una foto más luminosa puede dar mejor resultado.", bright: "Una luz más suave puede dar mejor resultado.", uneven: "Una foto más luminosa y con luz uniforme puede dar mejor resultado.", cluttered: "Un fondo liso ayuda a destacar el producto.", cropped: "Lo mejor es una foto con el producto entero.", mask: "Un fondo liso detrás del producto ayuda.", extra: "Lo mejor es una foto solo con el producto." },
    },
    offers: ["oferta", "ofertas", "rebaja", "rebajas", "rebajado", "descuento", "descuentos", "gratis", "promoción", "promocion", "liquidación", "2x1", "cupón", "cupon", "envío gratis", "últimas unidades", "solo hoy", "tiempo limitado", "precio especial", "mitad de precio"],
    notOffers: [],
    colors: {
      black: ["negro", "negra"], white: ["blanco", "blanca"], grey: ["gris", "grises"], red: ["rojo", "roja", "granate"], pink: ["rosa", "rosado", "rosada"], orange: ["naranja"], yellow: ["amarillo", "amarilla", "mostaza"],
      green: ["verde", "verdes", "oliva"], blue: ["azul", "azules", "marino"], purple: ["morado", "morada", "violeta", "lila"], brown: ["marrón", "marron", "café", "camel"], beige: ["beige", "crema", "marfil"], gold: ["dorado", "dorada"], silver: ["plateado", "plateada"],
    },
    sizes: "Tallas",
    giveaways: ["sorteo", "sorteos", "concurso", "concursos", "participa para ganar", "gana un", "gana una"],
    giveawayOk: ["gratis", "gana", "ganar", "ganador", "ganadora", "ganadores", "premio", "premios", "participa", "participar", "participación"],
    common: ["el", "la", "los", "las", "y", "con", "para", "por", "que", "una", "un", "es", "del", "al", "tu", "su", "este", "esta", "lo", "se", "de", "en"],
    bioLink: ["enlace en la bio", "link en la bio", "enlace en bio", "link en bio", "enlace en el perfil"],
    simple: { oneSize: "Talla única.", cta: "Escríbenos para más detalles." },
    oneSizeWords: ["talla única", "talla unica"],
    audience: ["clientes", "cliente", "audiencia", "seguidores", "compradores", "consumidores", "público"],
    people: ["gente", "personas", "usuarios", "fans", "todos"],
    devices: ["móvil", "móviles", "celular", "celulares", "teléfono", "teléfonos", "smartphone", "portátil", "ordenador", "computadora", "tableta", "app"],
    motives: ["porque", "aman", "encanta", "encantan", "prefieren", "quieren", "disfrutan", "compran", "comprar", "navegan", "en línea", "activos", "activas", "después del trabajo", "aburridos", "ocupados", "en casa"],
    formats: { image: ["foto", "fotos", "imagen", "imágenes"], carousel: ["carrusel", "carruseles"], video: ["vídeo", "vídeos", "video", "videos"], reel: ["reel", "reels"], story: ["en una story", "en stories", "una story"], text: ["publicación de texto"] },
    visualDetails: ["números romanos", "bordado", "bordada", "grabado", "grabada", "costuras", "estampado", "estampada", "rayas", "a rayas", "lunares", "cuadros", "botones", "cremallera", "bolsillo", "bolsillos", "hebilla", "correa", "encaje", "flecos", "plisado", "acolchado", "lentejuelas", "pedrería", "capucha", "cuello", "perlas", "diamantes", "pintado a mano", "logo", "logotipo"],
    pushy: ["no esperes", "compra ya", "cómpralo ya", "pide ya", "lo necesitas", "a qué esperas", "qué esperas", "no te arrepentirás"],
    ideaFiller: ["publicación", "post", "idea", "ideas", "contenido", "hoy", "ahora", "pedido", "pedidos", "pedir", "comprar", "tienda"],
    ctaPhrases: ["compra ya", "pide ya", "comenta abajo", "etiqueta a", "escríbenos", "mándanos un mensaje", "llámanos", "enlace en la bio"],
    valueOffers: ["envío gratis", "envio gratis", "2x1", "mitad de precio", "regalo gratis"],
    seasons: { winter: ["invierno", "invernal"], spring: ["primavera", "primaveral"], summer: ["verano", "veraniego", "veraniega"], autumn: ["otoño", "otoñal"] },
    seasonItems: {
      summer: ["bañador", "bañadores", "traje de baño", "bikini", "bikinis", "chanclas", "sandalias", "protector solar", "toalla de playa"],
      winter: ["plumífero", "parka", "térmica", "térmico", "botas de nieve", "esquí", "manoplas"],
    },
    stepPhrases: {
      Teaser: ["muy pronto", "próximamente", "adelanto"],
      Launch: ["ya disponible", "ya está aquí", "ya están aquí", "empieza hoy", "día de lanzamiento"],
      "Last chance": ["última oportunidad", "último día", "termina hoy", "termina esta noche", "últimas horas", "último recordatorio", "última llamada", "cuenta atrás final"],
      thanks: ["gracias", "agradecidos", "agradecidas"],
    },
    attribution: { before: ["según", "de acuerdo con", "datos de", "un estudio de", "una encuesta de", "un informe de", "fuente:"], after: [], own: ["nuestro", "nuestra", "nuestros", "nuestras"] },
    ctaChannels: {
      link: ["enlace en la bio", "link en la bio", "enlace en bio", "link en bio", "enlace en el perfil", "toca el enlace", "pulsa el enlace", "enlace abajo"],
      website: ["nuestra web", "nuestro sitio", "nuestra tienda online", "en la web", "compra online", "pide online"],
      message: ["escríbenos", "envíanos un mensaje", "mándanos un mensaje", "por mensaje directo", "por dm"],
      store: ["visítanos", "ven a vernos", "en tienda", "nuestra tienda", "pásate", "recógelo", "pruébatelo"],
    },
    madeFor: ["hecho para", "hecha para", "perfecto para", "perfecta para", "ideal para", "diseñado para", "diseñada para", "pensado para", "pensada para"],
    occasions: ["navidad", "fiestas", "festivo", "regalo", "regalos", "ocasión", "celebración", "boda"],
    editLength: { shorter: ["más corto", "más corta", "acorta", "acortar", "resume", "menos texto"], longer: ["más largo", "más larga", "alarga", "alargar", "amplía", "más detalles"] },
    photoWords: ["de fondo", "fondo borroso", "sobre un fondo", "telón", "sobre una superficie", "iluminación de estudio", "desenfocado", "en la foto", "la foto", "la imagen", "sobre una mesa", "etiqueta", "pegatina"],
    mediaWords: ["desliza", "mira la foto", "mira el video", "mira el vídeo", "en este video", "en este vídeo", "en la foto", "esta foto", "esta imagen", "este video", "este vídeo"],
    pictureWords: ["fotografía", "fotografías"],
    photoTips: { title: "Fotos que dan las mejores publicaciones", items: ["Un fondo liso", "El producto a la altura de los ojos", "Buena luz, uniforme", "Solo tu producto: sin nombres ni logos de otras marcas"] },
    materialWords: { glossy: ["brillante", "pulido", "lacado"], matte: ["mate", "satinado"], transparent: ["vidrio", "cristal", "transparente"], metal: ["metal", "acero", "latón", "oro", "plata", "cobre", "aluminio"], fabric: ["algodón", "lino", "lana", "seda", "tela", "cuero", "piel"], wood: ["madera", "roble", "nogal", "bambú"], organic: ["planta", "flor", "natural", "artesanal", "piedra", "arcilla"], food: ["pastel", "pan", "chocolate", "miel", "café", "té", "mermelada", "queso", "fruta", "salsa"], paper: ["papel", "libro", "cuaderno", "lámina"], plastic: ["plástico", "silicona", "goma"], ceramic: ["cerámica", "porcelana", "gres"] },
    headlineMax: 22,
    software: {
      trial: ["prueba gratis de {n} días", "prueba gratuita de {n} días", "prueba gratis durante {n} días", "{n} días de prueba gratis", "{n} días de prueba", "pruébalo gratis durante {n} días", "{n} días gratis", "gratis durante {n} días", "gratis por {n} días", "prueba gratis", "prueba gratuita", "pruébalo gratis", "pruébala gratis", "pruébanos gratis", "empieza gratis", "período de prueba", "periodo de prueba", "versión de prueba"],
      free: ["gratis", "gratuito", "gratuita"],
      cta: { signup: "Regístrate para empezar.", trial: "Empieza tu prueba gratis.", demo: "Reserva una demo." },
      asks: {
        signup: ["regístrate", "regístrese", "crea {w} cuenta", "cree {w} cuenta", "date de alta", "apúntate"],
        demo: ["reserva {w} demo", "reserve {w} demo", "agenda {w} demo", "agende {w} demo", "solicita {w} demo", "solicite {w} demo", "pide {w} demo", "reserva {w} demostración", "solicita {w} demostración"],
        start: ["empieza", "empiece", "empezar", "comienza", "comience", "comenzar", "inicia", "inicie", "iniciar", "activa", "active", "aprovecha", "disfruta", "consigue", "solicita", "solicite", "regístrate", "^prueba", "pruebe"],
        trial: ["empieza tu prueba", "comienza tu prueba", "inicia tu prueba", "activa tu prueba"],
        free: ["pruébalo gratis", "pruébala gratis", "pruébanos gratis", "pruébelo gratis", "^prueba {w} gratis", "empieza gratis", "comienza gratis"],
      },
      per: { month: "al mes", year: "al año" },
      shop: ["en stock", "sin stock", "en existencias", "reposición de stock", "envío gratis", "envíos gratis", "envío a domicilio", "envíos a domicilio", "envíos a todo el país", "hacemos envíos", "envío rápido", "entrega a domicilio", "entregas a domicilio", "entrega gratis", "reparto a domicilio", "a domicilio", "recogida en tienda", "recoge tu pedido", "haz tu pedido", "pide ya", "en todas las tallas", "todas las tallas", "añade al carrito", "añádelo al carrito"],
      visit: ["visita nuestra tienda", "visítanos en la tienda", "nuestra tienda", "en la tienda", "en tienda", "ven a la tienda", "pasa por la tienda", "pásate por la tienda", "pruébatelo", "pruébatela", "novedades en tienda"],
      fine: ["tienda de aplicaciones", "tienda de apps"],
      tips: { title: "Pantallas que dan las mejores publicaciones", items: ["Una pantalla, un mensaje", "Texto que se lea en el móvil", "Datos de ejemplo, nunca los de un cliente", "Sin pestañas ni notificaciones a la vista"] },
    },
  },
  fr: {
    offers: ["promo", "promotion", "soldes", "réduction", "remise", "gratuit", "gratuite", "offert", "offerte", "bon plan", "code promo", "stock limité", "aujourd'hui seulement", "prix spécial", "livraison gratuite", "prix cassé"],
    notOffers: [],
    colors: {
      black: ["noir", "noire"], white: ["blanc", "blanche"], grey: ["gris", "grise"], red: ["rouge", "bordeaux"], pink: ["rose"], orange: ["orange"], yellow: ["jaune", "moutarde"],
      green: ["vert", "verte", "kaki"], blue: ["bleu", "bleue", "marine"], purple: ["violet", "violette", "mauve", "lilas"], brown: ["marron", "brun", "brune", "camel"], beige: ["beige", "crème", "ivoire"], gold: ["doré", "dorée"], silver: ["argenté", "argentée"],
    },
    sizes: "Tailles",
    giveaways: ["concours", "jeu concours", "tirage au sort", "à gagner", "a gagner"],
    giveawayOk: ["gratuit", "gratuite", "offert", "offerte", "gagner", "gagnant", "gagnante", "lot", "participer", "participez"],
    common: ["le", "la", "les", "et", "avec", "pour", "que", "une", "un", "est", "des", "du", "au", "ce", "cette", "votre", "vous", "de", "en"],
    bioLink: ["lien en bio", "lien dans la bio", "lien dans notre bio"],
    simple: { oneSize: "Taille unique.", cta: "Écrivez-nous pour en savoir plus." },
    oneSizeWords: ["taille unique"],
    audience: ["clients", "clientes", "client", "audience", "abonnés", "acheteurs", "consommateurs"],
    people: ["gens", "personnes", "utilisateurs", "fans", "tout le monde"],
    devices: ["téléphone", "téléphones", "portable", "portables", "mobile", "smartphone", "ordinateur", "tablette", "appli"],
    motives: ["parce que", "car ils", "adorent", "aiment", "préfèrent", "veulent", "achètent", "acheter", "naviguent", "en ligne", "actifs", "actives", "après le travail", "occupés", "à la maison"],
    formats: { image: ["photo", "photos", "image", "images"], carousel: ["carrousel", "carrousels"], video: ["vidéo", "vidéos"], reel: ["reel", "reels"], story: ["en story", "une story", "en stories"], text: ["publication texte"] },
    valueOffers: ["livraison gratuite", "livraison offerte", "cadeau offert", "moitié prix", "1 acheté 1 offert", "2 pour 1"],
    seasons: { winter: ["hiver", "hivernal", "hivernale"], spring: ["printemps", "printanier", "printanière"], summer: ["l'été", "cet été", "en été", "d'été", "estival", "estivale"], autumn: ["automne", "automnal", "automnale"] },
    attribution: { before: ["selon", "d'après", "une étude de", "un sondage de", "un rapport de", "les chiffres de", "source :"], after: [], own: ["notre", "nos"] },
    ctaChannels: {
      link: ["lien en bio", "lien dans la bio", "lien dans notre bio", "clique sur le lien", "cliquez sur le lien", "lien ci-dessous"],
      website: ["notre site", "notre boutique en ligne", "sur le site", "commandez en ligne", "achetez en ligne"],
      message: ["écrivez-nous", "envoyez-nous un message", "en dm", "par message"],
      store: ["venez nous voir", "en boutique", "notre boutique", "passez nous voir", "à retirer", "essayez-le"],
    },
    madeFor: ["fait pour", "faite pour", "parfait pour", "parfaite pour", "idéal pour", "idéale pour", "conçu pour", "conçue pour", "pensé pour", "pensée pour"],
    occasions: ["fêtes", "festif", "festive", "cadeau", "cadeaux", "occasion", "célébration", "mariage"],
    editLength: { shorter: ["plus court", "plus courte", "raccourcis", "raccourcir", "abrège", "moins de texte"], longer: ["plus long", "plus longue", "allonge", "allonger", "développe", "plus de détails"] },
    photoWords: ["arrière-plan", "sur fond", "fond flou", "toile de fond", "sur une surface", "éclairage de studio", "flou", "sur la photo", "la photo", "l'image", "posé sur", "étiquette", "autocollant"],
    mediaWords: ["faites défiler", "swipez", "regardez la photo", "regardez la vidéo", "dans cette vidéo", "sur cette photo", "cette photo", "cette image", "cette vidéo"],
    pictureWords: ["photographie", "photographies"],
    photoTips: { title: "Les photos qui donnent les meilleures publications", items: ["Un fond uni", "Le produit à hauteur des yeux", "Une bonne lumière, uniforme", "Seulement votre produit : pas de noms ni de logos d'autres marques"] },
    materialWords: { glossy: ["brillant", "poli", "laqué"], matte: ["mat", "satiné", "brossé"], transparent: ["verre", "cristal", "transparent"], metal: ["métal", "acier", "laiton", "or", "argent", "cuivre", "aluminium"], fabric: ["coton", "lin", "laine", "soie", "tissu", "cuir", "daim"], wood: ["bois", "chêne", "noyer", "bambou"], organic: ["plante", "fleur", "naturel", "artisanal", "pierre", "argile"], food: ["gâteau", "pain", "chocolat", "miel", "café", "thé", "confiture", "fromage", "fruit", "sauce"], paper: ["papier", "livre", "carnet", "affiche"], plastic: ["plastique", "silicone", "caoutchouc"], ceramic: ["céramique", "porcelaine", "grès"] },
    headlineMax: 21,
    software: {
      trial: ["essai gratuit de {n} jours", "essai gratuit pendant {n} jours", "essai de {n} jours", "{n} jours d'essai", "{n} jours d’essai", "{n} jours gratuits", "{n} jours offerts", "gratuit pendant {n} jours", "gratuitement pendant {n} jours", "essai gratuit", "essais gratuits", "essayez gratuitement", "essayez-le gratuitement", "essayez-la gratuitement", "essaie gratuitement", "testez gratuitement", "testez-le gratuitement", "commencez gratuitement", "période d'essai", "période d’essai", "votre essai"],
      free: ["gratuit", "gratuite", "gratuitement"],
      cta: { signup: "Inscrivez-vous pour commencer.", trial: "Commencez votre essai gratuit.", demo: "Réservez une démo." },
      asks: {
        signup: ["inscrivez-vous", "inscris-toi", "créez {w} compte", "crée {w} compte"],
        demo: ["réservez {w} démo", "réserve {w} démo", "demandez {w} démo", "demande {w} démo", "planifiez {w} démo", "réservez {w} démonstration", "demandez {w} démonstration"],
        start: ["commencez", "commence", "commencer", "démarrez", "démarre", "démarrer", "lancez", "activez", "active", "profitez", "profite", "obtenez", "demandez", "essayez", "essaie", "essaye", "testez", "teste", "inscrivez-vous"],
        trial: [],
        free: ["essayez {w} gratuitement", "essayez-le gratuitement", "essayez-la gratuitement", "essaie {w} gratuitement", "testez {w} gratuitement", "testez-le gratuitement", "testez-la gratuitement", "teste {w} gratuitement", "commencez {w} gratuitement", "démarrez {w} gratuitement"],
      },
      per: { month: "par mois", year: "par an" },
      shop: ["en stock", "rupture de stock", "de retour en stock", "réassort", "livraison", "livraisons", "livré chez vous", "livrée chez vous", "livrés chez vous", "frais de port", "retrait en magasin", "retrait en boutique", "récupérez votre commande", "click and collect", "click & collect", "passez commande", "commandez maintenant", "commandez en ligne", "disponible dans toutes les tailles", "en toutes tailles", "ajoutez au panier"],
      visit: ["visitez notre boutique", "visitez notre magasin", "notre boutique", "notre magasin", "en boutique", "en magasin", "dans notre showroom", "passez nous voir", "venez nous voir"],
      fine: ["boutique d'applications", "boutique d’applications"],
      tips: { title: "Les écrans qui donnent les meilleures publications", items: ["Un écran, un message", "Un texte lisible sur un téléphone", "Des données d'exemple, jamais celles d'un client", "Pas d'onglets ni de notifications visibles"] },
    },
  },
  de: {
    offers: ["angebot", "sale", "rabatt", "reduziert", "gratis", "kostenlos", "gutschein", "aktion", "schnäppchen", "ausverkauf", "nur heute", "begrenzt", "sonderpreis", "versandkostenfrei"],
    notOffers: [],
    colors: {
      black: ["schwarz"], white: ["weiß", "weiss"], grey: ["grau"], red: ["rot", "bordeaux"], pink: ["rosa", "pink"], orange: ["orange"], yellow: ["gelb", "senf"],
      green: ["grün", "oliv"], blue: ["blau", "marineblau", "navy"], purple: ["lila", "violett", "flieder"], brown: ["braun", "camel"], beige: ["beige", "creme", "elfenbein"], gold: ["gold", "golden"], silver: ["silber", "silbern"],
    },
    sizes: "Größen",
    giveaways: ["gewinnspiel", "verlosung", "wettbewerb", "zu gewinnen"],
    giveawayOk: ["gratis", "kostenlos", "gewinnen", "gewinner", "gewinnerin", "preis", "teilnehmen", "mitmachen"],
    common: ["der", "die", "das", "und", "mit", "für", "ist", "ein", "eine", "den", "dem", "zu", "im", "auf", "dein", "deine", "ihr", "sie", "von"],
    bioLink: ["link in der bio", "link in bio", "link im profil"],
    simple: { oneSize: "Einheitsgröße.", cta: "Schreib uns für mehr Infos." },
    oneSizeWords: ["einheitsgröße", "einheitsgrösse"],
    audience: ["kunden", "kundinnen", "zielgruppe", "follower", "käufer", "käuferinnen", "verbraucher"],
    people: ["leute", "menschen", "nutzer", "fans", "alle"],
    devices: ["handy", "handys", "smartphone", "smartphones", "telefon", "laptop", "computer", "tablet", "app"],
    motives: ["weil", "lieben", "bevorzugen", "wollen", "mögen", "kaufen", "einkaufen", "shoppen", "surfen", "scrollen", "online", "aktiv", "nach der arbeit", "mittagspause", "beschäftigt", "zu hause"],
    formats: { image: ["foto", "fotos", "bild", "bilder"], carousel: ["karussell", "karussells"], video: ["video", "videos"], reel: ["reel", "reels"], story: ["als story", "in der story", "in stories"], text: ["textbeitrag"] },
    valueOffers: ["kostenloser versand", "versandkostenfrei", "gratis versand", "halber preis", "2 für 1"],
    seasons: { winter: ["winter", "winterlich"], spring: ["frühling", "frühjahr", "frühlingshaft"], summer: ["sommer", "sommerlich"], autumn: ["herbst", "herbstlich"] },
    attribution: { before: ["laut", "nach angaben von", "daten von", "einer studie von", "einer umfrage von", "einem bericht von", "quelle:"], after: ["zufolge"], own: ["unser", "unsere", "unserer", "unseren", "unserem"] },
    ctaChannels: {
      link: ["link in der bio", "link in bio", "link im profil", "klick auf den link", "link unten"],
      website: ["unsere website", "unserer website", "unser onlineshop", "unserem onlineshop", "online bestellen", "online kaufen"],
      message: ["schreib uns", "schreibt uns", "schreiben sie uns", "per dm", "per nachricht"],
      store: ["besuch uns", "besucht uns", "im laden", "in unserem laden", "vorbeikommen", "abholen", "anprobieren"],
    },
    madeFor: ["gemacht für", "perfekt für", "ideal für", "entworfen für", "gedacht für", "wie geschaffen für"],
    occasions: ["feiertage", "festtage", "festlich", "geschenk", "geschenke", "anlass", "feier", "hochzeit"],
    editLength: { shorter: ["kürzer", "kürze", "kürzen", "knapper", "weniger text"], longer: ["länger", "verlängere", "verlängern", "ausführlicher", "mehr details"] },
    photoWords: ["hintergrund", "auf einer oberfläche", "unterlage", "studiobeleuchtung", "unscharf", "auf dem foto", "das foto", "das bild", "steht auf", "etikett", "aufkleber"],
    mediaWords: ["wischen", "swipe", "schau dir das foto an", "schau dir das video an", "in diesem video", "auf diesem foto", "dieses foto", "dieses bild", "dieses video"],
    pictureWords: ["fotografie"],
    photoTips: { title: "Fotos für die besten Beiträge", items: ["Ein schlichter Hintergrund", "Das Produkt auf Augenhöhe", "Gutes, gleichmäßiges Licht", "Nur dein Produkt: keine Namen oder Logos anderer Marken"] },
    materialWords: { glossy: ["glänzend", "poliert", "lackiert"], matte: ["matt", "gebürstet", "satiniert"], transparent: ["glas", "kristall", "transparent"], metal: ["metall", "stahl", "messing", "gold", "silber", "kupfer", "aluminium"], fabric: ["baumwolle", "leinen", "wolle", "seide", "stoff", "leder", "wildleder"], wood: ["holz", "eiche", "nussbaum", "bambus"], organic: ["pflanze", "blume", "natürlich", "handgemacht", "stein", "ton"], food: ["kuchen", "brot", "schokolade", "honig", "kaffee", "tee", "marmelade", "käse", "obst", "soße"], paper: ["papier", "buch", "notizbuch", "poster"], plastic: ["kunststoff", "plastik", "silikon", "gummi"], ceramic: ["keramik", "porzellan", "steinzeug"] },
    headlineMax: 20,
    software: {
      trial: ["{n} tage kostenlos testen", "{n} tage kostenlos", "{n} tage gratis", "kostenlos für {n} tage", "{n}-tägige testphase", "{n} tage testen", "kostenlose testphase", "kostenlosen testphase", "kostenlos testen", "gratis testen", "kostenloser test", "kostenlosen test", "kostenlose testversion", "kostenloser testzeitraum", "teste kostenlos", "kostenlos starten", "gratis starten", "testphase", "testversion", "testzeitraum"],
      free: ["kostenlos", "gratis", "kostenfrei"],
      cta: { signup: "Registriere dich und leg los.", trial: "Starte deine kostenlose Testphase.", demo: "Buche eine Demo." },
      asks: {
        signup: ["registriere dich", "registrieren sie sich", "jetzt registrieren", "melde dich an", "melden sie sich an", "erstelle {w} konto", "erstellen sie {w} konto", "konto erstellen"],
        demo: ["buche {w} demo", "buchen sie {w} demo", "demo buchen", "vereinbare {w} demo", "vereinbaren sie {w} demo", "demo vereinbaren", "fordere {w} demo"],
        start: ["starte", "starten", "beginne", "beginnen", "aktiviere", "aktivieren", "sichere", "sichern", "hol", "hole", "holen", "nutze", "teste", "testen", "probiere", "probieren"],
        trial: ["testphase starten", "testphase beginnen", "testphase sichern", "testversion starten", "testversion holen", "{n} tage kostenlos testen", "{n} tage gratis testen", "{n} tage kostenlos ausprobieren"],
        free: ["kostenlos testen", "gratis testen", "teste {w} kostenlos", "teste {w} gratis", "kostenlos starten", "gratis starten", "starte {w} kostenlos", "kostenlos ausprobieren", "gratis ausprobieren"],
      },
      per: { month: "pro Monat", year: "pro Jahr" },
      shop: ["auf lager", "wieder auf lager", "nicht vorrätig", "vorrätig", "lieferung", "lieferungen", "kostenloser versand", "gratis versand", "schneller versand", "versandkostenfrei", "versandkosten", "versandfertig", "abholung", "selbstabholung", "abholbereit", "hol deine bestellung ab", "jetzt bestellen", "online bestellen", "in den warenkorb", "in allen größen"],
      visit: ["besuche unseren laden", "besuchen sie unseren laden", "besuche unser geschäft", "besuchen sie unser geschäft", "unser laden", "unserem laden", "im laden", "im ladengeschäft", "unser ladengeschäft", "unserem ladengeschäft", "in unserem showroom", "komm in den laden", "anprobieren"],
      fine: ["in aktion", "angebot erstellen", "angebote erstellen", "angebote schreiben"],
      tips: { title: "Screens für die besten Beiträge", items: ["Ein Screen, eine Botschaft", "Text, den man am Handy lesen kann", "Beispieldaten, nie die eines Kunden", "Keine offenen Tabs oder Benachrichtigungen"] },
    },
  },
  pt: {
    offers: ["promoção", "promocao", "oferta", "ofertas", "desconto", "descontos", "grátis", "gratis", "liquidação", "cupom", "cupão", "frete grátis", "só hoje", "últimas unidades", "preço especial", "tempo limitado"],
    notOffers: [],
    colors: {
      black: ["preto", "preta"], white: ["branco", "branca"], grey: ["cinza"], red: ["vermelho", "vermelha", "bordô"], pink: ["rosa"], orange: ["laranja"], yellow: ["amarelo", "amarela", "mostarda"],
      green: ["verde", "oliva"], blue: ["azul", "marinho"], purple: ["roxo", "roxa", "lilás", "violeta"], brown: ["marrom", "castanho", "caramelo"], beige: ["bege", "creme", "marfim"], gold: ["dourado", "dourada"], silver: ["prateado", "prateada"],
    },
    sizes: "Tamanhos",
    giveaways: ["sorteio", "sorteios", "concurso", "passatempo"],
    giveawayOk: ["grátis", "gratis", "ganhar", "ganhe", "vencedor", "vencedora", "prémio", "prêmio", "participar", "participe"],
    common: ["o", "a", "os", "as", "e", "com", "para", "por", "que", "uma", "um", "é", "do", "da", "no", "na", "seu", "sua", "de", "em"],
    bioLink: ["link na bio", "link no perfil"],
    simple: { oneSize: "Tamanho único.", cta: "Fale connosco para mais detalhes." },
    oneSizeWords: ["tamanho único", "tamanho unico"],
    audience: ["clientes", "cliente", "público", "seguidores", "compradores", "consumidores"],
    people: ["pessoas", "gente", "usuários", "utilizadores", "fãs", "todos"],
    devices: ["celular", "celulares", "telemóvel", "telemóveis", "telefone", "smartphone", "computador", "portátil", "tablet", "app"],
    motives: ["porque", "amam", "adoram", "preferem", "querem", "gostam de", "compram", "comprar", "navegam", "online", "ativos", "ativas", "depois do trabalho", "ocupados", "em casa"],
    formats: { image: ["foto", "fotos", "imagem", "imagens"], carousel: ["carrossel", "carrosséis"], video: ["vídeo", "vídeos"], reel: ["reel", "reels"], story: ["nos stories", "em story", "um story"], text: ["post de texto"] },
    valueOffers: ["frete grátis", "entrega grátis", "metade do preço", "leve 2 pague 1", "brinde grátis"],
    seasons: { winter: ["inverno", "invernal"], spring: ["primavera", "primaveril"], summer: ["verão", "veraneio"], autumn: ["outono", "outonal"] },
    attribution: { before: ["segundo", "de acordo com", "dados da", "dados do", "um estudo da", "um estudo do", "uma pesquisa da", "uma pesquisa do", "fonte:"], after: [], own: ["nosso", "nossa", "nossos", "nossas"] },
    ctaChannels: {
      link: ["link na bio", "link no perfil", "toque no link", "clique no link", "link abaixo"],
      website: ["nosso site", "nossa loja online", "no site", "compre online", "peça online"],
      message: ["mande uma mensagem", "fale conosco", "chame no direct", "por mensagem", "no direct"],
      store: ["visite-nos", "venha nos visitar", "na loja", "nossa loja", "passe na loja", "retire na loja", "experimente"],
    },
    madeFor: ["feito para", "feita para", "perfeito para", "perfeita para", "ideal para", "pensado para", "pensada para", "criado para", "criada para"],
    occasions: ["festas", "festivo", "presente", "presentes", "ocasião", "celebração", "casamento"],
    editLength: { shorter: ["mais curto", "mais curta", "encurta", "encurtar", "resume", "menos texto"], longer: ["mais longo", "mais longa", "alonga", "alongar", "amplia", "mais detalhes"] },
    photoWords: ["fundo desfocado", "sobre um fundo", "plano de fundo", "sobre uma superfície", "cenário", "iluminação de estúdio", "desfocado", "na foto", "a foto", "a imagem", "sobre uma mesa", "etiqueta", "adesivo"],
    mediaWords: ["deslize", "arraste para o lado", "veja a foto", "veja o vídeo", "neste vídeo", "nesta foto", "esta foto", "esta imagem", "este vídeo"],
    pictureWords: ["fotografia", "fotografias"],
    photoTips: { title: "Fotos que dão as melhores publicações", items: ["Um fundo liso", "O produto à altura dos olhos", "Boa luz, uniforme", "Só o seu produto: sem nomes nem logótipos de outras marcas"] },
    headlineMax: 22,
    software: {
      trial: ["teste gratuito de {n} dias", "teste grátis de {n} dias", "teste grátis por {n} dias", "{n} dias de teste", "{n} dias grátis", "{n} dias gratuitos", "grátis durante {n} dias", "grátis por {n} dias", "teste grátis", "teste gratis", "teste gratuito", "teste gratuitamente", "experimente grátis", "experimente gratuitamente", "experimenta grátis", "avaliação gratuita", "período de teste", "versão de teste", "comece grátis"],
      free: ["grátis", "gratis", "gratuito", "gratuita", "gratuitamente"],
      cta: { signup: "Registe-se para começar.", trial: "Comece o seu teste gratuito.", demo: "Marque uma demonstração." },
      asks: {
        signup: ["registe-se", "regista-te", "cadastre-se", "inscreva-se", "inscreve-te", "crie {w} conta", "cria {w} conta"],
        demo: ["marque {w} demonstração", "marca {w} demonstração", "agende {w} demonstração", "agenda {w} demonstração", "peça {w} demonstração", "solicite {w} demonstração", "marque {w} demo", "agende {w} demo"],
        start: ["comece", "começa", "começar", "inicie", "inicia", "iniciar", "ative", "ativa", "aproveite", "aproveita", "peça", "solicite", "experimente", "experimenta", "^teste"],
        trial: [],
        free: ["experimente {w} grátis", "experimente {w} gratuitamente", "experimenta {w} grátis", "experimenta {w} gratuitamente", "^teste {w} grátis", "^teste {w} gratuitamente", "comece {w} grátis", "começa {w} grátis"],
      },
      per: { month: "por mês", year: "por ano" },
      shop: ["em stock", "em estoque", "sem stock", "sem estoque", "reposição de stock", "entrega ao domicílio", "entregas ao domicílio", "entrega em casa", "entrega grátis", "entrega rápida", "portes grátis", "portes de envio", "frete", "frete grátis", "levantamento em loja", "recolha em loja", "retirada na loja", "retire na loja", "faça a sua encomenda", "encomende já", "faça seu pedido", "em todos os tamanhos", "adicione ao carrinho"],
      visit: ["visite a nossa loja", "visite nossa loja", "visite-nos na loja", "a nossa loja", "nossa loja", "na loja", "em loja", "passe pela loja", "passe na loja"],
      fine: ["loja de aplicações", "loja de aplicativos", "loja de apps"],
      tips: { title: "Ecrãs que dão as melhores publicações", items: ["Um ecrã, uma mensagem", "Texto que se leia no telemóvel", "Dados de exemplo, nunca os de um cliente", "Sem separadores nem notificações à vista"] },
    },
  },
  it: {
    offers: ["offerta", "offerte", "sconto", "sconti", "scontato", "saldi", "gratis", "gratuito", "gratuita", "promozione", "coupon", "spedizione gratuita", "solo oggi", "ultimi pezzi", "prezzo speciale", "tempo limitato"],
    notOffers: [],
    colors: {
      black: ["nero", "nera", "neri", "nere"], white: ["bianco", "bianca", "bianchi", "bianche"], grey: ["grigio", "grigia"], red: ["rosso", "rossa", "rossi", "rosse", "bordeaux"], pink: ["rosa"], orange: ["arancione"], yellow: ["giallo", "gialla", "senape"],
      green: ["verde", "verdi", "oliva"], blue: ["blu", "azzurro", "azzurra"], purple: ["viola", "lilla"], brown: ["marrone", "cammello"], beige: ["beige", "crema", "avorio"], gold: ["oro", "dorato", "dorata"], silver: ["argento", "argentato", "argentata"],
    },
    sizes: "Taglie",
    giveaways: ["giveaway", "concorso", "estrazione", "in palio"],
    giveawayOk: ["gratis", "gratuito", "gratuita", "vincere", "vinci", "vincitore", "vincitrice", "premio", "partecipa", "partecipare"],
    common: ["il", "lo", "la", "gli", "le", "e", "con", "per", "che", "una", "un", "è", "del", "della", "al", "tuo", "tua", "di", "in"],
    bioLink: ["link in bio", "link nella bio"],
    simple: { oneSize: "Taglia unica.", cta: "Scrivici per maggiori dettagli." },
    oneSizeWords: ["taglia unica"],
    audience: ["clienti", "cliente", "pubblico", "follower", "acquirenti", "consumatori"],
    people: ["persone", "gente", "utenti", "fan", "tutti"],
    devices: ["telefono", "telefoni", "cellulare", "cellulari", "smartphone", "computer", "portatile", "tablet", "app"],
    motives: ["perché", "amano", "adorano", "preferiscono", "vogliono", "comprano", "comprare", "navigano", "online", "attivi", "attive", "dopo il lavoro", "occupati", "a casa"],
    formats: { image: ["foto", "immagine", "immagini"], carousel: ["carosello", "caroselli"], video: ["video"], reel: ["reel"], story: ["nelle storie", "in una storia", "nelle stories"], text: ["post di testo"] },
    valueOffers: ["spedizione gratuita", "consegna gratuita", "metà prezzo", "2x1", "omaggio gratuito"],
    seasons: { winter: ["inverno", "invernale"], spring: ["primavera", "primaverile"], summer: ["estate", "estivo", "estiva"], autumn: ["autunno", "autunnale"] },
    attribution: { before: ["secondo", "dati di", "uno studio di", "un sondaggio di", "un rapporto di", "fonte:"], after: [], own: ["nostro", "nostra", "nostri", "nostre"] },
    ctaChannels: {
      link: ["link in bio", "link nella bio", "tocca il link", "clicca il link", "link qui sotto"],
      website: ["nostro sito", "nostro negozio online", "sul sito", "ordina online", "compra online"],
      message: ["scrivici", "mandaci un messaggio", "in dm", "per messaggio"],
      store: ["vieni a trovarci", "in negozio", "nostro negozio", "passa a trovarci", "ritiro in negozio", "provalo"],
    },
    madeFor: ["fatto per", "fatta per", "perfetto per", "perfetta per", "ideale per", "pensato per", "pensata per", "creato per", "creata per"],
    occasions: ["feste", "festivo", "regalo", "regali", "occasione", "celebrazione", "matrimonio"],
    editLength: { shorter: ["più corto", "più corta", "accorcia", "accorciare", "riassumi", "meno testo"], longer: ["più lungo", "più lunga", "allunga", "allungare", "più dettagli"] },
    photoWords: ["sfondo", "su una superficie", "fondale", "illuminazione da studio", "sfocato", "nella foto", "la foto", "l'immagine", "appoggiato su", "etichetta", "adesivo"],
    mediaWords: ["scorri", "guarda la foto", "guarda il video", "in questo video", "in questa foto", "questa foto", "questa immagine", "questo video"],
    pictureWords: ["fotografia", "fotografie"],
    photoTips: { title: "Le foto che rendono meglio nei post", items: ["Uno sfondo semplice", "Il prodotto all'altezza degli occhi", "Una buona luce, uniforme", "Solo il tuo prodotto: niente nomi o loghi di altri marchi"] },
    headlineMax: 22,
    software: {
      trial: ["prova gratuita di {n} giorni", "prova gratis per {n} giorni", "{n} giorni di prova", "{n} giorni gratis", "{n} giorni gratuiti", "gratis per {n} giorni", "prova gratuita", "prova gratis", "provalo gratis", "provala gratis", "provaci gratis", "provalo gratuitamente", "periodo di prova", "versione di prova", "inizia gratis", "inizia gratuitamente"],
      free: ["gratis", "gratuito", "gratuita", "gratuitamente"],
      cta: { signup: "Registrati per iniziare.", trial: "Inizia la prova gratuita.", demo: "Prenota una demo." },
      asks: {
        signup: ["registrati", "si registri", "iscriviti", "si iscriva", "crea {w} account"],
        demo: ["prenota {w} demo", "prenoti {w} demo", "richiedi {w} demo", "richieda {w} demo", "fissa {w} demo"],
        start: ["inizia", "inizi", "iniziare", "comincia", "attiva", "attivi", "ottieni", "richiedi", "approfitta", "^prova", "provi"],
        trial: ["inizia la prova", "inizia la tua prova"],
        free: ["provalo gratis", "provala gratis", "provaci gratis", "provalo gratuitamente", "provala gratuitamente", "inizia {w} gratis", "inizia {w} gratuitamente", "^prova {w} gratis", "^prova {w} gratuitamente"],
      },
      per: { month: "al mese", year: "all'anno" },
      shop: ["disponibile in magazzino", "in magazzino", "consegna a domicilio", "consegna gratuita", "consegna rapida", "spedizione", "spedizioni", "ritiro in negozio", "ritira in negozio", "ritira il tuo ordine", "ordina ora", "ordina subito", "ordina online", "in tutte le taglie", "aggiungi al carrello"],
      visit: ["visita il nostro negozio", "vieni in negozio", "nel nostro negozio", "nostro negozio", "in negozio", "nel nostro showroom", "passa a trovarci", "vieni a trovarci"],
      fine: ["negozio di app", "negozio di applicazioni"],
      tips: { title: "Le schermate che rendono meglio nei post", items: ["Una schermata, un messaggio", "Testo leggibile sul telefono", "Dati di esempio, mai quelli di un cliente", "Niente schede o notifiche aperte"] },
    },
  },
  nl: {
    offers: ["aanbieding", "korting", "sale", "gratis", "uitverkoop", "actie", "kortingscode", "alleen vandaag", "op=op", "speciale prijs", "gratis verzending"],
    notOffers: [],
    colors: {
      black: ["zwart", "zwarte"], white: ["wit", "witte"], grey: ["grijs", "grijze"], red: ["rood", "rode"], pink: ["roze"], orange: ["oranje"], yellow: ["geel", "gele"],
      green: ["groen", "groene"], blue: ["blauw", "blauwe", "marineblauw"], purple: ["paars", "paarse", "lila"], brown: ["bruin", "bruine"], beige: ["beige", "crème"], gold: ["goud", "gouden"], silver: ["zilver", "zilveren"],
    },
    sizes: "Maten",
    giveaways: ["winactie", "giveaway", "wedstrijd", "verloting", "maak kans"],
    giveawayOk: ["gratis", "winnen", "win", "winnaar", "prijs", "meedoen", "doe mee"],
    common: ["de", "het", "een", "en", "met", "voor", "van", "is", "dat", "die", "op", "in", "je", "jouw", "ons", "onze"],
    bioLink: ["link in bio", "link in onze bio"],
    simple: { oneSize: "One size.", cta: "Stuur ons een bericht voor meer info." },
    oneSizeWords: ["one size", "één maat", "een maat"],
    audience: ["klanten", "klant", "publiek", "volgers", "kopers", "consumenten"],
    people: ["mensen", "gebruikers", "fans", "iedereen"],
    devices: ["telefoon", "telefoons", "mobiel", "smartphone", "laptop", "computer", "tablet", "app"],
    motives: ["omdat", "houden van", "geven de voorkeur", "willen", "kopen", "winkelen", "scrollen", "online", "actief", "na het werk", "lunchpauze", "druk", "thuis"],
    formats: { image: ["foto", "foto's", "afbeelding", "afbeeldingen"], carousel: ["carrousel", "carrousels"], video: ["video", "video's"], reel: ["reel", "reels"], story: ["als story", "in een story", "in stories"], text: ["tekstbericht"] },
    valueOffers: ["gratis verzending", "gratis bezorging", "halve prijs", "1+1 gratis", "2 voor 1"],
    seasons: { winter: ["winter", "winters"], spring: ["lente", "voorjaar"], summer: ["zomer", "zomers"], autumn: ["herfst", "najaar"] },
    attribution: { before: ["volgens", "cijfers van", "onderzoek van", "een studie van", "een enquête van", "bron:"], after: [], own: ["ons", "onze"] },
    ctaChannels: {
      link: ["link in bio", "link in onze bio", "tik op de link", "klik op de link", "link hieronder"],
      website: ["onze website", "onze webshop", "op de website", "bestel online", "koop online"],
      message: ["stuur ons een bericht", "stuur een dm", "via dm", "app ons"],
      store: ["kom langs", "in de winkel", "onze winkel", "ophalen in de winkel", "pas het"],
    },
    madeFor: ["gemaakt voor", "perfect voor", "ideaal voor", "ontworpen voor", "bedoeld voor"],
    occasions: ["feestdagen", "feestelijk", "cadeau", "cadeaus", "gelegenheid", "feest", "bruiloft"],
    editLength: { shorter: ["korter", "inkorten", "beknopter", "minder tekst"], longer: ["langer", "uitbreiden", "meer details", "uitgebreider"] },
    photoWords: ["achtergrond", "op een oppervlak", "ondergrond", "studioverlichting", "wazig", "op de foto", "de foto", "de afbeelding", "staat op", "etiket", "sticker"],
    mediaWords: ["swipe", "veeg", "bekijk de foto", "bekijk de video", "in deze video", "op deze foto", "deze foto", "deze afbeelding", "deze video"],
    pictureWords: ["fotografie", "plaatje", "plaatjes"],
    photoTips: { title: "Foto's die de beste posts opleveren", items: ["Een effen achtergrond", "Het product op ooghoogte", "Goed, gelijkmatig licht", "Alleen je product: geen namen of logo's van andere merken"] },
    headlineMax: 20,
    software: {
      trial: ["gratis proefperiode van {n} dagen", "{n} dagen gratis proberen", "{n} dagen gratis", "proefperiode van {n} dagen", "gratis proefperiode", "gratis proefversie", "gratis proberen", "probeer het gratis", "probeer gratis", "gratis uitproberen", "start gratis", "gratis starten", "proefperiode", "proefversie"],
      free: ["gratis"],
      cta: { signup: "Meld je aan om te beginnen.", trial: "Start je gratis proefperiode.", demo: "Boek een demo." },
      asks: {
        signup: ["meld je {w} aan", "meld u {w} aan", "aanmelden", "schrijf je in", "registreer", "maak {w} account"],
        demo: ["boek {w} demo", "plan {w} demo", "vraag {w} demo", "demo aanvragen", "demo boeken"],
        start: ["start", "begin", "activeer", "probeer", "vraag", "claim", "pak", "neem"],
        trial: ["proefperiode starten", "proefversie starten", "{n} dagen gratis proberen", "{n} dagen gratis uitproberen"],
        free: ["probeer het gratis", "probeer {w} gratis", "gratis proberen", "gratis uitproberen", "start {w} gratis", "begin {w} gratis", "gratis starten"],
      },
      per: { month: "per maand", year: "per jaar" },
      shop: ["weer op voorraad", "niet op voorraad", "op voorraad", "bezorging", "thuisbezorgd", "gratis verzending", "snelle verzending", "verzendkosten", "levering", "leveringen", "afhalen", "ophalen in de winkel", "haal je bestelling op", "bestel nu", "bestel online", "in alle maten", "in je winkelmandje", "in winkelwagen"],
      visit: ["bezoek onze winkel", "onze winkel", "in de winkel", "kom naar de winkel", "in onze showroom", "kom passen"],
      fine: ["app-winkel", "in actie", "actie ondernemen", "onderneem actie"],
      tips: { title: "Schermen die de beste posts opleveren", items: ["Eén scherm, één boodschap", "Tekst die je op je telefoon kunt lezen", "Voorbeeldgegevens, nooit die van een klant", "Geen open tabbladen of meldingen"] },
    },
  },
  bn: {
    imageTips: {
      good: "আপনার ছবিটি ভালো: পণ্যটি পরিষ্কার, স্পষ্ট এবং সমান আলোয় দেখা যাচ্ছে।",
      visibleBut: "আপনার পণ্যটি পরিষ্কার দেখা যাচ্ছে, তবে {issues}।",
      lead: "{issues}।",
      and: " এবং ",
      issues: { small: "ছবিতে পণ্যটি ছোট", low_res: "ছবিটি ছোট", blurry: "ছবিটি একটু ঝাপসা", dark: "ছবিটি বেশ অন্ধকার", bright: "পণ্যের কিছু অংশ বেশি উজ্জ্বল", uneven: "আলো সমান নয়", cluttered: "পণ্যের চারপাশে অনেক কিছু আছে", cropped: "পণ্যের একটি অংশ কিনারায় কেটে গেছে", mask: "পটভূমি থেকে এর রেখা আলাদা করা কঠিন", extra: "কাট-আউটে পণ্যের আশেপাশের জিনিসও এসেছে" },
      advice: { small: "আরও কাছ থেকে তোলা ছবি বেশি স্পষ্ট হবে।", low_res: "বড় ছবি বেশি স্পষ্ট হবে।", blurry: "আরও স্পষ্ট ছবি ভালো ফল দিতে পারে।", dark: "আরও উজ্জ্বল ছবি ভালো ফল দিতে পারে।", bright: "নরম আলো ভালো ফল দিতে পারে।", uneven: "উজ্জ্বল ও সমান আলোর ছবি ভালো ফল দিতে পারে।", cluttered: "সাদামাটা পটভূমি পণ্যকে আলাদা করে তোলে।", cropped: "পুরো পণ্যসহ ছবি সবচেয়ে ভালো।", mask: "পণ্যের পেছনে সাদামাটা পটভূমি সাহায্য করে।", extra: "শুধু পণ্যটির একটি ছবি সবচেয়ে ভালো কাজ করে।" },
    },
    offers: ["ডিসকাউন্ট", "অফার", "ফ্রি", "বিনামূল্যে", "সেল", "কুপন", "সীমিত সময়", "শুধু আজ", "বিশেষ মূল্য", "ফ্রি ডেলিভারি"],
    notOffers: [],
    colors: {
      black: ["কালো"], white: ["সাদা"], grey: ["ধূসর"], red: ["লাল", "মেরুন"], pink: ["গোলাপি"], orange: ["কমলা"], yellow: ["হলুদ"],
      green: ["সবুজ"], blue: ["নীল"], purple: ["বেগুনি"], brown: ["বাদামি"], beige: ["ঘিয়া"], gold: ["সোনালি"], silver: ["রুপালি"],
    },
    sizes: "সাইজ",
    giveaways: ["গিভঅ্যাওয়ে", "প্রতিযোগিতা", "লটারি"],
    giveawayOk: ["ফ্রি", "বিনামূল্যে", "জিতুন", "জিতে", "বিজয়ী", "পুরস্কার", "অংশ নিন"],
    common: [],
    bioLink: ["বায়োতে লিংক", "বায়োর লিংক"],
    simple: { oneSize: "ফ্রি সাইজ।", cta: "বিস্তারিত জানতে মেসেজ করুন।" },
    oneSizeWords: ["ফ্রি সাইজ", "ওয়ান সাইজ"],
    audience: ["গ্রাহক", "গ্রাহকরা", "ক্রেতা", "ক্রেতারা", "অনুসারী", "দর্শক"],
    people: ["মানুষ", "লোকজন", "ব্যবহারকারী", "সবাই"],
    devices: ["ফোন", "মোবাইল", "স্মার্টফোন", "ল্যাপটপ", "কম্পিউটার", "ট্যাবলেট", "অ্যাপ"],
    motives: ["কারণ", "ভালোবাসে", "পছন্দ করে", "চায়", "কেনে", "কেনাকাটা", "অনলাইনে", "সক্রিয়", "অফিসের পরে", "ব্যস্ত", "বাসায়"],
    formats: { image: ["ছবি"], carousel: ["ক্যারোসেল"], video: ["ভিডিও"], reel: ["রিল"], story: ["স্টোরি"], text: ["লেখা পোস্ট"] },
    visualDetails: ["রোমান সংখ্যা", "এমব্রয়ডারি", "সেলাই", "নকশা", "ডোরাকাটা", "বোতাম", "চেইন", "পকেট", "বাকল", "লেস", "পুঁতি", "চুমকি", "লোগো"],
    pushy: ["এখনই কিনুন", "দেরি করবেন না", "আপনার এটা লাগবেই"],
    ideaFiller: ["পোস্ট", "আইডিয়া", "কনটেন্ট", "আজ", "এখন", "অর্ডার", "কিনুন"],
    ctaPhrases: ["এখনই অর্ডার করুন", "ইনবক্স করুন", "মেসেজ করুন", "কমেন্ট করুন"],
    valueOffers: ["ফ্রি ডেলিভারি", "বিনামূল্যে ডেলিভারি", "অর্ধেক দাম"],
    seasons: { winter: ["শীত", "শীতকাল", "শীতের"], spring: ["বসন্ত", "বসন্তকাল"], summer: ["গ্রীষ্ম", "গ্রীষ্মকাল", "গরমকাল"], autumn: ["শরৎ", "শরৎকাল", "হেমন্ত"] },
    attribution: { before: [], after: ["অনুযায়ী", "মতে"], own: ["আমাদের"] },
    ctaChannels: {
      link: ["বায়োতে লিংক", "বায়োর লিংক", "লিংকে ক্লিক"],
      website: ["আমাদের ওয়েবসাইট", "ওয়েবসাইটে"],
      message: ["ইনবক্স করুন", "মেসেজ করুন", "ইনবক্সে"],
      store: ["আমাদের দোকানে", "দোকানে আসুন", "শোরুমে"],
    },
    madeFor: ["এর জন্য তৈরি", "জন্য উপযুক্ত", "জন্য আদর্শ"],
    occasions: ["উৎসব", "উপহার", "বিয়ে"],
    editLength: { shorter: ["ছোট করো", "ছোট করুন", "সংক্ষেপ", "কম লেখা"], longer: ["বড় করো", "বড় করুন", "বিস্তারিত", "আরও লেখা"] },
    photoWords: ["পটভূমি", "ব্যাকগ্রাউন্ড", "ছবিতে", "ছবির"],
    pictureWords: ["ছবিতে", "ছবির", "ছবিটি", "ছবিগুলো", "ভিডিওতে", "ভিডিওটি"],
    photoTips: { title: "সেরা পোস্টের জন্য কেমন ছবি", items: ["সাদামাটা পটভূমি", "পণ্যটি চোখের উচ্চতায়", "ভালো, সমান আলো", "শুধু আপনার পণ্য: অন্য ব্র্যান্ডের নাম বা লোগো নয়"] },
    headlineMax: 18,
    software: {
      trial: ["{n} দিনের ফ্রি ট্রায়াল", "{n} দিনের ট্রায়াল", "{n} দিন ফ্রি", "{n} দিন বিনামূল্যে", "ফ্রি ট্রায়াল", "ফ্রী ট্রায়াল", "বিনামূল্যে ট্রায়াল", "বিনামূল্যে ব্যবহার করে দেখুন", "ফ্রিতে ব্যবহার করে দেখুন", "ফ্রি ব্যবহার করে দেখুন", "ফ্রিতে শুরু করুন", "বিনামূল্যে শুরু করুন", "ট্রায়াল"],
      free: ["ফ্রি", "ফ্রিতে", "বিনামূল্যে"],
      cta: { signup: "শুরু করতে সাইন আপ করুন।", trial: "ফ্রি ট্রায়াল শুরু করুন।", demo: "ডেমো বুক করুন।" },
      asks: {
        signup: ["সাইন আপ", "রেজিস্টার", "অ্যাকাউন্ট খুলুন", "অ্যাকাউন্ট তৈরি করুন"],
        demo: ["ডেমো {w} বুক", "ডেমো নিন"],
        start: [],
        trial: ["ট্রায়াল {w} শুরু করুন", "ট্রায়াল {w} শুরু করো", "ট্রায়াল নিন", "ট্রায়াল নাও"],
        free: ["বিনামূল্যে ব্যবহার করে দেখুন", "ফ্রিতে ব্যবহার করে দেখুন", "ফ্রি ব্যবহার করে দেখুন", "ফ্রিতে শুরু করুন", "বিনামূল্যে শুরু করুন"],
      },
      per: { month: "প্রতি মাসে", year: "প্রতি বছরে" },
      shop: ["স্টকে আছে", "স্টকে", "স্টক শেষ", "স্টক সীমিত", "ডেলিভারি", "হোম ডেলিভারি", "ক্যাশ অন ডেলিভারি", "পিকআপ", "দোকান থেকে নিন", "এখনই অর্ডার করুন", "অর্ডার করতে", "সব সাইজে"],
      visit: ["আমাদের দোকান", "আমাদের দোকানে", "দোকানে আসুন", "আমাদের শোরুম", "আমাদের শোরুমে", "শোরুমে আসুন"],
      fine: ["ফ্রি সময়", "ফ্রি টাইম"],
      tips: { title: "সেরা পোস্টের জন্য কেমন স্ক্রিন", items: ["এক স্ক্রিনে একটাই কথা", "ফোনে পড়া যায় এমন লেখা", "নমুনা তথ্য, কখনো গ্রাহকের নয়", "খোলা ট্যাব বা নোটিফিকেশন নয়"] },
    },
  },
};

/** A language's fact words; a language without a list (none yet) checks nothing by words (the AI reviewer still does). */
export function languageFacts(code: LanguageCode): LanguageFacts | null {
  return FACTS[code] ?? null;
}

/** Every language's lists (to read a product's colour, which the owner may have typed in any language). */
export const allLanguageFacts = (): LanguageFacts[] => Object.values(FACTS);
