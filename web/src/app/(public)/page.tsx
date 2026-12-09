import type { Metadata } from "next";
import { Hero, PlatformStrip } from "@/components/marketing/landing-hero";
import { WeeklyLoop } from "@/components/marketing/landing-loop";
import { ApproveSection, FaqSection, Features, FinalCta, PricingTeaser } from "@/components/marketing/landing-sections";
import { SiteShell } from "@/components/marketing/site-shell";

export const metadata: Metadata = {
  title: { absolute: "ContentBee · Your AI marketing team" },
  description: "Add your products. ContentBee makes the posts. You approve with one tap.",
};

export default function Landing() {
  return (
    <SiteShell active="home">
      <Hero />
      <PlatformStrip />
      <WeeklyLoop />
      <Features />
      <ApproveSection />
      <PricingTeaser />
      <FaqSection />
      <FinalCta />
    </SiteShell>
  );
}
