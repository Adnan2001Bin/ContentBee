# Markets and languages (market packs)

ContentBee is **international**. Decided 2026-12-07 (see `../DECISIONS.md`). It replaces the earlier "Bangladesh first" plan.

The core product has no country in it. Everything that changes from one market to another comes from three places, and the UI and business logic only read these, never a hard-coded country, currency or language:

1. **The workspace region**: one per workspace (an agency can have clients in different countries).
2. **The language registry**: which languages the AI can write captions in, and which ones the interface is translated into.
3. **Market packs**: plug-ins that add what one market needs, the same idea as platform plug-ins (`../platforms/plugin-contract.md`).

## 1. Workspace region
```ts
type WorkspaceRegion = {
  market: MarketId;          // "global" by default
  country: string;           // "United States"
  timezone: string;          // IANA, e.g. "America/Chicago": used for scheduling, best times, quiet hours
  currency: string;          // ISO 4217, e.g. "USD": used for product prices in captions and checks
  locale: string;            // BCP 47, e.g. "en-US": number and date formatting
  timeFormat: "24-hour" | "12-hour";
  weekStart: "monday" | "sunday" | "saturday";
};
type WorkspaceLanguages = { captions: LanguageCode[]; default: LanguageCode; perPlatform?: Record<PlatformId, LanguageCode> };
```
- Prices are always formatted with `Intl.NumberFormat(locale, { style: "currency", currency })`, never a hard-coded symbol.
- ContentBee's own plan prices use the **billing currency**, which is separate from the workspace currency.

## 2. Language registry
```ts
type Language = { code: LanguageCode; name: string; native: string; captions: boolean; ui: boolean; rtl?: boolean; pack?: MarketId };
```
- **Captions**: the AI writes and checks captions in any language with `captions: true`. First release: English, Spanish, French, German, Portuguese, Italian and Dutch. A post can have one caption per workspace caption language.
- **Interface**: English only in the first release. Other interface languages are added later, one at a time.
- A language that needs its own script, fonts or right-to-left layout comes with a market pack.

## 3. Market packs
```ts
type MarketPack = {
  id: MarketId;                 // "global" | "bd" | "in" | "gulf" | ...
  name: string;
  status: "enabled" | "beta" | "coming_soon" | "off";
  languages: LanguageCode[];    // adds caption (and maybe interface) languages
  fonts?: { display: string; text: string; scriptClass?: "script-tall" };  // appended to the font stacks
  rtl?: boolean;
  currencies: string[];         // suggested product currencies
  payments: PaymentMethodId[];  // local ways to pay for ContentBee (via a payment-provider plug-in)
  calendar: HolidayCalendarId;  // holidays and seasons the planner and research use
  researchSources: string[];    // e.g. a trends region, local marketplaces
  formats?: { numbers?: string; dates?: string; digits?: "latin" | "native" };
  rules?: string[];             // e.g. advertising or tax notes the quality gate checks
};
```
| Pack | id | Status | Adds |
|---|---|---|---|
| Global | `global` | **default, first release** | 7 caption languages, any product currency, international holiday calendar, card payments |
| Bangladesh | `bd` | later, when we have clients there | Bangla interface, Bangla fonts, BDT, local wallets, local holidays and research sources (Bangla **captions** are available everywhere since 2026-12-12) |
| India | `in` | later | Hindi captions, INR, UPI, festival calendar |
| Gulf (Arabic) | `gulf` | later | Arabic captions, right-to-left layout, AED/SAR, regional holidays |

Holiday calendars live in `packages/shared/src/markets/holidays.ts`: each calendar is a list of rules (a fixed date or the nth weekday of a month, with an optional list of countries). `holidaysBetween(region, from, to)` returns the dated holidays; the country comes from the region locale.

(A4 fix) Each region of a pack says which **seasons** it has (`regions[].seasons`: `north`, `south` or `none` near the equator; `markets.seasonsFor(country)`), so research can tell a summer trend in a northern December from one in Sydney. The words for the seasons and the phrases that credit a figure to someone else ("according to …") are per language in the registry (`LanguageFacts.seasons`, `LanguageFacts.attribution`); a language a pack adds brings its own.

Adding a pack means adding data and fonts, plus a payment-provider adapter if needed. No page or agent code changes, because they only read the region, the registry and the pack.

**Weekend and starting-guess times (A5 re-test).** A region may give its `weekend` (day numbers, Monday = 0; default Saturday and Sunday). Until a workspace has its own best-time data, planning uses a starting guess per business category (`shared/markets/best-times.ts`: weekday and weekend hours), turned onto the region's weekend, and every reason says it is a starting guess.

## What reads what
| Part | Reads |
|---|---|
| Planner, research agent | `region.timezone`, the pack's `calendar` and `researchSources` |
| Copywriter, quality gate | workspace caption languages, `region.currency`, pack `rules`, brand banned words |
| Scheduler, best time | `region.timezone`, `timeFormat`, `weekStart` |
| UI | the language registry, `locale` formatting, pack fonts, `rtl` |
| Billing | billing currency, the pack's `payments` |

## In the wireframes and mock data
- `MOCK.workspace.region`, `MOCK.languages`, `MOCK.markets` and `MOCK.billing` in `design/wireframes/assets/mock.js`.
- Helpers: `WF.money` and `WF.planMoney` (Intl currency), `WF.captionLangs()`.
- **Settings → Region & languages** shows the region, the caption and interface languages, and the market packs: Global active, the others "Coming soon".
- The demo business is in the United States (USD, Central Time, English + Spanish captions). That is only demo data.
