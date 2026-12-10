import { defineConfig } from "vite";

export default defineConfig({
  envPrefix: ["VITE_", "BLOCKFROST_"],
  server: {
    port: 5173,
    host: true,
  },
});
