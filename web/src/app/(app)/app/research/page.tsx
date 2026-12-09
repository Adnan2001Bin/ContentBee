import type { Metadata } from "next";
import { RoutePlaceholder } from "@/components/layout/route-placeholder";

export const metadata: Metadata = { title: "Research" };

export default function Page() {
  return <RoutePlaceholder preview="research" />;
}
