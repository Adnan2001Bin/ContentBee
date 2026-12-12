import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Docker builds set NEXT_OUTPUT=standalone: a small self-contained server (traced from the repo root so the shared package is included).
  ...(process.env.NEXT_OUTPUT === "standalone" ? { output: "standalone" as const, outputFileTracingRoot: path.join(__dirname, "../..") } : {}),
  // The shared package ships TypeScript sources (no build step).
  transpilePackages: ["@contentbee/shared"],
  // The idle badge sits on top of the phone bottom bar; errors still show.
  devIndicators: false,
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
