import { defineConfig } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";

export default defineConfig({
  envPrefix: ["VITE_", "BLOCKFROST_"],
  plugins: [
    nodePolyfills({
      include: ["buffer", "process", "stream", "util", "crypto"],
      globals: {
        Buffer: true,
        global: true,
        process: true,
      },
    }),
  ],
  server: {
    port: 5173,
    host: true,
  },
  optimizeDeps: {
    include: ["@meshsdk/core", "thinkconnect-escrow-off-chain", "buffer"],
  },
  build: {
    commonjsOptions: {
      transformMixedEsModules: true,
    },
  },
});
