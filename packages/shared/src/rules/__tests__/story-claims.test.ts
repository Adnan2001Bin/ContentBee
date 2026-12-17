/* (A8 browser-test fix) A video's words: no way to order the business doesn't have ("link in bio" with no website,
   "DM us" with no orders by message, "visit our store" with no shop), unless the owner's own calls to action say it;
   no purpose ("made for slow evening moments", "made to be noticed") or occasion ("the holiday season", "gift") the
   facts don't hold. Words come from the language registry (several languages tested). */
import { describe, expect, it } from "vitest";
import { channelsIn, orderChannels, storyProblemText, unbackedStoryClaim } from "../facts";

const none = { channels: new Set<never>(), ownCtas: [], facts: "Rose Eau de Parfum. A soft rose scent. perfume" };

describe("a video's words are backed", () => {
  it("the ways to order come from the business brain", () => {
    expect([...orderChannels({ website: "https://shop.example" })].sort()).toEqual(["link", "website"]);
    expect([...orderChannels({ ordersByInbox: true })]).toEqual(["message"]);
    expect([...orderChannels({ hours: "Mon–Fri 9–18" })]).toEqual(["store"]);
    expect([...orderChannels({ delivery: ["Store pickup"] })]).toEqual(["store"]);
    expect([...orderChannels({ delivery: ["Ships nationwide"] })]).toEqual([]);
  });

  it("invented calls to action are refused, in any language of the registry", () => {
    for (const line of ["Shop the link in bio", "Tap the link to order", "Order on our website", "DM us to order", "Visit our store today", "Enlace en la bio", "Lien en bio"]) {
      expect(unbackedStoryClaim(line, none), line).toMatchObject({ kind: "cta" });
    }
    // the business has the channel: fine
    expect(unbackedStoryClaim("Shop the link in bio", { ...none, channels: orderChannels({ website: "x.example" }) })).toBeNull();
    expect(unbackedStoryClaim("DM us to order", { ...none, channels: orderChannels({ ordersByInbox: true }) })).toBeNull();
    // the owner wrote it in their own calls to action: theirs to say
    expect(unbackedStoryClaim("Shop the link in bio", { ...none, ownCtas: ["Shop the link in bio"] })).toBeNull();
    expect(channelsIn("Order on our website or DM us").map((c) => c.channel).sort()).toEqual(["message", "website"]);
  });

  it("purposes, moments and occasions the facts don't hold are refused", () => {
    for (const line of ["Made for slow evening moments", "Made for the holiday season", "Made to be noticed", "Perfect for date night", "The perfect gift", "Hecho para el verano"]) {
      expect(unbackedStoryClaim(line, none), line).not.toBeNull();
    }
    expect(storyProblemText(unbackedStoryClaim("Made to be noticed", none)!)).toMatch(/Removed “made to”/i);
    // the product's own words back it
    expect(unbackedStoryClaim("Perfect for summer", { ...none, facts: "Linen shirt, perfect for summer" })).toBeNull();
    // plain words pass
    for (const line of ["A soft rose scent", "Rose Eau de Parfum", "Take a closer look", "New this week"]) expect(unbackedStoryClaim(line, none), line).toBeNull();
  });
});
