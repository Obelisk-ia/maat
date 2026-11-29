import type { NextConfig } from "next";

// The art and icons keep their file names when replaced, so they're never "immutable": cached a day,
// then served while a fresh copy is fetched. (Uploaded card images get a new URL each time instead.)
const STATIC_ART = "public, max-age=86400, stale-while-revalidate=604800";

const nextConfig: NextConfig = {
  // Next blocks its dev files from other addresses. Set this to open `next dev` through a tunnel.
  allowedDevOrigins: process.env.DEV_TUNNEL_HOST ? [process.env.DEV_TUNNEL_HOST] : undefined,
  // All uploaded card images are pre-compressed to WebP <= 150 KB and static art is pre-optimized to WebP,
  // avoiding Vercel Image Optimization transformation/cache billing completely.
  images: {
    unoptimized: true,
  },
  async headers() {
    return [
      // Browsers must always check for a newer service worker.
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }] },
      { source: "/maat/:path*", headers: [{ key: "Cache-Control", value: STATIC_ART }] },
      { source: "/icons/:path*", headers: [{ key: "Cache-Control", value: STATIC_ART }] },
    ];
  },
  experimental: {
    agentFeedback: true,
    // Card images are shrunk in the browser first (lib/card-images.client.ts). Vercel refuses
    // anything over 4.5 MB whatever this says, so a bigger limit here would only hide that.
    serverActions: { bodySizeLimit: "4mb" },
  },
  cacheComponents: true,
  partialPrefetching: true,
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
