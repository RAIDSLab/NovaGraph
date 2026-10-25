import { describe, expect, test } from "vitest";

import { isMemoryError } from "~/kuzu/services/KuzuDatabaseRecovery";

describe("isMemoryError", () => {
  test("ignores ordinary text that merely contains memory or crash", () => {
    expect(isMemoryError("memory leak in parser")).toBe(false);
    expect(isMemoryError("database crash while parsing")).toBe(false);
    expect(isMemoryError("crash")).toBe(false);
  });

  test("matches exhaustion, allocation failure, and wasm bounds errors", () => {
    expect(isMemoryError("Out of Memory")).toBe(true);
    expect(isMemoryError("Cannot enlarge memory arrays")).toBe(true);
    expect(isMemoryError("memory access out of bounds")).toBe(true);
    expect(isMemoryError("allocation failed")).toBe(true);
    expect(isMemoryError(new Error("std::bad_alloc"))).toBe(true);
  });
});
