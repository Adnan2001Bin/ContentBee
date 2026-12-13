import type { Metadata } from "next";
import { Suspense } from "react";
import { DataDeletionPage } from "@/components/marketing/data-deletion-page";

export const metadata: Metadata = { title: "Data deletion request" };

export default function Page() {
  return (
    <Suspense>
      <DataDeletionPage />
    </Suspense>
  );
}
