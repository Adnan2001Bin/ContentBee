/* (AD2) The product-wide settings: code defaults, what a stored value may change, and what customers may know. */
import { describe, expect, it } from "vitest";
import { languages } from "../../markets/languages";
import { markets } from "../../markets/registry";
import { TRIAL } from "../billing";
import {
  AI_ALERTS, captionCodes, captionLanguagesOn, captionsRefused, DEFAULT_PUBLIC_SETTINGS, DEFAULT_SETTINGS, followSwitch, marketsOn, publicSettings, regionOffered, regionsOn, registryProblems, SERVER_FLAGS, settingsFrom, SWITCHES, switchOn,
} from "../system-settings";
import { trialEditOf } from "../plan-edit";
import { fillRegistryText } from "../registry-text";

const allCaptions = languages.captionLanguages().map((l) => l.code);

describe("settings from the stored rows", () => {
  it("nothing stored: the code defaults", () => {
    expect(settingsFrom([])).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS).toEqual({ switches: { browser_posting: true, weekly_research: true }, trial: TRIAL, aiAlerts: AI_ALERTS, captionsOff: [], marketsOff: [] });
  });

  it("stored values win; anything malformed falls back, key by key", () => {
    const s = settingsFrom([
      { key: "switches", value: { browser_posting: false, weekly_research: "yes", unknown: true } },
      { key: "ai_alerts", value: { workspaceDailyUsd: null, totalDailyUsd: -3 } },
      { key: "captions_off", value: ["bn", "xx", 7] },
      { key: "markets_off", value: ["global", "nowhere"] },
      { key: "something_else", value: 1 },
    ]);
    expect(s.switches).toEqual({ browser_posting: false, weekly_research: true });
    expect(s.aiAlerts).toEqual({ workspaceDailyUsd: null, totalDailyUsd: AI_ALERTS.totalDailyUsd });
    expect(s.captionsOff).toEqual(["bn"]);
    expect(s.marketsOff, "the default pack stays on").toEqual([]);
    for (const value of [null, "x", 5, []]) expect(settingsFrom([{ key: "switches", value }, { key: "trial", value }, { key: "ai_alerts", value }, { key: "captions_off", value }, { key: "markets_off", value }])).toEqual(DEFAULT_SETTINGS);
  });

  it("the trial: a valid value is used whole, a broken one is ignored whole", () => {
    const days10 = { ...trialEditOf(), days: 10 };
    expect(settingsFrom([{ key: "trial", value: days10 }]).trial).toEqual({ ...TRIAL, days: 10 });
    expect(settingsFrom([{ key: "trial", value: { ...days10, posts: 0 } }]).trial).toEqual(TRIAL);
    expect(settingsFrom([{ key: "trial", value: { days: 10 } }]).trial).toEqual(TRIAL);
  });
});

describe("switches", () => {
  it("can only turn off what the server allows", () => {
    expect(switchOn(DEFAULT_SETTINGS, "browser_posting")).toBe(true);
    expect(switchOn(DEFAULT_SETTINGS, "browser_posting", false)).toBe(false);
    expect(switchOn({ switches: { browser_posting: false, weekly_research: true } }, "browser_posting", true)).toBe(false);
  });
  it("a server config follows its switch, and never goes over what the server allows", () => {
    let now = DEFAULT_SETTINGS;
    const on = followSwitch({ enabled: true, dailyCap: 5 }, "browser_posting", () => now);
    const off = followSwitch({ enabled: false }, "browser_posting", () => now);
    expect([on.enabled, off.enabled, on.dailyCap]).toEqual([true, false, 5]);
    now = settingsFrom([{ key: "switches", value: { browser_posting: false } }]);
    expect(on.enabled).toBe(false);
    now = DEFAULT_SETTINGS;
    expect([on.enabled, off.enabled]).toEqual([true, false]);
  });
  it("each says what it does and which server setting bounds it; the server-only parts are listed apart", () => {
    for (const s of SWITCHES) expect(s.description.length, s.id).toBeGreaterThan(30);
    expect(SWITCHES.map((s) => s.env)).toEqual(["BROWSER_ROUTE_ENABLED", "AI_RESEARCH_AUTORUN"]);
    const switchEnv = new Set<string>(SWITCHES.map((s) => s.env));
    for (const f of SERVER_FLAGS) expect(switchEnv.has(f.env), f.id).toBe(false);
  });
});

