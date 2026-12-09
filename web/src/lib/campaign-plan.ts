/* Campaign planning rules: which posts a campaign type gets, and when they go out. Pure functions, used by the
   mock API (and later by the backend's planner) so the "new campaign" drawer and the saved slots always agree. */
import type { Format } from "@/platforms/types";
import type { SequenceStep } from "@/mocks/types";
import { addDays } from "./region";

export const CAMPAIGN_TYPES = ["Sale", "New arrivals", "Holiday", "Giveaway", "Restock", "Something else"] as const;
export type CampaignType = (typeof CAMPAIGN_TYPES)[number];

export const SEQUENCE_STEPS: SequenceStep[] = ["Teaser", "Launch", "Showcase", "Reminder", "Last chance"];

/** The full sequence for a campaign of at least `full` days; shorter campaigns drop middle posts. */
const TEMPLATES: Record<CampaignType, SequenceStep[]> = {
  Sale: ["Teaser", "Launch", "Showcase", "Reminder", "Showcase", "Reminder", "Last chance"],
  "New arrivals": ["Teaser", "Launch", "Showcase", "Showcase", "Showcase", "Reminder"],
  Holiday: ["Teaser", "Showcase", "Showcase", "Reminder", "Last chance"],
  Giveaway: ["Launch", "Reminder", "Reminder", "Last chance"],
  Restock: ["Launch", "Showcase", "Reminder"],
  "Something else": ["Teaser", "Launch", "Showcase", "Reminder", "Last chance"],
};

export const TEMPLATE_SUMMARY: Record<CampaignType, string> = Object.fromEntries(
  CAMPAIGN_TYPES.map((t) => [t, [...new Set(TEMPLATES[t])].join(" → ")]),
) as Record<CampaignType, string>;

const FORMAT_FOR: Record<SequenceStep, Format[]> = {
  Teaser: ["story", "image"],
  Launch: ["reel", "carousel"],
  Showcase: ["carousel", "reel", "image"],
  Reminder: ["story", "image"],
  "Last chance": ["story", "image"],
};

const TITLE_FOR: Record<SequenceStep, (name: string, product: string) => string> = {
  Teaser: (n) => `Something new is coming: ${n}`,
  Launch: (n) => `${n} starts today`,
  Showcase: (_, p) => `Look of the day: ${p}`,
  Reminder: (n) => `Don’t miss ${n}`,
  "Last chance": (n) => `Last chance: ${n} ends soon`,
};

export const daysBetween = (start: string, end: string) => Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 864e5) + 1;

/** Weekday index 0 = Monday … 6 = Sunday, the order of the best-time grid. */
export const mondayIndex = (date: string) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;

/** The best hour of a day between 08:00 and 22:00 from a best-time grid ([Mon..Sun][0..23]); 20 when there is no data. */
export function bestHour(grid: number[][] | undefined, date: string): number {
  const row = grid?.[mondayIndex(date)];
  if (!row) return 20;
  let best = 20;
  for (let h = 8; h <= 22; h++) if ((row[h] ?? 0) > (row[best] ?? 0)) best = h;
  return best;
}

export type PlanInput = {
  type: CampaignType;
  name: string;
  start: string;
  end: string;
  /** Products in stock, in the owner's order. */
  products: { id: string; name: string }[];
};

export type ProposedPost = { step: SequenceStep; date: string; hour: number; productId: string | null; title: string; format: Format };

/** The posts a new campaign gets: the type's sequence, trimmed to one post a day, spread evenly over the dates at each day's best hour. */
export function proposeSequence(input: PlanInput, bestTime?: number[][]): ProposedPost[] {
  const days = Math.max(1, daysBetween(input.start, input.end));
  const steps = [...TEMPLATES[input.type]];
  while (steps.length > days && steps.length > 2) {
    // drop from the middle so the first and last steps stay
    steps.splice(Math.floor(steps.length / 2), 1);
  }
  const n = steps.length;
  let showcase = 0;
  return steps.map((step, i) => {
    const offset = n === 1 ? 0 : Math.round((i * (days - 1)) / (n - 1));
    const date = addDays(input.start, offset);
    const product = input.products.length ? input.products[(step === "Showcase" ? showcase++ : i) % input.products.length] : null;
    const formats = FORMAT_FOR[step];
    return {
      step,
      date,
      hour: bestHour(bestTime, date),
      productId: product?.id ?? null,
      title: TITLE_FOR[step](input.name, product?.name ?? input.name),
      format: formats[i % formats.length],
    };
  });
}

/** Matches a campaign's posts to its sequence slots, in order; posts beyond the sequence are extra slots. */
export function slotsFor<P extends { step: SequenceStep | null; scheduledAt: string }>(sequence: SequenceStep[], posts: P[]) {
  const slots: { step: SequenceStep; post: P | null }[] = sequence.map((step) => ({ step, post: null }));
  const extra: { step: SequenceStep; post: P }[] = [];
  for (const p of [...posts].sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))) {
    const s = slots.find((x) => !x.post && x.step === p.step) ?? (!p.step ? slots.find((x) => !x.post) : undefined);
    if (s) s.post = p;
    else extra.push({ step: p.step ?? "Showcase", post: p });
  }
  return [...slots, ...extra];
}
