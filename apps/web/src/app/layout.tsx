import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Inter } from "next/font/google";
import { brandBootScript } from "@/lib/brand";
import { Providers } from "./providers";
import "./globals.css";
import { BRAND, BRAND_LINE } from "@contentbee/shared/brand";

/* Latin fonts by default. Market packs append their script fonts to the stacks (specs/product/markets.md). */
const bricolage = Bricolage_Grotesque({ variable: "--font-bricolage", subsets: ["latin"], display: "swap" });
const inter = Inter({ variable: "--font-inter", subsets: ["latin"], display: "swap" });

export const metadata: Metadata = {
  // the address in link previews (the pictures are app/opengraph-image.png and app/icon.svg, found by name)
  metadataBase: new URL(BRAND.url),
  applicationName: BRAND.name,
  title: { default: BRAND.name, template: `%s · ${BRAND.name}` },
  description: `${BRAND_LINE}: plans, creates, gets your OK and publishes.`,
  openGraph: { siteName: BRAND.name, type: "website" },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: BRAND.colors.background },
    { media: "(prefers-color-scheme: dark)", color: BRAND.colors.dark.background },
  ],
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    // Interface language comes from the language registry; English is the only interface language in the first release.
    <html lang="en" suppressHydrationWarning className={`${bricolage.variable} ${inter.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: brandBootScript() }} />
      </head>
      <body className="min-h-dvh">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
