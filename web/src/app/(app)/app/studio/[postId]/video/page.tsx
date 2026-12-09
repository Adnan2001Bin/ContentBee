import type { Metadata } from "next";
import { RoutePlaceholder } from "@/components/layout/route-placeholder";

export const metadata: Metadata = { title: "Video studio" };

export default function Page() {
  return <RoutePlaceholder preview="video" title="Video studio" />;
}
