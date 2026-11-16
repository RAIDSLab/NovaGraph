import { describe, expect, it } from "vitest";

import {
  aiFrameCsp,
  aiFrameHeaders,
  appCsp,
  appHeaders,
  cspModeFromEnv,
  headersFile,
  inlineScriptHashes,
} from "../../scripts/security-headers.mjs";

const directive = (csp: string, name: string) =>
  csp
    .split("; ")
    .find((part) => part.startsWith(`${name} `))
    ?.slice(name.length + 1);

describe("app headers", () => {
  it("lets the app connect to nothing but itself", () => {
    const csp = appCsp({ aiFrameOrigin: "https://ai.example.com" });
    expect(directive(csp, "connect-src")).toBe("'self' data: blob:");
    expect(directive(csp, "default-src")).toBe("'self'");
    expect(directive(csp, "object-src")).toBe("'none'");
  });

  it("allows framing only the AI frame, or nothing without one", () => {
    expect(
      directive(
        appCsp({ aiFrameOrigin: "https://ai.example.com/x" }),
        "frame-src"
      )
    ).toBe("https://ai.example.com");
    expect(directive(appCsp(), "frame-src")).toBe("'none'");
    expect(directive(appCsp({ aiFrameOrigin: "nonsense" }), "frame-src")).toBe(
      "'none'"
    );
  });

  it("hashes inline scripts and skips external ones", () => {
    const html =
      '<script>a()</script><script src="/x.js"></script><script type="module">b()</script><script>a()</script>';
    const hashes = inlineScriptHashes(html);
    expect(hashes).toHaveLength(2);
    for (const hash of hashes)
      expect(hash).toMatch(/^'sha256-[A-Za-z0-9+/=]+'$/);
    expect(appCsp({ scriptHashes: hashes })).toContain(hashes[0]);
  });

  it("keeps cross-origin isolation and supports report-only and off", () => {
    const enforce = appHeaders({});
    expect(enforce["Cross-Origin-Embedder-Policy"]).toBe("require-corp");
    expect(enforce["Cross-Origin-Opener-Policy"]).toBe("same-origin");
    expect(enforce["Content-Security-Policy"]).toBeDefined();
    const report = appHeaders({ csp: "report-only" });
    expect(report["Content-Security-Policy"]).toBeUndefined();
    expect(report["Content-Security-Policy-Report-Only"]).toBeDefined();
    const off = appHeaders({ csp: false });
    expect(Object.keys(off).join()).not.toContain("Content-Security-Policy");
    expect(cspModeFromEnv({})).toBe("enforce");
    expect(cspModeFromEnv({ NOVAGRAPH_CSP: "report-only" })).toBe(
      "report-only"
    );
    expect(cspModeFromEnv({ NOVAGRAPH_CSP: "off" })).toBe(false);
  });
});

describe("AI frame headers", () => {
  it("can be embedded by the app only", () => {
    expect(
      directive(
        aiFrameCsp({ appOrigin: "https://app.example.com" }),
        "frame-ancestors"
      )
    ).toBe("https://app.example.com");
    expect(directive(aiFrameCsp(), "frame-ancestors")).toBe("'none'");
  });

  it("runs only its own script and loads nothing from elsewhere", () => {
    const csp = aiFrameCsp({ appOrigin: "https://app.example.com" });
    expect(directive(csp, "script-src")).toBe("'self'");
    expect(directive(csp, "default-src")).toBe("'none'");
    expect(csp).not.toContain("unsafe");
    expect(directive(csp, "connect-src")).toBe(
      "https: http://localhost:* http://127.0.0.1:*"
    );
  });

  it("can be loaded by a cross-origin isolated page", () => {
    const headers = aiFrameHeaders({ appOrigin: "https://app.example.com" });
    expect(headers["Cross-Origin-Resource-Policy"]).toBe("cross-origin");
    expect(headers["Cross-Origin-Embedder-Policy"]).toBe("require-corp");
  });
});

describe("headersFile", () => {
  it("writes one rule for every path", () => {
    expect(headersFile({ A: "1", B: "2" })).toBe("/*\n  A: 1\n  B: 2\n");
  });
});
