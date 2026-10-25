export function collectResultTransfers(value: unknown): Transferable[] {
  const seen = new Set<ArrayBuffer>();
  const out: Transferable[] = [];

  const visit = (current: unknown, depth: number) => {
    if (current == null || depth > 6) return;
    if (ArrayBuffer.isView(current)) {
      const buffer = current.buffer;
      if (buffer instanceof ArrayBuffer && !seen.has(buffer)) {
        seen.add(buffer);
        out.push(buffer);
      }
      return;
    }
    if (Array.isArray(current)) {
      for (const item of current) visit(item, depth + 1);
      return;
    }
    if (typeof current === "object") {
      for (const key of Object.keys(current)) {
        visit((current as Record<string, unknown>)[key], depth + 1);
      }
    }
  };

  visit(value, 0);
  return out;
}
