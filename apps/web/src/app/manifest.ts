import type { MetadataRoute } from "next";
import { BRAND, BRAND_LINE } from "@contentbee/shared/brand";

/** What a phone or computer shows when someone installs the app or puts it on the home screen. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: BRAND.name,
    short_name: BRAND.name,
    description: BRAND_LINE,
    start_url: "/app",
    display: "standalone",
    background_color: BRAND.colors.background,
    theme_color: BRAND.colors.primary,
    icons: [
      { src: "/brand/app-icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/brand/app-icon-512.png", sizes: "512x512", type: "image/png" },
      // the tile without rounded corners, for launchers that cut their own shape
      { src: "/brand/app-icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
