import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: true,
  // The SCSS modules still use @import and Next drives Sass through its legacy JS API;
  // both deprecation warnings flood the dev log on every compile.
  sassOptions: {
    silenceDeprecations: ["import", "legacy-js-api"],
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
