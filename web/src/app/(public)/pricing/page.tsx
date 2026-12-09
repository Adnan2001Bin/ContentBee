import type { Metadata } from "next";
import { PublicPlaceholder } from "@/components/marketing/public-placeholder";

export const metadata: Metadata = { title: "Pricing" };

export default function Page() {
  return <PublicPlaceholder title="Pricing" lead="Simple plans that grow with you. The full pricing page comes in F4." />;
}
