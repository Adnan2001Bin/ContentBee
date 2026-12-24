import type { Metadata } from "next";
import { Suspense } from "react";
import { GoogleDonePage } from "@/components/marketing/google-done-page";

export const metadata: Metadata = { title: "Signing you in" };

/** (G1) Google sends the person back here (through /v1/auth/callback/google): signed in, now open the right page. */
export default function Page() {
  return (
    <Suspense>
      <GoogleDonePage />
    </Suspense>
  );
}
