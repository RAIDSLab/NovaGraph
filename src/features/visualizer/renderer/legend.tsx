import { useMemo } from "react";

import {
  CRITICAL_RGBA,
  GRADIENT_MAX_RGBA,
  GRADIENT_STOPS,
  rainbowRgba,
  type Rgba,
} from "./lib/color-lut";

import { MODE, type ColorMap, type SizeMap } from "~/igraph/types";
import { cn } from "~/lib/utils";

/** Group swatches shown before "+N more". */
const MAX_GROUP_SWATCHES = 8;
/** Distinct values tracked when counting groups on very large results. */
const MAX_TRACKED_GROUPS = 10_000;

const css = ([r, g, b, a]: Rgba) => `rgba(${r}, ${g}, ${b}, ${a})`;

const formatValue = (value: number) =>
  Number.isInteger(value)
    ? value.toLocaleString()
    : value.toLocaleString(undefined, { maximumFractionDigits: 3 });

type LegendModel = {
  colour:
    | { kind: "gradient"; low: string; high: string }
    | { kind: "single"; count: number }
    | {
        kind: "groups";
        groups: { value: number; name: string }[];
        total: number;
      }
    | { kind: "flags"; positive: number; negative: number }
    | null;
  sized: boolean;
  /** Nodes left out of the result are drawn red (unreachable). */
  missingIsCritical: boolean;
};

function nodeValues(colors: ColorMap, nodeColor?: Float32Array): number[] {
  const values: number[] = [];
  if (nodeColor && nodeColor.length > 0) {
    for (let i = 0; i < nodeColor.length; i++) {
      if (Number.isFinite(nodeColor[i])) values.push(nodeColor[i]);
    }
    return values;
  }
  for (const key in colors) {
    if (key.includes("-")) continue;
    const value = colors[key];
    if (Number.isFinite(value)) values.push(value);
  }
  return values;
}

function buildModel({
  colors,
  sizes,
  mode,
  nodeColor,
  nodeSize,
  scoreRange,
  groupNames,
}: GraphLegendProps): LegendModel {
  const sized =
    mode === MODE.SIZE_SCALAR ||
    Object.keys(sizes).length > 0 ||
    (nodeSize != null && nodeSize.some((size) => size > 0));
  const values = mode === MODE.SIZE_SCALAR ? [] : nodeValues(colors, nodeColor);
  const missingIsCritical = mode === MODE.COLOR_SHADE_ERROR;
  if (values.length === 0) return { colour: null, sized, missingIsCritical };

  if (mode === MODE.RAINBOW) {
    const distinct = new Set<number>();
    for (const value of values) {
      distinct.add(value);
      if (distinct.size >= MAX_TRACKED_GROUPS) break;
    }
    const sorted = [...distinct].sort((a, b) => a - b);
    return {
      colour: {
        kind: "groups",
        total: sorted.length,
        groups: sorted.slice(0, MAX_GROUP_SWATCHES).map((value) => ({
          value,
          name: groupNames?.[value] ?? `Group ${formatValue(value)}`,
        })),
      },
      sized,
      missingIsCritical,
    };
  }

  if (mode === MODE.COLOR_IMPORTANT) {
    return {
      colour: {
        kind: "flags",
        positive: values.filter((v) => v > 0).length,
        negative: values.filter((v) => v < 0).length,
      },
      sized,
      missingIsCritical,
    };
  }

  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  if (!(max > min)) {
    return {
      colour: { kind: "single", count: values.length },
      sized,
      missingIsCritical,
    };
  }
  return {
    colour: {
      kind: "gradient",
      low: scoreRange ? formatValue(scoreRange[0]) : "Low",
      high: scoreRange ? formatValue(scoreRange[1]) : "High",
    },
    sized,
    missingIsCritical,
  };
}

export type GraphLegendProps = {
  title: string;
  colors: ColorMap;
  sizes: SizeMap;
  mode: number;
  nodeColor?: Float32Array;
  nodeSize?: Float32Array;
  /** Raw score range (query `_score`); otherwise the bar reads Low → High. */
  scoreRange?: [number, number];
  /** Names for group colours (query `_group`). */
  groupNames?: string[];
  /** What red (left out of the result) means; "Not reached" by default. */
  missingLabel?: string;
  className?: string;
};

/** Explains what node colours and sizes mean for the active result. */
export default function GraphLegend(props: GraphLegendProps) {
  const { title, className } = props;
  const model = useMemo(
    () => buildModel(props),
    [
      props.colors,
      props.sizes,
      props.mode,
      props.nodeColor,
      props.nodeSize,
      props.scoreRange,
      props.groupNames,
    ]
  );
  if (!model.colour && !model.sized && !model.missingIsCritical) return null;
  const { colour } = model;

  return (
    <div
      className={cn(
        "pointer-events-auto max-w-64 rounded-lg border border-border bg-page/85 px-3 py-2 text-xs shadow-sm backdrop-blur",
        className
      )}
      aria-label="Legend"
    >
      <p className="mb-1.5 truncate font-medium text-typography-primary">
        {title}
      </p>
      <div className="space-y-1.5 text-typography-secondary">
        {colour?.kind === "gradient" && (
          <div>
            <div
              className="h-2 rounded-full"
              style={{
                background: `linear-gradient(to right, ${GRADIENT_STOPS[0]}, ${GRADIENT_STOPS[1]})`,
              }}
            />
            <div className="mt-0.5 flex justify-between tabular-nums">
              <span>{colour.low}</span>
              <span>{colour.high}</span>
            </div>
          </div>
        )}
        {colour?.kind === "single" && (
          <Swatch
            color={css(GRADIENT_MAX_RGBA)}
            label={`In result · ${colour.count.toLocaleString()} ${colour.count === 1 ? "node" : "nodes"}`}
          />
        )}
        {colour?.kind === "flags" && (
          <>
            {colour.positive > 0 && (
              <Swatch
                color={css(GRADIENT_MAX_RGBA)}
                label={`Highlighted · ${colour.positive.toLocaleString()}`}
              />
            )}
            {colour.negative > 0 && (
              <Swatch
                color={css(CRITICAL_RGBA)}
                label={`Flagged · ${colour.negative.toLocaleString()}`}
              />
            )}
          </>
        )}
        {colour?.kind === "groups" && (
          <>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1">
              {colour.groups.map((group) => (
                <Swatch
                  key={group.value}
                  color={css(rainbowRgba(group.value))}
                  label={group.name}
                />
              ))}
            </div>
            {colour.total > colour.groups.length && (
              <p className="text-typography-tertiary">
                +{(colour.total - colour.groups.length).toLocaleString()} more
                groups
              </p>
            )}
          </>
        )}
        {model.missingIsCritical && (
          <Swatch
            color={css(CRITICAL_RGBA)}
            label={props.missingLabel ?? "Not reached"}
          />
        )}
        {model.sized && (
          <div className="flex items-center gap-1.5">
            <span className="size-1.5 rounded-full bg-typography-tertiary" />
            <span className="size-3 rounded-full bg-typography-tertiary" />
            <span>Size shows the value</span>
          </div>
        )}
      </div>
    </div>
  );
}

function Swatch({ color, label }: { color: string; label: string }) {
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <span
        className="size-2.5 shrink-0 rounded-full"
        style={{ backgroundColor: color }}
      />
      <span className="truncate" title={label}>
        {label}
      </span>
    </div>
  );
}
