import type { Metadata } from "next";
import { RoutePlaceholder } from "@/components/layout/route-placeholder";

export const metadata: Metadata = { title: "Post editor" };

export default function Page() {
  return <RoutePlaceholder preview="studio" title="Post editor" />;
}
