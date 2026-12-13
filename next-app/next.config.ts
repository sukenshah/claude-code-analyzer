import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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
