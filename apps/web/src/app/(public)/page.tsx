import {
  HydrationBoundary,
  QueryClient,
  dehydrate,
} from "@tanstack/react-query";
import type { Metadata } from "next";
import { automationKey, faqKey, plansKey, showcaseKey } from "@/components/marketing/keys";
import { modeForArea, readApiModeEnv } from "@/lib/api/real/mode";
import { mockApi } from "@/mocks/api";
import { Hero, PlatformStrip } from "@/components/marketing/landing-hero";
import { WeeklyLoop } from "@/components/marketing/landing-loop";
import {
  ApproveSection,
  FaqSection,
  Features,
  FinalCta,
  PricingTeaser,
} from "@/components/marketing/landing-sections";
import { SiteShell } from "@/components/marketing/site-shell";

export const metadata: Metadata = {
  title: { absolute: "ContentBee · Your AI marketing team" },
  description:
    "Add your products. ContentBee makes the posts. You approve with one tap.",
};

/* The landing page is static: the demo illustrations and the FAQ are public content, computed once at build time and
   sent in the HTML, so the page paints complete and hydrates in one pass (no client-side loading of the demo data). */
export default async function Landing() {
  const qc = new QueryClient();
  await Promise.all([
    qc.prefetchQuery({
      queryKey: showcaseKey,
      queryFn: () => mockApi.marketing.showcase(),
    }),
    qc.prefetchQuery({ queryKey: faqKey, queryFn: () => mockApi.faq.list() }),
    qc.prefetchQuery({ queryKey: automationKey, queryFn: () => mockApi.automation.get() }),
    // Plans on the real API are fetched by the browser (small HTTP call); the demo's are sent with the page.
    modeForArea("plans", readApiModeEnv()) === "mock" ? qc.prefetchQuery({ queryKey: plansKey, queryFn: () => mockApi.plans.list() }) : null,
  ]);
  return (
    <HydrationBoundary state={dehydrate(qc)}>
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
    </HydrationBoundary>
  );
}
