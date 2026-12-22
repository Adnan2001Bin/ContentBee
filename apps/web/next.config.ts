import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Docker builds set NEXT_OUTPUT=standalone: a small self-contained server (traced from the repo root so the shared package is included).
  ...(process.env.NEXT_OUTPUT === "standalone" ? { output: "standalone" as const, outputFileTracingRoot: path.join(__dirname, "../..") } : {}),
  // The shared package ships TypeScript sources (no build step).
  transpilePackages: ["@contentbee/shared"],
  // The build type-checks the app only: the e2e suites import the API's test helpers, which the web image doesn't install
  // (`pnpm typecheck` still checks everything).
  typescript: { tsconfigPath: "tsconfig.build.json" },
  // The idle badge sits on top of the phone bottom bar; errors still show.
  devIndicators: false,
  // The real-API e2e runs its own dev server next to the usual one; a separate build folder keeps them apart.
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  // Local testing through a tunnel (Meta needs a public HTTPS address): the dev server serves its assets to these hosts too.
  ...(process.env.ALLOWED_DEV_ORIGINS ? { allowedDevOrigins: process.env.ALLOWED_DEV_ORIGINS.split(",").map((s) => s.trim()) } : {}),
  // Development and e2e: the API answers on the same origin under /v1, like Caddy does in production (no CORS, first-party cookies).
  async rewrites() {
    const api = process.env.API_PROXY_URL;
    return api ? [{ source: "/v1/:path*", destination: `${api.replace(/\/$/, "")}/v1/:path*` }] : [];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
