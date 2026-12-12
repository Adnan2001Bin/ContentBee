/* Mock region service: the countries a business can pick in onboarding ("Where do you sell?").
   Picking one sets the currency, time zone, number format and week start. The real list comes from the region service. */
import type { WorkspaceRegion } from "../markets/types";

export const regionOptions: WorkspaceRegion[] = [
  { market: "global", country: "United States", timezone: "America/Chicago", currency: "USD", locale: "en-US", timeFormat: "24-hour", weekStart: "monday" },
  { market: "global", country: "United Kingdom", timezone: "Europe/London", currency: "GBP", locale: "en-GB", timeFormat: "24-hour", weekStart: "monday" },
  { market: "global", country: "Canada", timezone: "America/Toronto", currency: "CAD", locale: "en-CA", timeFormat: "12-hour", weekStart: "sunday" },
  { market: "global", country: "Australia", timezone: "Australia/Sydney", currency: "AUD", locale: "en-AU", timeFormat: "12-hour", weekStart: "monday" },
  { market: "global", country: "Germany", timezone: "Europe/Berlin", currency: "EUR", locale: "de-DE", timeFormat: "24-hour", weekStart: "monday" },
  { market: "global", country: "Spain", timezone: "Europe/Madrid", currency: "EUR", locale: "es-ES", timeFormat: "24-hour", weekStart: "monday" },
  { market: "global", country: "Mexico", timezone: "America/Mexico_City", currency: "MXN", locale: "es-MX", timeFormat: "12-hour", weekStart: "sunday" },
];
