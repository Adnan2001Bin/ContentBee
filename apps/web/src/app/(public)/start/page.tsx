import type { Metadata } from "next";
import { Suspense } from "react";
import { StartPage } from "@/components/billing/start-page";

export const metadata: Metadata = { title: "Pick your plan" };

export default function Page() {
  return (
    <Suspense>
      <StartPage />
    </Suspense>
  );
}
