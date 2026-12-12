import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  images: {
    // Token icons come only from CoinGecko's API responses (see src/lib/token-icon.ts).
    remotePatterns: [
      { protocol: "https", hostname: "coin-images.coingecko.com", port: "", pathname: "/coins/images/**" },
      { protocol: "https", hostname: "assets.geckoterminal.com", port: "", pathname: "/**" },
    ],
    // Icons change rarely: keep optimized copies for 24 hours.
    minimumCacheTTL: 86_400,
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
