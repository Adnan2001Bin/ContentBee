/* Demo fixtures: Fashion Store (generated from the approved F2 wireframe data, design/wireframes/assets/mock.js).
   All names, handles, numbers and links are fictional. Times are workspace wall times (America/Chicago). */
import type { ClientWorkspace, Member, SocialAccount, Workspace } from "../types";

export const workspace: Workspace = {
  id: "ws1",
  name: "Fashion Store",
  category: "fashion",
  initials: "FS",
  color: "#C2477A",
  city: "Austin",
  plan: "growth",
  about: "Women’s clothing boutique with an online shop. Summer dresses, tunics and scarves. Orders through the website, Instagram DMs and Facebook Messenger; ships nationwide.",
  audience: "Women 22–40, office workers and students, who shop on their phones in the evening.",
  hours: "Mon–Sat 10:00–19:00, Sun 12:00–17:00",
  openingHours: [
    { label: "Mon–Sat", open: "10:00", close: "19:00", isOpen: true },
    { label: "Sun", open: "12:00", close: "17:00", isOpen: true }
  ],
  delivery: ["Local delivery", "Ships nationwide", "Store pickup"],
  ordersByInbox: true,
  logoOnPosts: "corner",
  website: "fashionstore.example",
  phone: "+1 512 555 0142",
  region: {
    market: "global",
    country: "United States",
    timezone: "America/Chicago",
    currency: "USD",
    locale: "en-US",
    timeFormat: "24-hour",
    weekStart: "monday"
  },
  languages: {
    captions: ["en", "es"],
    default: "en"
  },
  markets: ["global"],
  features: {},
  modes: {
    facebook: "autopilot",
    instagram: "approval"
  },
  pausedUntil: null,
  brand: {
    tone: "Friendly",
    colors: ["#C2477A", "#F6E7DC", "#2B2A33", "#E8B23A"],
    banned: ["cheapest", "guaranteed", "best in town", "100% original"],
    hashtags: ["#FashionStore", "#SummerCollection", "#LinenSeason", "#OOTD"],
    ctas: ["Shop the link in bio", "DM us to order", "Free shipping over $75", "Order on our website"]
  }
};

export const members: Member[] = [
  {
    id: "m1",
    name: "Nadia Ross",
    initials: "NR",
    color: "#C2477A",
    role: "owner",
    email: "nadia@fashionstore.example",
    telegramLinked: true,
    lastActiveAt: "2026-04-06T10:00",
    invited: false
  },
  {
    id: "m2",
    name: "Ryan Adams",
    initials: "RA",
    color: "#2F7FE0",
    role: "editor",
    email: "ryan@fashionstore.example",
    telegramLinked: false,
    lastActiveAt: "2026-04-06T08:00",
    invited: false
  },
  {
    id: "m3",
    name: "Tom Hayes",
    initials: "TH",
    color: "#0F9B8E",
    role: "approver",
    email: "tom@fashionstore.example",
    telegramLinked: true,
    lastActiveAt: "2026-04-05T18:30",
    invited: false
  },
  {
    id: "m4",
    name: "Sam Atkins",
    initials: "SA",
    color: "#7C5CFA",
    role: "viewer",
    email: "sam@fashionstore.example",
    telegramLinked: false,
    lastActiveAt: null,
    invited: true
  }
];

export const accounts: SocialAccount[] = [
  {
    id: "acc-facebook",
    platform: "facebook",
    name: "Fashion Store",
    handle: "facebook.com/fashionstore.example",
    accountType: "Page",
    followers: 18420,
    health: "connected",
    tokenExpiresAt: "2026-05-30T10:00",
    lastPostAt: "2026-04-06T09:00"
  },
  {
    id: "acc-instagram",
    platform: "instagram",
    name: "@fashionstore.shop",
    handle: "@fashionstore.shop",
    accountType: "Business account",
    followers: 9310,
    health: "expiring",
    tokenExpiresAt: "2026-04-11T10:00",
    lastPostAt: "2026-04-05T20:00"
  }
];

/** Agency view: every workspace this user can open (each has its own region). */
export const clients: ClientWorkspace[] = [
  {
    id: "ws1",
    name: "Fashion Store",
    initials: "FS",
    color: "#C2477A",
    waiting: 3,
    failed: 1,
    health: "warn",
    nextPostAt: "2026-04-06T20:00",
    paused: false,
    usagePercent: 62,
    country: "United States",
    currency: "USD"
  },
  {
    id: "ws2",
    name: "Spice Route Restaurant",
    initials: "SR",
    color: "#E36B00",
    waiting: 5,
    failed: 0,
    health: "ok",
    nextPostAt: "2026-04-06T12:30",
    paused: false,
    usagePercent: 48,
    country: "United Kingdom",
    currency: "GBP"
  },
  {
    id: "ws3",
    name: "Glow Salon",
    initials: "GS",
    color: "#7C5CFA",
    waiting: 0,
    failed: 0,
    health: "ok",
    nextPostAt: "2026-04-07T11:00",
    paused: false,
    usagePercent: 35,
    country: "Canada",
    currency: "CAD"
  },
  {
    id: "ws4",
    name: "FitZone Gym",
    initials: "FZ",
    color: "#0F9B8E",
    waiting: 1,
    failed: 2,
    health: "danger",
    nextPostAt: null,
    paused: true,
    usagePercent: 81,
    country: "Australia",
    currency: "AUD"
  }
];
