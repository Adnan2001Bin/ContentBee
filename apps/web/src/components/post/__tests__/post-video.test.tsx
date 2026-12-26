/* A8 browser test: a post whose media is its video shows the video (cover as poster) everywhere it shows big, and its
   cover as the thumbnail; never the video file in an <img>. A post without a product gets a video of its own words in
   the demo too (never other products). */
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { registry } from "@contentbee/shared/platforms/registry";
import type { VideoOutput } from "@contentbee/shared/rules/video";
import { PhonePreview } from "@/components/studio/studio-parts";
import { studioArt } from "@/components/studio/post-editor";
import { mockApi as api } from "@/mocks/api";
import { resetDemo } from "@/mocks/scenario";
import { getDb } from "@/mocks/state";
import { PostVideo, postVideo } from "../post-video";

const video = { mediaId: "v1", src: "/v1/media/v1/file", coverSrc: "/v1/media/v1/file?v=thumb", width: 1080, height: 1920, label: "Your product photos, cut out." } as VideoOutput;
const post = { id: "p1", title: "Rose", productId: null, imageSeed: 0, image: null, media: [{ id: "v1", src: video.src!, name: "Rose (9:16)", thumb: video.coverSrc, kind: "video" as const }], video };

describe("a post's video", () => {
  it("is the post's video only when it is the post's media", () => {
    expect(postVideo(post)?.mediaId).toBe("v1");
    expect(postVideo({ ...post, media: [] })).toBeNull();
  });

  it("thumbnails show its cover, not the video file", () => {
    expect(studioArt(post, [], 0, "9:16", true)).toBe(video.coverSrc);
    expect(studioArt(post, [], 0, "4:5")).toBe(video.coverSrc);
  });

  it("plays as a video with its cover as the poster, muted and inline", () => {
    render(<PostVideo video={video} label="The post's reel" />);
    const el = screen.getByLabelText("The post's reel") as HTMLVideoElement;
    expect(el.tagName).toBe("VIDEO");
    expect(el.getAttribute("src")).toBe(video.src);
    expect(el.getAttribute("poster")).toBe(video.coverSrc);
    expect(el.muted).toBe(true);
    expect(el.hasAttribute("playsinline")).toBe(true);
  });

  it("the phone preview plays the video (reel and feed), never an <img> of it", () => {
    const m = registry.enabled().find((x) => x.formats.includes("reel"))!;
    const common = { m, image: video.coverSrc!, video, caption: "Hi", hashtags: [], account: "shop", logo: { initials: "S", color: "#333" }, time: "10:00", dark: false, lang: "en" };
    const { container, unmount } = render(<PhonePreview {...common} format="reel" ratio="9:16" />);
    expect(container.querySelector("video")?.getAttribute("poster")).toBe(video.coverSrc);
    expect(container.querySelector(`img[src="${video.src}"]`)).toBeNull();
    unmount();
    const feed = render(<PhonePreview {...common} format="feed" ratio="9:16" />);
    expect(feed.container.querySelector("video")).not.toBeNull();
  });
});

describe("(V1) the owner's own video", () => {
  const own = { id: "u1", src: "/v1/media/u1/file", thumb: "/v1/media/u1/file?v=thumb", name: "clip.mp4", kind: "video" as const, width: 1080, height: 1920, seconds: 14, bytes: 9_000_000, mime: "video/mp4" };
  it("plays the uploaded video with its cover, says it goes out as uploaded", () => {
    const v = postVideo({ media: [own] })!;
    expect(v).toMatchObject({ src: own.src, coverSrc: own.thumb, mediaId: "u1", own: true, failed: false, width: 1080, height: 1920 });
    expect(v.label).toBe("Your own video · 14 seconds · 9:16. TrendBerry posts it as you uploaded it.");
    expect(studioArt({ id: "p2", title: "Linen", productId: null, imageSeed: 0, image: null, media: [own] }, [], 0, "9:16")).toBe(own.thumb);
  });
  it("a photo post has no video", () => {
    expect(postVideo({ media: [{ id: "i1", src: "/a.jpg", name: "a.jpg" }] })).toBeNull();
  });
});

describe("the demo: a post without a product", () => {
  beforeEach(() => resetDemo());
  it("gets a video of its own words, never other products", async () => {
    const p = getDb().posts.find((x) => !x.productId && !x.campaignId && Object.values(x.captions).some((c) => c?.trim()))!;
    const v = await api.video.make(p.id, "Showcase");
    expect(v.scenes.length).toBeGreaterThan(0);
    expect(v.scenes.every((s) => s.productId === "")).toBe(true);
    expect(p.title).toContain(v.scenes[0].text.replace(/…$/, ""));
    expect(v.scenes.map((s) => s.text).join(" ")).not.toMatch(new RegExp(getDb().products.map((x) => x.name).join("|")));
  });
});
