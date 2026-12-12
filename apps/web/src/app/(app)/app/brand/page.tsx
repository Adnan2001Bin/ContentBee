import type { Metadata } from "next";
import { BrandPage } from "@/components/brand/brand-page";

export const metadata: Metadata = { title: "Business brain" };

export default function Page() {
  return <BrandPage />;
}
