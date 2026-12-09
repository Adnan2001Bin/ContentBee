import type { Metadata } from "next";
import { RoutePlaceholder } from "@/components/layout/route-placeholder";

export const metadata: Metadata = { title: "All clients" };

export default function Page() {
  return <RoutePlaceholder preview="clients" title="All clients" />;
}
