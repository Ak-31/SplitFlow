import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      // All /api/* calls are forwarded to the Django backend
      "/api": {
        target:       "http://127.0.0.1:8000",
        changeOrigin: true,
        secure:       false,
      },
    },
  },
  build: {
    outDir:     "dist",
    sourcemap:  true,
    rollupOptions: {
      output: {
        // Split recharts into its own chunk for better caching
        manualChunks: {
          recharts: ["recharts"],
        },
      },
    },
  },
});
