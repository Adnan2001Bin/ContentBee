import {
  HydrationBoundary,
  QueryClient,
  dehydrate,
} from "@tanstack/react-query";
import type { Metadata } from "next";
import { automationKey, faqKey, plansKey, showcaseKey } from "@/components/marketing/keys";
import { systemSettingsAreReal, systemSettingsKey } from "@/lib/api/public";
import { modeForArea, readApiModeEnv } from "@/lib/api/real/mode";
import { mockApi } from "@/mocks/api";
import { BRAND, BRAND_LINE } from "@contentbee/shared/brand";
import { DEFAULT_PUBLIC_SETTINGS } from "@contentbee/shared/rules/system-settings";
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
  title: { absolute: `${BRAND.name} · ${BRAND_LINE}` },
  description: `Add your products. ${BRAND.name} makes the posts. You approve with one tap.`,
};

/* The landing page is static: the demo illustrations and the FAQ are public content, computed once at build time and
   sent in the HTML, so the page paints complete and hydrates in one pass (no client-side loading of the demo data). */
export default async function Landing() {
  const qc = new QueryClient();
  // (AD2) painted with the code's defaults; the browser reads the settings in force on the real API
  const captions = DEFAULT_PUBLIC_SETTINGS.captionLanguages;
  await Promise.all([
    qc.prefetchQuery({
      queryKey: showcaseKey,
      queryFn: () => mockApi.marketing.showcase(),
    }),
    qc.prefetchQuery({ queryKey: faqKey(captions), queryFn: () => mockApi.faq.list(captions) }),
    qc.prefetchQuery({ queryKey: automationKey, queryFn: () => mockApi.automation.get() }),
    // Plans on the real API are fetched by the browser (small HTTP call); the demo's are sent with the page.
    modeForArea("plans", readApiModeEnv()) === "mock" ? qc.prefetchQuery({ queryKey: plansKey, queryFn: () => mockApi.plans.list() }) : null,
    systemSettingsAreReal() ? null : qc.prefetchQuery({ queryKey: systemSettingsKey, queryFn: () => mockApi.system.settings() }),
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
