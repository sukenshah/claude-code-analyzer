import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["better-sqlite3", "isomorphic-dompurify", "jsdom"],
};

export default nextConfig;
