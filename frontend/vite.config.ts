import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  envPrefix: ["VITE_", "BLOCKFROST_"],
  plugins: [
    nodePolyfills({
      include: ["buffer", "crypto", "stream", "util", "process", "path", "os"],
      globals: {
        Buffer: true,
        global: true,
        process: true,
      },
      protocolImports: true,
    }),
  ],
  define: {
    global: "globalThis",
  },
  resolve: {
    alias: {
      "@meshsdk/core": path.resolve(rootDir, "node_modules/@meshsdk/core"),
      "vite-plugin-node-polyfills/shims/buffer": path.resolve(
        rootDir,
        "node_modules/vite-plugin-node-polyfills/shims/buffer",
      ),
      "vite-plugin-node-polyfills/shims/global": path.resolve(
        rootDir,
        "node_modules/vite-plugin-node-polyfills/shims/global",
      ),
      "vite-plugin-node-polyfills/shims/process": path.resolve(
        rootDir,
        "node_modules/vite-plugin-node-polyfills/shims/process",
      ),
    },
    dedupe: ["@meshsdk/core", "@noble/hashes", "buffer"],
  },
  server: {
    port: 5173,
    host: true,
  },
  optimizeDeps: {
    include: ["buffer", "@meshsdk/core", "thinkconnect-escrow-off-chain"],
    esbuildOptions: {
      define: {
        global: "globalThis",
      },
    },
  },
  build: {
    commonjsOptions: {
      transformMixedEsModules: true,
    },
    rollupOptions: {
      onwarn(warning, warn) {
        if (warning.code === "MODULE_LEVEL_DIRECTIVE") return;
        warn(warning);
      },
    },
  },
});