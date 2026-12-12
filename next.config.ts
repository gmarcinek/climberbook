import type { NextConfig } from "next";

// Alternating care (and its platform lobby/settings) moved to a standalone app.
const careAppUrl = (
  process.env.CARE_APP_URL ?? "https://alternatingcare.azurewebsites.net"
).replace(/\/$/, "");

const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: true,
  // The SCSS modules still use @import and Next drives Sass through its legacy JS API;
  // both deprecation warnings flood the dev log on every compile.
  sassOptions: {
    silenceDeprecations: ["import", "legacy-js-api"],
  },
  async redirects() {
    return [
      { source: "/", destination: "/trening", permanent: false },
      {
        source: "/alternating-care/:path*",
        destination: `${careAppUrl}/alternating-care/:path*`,
        permanent: false,
      },
      { source: "/settings", destination: `${careAppUrl}/settings`, permanent: false },
    ];
  },
  async rewrites() {
    return [
      {
        source: "/.well-known/oauth-protected-resource",
        destination: "/api/mcp/oauth-protected-resource",
      },
      {
        source: "/.well-known/openai-apps-challenge",
        destination: "/api/mcp/openai-apps-challenge",
      },
    ];
  },
};

export default nextConfig;
