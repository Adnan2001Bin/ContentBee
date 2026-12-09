import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthPage } from "@/components/marketing/auth-page";

export const metadata: Metadata = { title: "Sign up" };

export default function Page() {
  return (
    <Suspense>
      <AuthPage initialMode="signup" />
    </Suspense>
  );
}
