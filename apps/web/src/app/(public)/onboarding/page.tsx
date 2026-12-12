import type { Metadata } from "next";
import { OnboardingFlow } from "@/components/onboarding/onboarding-flow";
import "./onboarding.css";

export const metadata: Metadata = { title: "Set up your business" };

export default function Page() {
  return <OnboardingFlow />;
}
