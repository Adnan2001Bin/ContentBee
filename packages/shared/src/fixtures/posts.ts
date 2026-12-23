/* Demo fixtures: Fashion Store (generated from the approved F2 wireframe data, design/wireframes/assets/mock.js).
   All names, handles, numbers and links are fictional. Times are workspace wall times (America/Chicago). */
import type { ContentItem, QualityCheck } from "../types";
import { sampleReelMedia } from "./sample-video";
import { samplePhotoMedia } from "./sample-photos";

/** 25 content items in every lifecycle state. */
export const posts: ContentItem[] = [
  {
    id: "c01",
    title: "Summer is coming",
    productId: "p1",
    platforms: ["instagram"],
    format: "reel",
    media: [sampleReelMedia()],
    status: "published",
    scheduledAt: "2026-04-01T20:00",
    score: 94,
    pillar: "Product",
    campaignId: null,
    step: null,
    changesRequested: false,
    captions: {
      en: "Summer is almost here ☀️ Our Floral Maxi is light, flowy and made for hot days. $89 · S–XL.",
      es: "El verano ya llega ☀️ Nuestro Floral Maxi es ligero y fresco, hecho para los días de calor. $89 · S–XL."
    },
    metrics: {
      reach: 4820,
      likes: 412,
      comments: 38,
      saves: 64,
      shares: 21,
      engagementRate: 11
    }
  },
  {
    id: "c02",
    title: "Cotton tunic for office days",
    productId: "p2",
    platforms: ["facebook"],
    format: "image",
    status: "published",
    scheduledAt: "2026-04-02T13:00",
    score: 91,
    pillar: "Product",
    campaignId: null,
    step: null,
    changesRequested: false,
    captions: {
      en: "Office-ready and breathable 🌿 Breezy Cotton Tunic, $54. Order on our website.",
      es: "Lista para la oficina y fresca 🌿 Breezy Cotton Tunic, $54. Pide en nuestra web."
    },
    metrics: {
      reach: 3150,
      likes: 188,
      comments: 41,
      saves: 0,
      shares: 12,
      engagementRate: 7.6
    }
  },
  {
    id: "c03",
    title: "Scarf colours of the week",
    productId: "p3",
    platforms: ["instagram"],
    format: "carousel",
    status: "published",
    scheduledAt: "2026-04-03T20:00",
    score: 88,
    pillar: "Styling",
    campaignId: null,
    step: null,
    changesRequested: false,
    captions: {
      en: "Five colours, one scarf 🧣 Which one is you? $24 each.",
      es: "Cinco colores, un pañuelo 🧣 ¿Cuál eres tú? $24 cada uno."
    },
    metrics: {
      reach: 3990,
      likes: 356,
      comments: 52,
      saves: 97,
      shares: 18,
      engagementRate: 13.1
    }
  },
  {
    id: "c04",
    title: "Weekend sale reminder",
    productId: "p12",
    platforms: ["instagram"],
    format: "image",
    status: "failed",
    scheduledAt: "2026-04-04T18:00",
    score: 86,
    pillar: "Offer",
    campaignId: null,
    step: null,
    changesRequested: false,
    captions: {
      en: "This weekend only: free shipping on the A-line Midi Dress. $79.",
      es: "Solo este fin de semana: envío gratis en el A-line Midi Dress. $79."
    },
    failReason: "Instagram took too long to process the image. Nothing was posted.",
    metrics: null
  },
  {
    id: "c05",
    title: "Summer Collection teaser",
    productId: "p5",
    platforms: ["facebook", "instagram"],
    format: "image",
    status: "published",
    scheduledAt: "2026-04-05T20:00",
    score: 96,
    pillar: "Campaign",
    campaignId: "summer",
    step: "Teaser",
    changesRequested: false,
    captions: {
      en: "Something light is coming tomorrow… 👀 #SummerCollection",
      es: "Mañana llega algo ligero… 👀 #SummerCollection"
    },
    metrics: {
      reach: 6210,
      likes: 540,
      comments: 77,
      saves: 45,
      shares: 39,
      engagementRate: 11.6
    }
  },
  {
    id: "c06",
    title: "Good morning!",
    productId: "p6",
    platforms: ["facebook"],
    format: "text",
    status: "published",
    scheduledAt: "2026-04-06T09:00",
    score: 92,
    pillar: "Community",
    campaignId: null,
    step: null,
    changesRequested: false,
    captions: {
      en: "Good morning ☀️ What are you wearing to work today?",
      es: "Buenos días ☀️ ¿Qué te pones hoy para ir al trabajo?"
    },
    metrics: {
      reach: 980,
      likes: 64,
      comments: 23,
      saves: 0,
      shares: 2,
      engagementRate: 9
    }
  },
  {
    id: "c07",
    title: "Summer Collection is live",
    productId: "p1",
    platforms: ["facebook", "instagram"],
    format: "reel",
    media: [sampleReelMedia()],
    status: "publishing",
    scheduledAt: "2026-04-06T10:00",
    score: 95,
    pillar: "Campaign",
    campaignId: "summer",
    step: "Launch",
    changesRequested: false,
    captions: {
      en: "It’s here! The Summer Collection 🌸 Light fabrics, fresh colours. Floral Maxi $89. Shop now on our website.",
      es: "¡Ya llegó la Summer Collection! 🌸 Telas ligeras, colores frescos. Floral Maxi $89. Compra ya en nuestra web."
    },
    metrics: null
  },
  {
    id: "c08",
    title: "New cotton tunic just landed",
    productId: "p2",
    platforms: ["instagram"],
    format: "carousel",
    status: "review",
    scheduledAt: "2026-04-06T20:00",
    score: 92,
    pillar: "Product",
    campaignId: "summer",
    step: "Showcase",
    changesRequested: false,
    captions: {
      en: "New cotton tunic just landed 🌿 Breathable and easy for warm days. $54 · Sizes S–XL. Tap the link in bio!",
      es: "Nueva túnica de algodón 🌿 Fresca y cómoda para los días de calor. $54 · Tallas S–XL. ¡Toca el enlace de la bio!"
    },
    variantB: {
      en: "Meet your new office favourite 🌿 Breezy Cotton Tunic in mint, $54. S–XL."
    },
    metrics: null
  },
  {
    id: "c09",
    title: "3 ways to style a cotton scarf",
    productId: "p3",
    platforms: ["instagram"],
    format: "reel",
    media: [sampleReelMedia()],
    status: "review",
    scheduledAt: "2026-04-07T20:30",
    score: 89,
    pillar: "Styling",
    campaignId: null,
    step: null,
    changesRequested: false,
    captions: {
      en: "3 ways to wear one scarf 🧣 Office, café, evening out. Cotton Printed Scarf $24.",
      es: "3 formas de llevar un pañuelo 🧣 Oficina, café, noche. Cotton Printed Scarf $24."
    },
    hasVideo: true,
    metrics: null
  },
  {
    id: "c10",
    title: "Fast, free shipping",
    productId: null,
    platforms: ["facebook"],
    format: "text",
    status: "scheduled",
    scheduledAt: "2026-04-07T13:00",
    score: 97,
    pillar: "Trust",
    campaignId: null,
    step: null,
    changesRequested: false,
    captions: {
      en: "Order before 2 pm and it ships today 🚚 Free shipping on orders over $75.",
      es: "Pide antes de las 2 pm y sale hoy 🚚 Envío gratis en pedidos de más de $75."
    },
    metrics: null
  },
  {
    id: "c11",
    title: "Linen dress, three colours",
    productId: "p5",
    platforms: ["facebook", "instagram"],
    format: "carousel",
    status: "review",
    scheduledAt: "2026-04-08T20:00",
    score: 78,
    pillar: "Product",
    campaignId: "summer",
    step: "Showcase",
    changesRequested: true,
    captions: {
      en: "Our Linen Summer Dress now in sand, sage and white. $96. The best dress in town!",
      es: "Nuestro Linen Summer Dress ahora en arena, salvia y blanco. $96."
    },
    issues: [
      "Price says $96 but the product price is $98",
      "Uses a banned phrase: \"best in town\""
    ],
    metrics: null
  },
  {
    id: "c12",
    title: "Behind the scenes: packing orders",
    productId: null,
    platforms: ["instagram"],
    format: "story",
    status: "approved",
    scheduledAt: "2026-04-08T12:00",
    score: 90,
    pillar: "Community",
    campaignId: null,
    step: null,
    changesRequested: false,
    captions: {
      en: "Packing today’s orders with love 📦",
      es: "Preparando los pedidos de hoy con cariño 📦"
    },
    metrics: null
  },
  {
    id: "c13",
    title: "Customer favourite: Floral Maxi",
    productId: "p1",
    platforms: ["facebook", "instagram"],
    format: "image",
    status: "scheduled",
    scheduledAt: "2026-04-09T19:00",
    score: 93,
    pillar: "Social proof",
    campaignId: "summer",
    step: "Showcase",
    changesRequested: false,
    captions: {
      en: "Our most-loved dress this month 💗 Floral Maxi, $89. Only a few left in M.",
      es: "El vestido más querido del mes 💗 Floral Maxi, $89. Quedan pocos en talla M."
    },
    metrics: null
  },
  {
    id: "c14",
    title: "Friday style tips",
    productId: "p7",
    platforms: ["facebook"],
    format: "image",
    status: "draft",
    scheduledAt: "2026-04-10T15:00",
    score: 84,
    pillar: "Styling",
    campaignId: null,
    step: null,
    changesRequested: false,
    captions: {
      en: "Friday tip: a chiffon wrap scarf lifts a plain top in seconds ✨ $28.",
      es: "Consejo del viernes: un pañuelo de gasa transforma una blusa sencilla ✨ $28."
    },
    metrics: null
  },
  {
    id: "c15",
    title: "Weekend lookbook",
    productId: "p12",
    platforms: ["instagram"],
    format: "carousel",
    status: "reconnect",
    scheduledAt: "2026-04-11T20:00",
    score: 91,
    pillar: "Campaign",
    campaignId: "summer",
    step: "Reminder",
    changesRequested: false,
    captions: {
      en: "Weekend lookbook 📸 Five summer looks under $100.",
      es: "Lookbook de fin de semana 📸 Cinco looks de verano por menos de $100."
    },
    failReason: "Instagram access ends on Sat 11 Apr 10:00. Reconnect Instagram so this post can go out.",
    metrics: null
  },
  {
    id: "c16",
    title: "Mother’s Day gift guide: first look",
    productId: "p7",
    platforms: ["facebook", "instagram"],
    format: "image",
    status: "idea",
    scheduledAt: "2026-04-12T11:00",
    score: null,
    pillar: "Seasonal",
    campaignId: "mothers",
    step: "Teaser",
    changesRequested: false,
    captions: {
      en: "Mother’s Day is four weeks away 💐 Our gift guide starts here.",
      es: "Faltan cuatro semanas para el Día de la Madre 💐 Aquí empieza nuestra guía de regalos."
    },
    metrics: null
  },
  {
    id: "c17",
    title: "Tie-dye scarf giveaway",
    productId: "p11",
    platforms: ["instagram"],
    format: "image",
    status: "draft",
    scheduledAt: "2026-04-12T19:00",
    score: 81,
    pillar: "Community",
    campaignId: null,
    step: null,
    changesRequested: false,
    captions: {
      en: "Giveaway! Tag a friend who needs a summer scarf 🌊",
      es: "¡Sorteo! Etiqueta a una amiga que necesite un pañuelo de verano 🌊"
    },
    metrics: null
  },
  {
    id: "c18",
    title: "Poppy tunic look of the day",
    productId: "p9",
    platforms: ["instagram"],
    format: "reel",
    media: [sampleReelMedia()],
    status: "scheduled",
    scheduledAt: "2026-04-13T20:00",
    score: 92,
    pillar: "Styling",
    campaignId: "summer",
    step: "Showcase",
    changesRequested: false,
    captions: {
      en: "Poppy Red Tunic, bright and breezy, $59 🌺 Ready for the weekend?",
      es: "Poppy Red Tunic, alegre y fresca, $59 🌺 ¿Lista para el fin de semana?"
    },
    metrics: null
  },
  {
    id: "c19",
    title: "Hello, spring",
    productId: null,
    platforms: ["facebook", "instagram"],
    format: "image",
    status: "approved",
    scheduledAt: "2026-04-14T09:00",
    score: 98,
    pillar: "Community",
    campaignId: null,
    step: null,
    changesRequested: false,
    captions: {
      en: "Hello, spring 🌸 Thank you for shopping small with Fashion Store.",
      es: "Hola, primavera 🌸 Gracias por comprar en tiendas pequeñas como Fashion Store."
    },
    metrics: null
  },
  {
    id: "c20",
    title: "The white linen edit",
    productId: "p6",
    platforms: ["instagram"],
    format: "carousel",
    status: "draft",
    scheduledAt: "2026-04-14T20:00",
    score: 87,
    pillar: "Styling",
    campaignId: null,
    step: null,
    changesRequested: false,
    captions: {
      en: "The white edit 🤍 Embroidered Tunic, $64.",
      es: "La edición en blanco 🤍 Embroidered Tunic, $64."
    },
    metrics: null
  },
  {
    id: "c21",
    title: "Summer reminder",
    productId: "p8",
    platforms: ["facebook", "instagram"],
    format: "image",
    status: "idea",
    scheduledAt: "2026-04-15T20:00",
    score: null,
    pillar: "Campaign",
    campaignId: "summer",
    step: "Reminder",
    changesRequested: false,
    captions: {
      en: "Still deciding? The Summer Collection is here till Sunday.",
      es: "¿Todavía lo piensas? La Summer Collection sigue hasta el domingo."
    },
    note: "Tiered Maxi is out of stock. The AI will swap in the A-line Midi.",
    metrics: null
  },
  {
    id: "c22",
    title: "Office-to-evening top",
    productId: "p10",
    platforms: ["facebook"],
    format: "image",
    status: "idea",
    scheduledAt: "2026-04-16T13:00",
    score: null,
    pillar: "Styling",
    campaignId: null,
    step: null,
    changesRequested: false,
    captions: {
      en: "From office to dinner with one top ✨",
      es: "De la oficina a la cena con una sola blusa ✨"
    },
    metrics: null
  },
  {
    id: "c23",
    title: "Last chance: summer prices",
    productId: "p5",
    platforms: ["facebook", "instagram"],
    format: "carousel",
    status: "idea",
    scheduledAt: "2026-04-18T20:00",
    score: null,
    pillar: "Campaign",
    campaignId: "summer",
    step: "Last chance",
    changesRequested: false,
    captions: {
      en: "Last 2 days of Summer Collection prices ⏳",
      es: "Últimos 2 días con precios de la Summer Collection ⏳"
    },
    metrics: null
  },
  {
    id: "c24",
    title: "Final call",
    productId: "p1",
    platforms: ["instagram"],
    format: "story",
    status: "idea",
    scheduledAt: "2026-04-19T21:00",
    score: null,
    pillar: "Campaign",
    campaignId: "summer",
    step: "Last chance",
    changesRequested: false,
    captions: {
      en: "Tonight is the last night ⏰",
      es: "Esta noche es la última ⏰"
    },
    metrics: null
  },
  {
    id: "c25",
    title: "Thank-you post",
    productId: null,
    platforms: ["facebook"],
    format: "text",
    status: "idea",
    scheduledAt: "2026-04-19T12:00",
    score: null,
    pillar: "Community",
    campaignId: null,
    step: null,
    changesRequested: false,
    captions: {
      en: "Thank you for 18,000 followers 💗",
      es: "Gracias por 18.000 seguidores 💗"
    },
    metrics: null
  }
];

