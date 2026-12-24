/* BT1: the studio for a software business. A post starts from a plan or feature (its price with the period, its link),
   the quality check finds shop-only words and one tap removes the sentence, a trial the plan's link doesn't open gives
   way to the call to action it does, and code edits keep the link line. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Toaster } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { getDb, resetDb } from "@/mocks/state";
import { shopWording, softwareWorkspace, TEAM_LINK } from "@/test/software";
import { CTA_LABEL, SHOP_WORDS_LABEL } from "@contentbee/shared/rules/facts";
import type { ProductImage } from "@contentbee/shared/types";
import { MediaPicker } from "../media-picker";
import { NewPost } from "../new-post";
import { PostEditor } from "../post-editor";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ usePathname: () => "/app/studio", useRouter: () => ({ push: vi.fn(), replace, prefetch: vi.fn() }), useSearchParams: () => new URLSearchParams() }));

const show = (ui: React.ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      {ui}
      <Toaster />
    </QueryClientProvider>,
  );
/** Opens a post of a plan (the first platform takes clickable links) with this caption. */
async function edit(caption: string, productId = "p-team") {
  const { id } = await api.posts.create({ start: "product", productId });
  const p = getDb().posts.find((x) => x.id === id)!;
  p.captions = { en: caption };
  delete p.versions;
  show(<PostEditor postId={id} />);
  const box = (await screen.findByRole("textbox", { name: "Caption" })) as HTMLTextAreaElement;
  expect(box).toHaveValue(caption);
  return box;
}
const checks = () => within(screen.getAllByRole("list", { name: /Checks/ })[0]);
const check = (label: string) => checks().getByText(label).closest("li")!;

beforeEach(() => {
  softwareWorkspace();
  replace.mockClear();
  Element.prototype.scrollIntoView = vi.fn();
});

describe("a new post", () => {
  it("starts from a plan or feature, with its price and period", async () => {
    show(<NewPost />);
    const card = await screen.findByRole("radio", { name: /Start from a plan or feature/ });
    await waitFor(() => expect(card).toHaveTextContent("3 plans and features"));
    expect(card).toHaveTextContent("Its price and link fill in for you.");
    await userEvent.click(screen.getByRole("radio", { name: /Let the AI write it/ }));
    expect(screen.getByRole("textbox", { name: "What is the post about?" })).toHaveAttribute("placeholder", "e.g. the shared calendar now works on phones");
    await userEvent.click(card);
    const pick = within(screen.getByRole("radiogroup", { name: "Pick a plan or feature" }));
    expect(pick.getAllByRole("radio").map((r) => r.textContent)).toEqual(["Team plan$39 / month", "Free planFree", "Shared calendarFeatures"]);
    expect(shopWording(document.body)).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Write it with AI" }));
    expect(await screen.findByText("Pick a plan or feature.")).toBeInTheDocument();
    await userEvent.click(pick.getByRole("radio", { name: /Team plan/ }));
    await userEvent.click(screen.getByRole("button", { name: "Write it with AI" }));
    await waitFor(() => expect(replace).toHaveBeenCalled());
    // the simple captions of the demo end with the trial and the plan's own link; clickable or as a short address
    const post = getDb().posts.at(-1)!;
    const texts = Object.values(post.versions!).map((v) => v!.captions.en!);
    expect(texts.some((t) => t.endsWith(TEAM_LINK))).toBe(true);
    expect(texts.every((t) => t.includes("plainboard.example/trial") && /free trial/i.test(t))).toBe(true);
  });
});

