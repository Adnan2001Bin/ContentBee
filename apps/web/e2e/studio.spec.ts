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
  });

  test("(A7.5 browser test) Re-render sits next to New image with its hint and re-renders the image", async ({ page }) => {
    await page.goto("/app/studio/c08");
    const media = page.getByRole("region", { name: /Media$/ });
    await expect(media.getByRole("button", { name: "New image" })).toBeVisible();
    await expect(media.getByText("Re-render uses your product's current name and price.")).toBeVisible();
    await media.getByRole("button", { name: "Re-render" }).click();
    await expect(page.getByText("Image re-rendered")).toBeVisible();
  });

  test("forced error state", async ({ page }) => {
    await page.goto("/app/studio/c08");
    await expect(page.getByRole("textbox", { name: "Caption" })).toBeVisible();
    await force(page, "Error");
    await expect(page.getByRole("alert").filter({ hasText: "We couldn't open this post" })).toBeVisible();
  });
});

test.describe("video studio", () => {
  test("play, edit a scene, change music and render", async ({ page }) => {
    await page.goto("/app/studio/c09/video");
    await expect(page.getByRole("heading", { level: 1, name: "3 ways to style a cotton scarf" })).toBeVisible();
    await page.getByRole("button", { name: "Play" }).click();
    await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
    await page.getByRole("button", { name: "Pause" }).click();
    await page.getByRole("textbox", { name: "Scene 2 text" }).fill("Office: one shoulder");
    await page.getByRole("textbox", { name: "Scene 2 text" }).press("Enter");
    await page.getByRole("combobox", { name: "Music" }).selectOption("Golden Hour");
    await expect(page.getByText("Saved · Re-render to apply")).toBeVisible();
    await expect(page.getByRole("list", { name: "Video checks" })).toContainText("Music is licensed: “Golden Hour”");
    await page.getByRole("button", { name: "Re-render" }).click();
    await expect(page.getByRole("status", { name: "Rendering" })).toBeVisible();
    await expect(page.getByText("Render finished")).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "Use video" }).click();
    await expect(page).toHaveURL(/\/app\/studio\/c09$/);
    await expect(page.getByText("This post uses a video from the video studio.")).toBeVisible();
  });

  test("a post without a video: pick a template and make one", async ({ page }) => {
    await page.goto("/app/studio/c14/video");
    await expect(page.getByText("No video for this post yet")).toBeVisible();
    await page.getByRole("radio", { name: /Tips/ }).click();
    await page.getByRole("button", { name: "Make my video" }).click();
    await expect(page.getByRole("textbox", { name: "Scene 2 text" })).toHaveValue(/^Tip 1/, { timeout: 10_000 });
  });

  test("a failed render offers retry or another track", async ({ page }) => {
    await page.goto("/app/studio/c09/video");
    await expect(page.getByRole("button", { name: "Re-render" })).toBeVisible();
    await page.getByRole("button", { name: "Open the scenario panel" }).click();
    await page.getByRole("button", { name: "Fail the next video render" }).click();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Re-render" }).click();
    const failed = page.getByRole("alert").filter({ hasText: "Pick another track" });
    await expect(failed).toBeVisible({ timeout: 10_000 });
    await failed.getByRole("button", { name: "Pick another track" }).click();
    await expect(page.getByRole("combobox", { name: "Music" })).toBeFocused();
  });
});

test("studio pages pass axe", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [path, ready] of [
    ["/app/studio/c08", "Caption"],
    ["/app/studio/new", null],
    ["/app/studio/c09/video", "Scene 1 text"],
  ] as const) {
    await page.goto(path);
    if (ready) await expect(page.getByRole("textbox", { name: ready })).toBeVisible();
    else await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
    expect(await seriousAxe(page), path).toEqual([]);
  }
});