// (I1, own images) ContentBee doesn't make images: the demo's photo posts carry the owner's own photos (the sample
// photo of their product; a carousel adds the square detail photo; a post without a product uses the detail photo),
// exactly as the planner attaches them. The "A post needs a photo" scenario takes them off one post.
for (const p of posts) {
  if (p.media?.length || !["image", "carousel", "story"].includes(p.format)) continue;
  const main = samplePhotoMedia(p.productId ?? "detail");
  p.media = p.format === "carousel" ? [main, samplePhotoMedia(p.productId ? "detail" : "tall")] : [main];
}

/** Quality-gate results for the posts that have been checked in detail. */
export const qualityChecks: Record<string, QualityCheck[]> = {
  c08: [
    {
      label: "Price matches the product ($54)",
      status: "pass"
    },
    {
      label: "Product photo is unchanged",
      status: "pass"
    },
    {
      label: "Image ratio fits Instagram (4:5)",
      status: "pass"
    },
    {
      label: "Caption length 118 / 2,200",
      status: "pass"
    },
    {
      label: "No banned words",
      status: "pass"
    },
    {
      label: "Tone: friendly",
      status: "pass"
    },
    {
      label: "Hashtags: 4 (5 advised)",
      status: "warn"
    }
  ],
  c11: [
    {
      label: "Price matches the product ($98)",
      status: "fail",
      note: "Caption says $96"
    },
    {
      label: "Product photo is unchanged",
      status: "pass"
    },
    {
      label: "Image ratio fits every platform",
      status: "pass"
    },
    {
      label: "Caption length 90 / 2,200",
      status: "pass"
    },
    {
      label: "No banned words",
      status: "fail",
      note: "\"best in town\""
    },
    {
      label: "Tone: friendly",
      status: "warn",
      note: "Sounds pushy"
    }
  ]
};
