import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/ui/misc";
import { BRAND } from "@contentbee/shared/brand";
import { browserPlatformNames } from "@contentbee/shared/rules/browser-route";
import { browserTexts, fill } from "@contentbee/shared/rules/browser-texts";

/* (X1) The ContentBee browser extension's privacy policy (the Chrome Web Store listing links here). Public, no sign-in. */
const t = browserTexts();
const platforms = browserPlatformNames();
export const metadata: Metadata = { title: t.privacyTitle };

export default function Page() {
  return (
    <div className="flex min-h-dvh flex-col px-5 py-4 md:px-10 md:py-6">
      <header>
        <Link href="/" aria-label={`${BRAND.name} home`}><Logo /></Link>
      </header>
      <main id="main" className="flex flex-1 justify-center py-10">
        <article className="w-full max-w-[640px]">
          <h1 className="font-display text-[30px] leading-[34px] font-bold tracking-[-0.025em]">{t.privacyTitle}</h1>
          <div className="mt-5 flex flex-col gap-3 text-[15px] leading-relaxed">
            {t.privacy.map((p) => <p key={p}>{fill(p, { platforms })}</p>)}
          </div>
        </article>
      </main>
    </div>
  );
}
