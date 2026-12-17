import { defineConfig } from "vite";

export default defineConfig({
  server: {
    port: 5173,
    // En dev, le client parle au même origin ; Vite relaie les WebSockets vers `wrangler dev`.
    proxy: {
      "/parties": { target: "http://localhost:8787", ws: true, changeOrigin: true },
    },
  },
  // Cible large : iOS Safari 14+, Chrome/Samsung Internet Android, Firefox mobile.
  // esbuild abaisse la syntaxe JS et certaines propriétés CSS (ex. `inset`) pour ces navigateurs.
  build: {
    outDir: "dist",
    sourcemap: false,
    target: ["es2020", "safari14", "ios14", "chrome87", "edge88", "firefox78"],
    cssTarget: ["safari14", "ios14", "chrome87", "edge88", "firefox78"],
  },
  test: { include: ["tests/**/*.test.ts"] },
} as import("vite").UserConfig & { test: unknown });
