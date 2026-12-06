/**
 * Compiles algorithms off the main thread. Kept alive between requests so
 * the compiler loads once.
 */
import { compileAlgorithm } from "./compile";
import type { CompileRequest, CompileResponse } from "./runner";

self.onmessage = async (event: MessageEvent<CompileRequest>) => {
  const { id, manifest, body } = event.data;
  let response: CompileResponse;
  try {
    response = { id, result: await compileAlgorithm(manifest, body) };
  } catch (error) {
    response = {
      id,
      result: {
        ok: false,
        stage: "compile",
        diagnostics: [
          {
            code: "AS",
            message: `The compiler failed: ${String((error as Error)?.message ?? error)}`,
            line: null,
            column: null,
          },
        ],
        ms: 0,
      },
    };
  }
  const transfer = response.result.ok
    ? [response.result.wasm.buffer as ArrayBuffer]
    : [];
  (self as unknown as Worker).postMessage(response, transfer);
};
