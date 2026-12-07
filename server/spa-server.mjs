/**
 * Static server for the production build. Serves the app on PORT and, when
 * the AI frame has been built, the frame on AI_FRAME_PORT: a different port
 * is a different origin, which is what keeps the API key out of the app's
 * reach.
 */
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, relative, resolve, sep } from "node:path";

import {
  aiFrameHeaders,
  appHeaders,
  cspModeFromEnv,
  inlineScriptHashes,
} from "./security-headers.mjs";

const PORT = Number(process.env.PORT) || 3000;
const AI_FRAME_PORT = Number(process.env.AI_FRAME_PORT) || 3001;

const MIME = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

function serve({ name, root, port, headers }) {
  const index = join(root, "index.html");

  const resolveSafePath = (urlPath) => {
    const decoded = decodeURIComponent(urlPath);
    const resolved = resolve(root, `.${decoded}`);
    const rel = relative(root, resolved);
    if (rel.startsWith("..") || rel.includes(`..${sep}`)) return null;
    return resolved;
  };

  const sendFile = (res, filePath, status = 200) => {
    const type =
      MIME[extname(filePath).toLowerCase()] ?? "application/octet-stream";
    res.writeHead(status, { "Content-Type": type, ...headers });
    createReadStream(filePath).pipe(res);
  };

  const sendNotFound = (res) => {
    res.writeHead(404, {
      "Content-Type": "text/plain; charset=utf-8",
      ...headers,
    });
    res.end("Not found");
  };

  const server = createServer((req, res) => {
    const urlPath = new URL(req.url ?? "/", "http://localhost").pathname;
    const requested = resolveSafePath(
      urlPath === "/" ? "/index.html" : urlPath
    );

    if (!requested) {
      sendNotFound(res);
      return;
    }

    if (existsSync(requested) && statSync(requested).isFile()) {
      sendFile(res, requested);
      return;
    }

    if (extname(urlPath)) {
      sendNotFound(res);
      return;
    }

    sendFile(res, index);
  });

  server.listen(port, "0.0.0.0", () => {
    console.log(`${name} listening on http://0.0.0.0:${port}`);
  });
}

const BUILD_ROOT = resolve(
  process.cwd(),
  process.env.NOVAGRAPH_BUILD_DIR ?? "build"
);
const APP_ROOT = join(BUILD_ROOT, "client");
const APP_INDEX = join(APP_ROOT, "index.html");
if (!existsSync(APP_INDEX)) {
  console.error(`SPA client build not found at ${APP_INDEX}`);
  process.exit(1);
}

serve({
  name: "SPA server",
  root: APP_ROOT,
  port: PORT,
  headers: {
    "Cross-Origin-Resource-Policy": "same-origin",
    ...appHeaders({
      aiFrameOrigin:
        process.env.AI_FRAME_ORIGIN ?? process.env.VITE_AI_FRAME_ORIGIN,
      scriptHashes: inlineScriptHashes(readFileSync(APP_INDEX, "utf8")),
      csp: cspModeFromEnv(),
    }),
  },
});

const FRAME_ROOT = join(BUILD_ROOT, "ai-frame");
if (existsSync(join(FRAME_ROOT, "index.html"))) {
  serve({
    name: "AI frame server",
    root: FRAME_ROOT,
    port: AI_FRAME_PORT,
    headers: aiFrameHeaders({
      appOrigin: process.env.APP_ORIGIN ?? process.env.VITE_APP_ORIGIN,
    }),
  });
}
