/* (V1, owner decision 2026-12-20) ContentBee doesn't make videos: the video maker (A8/A8.5) is switched off behind the
   server-side VIDEO_MAKER_ENABLED (default off). Read on the server only (never a NEXT_PUBLIC_ variable). */
export const videoMakerOn = (env: Record<string, string | undefined> = process.env) => ["true", "on", "1"].includes((env.VIDEO_MAKER_ENABLED ?? "").trim().toLowerCase());
