import { useCosmograph, type CosmographRef } from "@cosmograph/react";
import {
  Fragment,
  useCallback,
  type Dispatch,
  type ReactNode,
  type PointerEvent,
  type SetStateAction,
} from "react";
import {
  Pause,
  Play,
  RotateCcw,
  Shrink,
  Tag,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

import type { GraphEdge, GraphNode } from "../types";

import { useZoomControls } from "./hooks/use-zoom-controls";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "~/components/ui/tooltip";

const activate = (
  event: PointerEvent<HTMLButtonElement>,
  action: () => void
) => {
  if (event.button !== 0) return;
  event.preventDefault();
  event.stopPropagation();
  action();
};

export default function GraphRendererFooter({
  getCosmograph,
  isSimulationPaused,
  setIsSimulationPaused,
  showDynamicLabels,
  setShowDynamicLabels,
}: {
  getCosmograph: () => CosmographRef<GraphNode, GraphEdge> | null | undefined;
  isSimulationPaused: boolean;
  setIsSimulationPaused: Dispatch<SetStateAction<boolean>>;
  showDynamicLabels: boolean;
  setShowDynamicLabels: Dispatch<SetStateAction<boolean>>;
}) {
  const { cosmograph } = useCosmograph<GraphNode, GraphEdge>() ?? {};
  const resolveGraph = useCallback(
    () => cosmograph ?? getCosmograph(),
    [cosmograph, getCosmograph]
  );
  const { fitToScreen, zoomIn, zoomOut } = useZoomControls(resolveGraph);

  const tools: {
    label: string;
    icon: ReactNode;
    action: () => void;
    pressed?: boolean;
  }[][] = [
    [
      {
        label: isSimulationPaused ? "Resume layout" : "Pause layout",
        icon: isSimulationPaused ? <Play /> : <Pause />,
        action: () => setIsSimulationPaused((prev) => !prev),
      },
      {
        label: "Restart layout",
        icon: <RotateCcw />,
        action: () => getCosmograph()?.create(),
      },
    ],
    [
      { label: "Zoom out", icon: <ZoomOut />, action: zoomOut },
      { label: "Zoom in", icon: <ZoomIn />, action: zoomIn },
      { label: "Fit graph to view", icon: <Shrink />, action: fitToScreen },
    ],
    [
      {
        label: showDynamicLabels ? "Hide node labels" : "Show node labels",
        icon: <Tag />,
        action: () => setShowDynamicLabels((prev) => !prev),
        pressed: showDynamicLabels,
      },
    ],
  ];

  return (
    <div
      data-zoom-bar="v2"
      className="pointer-events-none absolute right-4 bottom-4 z-30"
    >
      <div
        role="toolbar"
        aria-label="Canvas controls"
        className="pointer-events-auto flex items-center gap-0.5 rounded-lg border border-border bg-page/85 p-0.5 shadow-sm backdrop-blur"
      >
        {tools.map((group, index) => (
          <Fragment key={index}>
            {index > 0 && <div className="mx-0.5 h-5 w-px bg-border" />}
            {group.map((tool) => (
              <Tooltip key={tool.label}>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className={cn(
                      "size-8",
                      tool.pressed && "bg-primary-low text-primary"
                    )}
                    aria-label={tool.label}
                    aria-pressed={tool.pressed}
                    onPointerDown={(event) => activate(event, tool.action)}
                  >
                    {tool.icon}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{tool.label}</TooltipContent>
              </Tooltip>
            ))}
          </Fragment>
        ))}
      </div>
    </div>
  );
}
