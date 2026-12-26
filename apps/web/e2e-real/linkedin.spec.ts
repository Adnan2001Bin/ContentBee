import { expect, test } from "@playwright/test";
import { onboarding } from "@contentbee/shared/fixtures";
import type { Job } from "@contentbee/shared/rules/browser-protocol";
import { FakeExtension } from "../../api/src/testing/fake-extension";
import { apiCall, startTrial, uniqueEmail } from "./helpers";

/* (LI1) A platform that works only through the person's own browser, on the real API with a fake extension over a real
   WebSocket to the e2e API (never the real site, never a paid model): a new software business reads its notice in
   onboarding, pairs a browser and picks its Company Page; its first week is planned for that platform alone; the AI
   writes a longer text in paragraphs; the post goes out from the browser and its link comes back; and an approved reply
   is typed there. The workspace is this test's own, so the demo's specs never meet the platform. */
const API = `http://127.0.0.1:${process.env.E2E_API_PORT ?? 4100}`;
const PAGE = { platform: "linkedin" as const, id: "700100200", name: "Plainboard", handle: "plainboard", type: "page", avatarUrl: null };
const ME = { platform: "linkedin" as const, id: "in:lena-park", name: "Lena Park", handle: "lena-park", type: "profile", avatarUrl: null };

test("a software business connects LinkedIn in onboarding, posts from its own browser and answers a comment", async ({ page }) => {
  test.setTimeout(300_000);
  const ext = new FakeExtension({ api: API, version: "1.0.25", name: "Chrome on the e2e desk", heartbeatMs: 2_000 });
  ext.handlers.listAccounts = (job) => {
    const { platforms } = job.body as Extract<Job["body"], { kind: "listAccounts" }>;
    return { data: { accounts: [PAGE, ME].filter((a) => platforms.includes(a.platform)), loggedIn: Object.fromEntries(platforms.map((p) => [p, true])) } };
  };
  ext.handlers.readComments = () => ({ data: { pages: 0, posts: [] } });
  ext.handlers.postReply = () => ({ data: { found: true } });
  const main = page.getByRole("main");
  const next = main.getByRole("button", { name: /^(Continue|Make my first plan)/ });
  const skip = main.getByRole("button", { name: "Skip for now" });
  try {
    await page.goto("/signup");
    await page.getByLabel("Your name").fill("Lena Park");
    await page.getByLabel("Email").fill(uniqueEmail("linkedin"));
    await page.getByLabel("Password", { exact: true }).fill("a long enough passphrase");
    await page.getByRole("checkbox", { name: /I agree to the Terms/ }).check();
    await page.getByRole("button", { name: "Create account" }).click();
    await startTrial(page);
    await page.getByLabel("What do you sell?").selectOption({ label: onboarding.starters.find((s) => s.productKind === "software")!.label });
    await page.getByLabel("Business name").fill("Plainboard");
    await next.click();
    await expect(page.getByRole("heading", { level: 1, name: "How your posts should sound" })).toBeVisible();
    await next.click();
    await skip.click();

    // the notice first: until it is accepted no browser is asked for, and "Not now" connects nothing
    await expect(page.getByRole("heading", { level: 1, name: "Connect where you post" })).toBeVisible();
    await main.getByRole("button", { name: "Connect LinkedIn" }).click();
    const notice = page.getByRole("dialog", { name: "Before you connect LinkedIn" });
    await expect(notice.getByText("LinkedIn's rules don't allow tools or browser extensions that automate activity, and this is one. LinkedIn can limit or close an account that uses one.")).toBeVisible();
    await notice.getByRole("button", { name: "Not now" }).click();
    expect((await apiCall(page, "GET", "/v1/browser")).body.notices).toEqual({});
    await main.getByRole("button", { name: "Connect LinkedIn" }).click();
    await notice.getByRole("checkbox").check();
    await notice.getByRole("button", { name: "Continue" }).click();

    const dialog = page.getByRole("dialog", { name: "Connect LinkedIn" });
    await dialog.getByRole("button", { name: "Show a pairing code" }).click();
    const code = (await dialog.getByTestId("connect-pair-code").textContent())!.trim();
    const paired = await ext.pair(code);
    expect(paired.status, JSON.stringify(paired.body)).toBe(200);
    expect(await ext.connect()).toBeTruthy();
    await dialog.getByRole("button", { name: "Find my accounts" }).click({ timeout: 20_000 });
    const list = dialog.getByRole("list", { name: "Where should TrendBerry post?" });
    await expect(list.getByRole("listitem")).toHaveText([/Plainboard.*Company Page/, /Lena Park.*Personal profile/], { timeout: 20_000 });
    await list.getByRole("button", { name: "Post here: Plainboard" }).click();
    await expect(page.getByRole("dialog").getByText("Plainboard is connected")).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
    // it was only asked about the platform whose notice was read
    expect(ext.jobs.flatMap((j) => (j.body.kind === "listAccounts" ? j.body.platforms : []))).toEqual(ext.jobs.filter((j) => j.body.kind === "listAccounts").map(() => "linkedin"));

    await next.click();
    await expect(page.getByRole("heading", { level: 1, name: "Approve posts from your phone" })).toBeVisible();
    await skip.click();
    await expect(page.getByRole("heading", { level: 1, name: "How much should TrendBerry do alone?" })).toBeVisible();
    await expect(main.getByRole("radiogroup", { name: "LinkedIn posting mode" }).getByRole("radio", { name: "Approval" })).toHaveAttribute("aria-checked", "true");
    await next.click();
    await expect(page.getByText("Your workspace is ready")).toBeVisible({ timeout: 40_000 });

    // the first week is for the one platform this business connected
    const week = (await apiCall(page, "GET", "/v1/posts")).body as { id: string; title: string; format: string; platforms: string[] }[];
    expect(week.length).toBeGreaterThan(2);
    for (const p of week) expect(p.platforms, p.title).toEqual(["linkedin"]);

    // the AI writes one: a longer text in paragraphs, with few hashtags
    const { id, title } = week.find((p) => p.format === "image") ?? week[0];
    expect((await apiCall(page, "POST", "/v1/test/prewrite", { postId: id })).status).toBe(200);
    await expect.poll(async () => (await apiCall(page, "GET", `/v1/posts/${id}`)).body.status, { timeout: 30_000 }).toBe("review");
    await page.goto(`/app/studio/${id}`);
    const tabs = page.getByRole("tablist", { name: "Platform versions" });
    await expect(tabs.getByRole("tab")).toHaveCount(1);
    const caption = await page.getByRole("textbox", { name: "Caption" }).inputValue();
    expect(caption.split(/\n\n/).length).toBeGreaterThanOrEqual(3);
    const { versions } = (await apiCall(page, "GET", `/v1/posts/${id}`)).body as { versions: { linkedin: { hashtags: string[] } } };
    expect(versions.linkedin.hashtags.length).toBeLessThanOrEqual(3);

    // approved as a text post, then sent from the browser: the exact words, once, and its link comes back
    await page.goto(`/app/approvals?post=${id}`);
    await page.getByRole("list", { name: "Posts" }).getByRole("button").filter({ hasText: title }).click();
    await page.getByRole("region", { name: "Post details" }).getByRole("button", { name: "Approve as text post" }).click();
    await expect(page.getByText("Approved as a text post · LinkedIn")).toBeVisible({ timeout: 20_000 });
    await page.goto("/app/queue");
    await page.getByRole("tabpanel").getByRole("listitem").filter({ hasText: title }).getByRole("button", { name: /Publish now/ }).first().click();
    await expect(page.getByText(`“${title}” is live on LinkedIn`)).toBeVisible({ timeout: 40_000 });
    await page.getByRole("tab", { name: /Published/ }).click();
    await expect(page.getByRole("tabpanel").getByRole("link", { name: /View on LinkedIn/ })).toHaveAttribute("href", "https://www.linkedin.com/feed/update/urn:li:share:1/");
    expect(ext.posts).toHaveLength(1);
    expect(ext.posts[0]).toMatchObject({ platform: "linkedin" });
    const sent = (await apiCall(page, "GET", `/v1/posts/${id}`)).body as { captions: Record<string, string> };
    expect(ext.posts[0].caption.startsWith(Object.values(sent.captions)[0])).toBe(true);

    // a comment on it: nothing is typed until a person approves the reply, and then exactly that
    expect((await apiCall(page, "PUT", "/v1/trends", { commentsOn: true })).status).toBe(200);
    expect((await apiCall(page, "POST", "/v1/test/comments", { postId: id })).body).toMatchObject({ ok: true, count: 3 });
    const replies = () => ext.jobs.flatMap((j) => (j.body.kind === "postReply" ? [j.body] : []));
    await page.goto("/app/approvals?tab=comments");
    const inbox = page.getByRole("region", { name: "Comments" });
    const praise = inbox.getByTestId("comment-card").filter({ hasText: "Maya Rose" });
    const reply = praise.getByRole("textbox", { name: "Reply to Maya Rose" });
    await expect(reply).toHaveValue(/Maya Rose/);
    const words = await reply.inputValue();
    expect(replies()).toEqual([]);
    await praise.getByRole("button", { name: "Approve", exact: true }).click();
    await expect.poll(() => replies().length, { timeout: 20_000 }).toBe(1);
    expect(replies()[0]).toMatchObject({ platform: "linkedin", mode: "post", account: { id: PAGE.id }, comment: { author: "Maya Rose" }, reply: words });
    await inbox.getByRole("radio", { name: "All" }).click();
    await expect(inbox.getByTestId("comment-card").filter({ hasText: "Maya Rose" })).toContainText("Replied", { timeout: 20_000 });
  } finally {
    ext.close();
  }
});
