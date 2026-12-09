import type { Metadata } from "next";
import { RoutePlaceholder } from "@/components/layout/route-placeholder";

export const metadata: Metadata = { title: "Campaign" };

export default function Page() {
  return <RoutePlaceholder preview="campaign" title="Campaign" />;
}
