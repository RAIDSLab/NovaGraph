const WASM_MEMORY_LIMIT =
  /cannot enlarge memory|maximum memory|out of memory|allocation failed|failed to allocate/i;

export function describeWasmMemoryError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (!WASM_MEMORY_LIMIT.test(message)) return message;
  return `The graph reached the WASM memory limit (2GiB). ${message}`;
}
