/** A share in [0, 1] as a whole percent; tiny non-zero shares read "<1%". */
export function percent(value: number): string {
  const p = value * 100;
  if (p > 0 && p < 1) return "<1%";
  return `${Math.round(p)}%`;
}
