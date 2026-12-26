import path from "node:path";
import type { NextConfig } from "next";

const clineLlmsShim = path.resolve(
  process.cwd(),
  "src/lib/engine/cline-llms-shim.ts",
);

const nextConfig: NextConfig = {
  webpack(config, { isServer }) {
    // Replace @cline/llms (14.56 MB with AWS/Vertex/SAP deps) with our lightweight
    // OpenRouter-compatible Workers/browser-safe shim.
    config.resolve.alias["@cline/llms$"] = clineLlmsShim;
    config.resolve.alias["@cline/llms"] = clineLlmsShim;
    // Tree-sitter loads and parses only in the browser indexing Worker.
    if (isServer) config.resolve.alias["web-tree-sitter$"] = false;
    if (!isServer)
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        "fs/promises": false,
        module: false,
      };
    return config;
  },
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/linux/:path*",
        headers: [
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
          { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
        ],
      },
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-DNS-Prefetch-Control", value: "off" },
          {
            key: "Strict-Transport-Security",
            value: "max-age=31536000; includeSubDomains",
          },
          {
            key: "Cross-Origin-Opener-Policy",
            value: "same-origin-allow-popups",
          },
          {
            key: "Content-Security-Policy",
            value:
              "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
