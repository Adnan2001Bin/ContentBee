import type { Metadata } from "next";
import { RoutePlaceholder } from "@/components/layout/route-placeholder";

export const metadata: Metadata = { title: "Approvals" };

export default function Page() {
  return <RoutePlaceholder preview="approvals" />;
}
