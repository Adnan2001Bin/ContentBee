import type { Metadata } from "next";
import { PublicPlaceholder } from "@/components/marketing/public-placeholder";

export const metadata: Metadata = { title: "Set up your business" };

export default function Page() {
  return <PublicPlaceholder title="Set up your business" lead="Five short steps to your first week of posts. Onboarding comes in F5." chunk="F5" />;
}
