"use client";
/* Marketing shell for the public pages (landing, pricing): sticky nav, language menu, theme toggle, mobile menu, footer.
   Platform names and icons come from the registry; interface languages from the language registry. */
import { ArrowUpRight, Check, Globe, Menu, Moon, Sun } from "lucide-react";
import Link from "next/link";
import { useTheme } from "next-themes";
import { useEffect, useState, type ReactNode } from "react";
import { cn } from "cn";
import { PlatformGlyph } from "@/components/platform/platform-icon";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/ui/misc";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { BRAND, BRAND_LINE } from "@contentbee/shared/brand";
import { languages } from "@contentbee/shared/markets/languages";
import { registry } from "@contentbee/shared/platforms/registry";

export const SIGNUP_HREF = "/signup";
export const LOGIN_HREF = "/login";

const LINKS: { href: string; label: string; key?: string }[] = [
  { href: "/#how", label: "How it works" },
  { href: "/#features", label: "Features" },
  { href: "/pricing", label: "Pricing", key: "pricing" },
  { href: "/#faq", label: "FAQ" },
];

export function SiteShell({ active, children }: { active?: "home" | "pricing"; children: ReactNode }) {
  return (
    <div className="overflow-x-clip">
      <SiteNav active={active} />
      <main id="main">{children}</main>
      <SiteFooter />
    </div>
  );
}

