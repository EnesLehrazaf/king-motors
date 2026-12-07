import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@kingsauto/shared"],
  devIndicators: false,
  // Keep a production build from replacing the development server's live chunks.
  distDir: process.env.NODE_ENV === "production" ? ".next-production" : ".next"
};

export default nextConfig;
