import type { Metadata } from "next";
import { Suspense } from "react";
import { OAuthReturnPage } from "@/components/platform/oauth-return-page";

export const metadata: Metadata = { title: "Connecting…" };

export default function Page() {
  return (
    <Suspense>
      <OAuthReturnPage />
    </Suspense>
  );
}
