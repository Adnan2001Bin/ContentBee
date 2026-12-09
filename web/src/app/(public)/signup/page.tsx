import type { Metadata } from "next";
import { PublicPlaceholder } from "@/components/marketing/public-placeholder";

export const metadata: Metadata = { title: "Create your account" };

export default function Page() {
  return <PublicPlaceholder title="Create your account" lead="Start free. The sign-up screens come in F4." />;
}
