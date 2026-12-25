/* (A5 re-test) Starting-guess posting times, used until a business has its own best-time data (B10 builds that grid
   from 5+ posts). Per business category (the onboarding business types): a few likely local hours on weekdays and on
   the weekend, the order turning from day to day so the posts don't all land at one hour. Hours are local wall time,
   so they hold in every time zone; which days are the weekend comes from the market pack's region (`weekend`), never
   from a country written in code. A plan that uses them says so ("a common good time for clothing shops; we'll learn
   yours"). Data, like the market packs: a pack or a category can be tuned without touching the planners.
   (LI1) A platform whose readers keep other hours whatever the business sells (its manifest's `startingHours`) uses its
   own; the working days still come from the market pack. */
import { registry } from "../platforms/registry";
import type { PlatformId } from "../platforms/types";
import { platformNames } from "../rules/registry-text";
import { markets } from "./registry";

export type StartingTimes = {
  /** How the reason names businesses of this kind ("clothing shops", "software businesses"). */
  shops: string;
  /** Likely local hours (08–22), best first. */
  weekday: number[];
  weekend: number[];
};

const TIMES: Record<string, StartingTimes> = {
  fashion: { shops: "clothing shops", weekday: [20, 12, 18], weekend: [11, 19, 15] },
  food: { shops: "food businesses", weekday: [11, 17, 19], weekend: [10, 12, 18] },
  beauty: { shops: "beauty businesses", weekday: [19, 12, 21], weekend: [10, 16, 20] },
  fitness: { shops: "fitness businesses", weekday: [8, 18, 20], weekend: [9, 11, 17] },
  electronics: { shops: "electronics shops", weekday: [20, 13, 18], weekend: [11, 15, 20] },
  software: { shops: "software businesses", weekday: [9, 12, 17], weekend: [10, 19, 16] },
  other: { shops: "small businesses", weekday: [19, 12, 9], weekend: [11, 17, 20] },
};

/** The starting times for a business category (any unknown category gets the general ones). */
export const startingTimes = (category: string): StartingTimes => TIMES[category] ?? TIMES.other;

/** The weekend days of a country as best-time grid indexes (0 = Monday … 6 = Sunday), from its market pack's region;
 *  Saturday and Sunday when the pack doesn't say. */
export function weekendFor(country: string): number[] {
  for (const p of markets.enabled()) {
    const r = p.regions.find((x) => x.country === country);
    if (r?.weekend?.length) return r.weekend;
  }
  return [5, 6];
}

/** A starting best-time grid ([Mon..Sun][0..23]) for a category in a country: the likely hours scored 3, 2, 1, their
 *  order turning each day. (LI1) `platform`: its own starting hours when its manifest has them. */
export function startingGrid(category: string, country: string, platform?: PlatformId): number[][] {
  const t = startingTimes(category);
  const own = platform ? registry.manifest(platform).startingHours : undefined;
  const weekday = own?.workdays ?? t.weekday;
  const off = own?.daysOff ?? t.weekend;
  const weekend = new Set(weekendFor(country));
  return Array.from({ length: 7 }, (_, d) => {
    const row = Array<number>(24).fill(0);
    const hours = weekend.has(d) ? off : weekday;
    const turn = d % hours.length;
    const order = [...hours.slice(turn), ...hours.slice(0, turn)];
    order.forEach((h, i) => (row[h] = hours.length - i));
    return row;
  });
}

/** Every platform's grid: its own when it has data, else the starting guess. `guessed`: the platforms on the guess. */
export function gridsWithStart(own: Partial<Record<string, number[][]>>, platforms: readonly PlatformId[], category: string, country: string): { grids: Partial<Record<PlatformId, number[][]>>; guessed: PlatformId[] } {
  const grids: Partial<Record<PlatformId, number[][]>> = {};
  const guessed: PlatformId[] = [];
  for (const p of platforms) {
    const g = own[p];
    if (g?.length && g.some((row) => row.some((v) => v > 0))) grids[p] = g;
    else {
      grids[p] = startingGrid(category, country, p);
      guessed.push(p);
    }
  }
  return { grids, guessed };
}

/** The sentence a planned post's reason gets when its time is the starting guess. (LI1) `platforms`: the ones the post
 *  plan is for; when each has its own starting hours, the guess is the platform's, not the business category's. */
export function startingTimeNote(category: string, platforms: readonly PlatformId[] = []): string {
  const own = platforms.length > 0 && platforms.every((p) => registry.manifest(p).startingHours);
  const whose = own ? `on ${platformNames(platforms)}` : `for ${startingTimes(category).shops}`;
  return `The time is a common good time ${whose}; we'll learn yours from your results.`;
}
