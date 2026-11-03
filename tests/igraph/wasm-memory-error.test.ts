import { describe, expect, test } from "vitest";

import { describeWasmMemoryError } from "~/igraph/utils/wasm-memory-error";
import { isMemoryError } from "~/kuzu/services/KuzuDatabaseRecovery";

describe("describeWasmMemoryError", () => {
  test("names the 2GiB limit and keeps the original wording", () => {
    const message = describeWasmMemoryError(
      new Error("Cannot enlarge memory arrays")
    );
    expect(message).toContain("WASM memory limit (2GiB)");
    expect(message).toContain("Cannot enlarge memory arrays");
    expect(isMemoryError(message)).toBe(true);
  });

  test("leaves other errors unchanged", () => {
    expect(describeWasmMemoryError(new Error("no nodes found"))).toBe(
      "no nodes found"
    );
  });
});