describe("caption languages and market packs", () => {
  it("a language that is off can't be added, but nobody loses one they use", () => {
    const s = settingsFrom([{ key: "captions_off", value: ["bn", "it"] }]);
    expect(captionLanguagesOn(s).map((l) => l.code)).toEqual(allCaptions.filter((c) => c !== "bn" && c !== "it"));
    expect(captionsRefused(s, ["en", "bn"], ["en"])).toEqual(["bn"]);
    expect(captionsRefused(s, ["en", "bn"], ["en", "bn"])).toEqual([]);
    expect(captionCodes(s)).toEqual(allCaptions.filter((c) => c !== "bn" && c !== "it"));
    expect(captionCodes(s, ["bn"]), "a workspace that has it keeps it").toEqual(allCaptions.filter((c) => c !== "it"));
  });
  it("texts count the languages on offer", () => {
    expect(fillRegistryText("Captions in {captionLanguageCount} languages")).toBe(`Captions in ${allCaptions.length} languages`);
    expect(fillRegistryText("Captions in {captionLanguageCount} languages", ["en"])).toBe("Captions in 1 language");
    expect(fillRegistryText("{captionLanguages}", ["en", "fr"])).toBe("English and French");
  });
  it("at least one caption language stays on, whatever is stored", () => {
    expect(settingsFrom([{ key: "captions_off", value: allCaptions }]).captionsOff).toEqual([]);
    expect(registryProblems({ captionsOff: allCaptions }).captionsOff).toMatch(/at least one/);
    expect(registryProblems({ captionsOff: ["hi"] }).captionsOff, "comes with its market pack").toMatch(/Only languages the AI writes/);
    expect(registryProblems({ captionsOff: ["bn"] })).toEqual({});
  });
  it("the default pack stays on; packs that aren't ready can't be switched", () => {
    const def = markets.enabled().find((m) => m.default)!;
    expect(registryProblems({ marketsOff: [def.id] }).marketsOff).toMatch(/stays on/);
    expect(registryProblems({ marketsOff: ["bd"] }).marketsOff).toMatch(/ready/);
    expect(marketsOn(DEFAULT_SETTINGS)).toEqual(markets.enabled());
    expect(regionsOn(DEFAULT_SETTINGS)).toEqual(markets.regions());
    // a pack that is off takes its countries off the list for new workspaces
    expect(regionsOn({ marketsOff: [def.id] }).some((r) => r.market === def.id)).toBe(false);
    const country = def.regions[0].country;
    expect(regionOffered(DEFAULT_SETTINGS, country)).toMatchObject({ country, market: def.id });
    expect(regionOffered({ marketsOff: [def.id] }, country)).toBeNull();
    expect(regionOffered({ marketsOff: [def.id] }, country, def.id), "a workspace in the pack keeps its countries").toMatchObject({ country });
    expect(regionOffered(DEFAULT_SETTINGS, "Nowhere")).toBeNull();
  });
});

describe("what customers may know", () => {
  it("languages and packs that are on, the switches as they work now, the trial's offer; never the AI cap", () => {
    expect(DEFAULT_PUBLIC_SETTINGS).toMatchObject({ captionLanguages: allCaptions, markets: markets.enabled().map((m) => m.id), switches: { browser_posting: true, weekly_research: true }, trial: { days: TRIAL.days } });
    expect(publicSettings(DEFAULT_SETTINGS, { browser_posting: false }).switches).toEqual({ browser_posting: false, weekly_research: true });
    expect(JSON.stringify(publicSettings(DEFAULT_SETTINGS))).not.toMatch(/aiCap|alert|usd/i);
  });
});
