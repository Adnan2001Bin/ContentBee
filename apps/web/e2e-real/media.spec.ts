import { expect, test, type Locator, type Page } from "@playwright/test";
import { crc32, deflateSync } from "node:zlib";
import { EDITOR, logIn, postIds, uniqueEmail } from "./helpers";

/* B5 on the real API: files go from the browser straight to storage (RustFS here, R2 in production) with a presigned
   PUT, then the API checks them (type from the bytes, size, re-encode). Product photos, the onboarding batch upload
   and the studio media picker. */

/** A solid-colour PNG. */
function png(w: number, h: number, [r, g, b]: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w * 3 }, (_, i) => [r, g, b][i % 3]))]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** The image really loaded (through the /file redirect to a signed storage URL). */
async function expectLoaded(img: Locator) {
  await expect(img).toHaveAttribute("src", /^\/v1\/media\/[0-9a-f-]{36}\/file\?w=/);
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 15_000 }).toBe(true);
}

const main = (page: Page) => page.getByRole("main");

/* Both signed-in tests use the editor (uploads need edit rights): the owner already signs in close to the sign-in limit
   (10 per person per 10 minutes) across the other specs. */
test("product photos: upload to storage, reorder, keep after a reload; a fake photo is refused", async ({ page }) => {
  test.setTimeout(120_000);
  await logIn(page, EDITOR);
  await page.goto("/app/brand?tab=products");
  const card = page.getByRole("list", { name: "Products" }).getByRole("button", { name: /^Edit / }).first();
  const name = (await card.getAttribute("aria-label"))!.replace(/^Edit /, "");
  await card.click();
  const sheet = page.getByRole("dialog");
  const files = sheet.locator('input[aria-label="Product photo files"]');

  // a text file that claims to be a JPEG: the server reads the bytes and refuses it
  await files.setInputFiles({ name: "fake.jpg", mimeType: "image/jpeg", buffer: Buffer.from("<html>not a photo</html>".repeat(10)) });
  await expect(page.getByText(/fake\.jpg: This file isn't a JPG, PNG or WebP photo\./)).toBeVisible({ timeout: 15_000 });

  await files.setInputFiles([
    { name: "front.png", mimeType: "image/png", buffer: png(60, 80, [194, 71, 122]) },
    { name: "back.png", mimeType: "image/png", buffer: png(60, 80, [47, 127, 224]) },
  ]);
  const photos = sheet.getByRole("group", { name: "Photos" });
  // (I1) the demo product already has its sample photo: it stays the main one, the two uploads follow it
  await expect(photos.getByRole("button", { name: /^(Main photo|Make)/ })).toHaveCount(3, { timeout: 20_000 });
  await expectLoaded(photos.getByRole("img").first());
  // the second photo (the first upload) becomes the main one
  const second = photos.getByRole("button", { name: /^Make .* the main photo$/ }).first();
  const secondName = (await second.getAttribute("aria-label"))!.replace(/^Make (.*) the main photo$/, "$1");
  await second.click();
  await expect(photos.getByRole("button", { name: `Main photo: ${secondName}` })).toBeVisible();
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();

  await page.reload();
  const again = page.getByRole("list", { name: "Products" }).getByRole("button", { name: `Edit ${name}` });
  await expectLoaded(again.locator("img").first());
  await again.click();
  const kept = page.getByRole("dialog").getByRole("group", { name: "Photos" });
  await expect(kept.getByRole("button", { name: `Main photo: ${secondName}` })).toBeVisible();
  await expectLoaded(kept.getByRole("img").first());

  // leave the demo product as it was (only its sample photo; it is the main one again)
  await kept.getByRole("button", { name: "Remove photo 1" }).click();
  await kept.getByRole("button", { name: "Remove photo 2" }).click();
  await expect(kept.getByRole("button", { name: /^Main photo: .*\.jpg$/ })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("onboarding: the batch upload goes to storage, and the photos and logo stay after finishing", async ({ page }) => {
  test.setTimeout(180_000);
  const password = "a long enough passphrase";
  await page.goto("/signup");
  await page.getByLabel("Your name").fill("Ola Berg");
  await page.getByLabel("Email").fill(uniqueEmail("media"));
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("checkbox", { name: /I agree to the Terms/ }).check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/onboarding/, { timeout: 30_000 });
  await page.getByLabel("Business name").fill("Berg Knitwear");
  await main(page).getByRole("button", { name: /^Continue/ }).click();

  // step 2: the logo uploads as media (an SVG is turned into a PNG on the server)
  await expect(page.getByRole("heading", { level: 1, name: "Your look and your voice" })).toBeVisible();
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"><rect width="60" height="60" fill="#F25C05"/><rect x="60" width="60" height="60" fill="#1D3557"/></svg>';
  await page.locator('input[aria-label="Logo file"]').setInputFiles({ name: "berg.svg", mimeType: "image/svg+xml", buffer: Buffer.from(svg) });
  await expect(main(page).getByText("berg.svg")).toBeVisible({ timeout: 15_000 });
  await main(page).getByRole("button", { name: /^Continue/ }).click();

  // step 3: two photos of one product and a file that isn't a photo
  await expect(page.getByRole("heading", { level: 1, name: "Let's get to know your products" })).toBeVisible();
  await page.locator('input[aria-label="Product photos"]').setInputFiles([
    { name: "jumper-front.png", mimeType: "image/png", buffer: png(40, 60, [120, 90, 60]) },
    { name: "jumper-back.png", mimeType: "image/png", buffer: png(40, 60, [121, 91, 61]) },
    { name: "notes.gif", mimeType: "image/gif", buffer: Buffer.from("GIF89a") },
  ]);
  await expect(main(page).getByText("Use a JPG, PNG or WebP photo.")).toBeVisible();
  await expect(main(page).getByText("2 of 3 photos ready")).toBeVisible({ timeout: 20_000 });
  await main(page).getByRole("radio", { name: /One product/ }).click();
  await main(page).getByRole("button", { name: "Add 1 product" }).click();
  const card = main(page).getByRole("article");
  await expect(card.getByText("AI is identifying the product…")).toHaveCount(0, { timeout: 15_000 });
  const photoList = card.getByRole("list", { name: /^Photos of / });
  await expect(photoList.getByRole("listitem")).toHaveCount(3); // 2 photos + add
  await expectLoaded(photoList.locator("img").first());

  // the draft holds addresses, not the files: it saves under the 1 MB limit
  const session = await (await page.request.get("/v1/session")).json();
  const ws = session.workspace.id as string;
  await expect
    .poll(async () => (await (await page.request.get("/v1/onboarding", { headers: { "x-workspace": ws } })).json()).draft?.products?.[0]?.images?.length ?? 0, { timeout: 15_000 })
    .toBe(2);
  const draft = (await (await page.request.get("/v1/onboarding", { headers: { "x-workspace": ws } })).json()).draft;
  expect(draft.logo.mediaId).toMatch(/^[0-9a-f-]{36}$/);
  expect(JSON.stringify(draft)).not.toContain("data:image");

  // finish (the onboarding API is real): photos and the logo are saved with the workspace
  const finish = await page.request.post("/v1/onboarding/finish", { headers: { "x-workspace": ws, "x-cb-csrf": "1", "content-type": "application/json", origin: new URL(page.url()).origin }, data: { ...draft, products: draft.products.map((p: { name: string }) => ({ ...p, name: p.name || "Knit jumper", price: 40 })) } });
  expect(finish.ok(), await finish.text()).toBe(true);
  const products = await (await page.request.get("/v1/products", { headers: { "x-workspace": ws } })).json();
  expect(products.find((p: { images: unknown[] }) => p.images.length === 2)).toBeTruthy();
  const workspace = await (await page.request.get("/v1/workspace", { headers: { "x-workspace": ws } })).json();
  expect(workspace.brand.logo.id).toBe(draft.logo.mediaId);
});

test("studio media picker: upload a photo, then pick it from the library", async ({ page }) => {
  test.setTimeout(120_000);
  await logIn(page, EDITOR);
  // posts are real since B6; (I1) a one-photo post, so the upload replaces its photo (a carousel adds a slide)
  await page.goto(`/app/studio/${(await postIds(page))["Customer favourite: Floral Maxi"]}`);
  const media = page.getByRole("region", { name: /Media/ });
  await expect(media).toBeVisible({ timeout: 20_000 });
  await media.locator('input[aria-label="Photo or video to upload"]').setInputFiles({ name: "studio-shot.png", mimeType: "image/png", buffer: png(80, 100, [14, 124, 107]) });
  await expect(media.getByText("Your photo", { exact: true })).toBeVisible({ timeout: 20_000 });
  await expectLoaded(media.getByRole("img", { name: "studio-shot.png" }));

  // (I1) the photo off the post (it needs photos again), then the same photo from the library
  await media.getByRole("button", { name: "Remove the photo" }).click();
  await expect(media.getByText("Your photo", { exact: true })).toHaveCount(0);
  await media.getByRole("button", { name: "Library" }).click();
  const dialog = page.getByRole("dialog", { name: "Your photos" });
  await dialog.getByRole("radio", { name: "studio-shot.png" }).first().click();
  await dialog.getByRole("button", { name: "Use this photo" }).click();
  await expect(dialog).toBeHidden();
  await expectLoaded(media.getByRole("img", { name: "studio-shot.png" }));
});