export function SiteNav({ active }: { active?: string }) {
  const [scrolled, setScrolled] = useState(false);
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  return (
    <header
      className={cn(
        "sticky top-0 z-50 border-b bg-[color-mix(in_srgb,var(--paper)_80%,transparent)] backdrop-blur-[16px] backdrop-saturate-[1.3] transition-colors duration-(--d-base)",
        scrolled ? "border-line" : "border-transparent"
      )}
    >
      <div className="mx-auto flex h-[60px] max-w-[1320px] items-center gap-7 px-5 md:h-[68px] md:px-6">
        <Link href="/" aria-label={`${BRAND.name} home`}>
          <Logo />
        </Link>
        <nav aria-label="Site" className="hidden gap-0.5 xl:flex">
          {LINKS.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              aria-current={l.key && l.key === active ? "page" : undefined}
              className="rounded-[10px] px-3 py-2 text-sm font-medium text-ink-2 transition-colors hover:bg-sunken hover:text-ink aria-[current=page]:bg-sunken aria-[current=page]:text-ink"
            >
              {l.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <LanguageMenu className="max-xl:hidden" />
          <ThemeToggle />
          <Button asChild variant="quiet" size="sm" className="max-md:hidden">
            <Link href={LOGIN_HREF}>Log in</Link>
          </Button>
          <Button asChild size="sm">
            <Link href={SIGNUP_HREF}>Start free trial</Link>
          </Button>
          <Button variant="ghost" size="icon-sm" className="xl:hidden" aria-label="Menu" onClick={() => setMenu(true)}>
            <Menu />
          </Button>
        </div>
      </div>
      <Sheet open={menu} onOpenChange={setMenu}>
        <SheetContent side="right" className="w-[320px] gap-0">
          <SheetHeader>
            <SheetTitle>
              <Logo />
            </SheetTitle>
            <SheetDescription className="sr-only">Site menu</SheetDescription>
          </SheetHeader>
          <nav aria-label="Site menu" className="flex flex-col px-4">
            {LINKS.map((l) => (
              <Link key={l.href} href={l.href} onClick={() => setMenu(false)} className="flex items-center justify-between border-b border-line px-1 py-3.5 font-display text-lg font-semibold">
                {l.label}
                <ArrowUpRight className="size-4" aria-hidden />
              </Link>
            ))}
          </nav>
          <div className="mt-6 flex items-center justify-between px-4 text-sm">
            <span className="text-muted-foreground">Language</span>
            <span className="flex items-center gap-1">
              <Globe className="size-4" aria-hidden />
              {languages.uiLanguages().map((l) => l.native).join(", ")} <span className="text-muted-foreground">· more coming</span>
            </span>
          </div>
          <div className="mt-auto flex gap-2 border-t border-line p-4">
            <Button asChild variant="ghost" className="flex-1">
              <Link href={LOGIN_HREF}>Log in</Link>
            </Button>
            <Button asChild className="flex-1">
              <Link href={SIGNUP_HREF}>Start free trial</Link>
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </header>
  );
}

/** Interface language menu. English only for now; more come from the language registry. */
export function LanguageMenu({ className, side = "bottom" }: { className?: string; side?: "top" | "bottom" }) {
  const ui = languages.uiLanguages();
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="quiet" size="sm" className={className} aria-label="Language">
          <Globe aria-hidden />
          {ui[0].code.toUpperCase()}
        </Button>
      </PopoverTrigger>
      <PopoverContent side={side} align="end" className="w-[220px] gap-0.5">
        {ui.map((l) => (
          <div key={l.code} className="flex items-center gap-2.5 rounded-sm px-2.5 py-2 text-sm">
            <span className="flex-1">{l.native}</span>
            <Check className="size-4" aria-hidden />
          </div>
        ))}
        <p className="px-2.5 pb-1.5 type-micro text-muted-foreground">More languages coming</p>
      </PopoverContent>
    </Popover>
  );
}

export function ThemeToggle({ className }: { className?: string }) {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the theme is only known after mount
  useEffect(() => setMounted(true), []);
  const dark = mounted && resolvedTheme === "dark";
  return (
    <Button variant="quiet" size="icon-sm" className={className} aria-label={dark ? "Switch to light theme" : "Switch to dark theme"} onClick={() => setTheme(dark ? "light" : "dark")}>
      {dark ? <Sun /> : <Moon />}
    </Button>
  );
}

export function SiteFooter() {
  const enabled = registry.enabled();
  return (
    <footer className="border-t border-line bg-paper pt-16 pb-10">
      <div className="mx-auto max-w-[1320px] px-5 md:px-6">
        <div className="grid grid-cols-2 gap-8 xl:grid-cols-[2fr_1fr_1fr]">
          <div className="col-span-2 flex flex-col gap-3 xl:col-span-1">
            <Link href="/" aria-label={`${BRAND.name} home`} className="w-fit">
              <Logo className="h-10" />
            </Link>
            <p className="text-sm font-semibold">{BRAND.tagline}</p>
            <p className="max-w-[280px] text-sm text-muted-foreground">{BRAND_LINE}, for small businesses everywhere.</p>
            <div className="mt-2 flex gap-2">
              {enabled.map((p) => (
                <Button key={p.id} variant="ghost" size="icon-sm" aria-label={`${BRAND.name} on ${p.name}`} asChild>
                  <a href="#">
                    <PlatformGlyph manifest={p} className="size-4" />
                  </a>
                </Button>
              ))}
            </div>
          </div>
          <FooterCol title="Product" links={LINKS.map((l) => [l.href, l.label])} />
          <FooterCol title="Legal" links={[["#", "Terms"], ["#", "Privacy"], ["#", "Contact"]]} />
        </div>
        <div className="mt-12 flex flex-wrap items-center justify-between gap-4 border-t border-line pt-5">
          <span className="text-sm text-muted-foreground">© 2026 {BRAND.name}</span>
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">Language</span>
            <LanguageMenu side="top" />
          </div>
        </div>
      </div>
    </footer>
  );
}

function FooterCol({ title, links }: { title: string; links: [string, string][] }) {
  return (
    <div>
      <h2 className="mb-3 text-[13px] font-semibold text-ink">{title}</h2>
      <ul className="flex flex-col gap-2.5 text-sm text-muted-foreground">
        {links.map(([href, label]) => (
          <li key={label}>
            <Link href={href} className="hover:text-ink">
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Section wrapper: eyebrow + two-tone heading + lead. */
export function SectionHead({ id, eyebrow, title, tone, lead, center, className }: { id?: string; eyebrow?: string; title: string; tone?: string; lead?: ReactNode; center?: boolean; className?: string }) {
  return (
    <div className={cn("mb-9 max-w-[760px] md:mb-14", center && "mx-auto text-center", className)}>
      {eyebrow && <span className="type-eyebrow">{eyebrow}</span>}
      <h2 id={id} className="two-tone mt-3.5 type-h2">
        {title} {tone && <span className="tone">{tone}</span>}
      </h2>
      {lead && <p className="mt-4 type-lead max-md:text-lg max-md:leading-7">{lead}</p>}
    </div>
  );
}
