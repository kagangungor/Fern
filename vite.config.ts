import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import svgr from "vite-plugin-svgr";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

// Dev only: React's development build records every component render with performance.measure,
// and the browser keeps those entries forever, so long `tauri dev` sessions grow by MBs a minute.
const clearDevPerformanceEntries = {
  name: "clear-dev-performance-entries",
  apply: "serve" as const,
  transformIndexHtml: () => [
    { tag: "script", children: "setInterval(() => performance.clearMeasures(), 10000);", injectTo: "head" as const },
  ],
};

// https://vite.dev/config/
export default defineConfig(async () => ({
  plugins: [react(), svgr(), clearDevPerformanceEntries],

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**", "**/installer-app/**", "**/installer/**", "**/website/**", "**/docs/**", "**/dist/**"],
      usePolling: true,
    },
  },

  // Multiple HTML entry points
  build: {
    rollupOptions: {
      input: {
        main: "index.html",
        overlay: "overlay.html",
        settings: "settings.html",
        calendar: "calendar.html",
        dock: "dock.html",
        launcher: "launcher.html",
        mediaToast: "media-toast.html",
      },
    },
  },
}));
