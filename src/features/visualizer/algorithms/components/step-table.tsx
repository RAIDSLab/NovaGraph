import type { RowComponentProps } from "react-window";

import { ClickableNodeLabel } from "./clickable-node-label";

import { cn } from "~/lib/utils";

export type PathStep = {
  from: string;
  to: string;
  weight?: number;
  /** Shown as the step number when given (random walk), else row order. */
  step?: number;
};

const columns = "3rem minmax(0, 1fr) 5.5rem 6.5rem";
const cell = "flex min-w-0 items-center px-3";

const format = (value: number) =>
  Number.isInteger(value) ? String(value) : value.toFixed(2);

/**
 * A walk or path as one compact row per edge: step, from → to, the edge's
 * weight (1 when unweighted) and the running total. Row 0 is the header,
 * so pass `rowCount={path.length + 1}`.
 */
export function StepTableRow({
  index,
  style,
  path,
  cumulative,
}: RowComponentProps<{ path: PathStep[]; cumulative: number[] }>) {
  if (index === 0) {
    return (
      <div
        style={{ ...style, gridTemplateColumns: columns }}
        className="grid bg-tabdock text-sm font-medium text-typography-secondary"
      >
        <span className={cell}>Step</span>
        <span className={cell}>Edge</span>
        <span className={cn(cell, "justify-end")}>Weight</span>
        <span className={cn(cell, "justify-end")}>Total</span>
      </div>
    );
  }

  const i = index - 1;
  const step = path[i];
  return (
    <div
      style={{ ...style, gridTemplateColumns: columns }}
      className="grid text-base not-odd:bg-neutral-low/50"
    >
      <span className={cn(cell, "tabular-nums text-typography-secondary")}>
        {step.step ?? index}
      </span>
      <span className={cn(cell, "gap-1 py-1")}>
        <ClickableNodeLabel
          label={step.from}
          variant="chip"
          className="max-w-[45%] truncate whitespace-nowrap"
        />
        <span className="shrink-0 text-typography-tertiary">→</span>
        <ClickableNodeLabel
          label={step.to}
          variant="chip"
          className="max-w-[45%] truncate whitespace-nowrap"
        />
      </span>
      <span className={cn(cell, "justify-end tabular-nums")}>
        +{format(step.weight ?? 1)}
      </span>
      <span className={cn(cell, "justify-end font-medium tabular-nums")}>
        {cumulative[i] !== undefined ? format(cumulative[i]) : "—"}
      </span>
    </div>
  );
}
