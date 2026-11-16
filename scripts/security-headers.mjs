/**
 * Response headers for the app and for the AI frame: the single definition
 * used by the local server, the Vite dev servers and the `_headers` files
 * written for static hosts.
 */
import { createHash } from "node:crypto";

const COMMON = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

export function normalizeOrigin(value) {
  if (!value) return null;
  try {
    const url = new URL(String(value).trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** CSP hash sources for every inline script in a built HTML document. */
export function inlineScriptHashes(html) {
  const hashes = [];
  const script = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = script.exec(html))) {
    if (/\bsrc\s*=/.test(match[1]) || !match[2]) continue;
    const digest = createHash("sha256")
      .update(match[2], "utf8")
      .digest("base64");
    hashes.push(`'sha256-${digest}'`);
  }
  return [...new Set(hashes)];
}

const serialize = (directives) =>
  Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.join(" ")}`)
    .join("; ");

/**
 * The app never talks to another origin: `connect-src 'self'` means a script
 * that should not be there cannot send workspace data anywhere.
 *
 * `'unsafe-eval'` is required by Kuzu's WASM bindings (embind builds its
 * call wrappers with `new Function`), on the main thread in sync mode and in
 * the worker otherwise. `'unsafe-inline'` styles are required by UI libraries
 * that inject style elements.
 */
export function appCsp({ aiFrameOrigin, scriptHashes = [] } = {}) {
  const frame = normalizeOrigin(aiFrameOrigin);
  return serialize({
    "default-src": ["'self'"],
    "script-src": [
      "'self'",
      "'wasm-unsafe-eval'",
      "'unsafe-eval'",
      ...scriptHashes,
    ],
    "worker-src": ["'self'", "blob:"],
    "style-src": ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
    "font-src": ["'self'", "data:", "https://fonts.gstatic.com"],
    "img-src": ["'self'", "data:", "blob:"],
    "connect-src": ["'self'", "data:", "blob:"],
    "frame-src": [frame ?? "'none'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
  });
}

/** @param {{ aiFrameOrigin?: string, scriptHashes?: string[], csp?: "enforce" | "report-only" | false }} options */
export function appHeaders({
  aiFrameOrigin,
  scriptHashes,
  csp = "enforce",
} = {}) {
  const headers = {
    "Cross-Origin-Embedder-Policy": "require-corp",
    "Cross-Origin-Opener-Policy": "same-origin",
    ...COMMON,
  };
  if (csp) {
    const name =
      csp === "report-only"
        ? "Content-Security-Policy-Report-Only"
        : "Content-Security-Policy";
    headers[name] = appCsp({ aiFrameOrigin, scriptHashes });
  }
  return headers;
}

/**
 * The frame holds the user's API key. Only the app may embed it, it loads no
 * third-party resources, and its own script is the only code that runs.
 * `connect-src` is wide because the user chooses the model endpoint; the key
 * is tied to that endpoint's origin in the frame's own code.
 */
export function aiFrameCsp({ appOrigin } = {}) {
  const app = normalizeOrigin(appOrigin);
  return serialize({
    "default-src": ["'none'"],
    "script-src": ["'self'"],
    "style-src": ["'self'"],
    "img-src": ["'self'", "data:"],
    "connect-src": ["https:", "http://localhost:*", "http://127.0.0.1:*"],
    "frame-ancestors": [app ?? "'none'"],
    "base-uri": ["'none'"],
    "form-action": ["'none'"],
  });
}

/** @param {{ appOrigin?: string, csp?: boolean }} options */
export function aiFrameHeaders({ appOrigin, csp = true } = {}) {
  return {
    // Required to be embedded by the app, which is cross-origin isolated.
    "Cross-Origin-Embedder-Policy": "require-corp",
    "Cross-Origin-Resource-Policy": "cross-origin",
    ...COMMON,
    ...(csp ? { "Content-Security-Policy": aiFrameCsp({ appOrigin }) } : {}),
  };
}

/** A Cloudflare Pages / Workers static-assets `_headers` file for all paths. */
export function headersFile(headers) {
  const lines = Object.entries(headers).map(
    ([name, value]) => `  ${name}: ${value}`
  );
  return `/*\n${lines.join("\n")}\n`;
}

/** `enforce` unless NOVAGRAPH_CSP says `report-only` or `off`. */
export function cspModeFromEnv(env = process.env) {
  const mode = String(env.NOVAGRAPH_CSP ?? "").toLowerCase();
  if (mode === "off") return false;
  return mode === "report-only" ? "report-only" : "enforce";
}
