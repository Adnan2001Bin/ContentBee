/* Words the quality gate's fact rules look for, per caption language (A3, specs/ai/architecture.md §10.2): offer words
   ("free", "sale", "limited stock"...), colour words per basic colour, and the word for "sizes" in the simple version.
   They come with the language registry like names and scripts do: a language a market pack adds brings its own list.
   The AI reviewer double-checks what a list can't see (a claim worded another way). Lowercase; matched as whole words
   (a short ending such as a plural or a gender ending is allowed, see `wordHit` in rules/facts.ts). */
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
};

const FACTS: Record<LanguageCode, LanguageFacts> = {
  en: {
    offers: ["sale", "on sale", "discount", "discounted", "free", "freebie", "giveaway", "deal", "deals", "bogo", "buy one get one", "clearance", "promo", "promo code", "coupon", "voucher", "limited stock", "limited time", "limited offer", "only today", "today only", "last chance", "while stocks last", "half price", "special price", "cheapest", "free shipping", "free delivery", "price drop", "markdown"],
    notOffers: ["free size", "feel free", "free to", "hands-free", "stress-free", "worry-free", "carefree", "free time", "free spirit"],
    colors: {
      black: ["black"], white: ["white"], grey: ["grey", "gray", "charcoal"], red: ["red", "burgundy", "maroon"], pink: ["pink", "blush"], orange: ["orange"], yellow: ["yellow", "mustard"],
      green: ["green", "olive", "sage"], blue: ["blue", "navy", "denim"], purple: ["purple", "violet", "lilac", "lavender"], brown: ["brown", "tan", "chocolate", "camel"], beige: ["beige", "cream", "ivory", "nude"], gold: ["gold", "golden"], silver: ["silver"],
    },
    sizes: "Sizes",
  },
  es: {
    offers: ["oferta", "ofertas", "rebaja", "rebajas", "rebajado", "descuento", "descuentos", "gratis", "promoción", "promocion", "liquidación", "2x1", "cupón", "cupon", "envío gratis", "últimas unidades", "solo hoy", "tiempo limitado", "precio especial", "mitad de precio"],
    notOffers: [],
    colors: {
      black: ["negro", "negra"], white: ["blanco", "blanca"], grey: ["gris", "grises"], red: ["rojo", "roja", "granate"], pink: ["rosa", "rosado", "rosada"], orange: ["naranja"], yellow: ["amarillo", "amarilla", "mostaza"],
      green: ["verde", "verdes", "oliva"], blue: ["azul", "azules", "marino"], purple: ["morado", "morada", "violeta", "lila"], brown: ["marrón", "marron", "café", "camel"], beige: ["beige", "crema", "marfil"], gold: ["dorado", "dorada"], silver: ["plateado", "plateada"],
    },
    sizes: "Tallas",
  },
  fr: {
    offers: ["promo", "promotion", "soldes", "réduction", "remise", "gratuit", "gratuite", "offert", "offerte", "bon plan", "code promo", "stock limité", "aujourd'hui seulement", "dernière chance", "prix spécial", "livraison gratuite", "prix cassé"],
    notOffers: [],
    colors: {
      black: ["noir", "noire"], white: ["blanc", "blanche"], grey: ["gris", "grise"], red: ["rouge", "bordeaux"], pink: ["rose"], orange: ["orange"], yellow: ["jaune", "moutarde"],
      green: ["vert", "verte", "kaki"], blue: ["bleu", "bleue", "marine"], purple: ["violet", "violette", "mauve", "lilas"], brown: ["marron", "brun", "brune", "camel"], beige: ["beige", "crème", "ivoire"], gold: ["doré", "dorée"], silver: ["argenté", "argentée"],
    },
    sizes: "Tailles",
  },
  de: {
    offers: ["angebot", "sale", "rabatt", "reduziert", "gratis", "kostenlos", "gutschein", "aktion", "schnäppchen", "ausverkauf", "nur heute", "begrenzt", "letzte chance", "sonderpreis", "versandkostenfrei"],
    notOffers: [],
    colors: {
      black: ["schwarz"], white: ["weiß", "weiss"], grey: ["grau"], red: ["rot", "bordeaux"], pink: ["rosa", "pink"], orange: ["orange"], yellow: ["gelb", "senf"],
      green: ["grün", "oliv"], blue: ["blau", "marineblau", "navy"], purple: ["lila", "violett", "flieder"], brown: ["braun", "camel"], beige: ["beige", "creme", "elfenbein"], gold: ["gold", "golden"], silver: ["silber", "silbern"],
    },
    sizes: "Größen",
  },
  pt: {
    offers: ["promoção", "promocao", "oferta", "ofertas", "desconto", "descontos", "grátis", "gratis", "liquidação", "cupom", "cupão", "frete grátis", "só hoje", "últimas unidades", "preço especial", "tempo limitado"],
    notOffers: [],
    colors: {
      black: ["preto", "preta"], white: ["branco", "branca"], grey: ["cinza"], red: ["vermelho", "vermelha", "bordô"], pink: ["rosa"], orange: ["laranja"], yellow: ["amarelo", "amarela", "mostarda"],
      green: ["verde", "oliva"], blue: ["azul", "marinho"], purple: ["roxo", "roxa", "lilás", "violeta"], brown: ["marrom", "castanho", "caramelo"], beige: ["bege", "creme", "marfim"], gold: ["dourado", "dourada"], silver: ["prateado", "prateada"],
    },
    sizes: "Tamanhos",
  },
  it: {
    offers: ["offerta", "offerte", "sconto", "sconti", "scontato", "saldi", "gratis", "gratuito", "gratuita", "promozione", "coupon", "spedizione gratuita", "solo oggi", "ultimi pezzi", "prezzo speciale", "tempo limitato"],
    notOffers: [],
    colors: {
      black: ["nero", "nera", "neri", "nere"], white: ["bianco", "bianca", "bianchi", "bianche"], grey: ["grigio", "grigia"], red: ["rosso", "rossa", "rossi", "rosse", "bordeaux"], pink: ["rosa"], orange: ["arancione"], yellow: ["giallo", "gialla", "senape"],
      green: ["verde", "verdi", "oliva"], blue: ["blu", "azzurro", "azzurra"], purple: ["viola", "lilla"], brown: ["marrone", "cammello"], beige: ["beige", "crema", "avorio"], gold: ["oro", "dorato", "dorata"], silver: ["argento", "argentato", "argentata"],
    },
    sizes: "Taglie",
  },
  nl: {
    offers: ["aanbieding", "korting", "sale", "gratis", "uitverkoop", "actie", "kortingscode", "alleen vandaag", "op=op", "laatste kans", "speciale prijs", "gratis verzending"],
    notOffers: [],
    colors: {
      black: ["zwart", "zwarte"], white: ["wit", "witte"], grey: ["grijs", "grijze"], red: ["rood", "rode"], pink: ["roze"], orange: ["oranje"], yellow: ["geel", "gele"],
      green: ["groen", "groene"], blue: ["blauw", "blauwe", "marineblauw"], purple: ["paars", "paarse", "lila"], brown: ["bruin", "bruine"], beige: ["beige", "crème"], gold: ["goud", "gouden"], silver: ["zilver", "zilveren"],
    },
    sizes: "Maten",
  },
  bn: {
    offers: ["ডিসকাউন্ট", "অফার", "ফ্রি", "বিনামূল্যে", "সেল", "কুপন", "সীমিত সময়", "শুধু আজ", "বিশেষ মূল্য", "ফ্রি ডেলিভারি"],
    notOffers: [],
    colors: {
      black: ["কালো"], white: ["সাদা"], grey: ["ধূসর"], red: ["লাল", "মেরুন"], pink: ["গোলাপি"], orange: ["কমলা"], yellow: ["হলুদ"],
      green: ["সবুজ"], blue: ["নীল"], purple: ["বেগুনি"], brown: ["বাদামি"], beige: ["ঘিয়া"], gold: ["সোনালি"], silver: ["রুপালি"],
    },
    sizes: "সাইজ",
  },
};

/** A language's fact words; a language without a list (none yet) checks nothing by words (the AI reviewer still does). */
export function languageFacts(code: LanguageCode): LanguageFacts | null {
  return FACTS[code] ?? null;
}

/** Every language's lists (to read a product's colour, which the owner may have typed in any language). */
export const allLanguageFacts = (): LanguageFacts[] => Object.values(FACTS);
