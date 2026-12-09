import type { Metadata } from "next";
import { RoutePlaceholder } from "@/components/layout/route-placeholder";

export const metadata: Metadata = { title: "Accounts" };

export default function Page() {
  return <RoutePlaceholder preview="accounts" />;
}
