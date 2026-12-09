import type { Metadata } from "next";
import { NewPost } from "@/components/studio/new-post";
import { PostEditor } from "@/components/studio/post-editor";

export const metadata: Metadata = { title: "Post editor" };

export default async function Page({ params }: { params: Promise<{ postId: string }> }) {
  const { postId } = await params;
  return postId === "new" ? <NewPost /> : <PostEditor postId={postId} />;
}
