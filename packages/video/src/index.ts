/* @contentbee/video: server-only rendering for the video engine (packages/ai/src/videos.ts). */
export * from "./types";
export { FfmpegRenderer } from "./ffmpeg-renderer";
export { RemotionRenderer, remotionBundle, type RemotionOptions } from "./remotion-renderer";
export { FakeRenderer, TINY_MP4 } from "./fake-renderer";
export { ffmpegPath, ffmpegAvailable, runFfmpeg, probe, FfmpegError } from "./ffmpeg";
export { loadMusicLibrary, prepareMusic, applyEnvelope, trackSeconds, type Track } from "./music";
export { checkVideo, coverFrom, frameAt, frameJpeg, expectedProduct, compareFrame, frameLimits, type FrameProbe, type Raw } from "./check";
export { sceneOverlay, logoOverlay, coverImage, fitHeadline, capRatio } from "./overlay";
export { fitText, PRICE_SIZE, SUBTITLE_SIZE, HEADLINE_MAX, CARD_HEADLINE_MAX } from "./remotion/props";
