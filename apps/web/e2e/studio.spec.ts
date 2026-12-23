import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/* F8 (testing.md): caption limit comes from the manifest; platform preview switches; quality-gate warnings show. */

async function seriousAxe(page: Page) {
  await page.waitForTimeout(500);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  return results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

async function force(page: Page, state: "Empty" | "Error") {
  await page.getByRole("button", { name: "Open the scenario panel" }).click();
  await page.getByRole("radio", { name: state }).click();
  await page.keyboard.press("Escape");
}

const versions = (page: Page) => page.getByRole("tablist", { name: "Platform versions" });
async function showPreview(page: Page, isMobile: boolean) {
  if (isMobile) await page.getByRole("radio", { name: "Preview" }).click();
}

test.describe("post editor", () => {
  test("caption limit comes from each platform's manifest and the preview switches", async ({ page, isMobile }) => {
    await page.goto("/app/studio/c11");
    await expect(page.getByRole("textbox", { name: "Post name" })).toHaveValue("Linen dress, three colours");
    await expect(page.locator("#cap-count")).toContainText("/ 63,206");
    await showPreview(page, isMobile);
    await expect(page.getByRole("figure", { name: "Facebook feed preview" })).toBeVisible();

    await versions(page).getByRole("tab", { name: /Instagram/ }).click();
    if (isMobile) await page.getByRole("radio", { name: "Edit" }).click();
    await expect(page.locator("#cap-count")).toContainText("/ 2,200");
    await showPreview(page, isMobile);
    await expect(page.getByRole("figure", { name: "Instagram feed preview" })).toBeVisible();
    await page.getByRole("radio", { name: "Reel" }).click();
    await expect(page.getByRole("figure", { name: "Instagram reel preview" })).toBeVisible();
  });

  test("quality-gate warnings show, one-tap fixes clear them, then it can be sent", async ({ page }) => {
    await page.goto("/app/studio/c11");
    const gate = page.getByRole("region", { name: "Quality check" });
    await expect(gate.getByText("“best dress in town” is on your banned list")).toBeVisible();
    await expect(gate.getByText("The caption says $96")).toBeVisible();
    await expect(gate.getByText("Add 1 more for better reach")).toBeVisible();
    await expect(gate.getByText(/2 things to fix/)).toBeVisible();

    // blocked while checks fail
    await page.getByRole("button", { name: "Send for approval" }).first().click();
    await expect(page.getByText(/^Fix \d problems first/)).toBeVisible();

    await gate.getByRole("button", { name: "Use $98" }).click();
    await gate.getByRole("button", { name: "Remove it" }).click();
    await gate.getByRole("button", { name: "Add 1" }).click();
    await expect(page.getByRole("textbox", { name: "Caption" })).toHaveValue("Our Linen Summer Dress now in sand, sage and white. $98. The!");
    await expect(gate.getByText("Ready to send")).toBeVisible();
    // the Instagram version has its own checks
    await gate.getByRole("radio", { name: /Instagram/ }).click();
    await gate.getByRole("button", { name: "Use $98" }).click();
    await gate.getByRole("button", { name: "Remove it" }).click();
    await expect(gate.getByText(/to fix before it can be sent/)).toHaveCount(0);

    await page.getByRole("button", { name: "Send for approval" }).first().click();
    await expect(page.getByText("Sent for approval")).toBeVisible();
    await expect(page.getByText("In review").first()).toBeVisible();
  });

  test("AI rewrite with undo, hashtags, languages and saving", async ({ page, isMobile }) => {
    await page.goto("/app/studio/c08");
    const cap = page.getByRole("textbox", { name: "Caption" });
    const before = await cap.inputValue();
    await page.getByRole("group", { name: "Rewrite with AI" }).getByRole("button", { name: "Shorter" }).click();
    await expect(page.getByText(/AI rewrote it \(shorter\)/)).toBeVisible();
    await expect(cap).not.toHaveValue(before);
    // The save-state label is shown from the lg breakpoint only.
    if (!isMobile) await expect(page.getByText("Unsaved changes")).toBeVisible();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(cap).toHaveValue(before);
    // (A4 re-test) Undo with nothing else changed puts the editor back to saved: Write again works without a Save.
    await expect(page.getByText("Unsaved changes")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Write again|Write with AI/ })).toBeEnabled();

    await page.getByRole("textbox", { name: "Add a hashtag" }).fill("cotton tunic");
    await page.getByRole("textbox", { name: "Add a hashtag" }).press("Enter");
    await expect(page.getByRole("button", { name: "Remove #cotton" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Remove #tunic" })).toBeVisible();

    await page.getByRole("tablist", { name: "Caption language" }).getByRole("tab", { name: /Español/ }).click();
    await expect(cap).toHaveAttribute("lang", "es");
    await page.getByRole("button", { name: "Add language" }).click();
    await page.getByRole("button", { name: /Français/ }).click();
    await expect(cap).toHaveValue("");
    await page.getByRole("button", { name: "Translate from English" }).click();
    await expect(cap).toHaveValue(before);

    await page.getByRole("button", { name: "Save" }).first().click();
    await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
  });

  test("A3: the caption locks while a rewrite runs; Translate says what it did; an invented offer fails with a fix", async ({ page }) => {
    await page.goto("/app/studio/c08");
    const cap = page.getByRole("textbox", { name: "Caption" });
    await expect(cap).toBeVisible();
    await page.getByRole("group", { name: "Rewrite with AI" }).getByRole("button", { name: "Shorter" }).click();
    // While the AI rewrites, typing would be overwritten: the caption, Save and the gate's fixes wait.
    // (Checked in one look at the page: the mock's answer can come quickly.)
    await page.waitForFunction(() => {
      const ta = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Caption"]');
      const save = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Save");
      const locked = document.body.innerText.includes("Locked while the AI rewrites");
      return locked ? !!ta?.readOnly && !!save?.disabled : false;
    });
    await expect(page.getByText(/AI rewrote it \(shorter\)/)).toBeVisible();
    await expect(cap).not.toHaveAttribute("readonly", "");

    await page.getByRole("tablist", { name: "Caption language" }).getByRole("tab", { name: /Español/ }).click();
    await page.getByRole("button", { name: "Translate from English" }).click();
    await expect(page.getByText("AI translated it into Spanish.")).toBeVisible();

    await page.getByRole("tablist", { name: "Caption language" }).getByRole("tab", { name: /English/ }).click();
    await cap.fill("A light cotton tunic for warm days. 30% off this weekend only! Shop now.");
    const gate = page.getByRole("region", { name: "Quality check" });
    const offer = gate.getByRole("listitem").filter({ hasText: "Only offers you set" });
    await expect(offer).toContainText("isn't an offer");
    await offer.getByRole("button", { name: "Remove it" }).click();
    await expect(cap).toHaveValue("A light cotton tunic for warm days. Shop now.");
  });

  test("A3 fix: a giveaway post asks for its details; once saved, its words pass the offer rule", async ({ page }) => {
    await page.goto("/app/studio/c17");
    await expect(page.getByText("This is a giveaway post. Add the prize, how to enter and the last day below")).toBeVisible();
    const gate = page.getByRole("region", { name: "Quality check" });
    await expect(gate.getByRole("listitem").filter({ hasText: "Only offers you set" })).toContainText("no giveaway set");
    const panel = page.getByRole("region", { name: "Giveaway details" });
    await page.getByRole("button", { name: "Add giveaway details" }).click();
    await expect(panel.getByLabel("Prize")).toBeFocused();
    await panel.getByLabel("Prize").fill("one Tie-dye Scarf");
    await expect(panel.getByText("Say how people enter.")).toBeVisible();
    await panel.getByLabel("How to enter").fill("tag a friend in the comments");
    await panel.getByLabel("Last day to enter").fill("2026-04-20");
    await expect(gate.getByRole("listitem").filter({ hasText: "Only offers you set" })).not.toContainText("no giveaway set");
    await page.getByRole("button", { name: "Save", exact: true }).first().click();
    await expect(page.getByText("This is a giveaway post. Add the prize, how to enter and the last day below")).toBeHidden();
    // Saved with the post (the mock keeps it until reload): the gate counts it, Write it no longer waits for it.
    await expect(page.getByText("Unsaved changes")).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Giveaway details" }).getByLabel("Prize")).toHaveValue("one Tie-dye Scarf");
  });

  test("A3 re-test: a scheduled post says Scheduled, not Send for approval, until it is changed", async ({ page, isMobile }) => {
    await page.goto("/app/studio/c10");
    await expect(page.getByRole("textbox", { name: "Post name" })).toHaveValue("Fast, free shipping");
    await expect(page.getByText(/^Scheduled: it goes out/)).toBeVisible();
    const scheduled = page.getByRole("button", { name: "Scheduled", exact: true }).filter({ visible: true });
    await expect(scheduled).toBeDisabled();
    await expect(page.getByRole("button", { name: "Send for approval" }).filter({ visible: true })).toHaveCount(0);
    await page.getByRole("textbox", { name: "Post name" }).fill("Fast, free shipping today");
    await expect(page.getByRole("button", { name: "Send for approval" }).filter({ visible: true })).toBeEnabled();
    if (isMobile) {
      // A3 re-test: the demo's scenario button never covers the phone action bar's Save at 390 px.
      await page.setViewportSize({ width: 390, height: 844 });
      const beaker = await page.getByRole("button", { name: "Open the scenario panel" }).boundingBox();
      const save = await page.getByRole("button", { name: "Save" }).filter({ visible: true }).boundingBox();
      expect(beaker && save).toBeTruthy();
      const overlap = beaker!.x < save!.x + save!.width && save!.x < beaker!.x + beaker!.width && beaker!.y < save!.y + save!.height && save!.y < beaker!.y + beaker!.height;
      expect(overlap).toBe(false);
    }
  });

  test("adding a platform version and moving the time to the best hour", async ({ page }) => {
    await page.goto("/app/studio/c14");
    await versions(page).getByRole("tab", { name: /Instagram/ }).click();
    await expect(page.getByText("This post isn't on Instagram yet.")).toBeVisible();
    await page.getByRole("button", { name: "Add Instagram" }).click();
    await expect(versions(page).getByRole("tab", { name: /Instagram/ })).toContainText("(included)");
    const when = page.getByRole("region", { name: "When to post" });
    await when.getByRole("combobox", { name: "Time" }).selectOption("9");
    await when.getByRole("button", { name: /^Use / }).click();
    await expect(when.getByText(/is the best time on/)).toBeVisible();
  });

  test("a new post from a product opens in the editor", async ({ page }) => {
    await page.goto("/app/studio/new?date=2026-04-20");
    await expect(page.getByText(/It goes on Monday, April 20/)).toBeVisible();
    await page.getByRole("radio", { name: /Start from a product/ }).click();
    await page.getByRole("button", { name: "Write it with AI" }).click();
    await expect(page.getByText("Pick a product.")).toBeVisible();
    await page.getByRole("radio", { name: /Breezy Cotton Tunic/ }).click();
    await page.getByRole("button", { name: "Write it with AI" }).click();
    await expect(page).toHaveURL(/\/app\/studio\/c\d+$/, { timeout: 10_000 });
    await expect(page.getByRole("textbox", { name: "Post name" })).toHaveValue("Breezy Cotton Tunic");
    await expect(page.getByRole("textbox", { name: "Caption" })).toHaveValue(/\$54/);
    // (I1 fix round 1) the product's own photo is on the post: no ask, no "Image not made yet"
    const media = page.getByRole("region", { name: /Media$/ });
    await expect(media.getByText("Your photo", { exact: true })).toBeVisible();
    await expect(media.getByTestId("needs-photo")).toHaveCount(0);
    await expect(media.getByText("Image not made yet")).toHaveCount(0);
  });

  test("(I1) the image engine is off: no New image or Re-render; the post shows the owner's own photo", async ({ page }) => {
    await page.goto("/app/studio/c08");
    const media = page.getByRole("region", { name: /Media$/ });
    await expect(media.getByRole("img", { name: /\.jpg$/ })).toBeVisible();
    await expect(media.getByText("Your photos · 2")).toBeVisible();
    await expect(media.getByRole("button", { name: "New image" })).toHaveCount(0);
    await expect(media.getByRole("button", { name: "Re-render" })).toHaveCount(0);
    await expect(media.getByRole("button", { name: "Use the AI image" })).toHaveCount(0);
  });

  test("forced error state", async ({ page }) => {
    await page.goto("/app/studio/c08");
    await expect(page.getByRole("textbox", { name: "Caption" })).toBeVisible();
    await force(page, "Error");
    await expect(page.getByRole("alert").filter({ hasText: "We couldn't open this post" })).toBeVisible();
  });
});

// (V1, owner decision 2026-12-20) ContentBee doesn't make videos: the video studio is switched off (VIDEO_MAKER_ENABLED,
// off by default) and the owner uploads their own video instead. The video file is a tiny committed fixture (2.6 KB).
test.describe("the owner's own video", () => {
  test("the video studio is gone: its page is not found and the editor offers no reel making", async ({ page }) => {
    const res = await page.goto("/app/studio/c09/video");
    expect(res?.status()).toBe(404);
    await page.goto("/app/studio/c09");
    await expect(page.getByRole("textbox", { name: "Caption" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Make a reel|Edit the reel/ })).toHaveCount(0);
    await expect(page.getByText("This post uses a video from the video studio.")).toHaveCount(0);
  });

  test("upload a video: it plays in the editor, the post becomes a Reel and the platform checks show", async ({ page }) => {
    await page.goto("/app/studio/c14");
    await expect(page.getByRole("textbox", { name: "Caption" })).toBeVisible();
    await page.getByLabel("Photo or video to upload").setInputFiles(path.join(__dirname, "fixtures", "own-video.mp4"));
    await expect(page.getByText("Video added")).toBeVisible();
    await expect(page.getByTestId("post-video").first()).toBeVisible();
    await expect(page.getByText(/Your video · Reel/).first()).toBeVisible();
    // a 4-second tall clip: Reels need 3 seconds or more, so the length check passes on every platform
    const checks = page.getByRole("list", { name: /checks/i }).first();
    await expect(checks).toContainText(/Reels/);
    await expect(page.getByRole("button", { name: "Remove the video" })).toBeVisible();
  });
});

// (V1 fix round 1) the browser test's approval bypass: "Fast, free shipping" is scheduled on Facebook (Autopilot).
// Adding Instagram (Approval) must not keep it scheduled there; Send for approval shows its answer.
test.describe("a change to a scheduled post", () => {
  test("adding a platform on Approval: the editor says so, Save takes it off the schedule, Send for approval answers", async ({ page }) => {
    await page.goto("/app/studio/c10");
    await expect(page.getByRole("textbox", { name: "Caption" })).toBeVisible();
    await expect(page.getByText("Scheduled", { exact: true }).first()).toBeVisible();
    await versions(page).getByRole("tab", { name: /Instagram/ }).click();
    // item 2: no "a Instagram version"
    await expect(page.getByText("Add it and the AI keeps a version for Instagram with its own limits.")).toBeVisible();
    await page.getByRole("button", { name: "Add Instagram" }).click();
    await expect(page.getByText(/This change needs an approval \(Instagram is on Approval\)\. Saving takes the post off the schedule/)).toBeVisible();
    await page.getByRole("button", { name: "Save", exact: true }).filter({ visible: true }).first().click();
    await expect(page.getByText("Saved, off the schedule")).toBeVisible();
    await expect(page.getByText("Draft", { exact: true }).first()).toBeVisible();
    // the caption claims free shipping, which isn't an offer the owner set: the refusal is shown, never silence
    await page.getByRole("button", { name: /Send for approval/ }).filter({ visible: true }).first().click();
    await expect(page.getByText(/^Fix \d+ problems? first/)).toBeVisible();
    await expect(page.getByText("Draft", { exact: true }).first()).toBeVisible();
  });
});

test("studio pages pass axe", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [path, ready] of [
    ["/app/studio/c08", "Caption"],
    ["/app/studio/new", null],
  ] as const) {
    await page.goto(path);
    if (ready) await expect(page.getByRole("textbox", { name: ready })).toBeVisible();
    else await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
    expect(await seriousAxe(page), path).toEqual([]);
  }
});
