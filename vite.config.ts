import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * One dev server for both halves: the Cloudflare plugin runs the Worker
 * (src/worker) inside workerd with local D1, and Vite serves the PWA
 * (src/web) with HMR in front of it. `vite build` emits dist/client (assets)
 * and dist/tasks (the Worker + generated wrangler config) for `wrangler deploy`.
 */
export default defineConfig({
  plugins: [react(), cloudflare()],
  server: { port: 5173, strictPort: true },
  build: { target: "es2022" },
});
