import { defineConfig } from "vite";

export default defineConfig({
  server: {
    port: 5173,
    // En dev, le client parle au même origin ; Vite relaie les WebSockets vers `wrangler dev`.
    proxy: {
      "/parties": { target: "http://localhost:8787", ws: true, changeOrigin: true },
    },
  },
  build: { outDir: "dist", sourcemap: false, target: "es2022" },
  test: { include: ["tests/**/*.test.ts"] },
} as import("vite").UserConfig & { test: unknown });
