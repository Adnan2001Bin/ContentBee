import type { Metadata } from "next";
import { Suspense } from "react";
import { BillingPage } from "@/components/account/billing-page";

export const metadata: Metadata = { title: "Billing" };

export default function Page() {
  return (
    <Suspense>
      <BillingPage />
    </Suspense>
  );
}
