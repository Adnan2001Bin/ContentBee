import type { Metadata } from "next";
import { PublicPlaceholder } from "@/components/marketing/public-placeholder";

export const metadata: Metadata = { title: "Log in" };

export default function Page() {
  return <PublicPlaceholder title="Log in" lead="Log in with email or Google. The sign-in screens come in F4." />;
}
