import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

import { defineConfig, loadEnv } from "vite";

import { aiFrameHeaders } from "../server/security-headers.mjs";

const root = fileURLToPath(new URL(".", import.meta.url));
const repo = fileURLToPath(new URL("..", import.meta.url));

export default defineConfig(({ mode }) => {
  // One .env for both builds: variables live at the repository root.
  const env = loadEnv(mode, repo, "VITE_");
  const headers = aiFrameHeaders({
    appOrigin: env.VITE_APP_ORIGIN,
    // Vite injects inline module scripts and HMR sockets in development.
    csp: false,
  });
  return {
    root,
    envDir: repo,
    build: {
      outDir: resolve(
        repo,
        process.env.NOVAGRAPH_BUILD_DIR ?? "build",
        "ai-frame"
      ),
      emptyOutDir: true,
      target: "es2022",
    },
    server: { port: 5174, strictPort: true, headers, fs: { allow: [repo] } },
    preview: { port: 5174, strictPort: true, headers },
  };
});
