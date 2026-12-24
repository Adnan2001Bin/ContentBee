import type { Metadata } from "next";
import { Suspense } from "react";
import { FakeCheckoutPage } from "@/components/billing/fake-checkout-page";

export const metadata: Metadata = { title: "Test checkout" };

export default function Page() {
  return (
    <Suspense>
      <FakeCheckoutPage />
    </Suspense>
  );
}
