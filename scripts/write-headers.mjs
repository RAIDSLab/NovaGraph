#!/usr/bin/env node
/**
 * Writes `_headers` next to each build so static hosts (Cloudflare Pages /
 * Workers static assets) send the same headers as `scripts/spa-server.mjs`.
 * Runs after the builds; the app's CSP needs the hashes of the inline scripts
 * React Router puts in the built index.html.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { loadEnv } from "vite";

import {
  aiFrameHeaders,
  appHeaders,
  cspModeFromEnv,
  headersFile,
  inlineScriptHashes,
} from "./security-headers.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const env = {
  ...loadEnv(process.env.NODE_ENV ?? "production", ROOT, "VITE_"),
  ...process.env,
};

const appDir = join(ROOT, "build/client");
if (existsSync(join(appDir, "index.html"))) {
  const html = readFileSync(join(appDir, "index.html"), "utf8");
  writeFileSync(
    join(appDir, "_headers"),
    headersFile(
      appHeaders({
        aiFrameOrigin: env.VITE_AI_FRAME_ORIGIN,
        scriptHashes: inlineScriptHashes(html),
        csp: cspModeFromEnv(env),
      })
    )
  );
  console.log("wrote build/client/_headers");
}

const frameDir = join(ROOT, "build/ai-frame");
if (existsSync(join(frameDir, "index.html"))) {
  if (!env.VITE_APP_ORIGIN) {
    console.warn(
      "VITE_APP_ORIGIN is not set: the AI frame will refuse to be embedded."
    );
  }
  writeFileSync(
    join(frameDir, "_headers"),
    headersFile(aiFrameHeaders({ appOrigin: env.VITE_APP_ORIGIN }))
  );
  console.log("wrote build/ai-frame/_headers");
}
