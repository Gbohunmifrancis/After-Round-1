import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Self-contained server (.next/standalone/server.js) for the Docker image (frontend/Dockerfile).
  output: "standalone",
};

export default nextConfig;
