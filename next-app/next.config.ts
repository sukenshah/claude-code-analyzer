import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The demo build (npm run demo) uses its own dist dir so it never clobbers the dev server's .next.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  serverExternalPackages: ["better-sqlite3", "isomorphic-dompurify", "jsdom"],
  // Old routes folded into Context & Memory (roadmap 4.4).
  async redirects() {
    return [
      { source: "/compaction", destination: "/context?tab=compaction", permanent: false },
      { source: "/efficiency", destination: "/spend", permanent: false },
      { source: "/context-limit", destination: "/context?tab=limits", permanent: false },
    ];
  },
};

export default nextConfig;
