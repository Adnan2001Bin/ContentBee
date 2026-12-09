import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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
