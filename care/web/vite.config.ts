import { fileURLToPath, URL } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const src = (path: string) => fileURLToPath(new URL(`./src/${path}`, import.meta.url));

// The API (FastAPI) serves /api and /auth; in dev Vite proxies them so cookies stay same-origin.
const apiTarget = process.env.CARE_API_URL ?? "http://localhost:8000";

export default defineConfig({
  plugins: [react()],
  resolve: {
    // MUI and NextUI must share one React/Emotion instance.
    dedupe: ["react", "react-dom", "@emotion/react", "@emotion/styled"],
    alias: {
      "@care": src("care"),
      "@platform": src("platform"),
      "@lib": src("lib"),
      "@components": src("care/components"),
      "@modules": src("care/modules"),
      "@utils": src("care/utils"),
      "@assets": src("care/assets"),
      "@app": src("care/app"),
      "@api": src("care/api"),
      "@styles": src("care/styles"),
    },
  },
  css: {
    preprocessorOptions: {
      // The SCSS modules still use @import.
      scss: { silenceDeprecations: ["import"] },
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": { target: apiTarget, changeOrigin: false },
      "/auth": { target: apiTarget, changeOrigin: false },
    },
  },
  build: { outDir: "dist", sourcemap: true },
});
