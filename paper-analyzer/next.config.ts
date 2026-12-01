import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Native module: must be loaded by Node, not bundled.
  serverExternalPackages: ["better-sqlite3"],
};

export default nextConfig;
