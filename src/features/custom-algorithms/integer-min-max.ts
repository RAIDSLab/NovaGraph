/**
 * `Math.min`, `Math.max` and `Math.abs` take and return f64 in
 * AssemblyScript, so
 * `const u = Math.min(edgeSource(e), edgeTarget(e))` makes `u` a float and
 * an i32 use of it fails with AS200 "Conversion from type 'f64' to 'i32'".
 * qwen3.5 9B (cut nodes) and 4B (coreness) both did this on 2026-11-23, and
 * a repair round rewrites the whole draft for a one-word fix.
 *
 * From the compiler's own diagnostics: a call on the reported line, or the
 * declaration of a variable used there that was set from such a call, is
 * rewritten to `min<i32>` / `max<i32>` / `abs<i32>` (`Math.abs` from
 * qwen3.5 9B, coreness, 2026-11-24). The caller recompiles and keeps
 * the change only when it compiles or has fewer errors, so a call that
 * really works on real numbers is never changed for good.
 */
import type { Diagnostic } from "./compile";

const FLOAT_TO_INT = /'f64' to 'i32'/;
const CALL = /\bMath\.(min|max|abs)\s*\(/g;

const toInteger = (text: string) =>
  text.replace(CALL, (_, name: string) => `${name}<i32>(`);

export function integerMinMaxFix(
  body: string,
  diagnostics: readonly Diagnostic[]
): { code: string; fixes: string[] } | null {
  const lines = body.split("\n");
  const changed = new Set<number>();
  const names = new Set<string>();
  for (const d of diagnostics) {
    if (d.code !== "AS200" || !FLOAT_TO_INT.test(d.message) || !d.line)
      continue;
    const index = d.line - 1;
    const text = lines[index] ?? "";
    if (/\bMath\.(?:min|max|abs)\s*\(/.test(text)) {
      changed.add(index);
      continue;
    }
    // The float came from a declaration elsewhere: `const u = Math.min(…)`
    // with no type, and `u` is used on the reported line.
    for (let i = 0; i < lines.length; i++) {
      const m =
        /\b(?:let|const)\s+([A-Za-z_]\w*)\s*=\s*Math\.(?:min|max|abs)\s*\(/.exec(
          lines[i]
        );
      if (m && new RegExp(`\\b${m[1]}\\b`).test(text)) {
        changed.add(i);
        names.add(m[1]);
      }
    }
  }
  if (!changed.size) return null;
  const code = lines
    .map((line, i) => (changed.has(i) ? toInteger(line) : line))
    .join("\n");
  if (code === body) return null;
  const where = names.size
    ? `for ${[...names].join(", ")}`
    : `on line ${[...changed].map((i) => i + 1).join(", ")}`;
  return {
    code,
    fixes: [
      `Wrote the integer min<i32>/max<i32>/abs<i32> instead of Math.min/Math.max/Math.abs ${where}: the Math versions return f64, and the value is used as an integer.`,
    ],
  };
}
