import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Tailwind CSS v4 runs as a Turbopack loader (created by create-next-app)
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // Forward /api/* to the Go backend so the browser sees one origin (no CORS)
  async rewrites() {
    return [
      { source: "/api/:path*", destination: "http://localhost:8080/:path*" },
    ];
  },
};

export default nextConfig;
