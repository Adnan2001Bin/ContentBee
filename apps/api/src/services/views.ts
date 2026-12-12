/* Database rows → the shapes the web app already reads from the mock (Member, Workspace, ClientWorkspace).
   Times leave as workspace wall times (architecture.md §4). */
import type { membersRepo, workspacesRepo } from "@contentbee/db";
import { markets } from "@contentbee/shared/markets/registry";
import { hoursText } from "@contentbee/shared/rules/brand-kit";
import type { BrandColor } from "@contentbee/shared/rules/brand-colors";
import { instantToWallTime } from "@contentbee/shared/rules/format";
import { initialsOf } from "@contentbee/shared/rules/initials";
import { guessCaptionLanguage, guessRegion } from "@contentbee/shared/rules/region-guess";
import type { Member, OpeningHours, PlanId, ProductImage, Role, Workspace } from "@contentbee/shared/types";
import type { WorkspaceRegion } from "@contentbee/shared/markets/types";

type WorkspaceRow = workspacesRepo.WorkspaceRow;
type BrandKitRow = workspacesRepo.BrandKitRow;
type MemberView = membersRepo.MemberView;

/** Avatar colours for people who have no colour yet (picked by position, like the mock's team). */
export const AVATAR_COLORS = ["#C2477A", "#2F7FE0", "#0F9B8E", "#7C5CFA", "#E36B00", "#1F8A4C"];

/** The workspace's region; a workspace still in setup without one gets the same guess sign-up would make. */
export function regionOf(w: WorkspaceRow): WorkspaceRegion {
  if (w.timezone && w.currency && w.locale) {
    const fallback = guessRegion({ timezone: w.timezone, locale: w.locale }, markets.regions());
    return {
      market: (w.regionMarket ?? fallback.market) as WorkspaceRegion["market"],
      country: w.regionCountry ?? fallback.country,
      timezone: w.timezone,
      currency: w.currency,
      locale: w.locale,
      timeFormat: (w.timeFormat ?? fallback.timeFormat) as WorkspaceRegion["timeFormat"],
      weekStart: (w.weekStart ?? fallback.weekStart) as WorkspaceRegion["weekStart"],
    };
  }
  return guessRegion({}, markets.regions());
}

export const tzOf = (w: WorkspaceRow) => regionOf(w).timezone;

export function toMember(m: MemberView, tz: string, index = 0): Member {
  const name = m.userName?.trim() || m.name.trim() || nameFromEmail(m.email);
  return {
    id: m.id,
    name,
    initials: initialsOf(name, "?"),
    color: m.color || AVATAR_COLORS[index % AVATAR_COLORS.length],
    role: m.role as Role,
    email: m.email,
    telegramLinked: m.telegramLinked,
    lastActiveAt: m.lastActiveAt ? instantToWallTime(m.lastActiveAt, tz) : null,
    invited: m.status === "invited",
  };
}

export function nameFromEmail(email: string): string {
  return email
    .split("@")[0]
    .replace(/[._-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

/** `logos`: the brand kit's logo files (read by the caller). */
export function toWorkspace(w: WorkspaceRow, modes: Record<string, string>, kit: BrandKitRow | null, now: Date, logos: { logo?: ProductImage | null; logoDark?: ProductImage | null } = {}): Workspace {
  const region = regionOf(w);
  const openingHours = (w.openingHours ?? []) as OpeningHours[];
  const captions = w.captionLanguages.length ? w.captionLanguages : [guessCaptionLanguage({ locale: region.locale }, region)];
  const perPlatform = (w.languagePerPlatform ?? {}) as Record<string, string>;
  const paused = w.pausedForever ? ("forever" as const) : w.pausedUntil && w.pausedUntil > now ? instantToWallTime(w.pausedUntil, region.timezone) : null;
  return {
    id: w.id,
    name: w.name,
    category: w.category,
    initials: w.initials || initialsOf(w.name),
    color: w.color,
    city: w.city,
    plan: w.planId as PlanId,
    about: w.about,
    audience: w.audience,
    hours: hoursText(openingHours),
    openingHours,
    delivery: w.delivery,
    ordersByInbox: w.ordersByInbox,
    logoOnPosts: w.logoOnPosts as Workspace["logoOnPosts"],
    website: w.website,
    phone: w.phone,
    region,
    languages: { captions, default: w.defaultLanguage && captions.includes(w.defaultLanguage) ? w.defaultLanguage : captions[0], ...(Object.keys(perPlatform).length ? { perPlatform } : {}) },
    markets: (w.markets.length ? w.markets : [region.market]) as Workspace["markets"],
    features: (w.featureSwitches ?? {}) as Workspace["features"],
    modes: modes as Workspace["modes"],
    pausedUntil: paused,
    brand: {
      tone: kit?.tone ?? "",
      colors: ((kit?.colors ?? []) as BrandColor[]).map((c) => c.hex),
      banned: kit?.banned ?? [],
      hashtags: kit?.hashtags ?? [],
      ctas: kit?.ctas ?? [],
      ...(logos.logo ? { logo: logos.logo } : {}),
      ...(logos.logoDark ? { logoDark: logos.logoDark } : {}),
    },
  };
}
