import type { Metadata } from "next";
import { PricingPage } from "@/components/marketing/pricing-page";
import { SiteShell } from "@/components/marketing/site-shell";

export const metadata: Metadata = {
  title: "Pricing",
  description: "Simple monthly prices. Start with a free trial, cancel anytime.",
};

export default function Pricing() {
  return (
    <SiteShell active="pricing">
      <PricingPage />
    </SiteShell>
  );
}
