/* Pure checks (no database). */
import { describe, expect, it } from "vitest";
import { oneOf } from "../schema/helpers";
import { products } from "../schema";
import { seedId } from "../seed/ids";

describe("seedId", () => {
  it("is a stable, valid uuid per namespace and key", () => {
    const a = seedId("demo", "post:c01");
    expect(a).toBe(seedId("demo", "post:c01"));
    expect(a).not.toBe(seedId("demo", "post:c02"));
    expect(a).not.toBe(seedId("minimal", "post:c01"));
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe("oneOf", () => {
  it("only accepts plain constant values", () => {
    expect(() => oneOf("x", products.name, ["ok", "24-hour"])).not.toThrow();
    expect(() => oneOf("x", products.name, ["a'); drop table x; --"])).toThrow(/bad value/);
  });
});
