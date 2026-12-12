import { describe, expect, it } from "vitest";
import { regionOptions } from "../../fixtures";
import { PASSWORD_MIN, passwordProblem } from "../password";
import { guessCaptionLanguage, guessRegion } from "../region-guess";

describe("password rules", () => {
  it("needs 10+ characters", () => {
    expect(PASSWORD_MIN).toBe(10);
    expect(passwordProblem("short")).toBe("Use 10 or more characters.");
    expect(passwordProblem("a long enough sentence")).toBeNull();
  });
  it("refuses common passwords, one repeated character, the email and the name", () => {
    expect(passwordProblem("Password123")).toMatch(/too easy/);
    expect(passwordProblem("aaaaaaaaaaaa")).toMatch(/too easy/);
    expect(passwordProblem("nadia.ross@shop.example", { email: "nadia.ross@shop.example" })).toMatch(/email/);
    expect(passwordProblem("nadiarosss", { email: "nadiarosss@shop.example" })).toMatch(/email/);
    expect(passwordProblem("Nadia Rossi", { name: "nadia rossi" })).toMatch(/name/);
  });
  it("caps the length", () => {
    expect(passwordProblem("x".repeat(129))).toMatch(/128/);
  });
});

describe("region guess", () => {
  it("matches the time zone first", () => {
    expect(guessRegion({ timezone: "Europe/London", locale: "en-US" }, regionOptions).country).toBe("United Kingdom");
  });
  it("then the locale, keeping a valid browser zone of the same country", () => {
    const r = guessRegion({ timezone: "America/Los_Angeles", locale: "en-US" }, regionOptions);
    expect(r.country).toBe("United States");
    expect(r.timezone).toBe("America/Los_Angeles");
  });
  it("then the country of the locale", () => {
    expect(guessRegion({ locale: "fr-CA" }, regionOptions).country).toBe("Canada");
  });
  it("falls back to the first option for nothing useful or a bad zone", () => {
    expect(guessRegion({ timezone: "Mars/Base" }, regionOptions)).toEqual(regionOptions[0]);
    expect(guessRegion({}, regionOptions)).toEqual(regionOptions[0]);
    expect(() => guessRegion({}, [])).toThrow();
  });
  it("picks a caption language the AI writes", () => {
    const de = regionOptions.find((r) => r.locale === "de-DE")!;
    expect(guessCaptionLanguage({ locale: "es-MX" }, de)).toBe("es");
    expect(guessCaptionLanguage({ locale: "ja-JP" }, de)).toBe("de");
    expect(guessCaptionLanguage({}, { ...de, locale: "ja-JP" })).toBe("en");
  });
});
