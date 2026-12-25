import type { Metadata } from "next";
import { AdminAiPage } from "@/components/admin/ai-page";

export const metadata: Metadata = { title: "AI usage and cost" };

export default function Page() {
  return <AdminAiPage />;
}
