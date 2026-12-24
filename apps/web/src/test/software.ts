/* (BT1) Test helper: the demo workspace as a software business, as its own setup would leave it: the business type, its
   own words and call to action, and three plans and features (no shop product left). */
import { getDb } from "@/mocks/state";
import { shopWordIn } from "@contentbee/shared/rules/facts";
import type { Product } from "@contentbee/shared/types";

export const TEAM_LINK = "https://plainboard.example/trial";

const base = { sizes: "", stock: null, sku: "", promote: true, confirmedTags: [], names: {} };
export const PLANS: Product[] = [
  { ...base, id: "p-team", name: "Team plan", category: "Plans", price: 39, priceKnown: true, billingPeriod: "month", linkKind: "trial", url: TEAM_LINK, color: "#0F9B8E", shape: "team", tags: ["teams"], description: "A shared calendar and roles for up to ten people." },
  { ...base, id: "p-free", name: "Free plan", category: "Plans", price: 0, priceKnown: true, billingPeriod: null, linkKind: "signup", url: "https://plainboard.example/signup", color: "#4F46E5", shape: "app", tags: ["one person"], description: "Tasks and reminders for one person." },
  { ...base, id: "p-calendar", name: "Shared calendar", category: "Features", price: 0, priceKnown: false, billingPeriod: null, linkKind: null, url: "", color: "#E0719B", shape: "calendar", tags: ["calendar"], description: "Everyone sees the same calendar, on phone and computer." },
];

export function softwareWorkspace(products: Product[] = PLANS) {
  const db = getDb();
  Object.assign(db.workspace, {
    name: "Plainboard", category: "software", website: "https://plainboard.example", about: "Planning app for small teams: tasks, reminders and a shared calendar.", audience: "Small business owners and freelancers.",
    languages: { ...db.workspace.languages, captions: ["en"], default: "en" },
    brand: { ...db.workspace.brand, ctas: ["Start your free trial"], hashtags: ["#Plainboard"] },
  });
  Object.assign(db, { products: structuredClone(products), campaigns: [], posts: [] });
  return db;
}

/** Words only a shop would use, in the visible texts and names of an element (never "shop" as a photo's file name). */
export function shopWording(root: HTMLElement): string[] {
  const texts = [root.innerText ?? root.textContent ?? "", ...[...root.querySelectorAll<HTMLElement>("[aria-label], [placeholder], [title]")].flatMap((e) => [e.getAttribute("aria-label"), e.getAttribute("placeholder"), e.getAttribute("title")])];
  return [...new Set(texts.filter((t): t is string => !!t).flatMap((t) => [shopWordIn(t), /\b(products?|shops?|stock|stores?|deliver(?:y|ies)|pick-?up|shoppers?)\b/i.exec(t)?.[0]]).filter((t): t is string => !!t))];
}
