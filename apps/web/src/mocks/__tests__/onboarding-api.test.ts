import { beforeEach, describe, expect, it } from "vitest";
import { fillUpTo, newDraft, productsFrom, tileColor, type ObData } from "@/components/onboarding/context";
import { registry } from "@contentbee/shared/platforms/registry";
import { mockApi as api } from "../api";
import { regionOptions } from "@contentbee/shared/fixtures";
import { browserOnly } from "@contentbee/shared/rules/browser-route";
import { resetDemo, useScenario } from "../scenario";
import { getDb, nowWall } from "../state";
import type { OnboardingDraft } from "@contentbee/shared/types";

/* F5: onboarding mock API (business types, tone samples, photo reading, official-login connect, first plan, finish). */

async function draft(patch: Partial<OnboardingDraft> = {}): Promise<OnboardingDraft> {
  const data = (await api.onboarding.get()) as ObData;
  return { ...newDraft(data, await api.workspace.get()), ...patch };
}

beforeEach(() => resetDemo());

describe("onboarding API", () => {
  it("lists business types with example products; the demo type uses the real catalogue", async () => {
    const data = await api.onboarding.get();
    expect(data.steps).toHaveLength(7);
    expect(data.draft).toBeNull();
    const [first, ...rest] = data.starters;
    expect(first.fromCatalogue).toBe(true);
    expect(first.products.every((p) => getDb().products.some((c) => c.id === p.id))).toBe(true);
    expect(rest.length).toBeGreaterThan(0);
    expect(rest.every((s) => !s.fromCatalogue && s.products.length > 0 && s.colors.length > 0)).toBe(true);
  });

  it("writes tone samples about the business's own product, with its typed price in the chosen country's currency", async () => {
    const data = await api.onboarding.get();
    const other = data.starters.find((s) => !s.fromCatalogue)!;
    const de = regionOptions.find((r) => r.currency === "EUR")!;
    const tones = await api.onboarding.toneSamples(other.id, de.country, { name: "Linen Shirt", price: 45 });
    expect(tones.map((t) => t.key)).toEqual(data.tones.map((t) => t.key));
    expect(Object.values(tones[0].samples).join(" ")).toMatch(/€/);
    expect(tones.every((t) => t.samples.en.includes("Linen Shirt"))).toBe(true);
    expect(JSON.stringify(tones)).not.toContain("{price}");
    // No product yet: a placeholder and no price, never one of the example products.
    const none = await api.onboarding.toneSamples(other.id, de.country);
    expect(JSON.stringify(none)).not.toMatch(/€|\d/);
    for (const p of other.products) expect(JSON.stringify(none)).not.toContain(p.name);
  });

  it("never guesses prices when reading photos of a new business", async () => {
    const data = await api.onboarding.get();
    const other = data.starters.find((s) => !s.fromCatalogue)!;
    const read = await api.onboarding.analysePhotos(other.id);
    expect(read.length).toBe(other.products.length);
    expect(read.every((p) => p.price === null)).toBe(true);
    expect(productsFrom(other, false).every((p) => p.price === null && p.confirmed.length === 0)).toBe(true);
  });

  it("forced error: photo reading fails with a plain message", async () => {
    useScenario.setState({ forced: "error" });
    await expect(api.onboarding.analysePhotos("fashion")).rejects.toThrow(/couldn't read the photos/);
  });

  it("connects through the official login: one account per Page, or the linked professional account", async () => {
    for (const m of registry.enabled().filter((x) => !browserOnly(x))) {
      const { state } = await api.accounts.connect(m.id);
      const accounts = await api.accounts.completeConnect(m.id, state, "ok");
      expect(accounts.length).toBeGreaterThan(0);
      expect(accounts.every((a) => a.platform === m.id && a.token)).toBe(true);
      if (m.accountTypes[0] !== "page") expect(accounts.every((a) => a.note?.startsWith("Linked to"))).toBe(true);
    }
  });

  it("(LI1) a platform without an official login has none to open: it connects through the person's own browser", async () => {
    const before = getDb().accounts.length;
    const only = registry.enabled().filter(browserOnly);
    expect(only.length).toBeGreaterThan(0);
    for (const m of only) await expect(api.accounts.connect(m.id)).rejects.toThrow(`${m.name} connects through your own browser (Settings → Accounts).`);
    expect(getDb().accounts.length).toBe(before);
  });

  it("a refused permission connects nothing", async () => {
    const before = getDb().accounts.length;
    const { state } = await api.accounts.connect("instagram");
    await expect(api.accounts.completeConnect("instagram", state, "denied")).rejects.toMatchObject({ code: "permission_denied" });
    expect(getDb().accounts.length).toBe(before);
  });

  it("saves a draft to finish later", async () => {
    const d = await draft({ step: 3, name: "Corner Bakery" });
    await api.onboarding.saveDraft(d);
    const back = await api.onboarding.get();
    expect(back.draft).toMatchObject({ step: 3, name: "Corner Bakery" });
  });

  it("makes a first plan for the next 7 days on the connected platforms, in formats they support", async () => {
    const data = await api.onboarding.get();
    const other = data.starters.find((s) => !s.fromCatalogue)!;
    const pid = registry.enabled()[1].id;
    const d = await draft({ starterId: other.id, products: productsFrom(other, true), accounts: { [pid]: { name: "x", handle: "@x", accountType: "t", followers: 1 } } });
    const plan = await api.onboarding.firstPlan(d);
    // Slots already past today are left out: the count shown is what finishing creates.
    expect(plan.length).toBeGreaterThanOrEqual(6);
    expect(new Set(plan.map((p) => p.scheduledAt.slice(0, 10))).size).toBeGreaterThanOrEqual(6);
    expect(plan.every((p) => p.scheduledAt >= nowWall())).toBe(true);
    expect(plan.every((p) => p.platforms.length === 1 && p.platforms[0] === pid)).toBe(true);
    expect(plan.every((p) => registry.manifest(pid).formats.includes(p.format))).toBe(true);
  });

  it("the demo business keeps its real planned week", async () => {
    const d = await draft({ products: productsFrom((await api.onboarding.get()).starters[0], true) });
    const plan = await api.onboarding.firstPlan(d);
    const week = getDb().posts.filter((p) => p.scheduledAt >= nowWall().slice(0, 10));
    expect(plan.length).toBeGreaterThan(0);
    expect(plan.every((p) => week.some((w) => w.id === p.id))).toBe(true);
  });

  it("finishing writes the answers into the workspace", async () => {
    const data = await api.onboarding.get();
    const other = data.starters.find((s) => !s.fromCatalogue)!;
    const region = regionOptions.find((r) => r.country !== getDb().workspace.region.country)!;
    const products = productsFrom(other, true);
    const d = await draft({
      starterId: other.id, name: "Corner Bakery", city: "Somewhere", country: region.country, palette: [{ hex: "#112233", role: "secondary" }, { hex: "#445566", role: "primary" }], logoAuto: false, tone: "Playful",
      products, telegram: true, modes: { facebook: "autopilot" }, captions: ["es"],
    });
    await api.onboarding.saveDraft(d);
    expect(await api.onboarding.finish(d)).toEqual({ next: "/app" });
    const ws = await api.workspace.get();
    expect(ws).toMatchObject({ name: "Corner Bakery", initials: "CB", city: "Somewhere", color: "#445566" });
    expect(ws.region.currency).toBe(region.currency);
    expect(ws.brand.colors[0]).toBe("#445566");
    expect(ws.brand.tone).toBe("Playful");
    expect(ws.languages.default).toBe("es");
    expect(ws.modes.facebook).toBe("autopilot");
    expect(ws.logoOnPosts).toBe("never");
    expect(getDb().members.find((m) => m.role === "owner")!.telegramLinked).toBe(true);
    expect(getDb().products.some((p) => p.name === products[0].name)).toBe(true);
    expect((await api.onboarding.get()).draft).toBeNull();
  });

  it("setup asks for no logo or colours: finishing leaves the ones a workspace has alone", async () => {
    const data = (await api.onboarding.get()) as ObData;
    for (const logoOnPosts of ["never", "corner", "big"] as const) {
      const ws = getDb().workspace;
      Object.assign(ws, { logoOnPosts, color: "#0F9B8E", brand: { ...ws.brand, colors: ["#0F9B8E", "#FFFFFF"] } });
      const d = fillUpTo(newDraft(data, ws), 7, data.starters[0], ws);
      expect(tileColor(d, data.starters[0], ws)).toBe("#0F9B8E"); // the preview shows what finishing keeps
      await api.onboarding.finish(d);
      expect(await api.workspace.get()).toMatchObject({ logoOnPosts, color: "#0F9B8E", brand: { colors: ["#0F9B8E", "#FFFFFF"], tone: "Friendly" } });
    }
  });

  it("a workspace without colours gets its business type's when setup finishes", async () => {
    const data = (await api.onboarding.get()) as ObData;
    const k = data.starters[1];
    const ws = getDb().workspace;
    Object.assign(ws, { color: "", brand: { ...ws.brand, colors: [], tone: "" } }); // as a new sign-up
    const d = fillUpTo({ ...newDraft(data, ws), starterId: k.id }, 7, k, ws);
    expect(d.tone).toBe("Friendly");
    await api.onboarding.finish(d);
    const after = await api.workspace.get();
    expect(after.brand.colors.length).toBeGreaterThan(0);
    expect(after.color).toBe(after.brand.colors[0]);
    expect(tileColor(d, k, ws)).toBe(after.color);
  });

  it("lists the workspace region first among the countries", async () => {
    const list = await api.regions.list();
    expect(list[0].country).toBe(getDb().workspace.region.country);
    expect(new Set(list.map((r) => r.country)).size).toBe(list.length);
  });
});
