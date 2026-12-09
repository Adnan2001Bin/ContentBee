import type { Metadata } from "next";
import { RoutePlaceholder } from "@/components/layout/route-placeholder";

export const metadata: Metadata = { title: "Settings" };

export default function Page() {
  return <RoutePlaceholder preview="settings" />;
}
