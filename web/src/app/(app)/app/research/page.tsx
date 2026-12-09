import type { Metadata } from "next";
import { ResearchPage } from "@/components/planning/research-page";

export const metadata: Metadata = { title: "Research" };

export default function Page() {
  return <ResearchPage />;
}
