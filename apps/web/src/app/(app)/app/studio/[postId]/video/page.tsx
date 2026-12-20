import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { VideoStudio } from "@/components/studio/video-studio";
import { videoMakerOn } from "@/lib/video-maker";

export const metadata: Metadata = { title: "Video studio" };
// Read the server-side switch on every request (never baked in at build time).
export const dynamic = "force-dynamic";

/** (V1, owner decision 2026-12-20) ContentBee doesn't make videos: the video studio is switched off behind the
 *  server-side VIDEO_MAKER_ENABLED (default off) and answers 404. The code stays for later. */
export default async function Page({ params }: { params: Promise<{ postId: string }> }) {
  if (!videoMakerOn()) notFound();
  const { postId } = await params;
  return <VideoStudio postId={postId} />;
}
