import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/ui/misc";
import { BRAND } from "@contentbee/shared/brand";

/* F3 placeholder for public pages (landing, pricing, login, sign-up, onboarding). Built for real in F4. */
export function PublicPlaceholder({ title, lead, chunk = "F4", children }: { title: string; lead: string; chunk?: string; children?: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex h-16 items-center justify-between border-b border-line px-6">
        <Link href="/" aria-label={`${BRAND.name} home`}>
          <Logo />
        </Link>
        <nav className="flex items-center gap-2">
          <Button asChild variant="quiet" size="sm">
            <Link href="/pricing">Pricing</Link>
          </Button>
          <Button asChild variant="quiet" size="sm">
            <Link href="/login">Log in</Link>
          </Button>
          <Button asChild size="sm">
            <Link href="/app">Open the demo</Link>
          </Button>
        </nav>
      </header>
      <main id="main" className="mx-auto flex w-full max-w-[760px] flex-1 flex-col items-start justify-center gap-5 px-6 py-16">
        <p className="type-eyebrow">Built in roadmap chunk {chunk}</p>
        <h1 className="type-display-l">{title}</h1>
        <p className="type-lead">{lead}</p>
        {children}
      </main>
    </div>
  );
}
