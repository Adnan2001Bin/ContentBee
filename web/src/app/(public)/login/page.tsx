import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthPage } from "@/components/marketing/auth-page";

export const metadata: Metadata = { title: "Log in" };

export default function Page() {
  return (
    <Suspense>
      <AuthPage initialMode="login" />
    </Suspense>
  );
}
