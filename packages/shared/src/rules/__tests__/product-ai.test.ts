import { describe, expect, it } from "vitest";
import { colorName, describe as describeProduct, materialGuess, missingText, photoError, productColor, productStatus, productType, splitList } from "../product-ai";

describe("product rules", () => {
  it("needs attention until a name and a price are typed; never treats a missing price as ready", () => {
    const ai = { type: "Tunic", colorName: "Pink", material: null, fields: ["name"] };
    expect(productStatus({ name: "Tunic", price: null, source: "ai", ai })).toBe("attention");
    expect(missingText({ name: "", price: null })).toBe("Add a name and a price");
    expect(productStatus({ name: "Tunic", price: 54, source: "ai", ai })).toBe("ready");
    expect(productStatus({ name: "Tunic", price: 0, source: "manual" })).toBe("manual");
    expect(productStatus({ name: "Tunic", price: 54, analyzing: true })).toBe("analyzing");
  });

  it("names colours and only guesses materials it can justify, as uncertain", () => {
    expect(colorName("#E98BB0")).toBe("Pink");
    expect(colorName("#1C2E58")).toBe("Navy");
    expect(materialGuess("Breezy Cotton Tunic", [])).toBe("Possibly cotton");
    expect(materialGuess("Floral Maxi Dress", ["floral"])).toBeNull();
    expect(productType("Breezy Cotton Tunic")).toBe("Tunic");
    expect(describeProduct("Breezy Cotton Tunic", "Pink", "Possibly cotton")).toMatch(/^Pink tunic, possibly cotton\./);
  });

  it("finds the product colour behind a white backdrop", () => {
    expect(productColor(["#FFFFFF", "#E98BB0"])).toBe("#E98BB0");
    expect(productColor([])).toBeNull();
  });

  it("accepts only JPG, PNG and WebP up to 10 MB", () => {
    expect(photoError({ type: "image/jpeg", size: 1000 })).toBeNull();
    expect(photoError({ type: "image/gif", size: 1000 })).toMatch(/JPG, PNG or WebP/);
    expect(photoError({ type: "image/png", size: 11 * 1024 * 1024 })).toMatch(/10 MB/);
    expect(splitList("S, M ,L")).toEqual(["S", "M", "L"]);
  });
});
