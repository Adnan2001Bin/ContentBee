import type { Metadata } from "next";
import { Suspense } from "react";
import { ApprovalsPage } from "@/components/approve/approvals-page";

export const metadata: Metadata = { title: "Approvals" };

// (R3) Suspense: the page reads ?post=<id> ("Open in Approvals")
export default function Page() {
  return (
    <Suspense>
      <ApprovalsPage />
    </Suspense>
  );
}
