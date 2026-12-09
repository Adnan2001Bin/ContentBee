import type { Metadata } from "next";
import { VideoStudio } from "@/components/studio/video-studio";

export const metadata: Metadata = { title: "Video studio" };

export default async function Page({ params }: { params: Promise<{ postId: string }> }) {
  const { postId } = await params;
  return <VideoStudio postId={postId} />;
}
