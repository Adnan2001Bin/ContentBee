import type { Metadata } from "next";
import { RoutePlaceholder } from "@/components/layout/route-placeholder";

export const metadata: Metadata = { title: "Business brain" };

export default function Page() {
  return <RoutePlaceholder preview="brand" title="Business brain" />;
}