describe("the post editor", () => {
  it("finds words only a shop uses, and one tap removes the sentence; the link stays", async () => {
    const box = await edit(`Plan the week in one place. Visit our shop today. $39 per month.\n\n${TEAM_LINK}`);
    const row = check(SHOP_WORDS_LABEL);
    expect(within(row).getByText("Failed")).toBeInTheDocument();
    await userEvent.click(within(row).getByRole("button", { name: "Remove it" }));
    expect(box).toHaveValue(`Plan the week in one place. $39 per month.\n\n${TEAM_LINK}`);
    expect(within(check(SHOP_WORDS_LABEL)).getByText("Passed")).toBeInTheDocument();
  });

  it("the plan's own trial is a fact; its price is read with its period and never asked for", async () => {
    await edit(`Start your free trial today and plan the week with your team.\n\n${TEAM_LINK}`);
    expect(checks().queryByRole("button", { name: "Add price" })).not.toBeInTheDocument();
    expect(checks().queryByText(/sizes?/i)).not.toBeInTheDocument();
    // what is left to do is the post's own photo or screenshot, never its words
    expect(checks().getAllByRole("listitem").filter((r) => within(r).queryByText("Failed")).map((r) => r.textContent).filter((t) => !/photo|picture/i.test(t!))).toEqual([]);
  });

  it("a trial to start over a plan whose link opens the sign-up page fails; one tap asks people to sign up", async () => {
    const link = "https://plainboard.example/signup";
    const box = await edit(`Tasks and reminders for one person. Start your free trial.\n\n${link}`, "p-free");
    const row = check(CTA_LABEL);
    expect(within(row).getByText("Failed")).toBeInTheDocument();
    expect(row).toHaveTextContent("this post's link opens the sign-up page, not a free trial. Use “Sign up to get started.”");
    await userEvent.click(within(row).getByRole("button", { name: "Change it" }));
    expect(box).toHaveValue(`Tasks and reminders for one person. Sign up to get started.\n\n${link}`);
    expect(within(check(CTA_LABEL)).getByText("Passed")).toBeInTheDocument();
  });

  it("over a plan whose link opens the trial the same words pass", async () => {
    await edit(`Plan the week with your team. Start your free trial.\n\n${TEAM_LINK}`);
    expect(within(check(CTA_LABEL)).getByText("Passed")).toBeInTheDocument();
  });

  it("“Add price” writes the price with its period in front of the link, never after it", async () => {
    const rewrite = vi.spyOn(api.posts, "rewrite");
    const box = await edit(`Plan the week with your team.\n\n${TEAM_LINK}`);
    await userEvent.click(within(screen.getByRole("group", { name: "Rewrite with AI" })).getByRole("button", { name: /Add price/ }));
    await waitFor(() => expect(box.value).toContain("$39 per month"));
    expect(rewrite).toHaveBeenCalledOnce();
    expect(box.value.endsWith(`\n\n${TEAM_LINK}`)).toBe(true);
  });

  it("nothing on the page speaks of a shop but the check for shop words", async () => {
    await edit("Plan the week with your team.");
    check(SHOP_WORDS_LABEL).remove();
    expect(shopWording(document.body)).toEqual([]);
  });

  it("a shop's editor has no such check, and still asks for the price", async () => {
    resetDb();
    const product = getDb().products[0];
    const { id } = await api.posts.create({ start: "product", productId: product.id });
    const p = getDb().posts.find((x) => x.id === id)!;
    p.captions = { en: "Visit our shop today." };
    delete p.versions;
    show(<PostEditor postId={id} />);
    await screen.findByRole("textbox", { name: "Caption" });
    expect(checks().queryByText(SHOP_WORDS_LABEL)).not.toBeInTheDocument();
    expect(checks().queryByText(CTA_LABEL)).not.toBeInTheDocument();
    expect(checks().getByRole("button", { name: "Add price" })).toBeInTheDocument();
  });
});

describe("the library", () => {
  const files: ProductImage[] = [
    { id: "f1", src: "https://files.example/screen.png", name: "screen.png" },
    { id: "f2", src: "https://files.example/tour.mp4", thumb: "https://files.example/tour.jpg", name: "tour.mp4", kind: "video" },
    { id: "f3", src: "https://files.example/clip.mp4", name: "clip.mp4", kind: "video" },
  ];
  const open = async (videos: boolean) => {
    getDb().products[0].images = structuredClone(files);
    show(<MediaPicker onPick={() => {}} videos={videos} />);
    fireEvent.click(screen.getByRole("button", { name: "Library" }));
    const grid = within(await screen.findByRole("radiogroup", { name: "Photos" }));
    return grid.getAllByRole("radio");
  };
  it("a plan's video shows by its cover, or without a picture, only where a post may take a video", async () => {
    const all = (await open(true)).filter((r) => files.some((f) => f.name === r.getAttribute("aria-label")));
    expect(all.map((r) => [r.getAttribute("aria-label"), r.querySelector("img")?.getAttribute("src") ?? null])).toEqual([
      ["screen.png", "https://files.example/screen.png"], ["tour.mp4", "https://files.example/tour.jpg"], ["clip.mp4", null],
    ]);
    expect(screen.getByText(/the pictures of your plans and features/)).toBeInTheDocument();
  });
  it("photos only: no video", async () => {
    const names = (await open(false)).map((r) => r.getAttribute("aria-label"));
    expect(names).toContain("screen.png");
    expect(names).not.toContain("tour.mp4");
  });
});
