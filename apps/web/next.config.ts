import { join } from "path";
import type { NextConfig } from "next";

/** Fixed when the image is built: Next stores rewrites in the build output. */
const api = process.env.API_INTERNAL_URL ?? "http://localhost:4000";

/** Addresses the API answers itself. Everything stays on one domain, so cookies and OAuth callbacks just work. */
const API_PATHS = [
  "/api/:path*",
  "/storage/:path*",
  "/integrations/connect/:path*",
  "/integrations/callback/:path*",
  "/webhooks/:path*",
  "/stripe/webhook",
  "/paymob/webhook",
  "/data-deletion/:provider/callback",
  "/go/:code",
  "/e/:token/:place",
  "/w/:slug",
  "/website/track",
  "/website/track.js",
];

const config: NextConfig = {
  // Standalone needs symlinks, which Windows blocks without admin rights; Docker builds on Linux.
  output: process.platform === "win32" ? undefined : "standalone",
  outputFileTracingRoot: join(__dirname, "../../"),
  poweredByHeader: false,
  images: { unoptimized: true },
  // For the few pages whose head is written on the server.
  env: { API_BUILD_URL: api },
  // AI answers and ads reports take longer than the default 30 seconds.
  // The reader of CSV files is shared with the API, and lives there.
  experimental: { proxyTimeout: 300_000, externalDir: true },
  rewrites: async () => ({
    // A rewrite cuts a body at 10 MB, so files go through a route that streams them (lib/upload.ts).
    beforeFiles: API_PATHS.map((source) => ({ source, destination: `${api}${source}`, missing: [{ type: "header", key: "content-type", value: "multipart/form-data.*" }] })),
    afterFiles: [],
    fallback: [],
  }),
  redirects: async () => [
    { source: "/careers", destination: "/hiring", permanent: false },
    { source: "/changelog", destination: "/news", permanent: false },
    { source: "/privacy", destination: "/privacy-policy", permanent: false },
    { source: "/terms", destination: "/terms-of-service", permanent: false },
    { source: "/signup", destination: "/register", permanent: false },
    // We hold no SOC 2 report. This page says what we do instead.
    { source: "/soc2", destination: "/security", permanent: false },
    { source: "/security.txt", destination: "/.well-known/security.txt", permanent: false },
    { source: "/docs/api-reference", destination: "/docs/api", permanent: false },
  ],
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "SAMEORIGIN" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "geolocation=(), microphone=(self), camera=(self), payment=()" },
      ],
    },
  ],
};

export default config;
