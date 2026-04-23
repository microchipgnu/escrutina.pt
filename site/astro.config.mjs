// @ts-check
import { defineConfig } from "astro/config";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

// https://astro.build/config
export default defineConfig({
  site: "https://escrutina.pt",
  vite: {
    resolve: {
      alias: {
        "@data": `${repoRoot}/datasets`,
        "@findings": `${repoRoot}/findings`,
        "@core": `${repoRoot}/src/core`,
      },
    },
    server: {
      fs: {
        // Allow Vite to read files outside site/ for development
        allow: [repoRoot],
      },
    },
  },
});
