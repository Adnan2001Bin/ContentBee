/* (A6 real-bot test) Code's search for the post a Telegram message names, among every post the member can see, and the
   model sentences that claim a post isn't there. */
import { describe, expect, it } from "vitest";
import { languages } from "../../markets/languages";
import { chatTexts, claimsNotFound, matchPosts, searchWords, type SearchPost } from "../telegram-chat";

const ignore = [...chatTexts("en").searchIgnore, ...(languages.facts("en")?.common ?? [])];
const post = (id: string, title: string, more: Partial<SearchPost> = {}): SearchPost => ({ id, title, weekdays: ["Monday", "Mon"], months: ["April", "Apr"], dayOfMonth: "6", ...more });

describe("searchWords", () => {
  it("keeps the words that can name a post, not commands, times or common words", () => {
    expect(searchWords("move the thank-you post to 9 pm", ignore)).toEqual(["thank"]);
    expect(searchWords("post it at 9 pm", ignore)).toEqual([]);
    expect(searchWords("Can you move Sunday's scarf post to tomorrow?", ignore)).toEqual(["sunday", "scarf"]);
  });
});

describe("matchPosts", () => {
  // 12 posts by time: the target is the last one, far beyond the 8 nearest.
  const posts = [
    ...Array.from({ length: 11 }, (_, i) => post(`p${i}`, `Linen Shirt styling tip ${i + 1}`, { product: "Linen Shirt", pillar: "Styling" })),
    post("thanks", "Thank you for a wonderful season", { pillar: "Community", weekdays: ["Sunday", "Sun"], months: ["December", "Dec"], dayOfMonth: "20" }),
  ];

  it("finds a post by a word of its title, however far away it is", () => {
    expect(matchPosts("move the thank-you post to 9 pm", posts, ignore).hits.map((x) => x.id)).toEqual(["thanks"]);
    expect(matchPosts("the thanks post at 9 pm", posts, ignore).hits.map((x) => x.id)).toEqual(["thanks"]);
  });

  it("finds a post by its day (the weekday, or the month with its day number), its pillar or its product", () => {
    expect(matchPosts("move Sunday's post to 8 pm", posts, ignore).hits[0].id).toBe("thanks");
    expect(matchPosts("move the Dec 20 post to 8 pm", posts, ignore).hits[0].id).toBe("thanks");
    expect(matchPosts("move the community post", posts, ignore).hits[0].id).toBe("thanks");
    // a time number alone never matches a day
    expect(matchPosts("move it to 20:00", posts, ignore).hits).toEqual([]);
    // the product's posts all match, nearest first
    expect(matchPosts("move the linen post", posts, ignore).hits.slice(0, 2).map((x) => x.id)).toEqual(["p0", "p1"]);
  });

  it("finds nothing when no post has the words (and says what it looked for)", () => {
    const r = matchPosts("move the giveaway post to 9 pm", posts, ignore);
    expect(r).toEqual({ words: ["giveaway"], hits: [] });
  });

  it("a title word counts more than a product word", () => {
    const two = [post("a", "New arrivals", { product: "Scarf" }), post("b", "Scarf week")];
    expect(matchPosts("the scarf post", two, ignore).hits.map((x) => x.id)).toEqual(["b", "a"]);
  });
});

describe("claimsNotFound", () => {
  it("catches a model saying a post isn't there", () => {
    expect(claimsNotFound("I can't find a thank-you post in your plan.", "en")).toBe(true);
    expect(claimsNotFound("That post isn’t in your plan.", "en")).toBe(true);
    expect(claimsNotFound("Which post do you mean?", "en")).toBe(false);
  });
});
