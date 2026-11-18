import {
  ChevronsLeft,
  ChevronsRight,
  Search,
  Sparkles,
  Waypoints,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { observer } from "mobx-react-lite";

import {
  type BaseGraphAlgorithm,
  type BaseGraphAlgorithmResult,
} from "../implementations";
import type { GraphNode } from "../../types";
import { useStore } from "../../hooks/use-store";
import type VisualizerStore from "../../store";
import { useVisualizerUi } from "../../user-guide/ui-context";

import {
  FilteredAlgorithmList,
  UnfilteredAlgorithmList,
} from "./algorithm-list";

import { Input } from "~/components/form/input";
import {
  AiPanel,
  conversation,
  isAiAssistAvailable,
} from "~/features/ai-assist";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { Separator } from "~/components/ui/separator";
import {
  Sidebar,
  SidebarContent,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "~/components/ui/sidebar";
import { useIsMobile } from "~/hooks/use-mobile";
import { cn } from "~/lib/utils";

// The algorithm list only needs a narrow, fixed column. The AI chat reads
// better wider, and its width is the user's to drag.
const ALGORITHMS_WIDTH_PX = 288;
const AI_WIDTH_DEFAULT_PX = 416;
const AI_WIDTH_MIN_PX = 320;
const AI_WIDTH_MAX_PX = 720;
// Always leave at least this much room for the graph.
const MIN_GRAPH_ROOM_PX = 480;
const AI_WIDTH_STORAGE_KEY = "novagraph.ai-sidebar-width";

function clampAiWidth(width: number) {
  const viewportMax =
    typeof window === "undefined"
      ? AI_WIDTH_MAX_PX
      : window.innerWidth - MIN_GRAPH_ROOM_PX;
  return Math.round(
    Math.max(AI_WIDTH_MIN_PX, Math.min(width, AI_WIDTH_MAX_PX, viewportMax))
  );
}

function readStoredAiWidth() {
  try {
    const stored = Number(localStorage.getItem(AI_WIDTH_STORAGE_KEY));
    if (Number.isFinite(stored) && stored > 0) return clampAiWidth(stored);
  } catch {
    // Storage unavailable: fall back to the default.
  }
  return clampAiWidth(AI_WIDTH_DEFAULT_PX);
}

function storeAiWidth(width: number) {
  try {
    localStorage.setItem(AI_WIDTH_STORAGE_KEY, String(width));
  } catch {
    // Not persisted; the width still applies for this session.
  }
}

const AlgorithmSidebar = observer(function AlgorithmSidebar() {
  const { algorithmSidebarOpen, setAlgorithmSidebarOpen } = useVisualizerUi();
  const [aiWidth, setAiWidth] = useState(readStoredAiWidth);
  const [resizing, setResizing] = useState(false);

  const aiTab = isAiAssistAvailable() && conversation.sidebarTab === "ai";
  const width = aiTab ? aiWidth : ALGORITHMS_WIDTH_PX;

  // Keep the AI width within bounds when the window shrinks.
  useEffect(() => {
    const onResize = () => setAiWidth((w) => clampAiWidth(w));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const commitAiWidth = useCallback((next: number) => {
    const clamped = clampAiWidth(next);
    setAiWidth(clamped);
    storeAiWidth(clamped);
  }, []);

  return (
    <SidebarProvider
      name="algorithm-sidebar"
      className={cn(
        "relative isolate z-10",
        // Follow the pointer directly while dragging, without easing.
        resizing &&
          "[&_[data-slot=sidebar-container]]:transition-none [&_[data-slot=sidebar-gap]]:transition-none [&_[data-sidebar-controls]]:transition-none"
      )}
      style={{ "--sidebar-width": `${width}px` } as React.CSSProperties}
      open={algorithmSidebarOpen}
      onOpenChange={setAlgorithmSidebarOpen}
    >
      <AlgorithmSidebarWrapper
        resizeHandle={
          aiTab && algorithmSidebarOpen ? (
            <SidebarResizeHandle
              width={aiWidth}
              onResizingChange={setResizing}
              onResize={(w) => setAiWidth(clampAiWidth(w))}
              onCommit={commitAiWidth}
            />
          ) : null
        }
      />
    </SidebarProvider>
  );
});

export default AlgorithmSidebar;

function SidebarResizeHandle({
  width,
  onResize,
  onCommit,
  onResizingChange,
}: {
  width: number;
  onResize: (width: number) => void;
  onCommit: (width: number) => void;
  onResizingChange: (resizing: boolean) => void;
}) {
  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = width;
    let latest = startWidth;
    onResizingChange(true);
    document.body.style.cursor = "ew-resize";
    document.body.style.userSelect = "none";

    const onMove = (e: PointerEvent) => {
      latest = clampAiWidth(startWidth + e.clientX - startX);
      onResize(latest);
    };
    const onUp = () => {
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointercancel", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      onResizingChange(false);
      onCommit(latest);
    };
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onUp);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 64 : 16;
    if (event.key === "ArrowLeft") onCommit(width - step);
    else if (event.key === "ArrowRight") onCommit(width + step);
    else return;
    event.preventDefault();
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize AI panel"
      aria-valuenow={width}
      aria-valuemin={AI_WIDTH_MIN_PX}
      aria-valuemax={AI_WIDTH_MAX_PX}
      tabIndex={0}
      title="Drag to resize, double-click to reset"
      onPointerDown={handlePointerDown}
      onDoubleClick={() => onCommit(AI_WIDTH_DEFAULT_PX)}
      onKeyDown={handleKeyDown}
      className={cn(
        "group/resize absolute top-0 -right-1.5 z-30 h-full w-3 cursor-ew-resize",
        "focus-visible:outline-none"
      )}
    >
      <div className="mx-auto h-full w-0.5 bg-transparent transition-colors group-hover/resize:bg-border group-focus-visible/resize:bg-primary group-active/resize:bg-primary" />
    </div>
  );
}

const AlgorithmSidebarWrapper = observer(function AlgorithmSidebarWrapper({
  resizeHandle,
}: {
  resizeHandle: React.ReactNode;
}) {
  const isMobile = useIsMobile();
  const { open, openMobile, setOpenMobile } = useSidebar();
  const { algorithmSidebarOpen, revealId, revealAction } = useVisualizerUi();
  const prevOpen = useRef(algorithmSidebarOpen);

  const { controller, database, setActiveAlgorithm, setActiveResponse } =
    useStore();

  useEffect(() => {
    const becameOpen = algorithmSidebarOpen && !prevOpen.current;
    prevOpen.current = algorithmSidebarOpen;
    if ((becameOpen || revealAction === "open-algorithms") && isMobile) {
      setOpenMobile(true);
    }
  }, [algorithmSidebarOpen, isMobile, revealAction, revealId, setOpenMobile]);

  return (
    <>
      <Sidebar side="left" data-guide="algorithms">
        <AlgorithmSidebarContent
          controller={controller}
          open={isMobile ? openMobile : open}
          nodes={database?.graph.nodes ?? []}
          setActiveAlgorithm={setActiveAlgorithm}
          setActiveResponse={setActiveResponse}
        />
        {resizeHandle}
      </Sidebar>
      <AlgorithmSidebarControls open={isMobile ? openMobile : open} />
    </>
  );
});

const AlgorithmSidebarContent = observer(function AlgorithmSidebarContent({
  controller,
  open,
  nodes,
  setActiveAlgorithm,
  setActiveResponse,
}: {
  controller: VisualizerStore["controller"];
  open: boolean;
  nodes: GraphNode[];
  setActiveAlgorithm: (a: BaseGraphAlgorithm | null) => void;
  setActiveResponse: (a: BaseGraphAlgorithmResult | null) => void;
}) {
  const [searchText, setSearchText] = useState("");

  const algorithms = (
    <>
      {/* Search Bar */}
      <SearchBar
        searchText={searchText}
        setSearchText={setSearchText}
        disabled={!open}
        inert={!open}
      />
      {/* Algorithm List */}
      {!!searchText ? (
        <FilteredAlgorithmList
          controller={controller}
          searchText={searchText}
          nodes={nodes}
          setActiveAlgorithm={setActiveAlgorithm}
          setActiveResponse={setActiveResponse}
          isCollapsed={!open}
        />
      ) : (
        <UnfilteredAlgorithmList
          controller={controller}
          nodes={nodes}
          setActiveAlgorithm={setActiveAlgorithm}
          setActiveResponse={setActiveResponse}
          isCollapsed={!open}
        />
      )}
    </>
  );

  const shell =
    "h-screen p-6 flex flex-col gap-4 bg-gradient-to-br from-neutral-low/20 to-neutral/20";

  if (!isAiAssistAvailable()) {
    return <SidebarContent className={shell}>{algorithms}</SidebarContent>;
  }

  // Both panels stay mounted so switching keeps the scroll position, the
  // search text and a half-written question.
  const tab = conversation.sidebarTab;
  return (
    // The tabbed layout must not scroll as a whole: the tab bar and the AI
    // composer stay put, and each panel scrolls inside itself.
    <SidebarContent className={cn(shell, "h-full overflow-hidden px-4 py-5")}>
      <Tabs
        value={tab}
        onValueChange={(value) =>
          conversation.setSidebarTab(value as "algorithms" | "ai")
        }
        className="min-h-0 flex-1 gap-4"
      >
        <TabsList className="w-full border border-border" inert={!open}>
          <TabsTrigger
            value="algorithms"
            className="data-[state=active]:bg-neutral-low"
          >
            Algorithms
          </TabsTrigger>
          <TabsTrigger
            value="ai"
            className="gap-1 data-[state=active]:bg-neutral-low"
          >
            <Sparkles className="h-3.5 w-3.5" />
            AI
          </TabsTrigger>
        </TabsList>
        <TabsContent
          value="algorithms"
          forceMount
          className="flex min-h-0 flex-col gap-4 data-[state=inactive]:hidden"
        >
          {algorithms}
        </TabsContent>
        <TabsContent
          value="ai"
          forceMount
          className="flex min-h-0 flex-col data-[state=inactive]:hidden"
          inert={!open}
        >
          <AiPanel active={open && tab === "ai"} />
        </TabsContent>
      </Tabs>
    </SidebarContent>
  );
});

function SearchBar({
  searchText,
  setSearchText,
  className,
  ...props
}: React.ComponentProps<"input"> & {
  searchText: string;
  setSearchText: (s: string) => void;
}) {
  return (
    <div
      className={cn(
        "px-2 py-1 flex items-center gap-1 border border-border rounded-md",
        className
      )}
    >
      <Search className="w-4 h-4" />
      <Input
        id="algorithm-search-bar"
        type="text"
        variant="ghost"
        value={searchText}
        onChange={(e) => setSearchText(e.target.value)}
        placeholder="Search for Algorithms..."
        autoFocus
        {...props}
      />
    </div>
  );
}

function AlgorithmSidebarControls({ open }: { open: boolean }) {
  const isMobile = useIsMobile();

  return (
    <div
      data-sidebar-controls
      className={`bg-page isolate overflow-hidden before:absolute before:bg-gradient-to-br before:from-neutral-low/20 before:to-neutral/20 before:inset-0 before:-z-10 p-2 flex flex-col items-center gap-2 h-max absolute top-20 z-20 ${
        !open || isMobile ? "left-0" : "left-[calc(var(--sidebar-width))]"
      } transition-all duration-200 ease-linear border border-l-transparent border-border rounded-tr-md rounded-br-md`}
    >
      <SidebarTrigger size="icon" title="Open Algorithm Sidebar">
        {!open || isMobile ? (
          <ChevronsRight className="w-6 h-6" />
        ) : (
          <ChevronsLeft className="w-6 h-6" />
        )}
      </SidebarTrigger>
      <Separator />
      <Waypoints className="w-6 h-6" />
    </div>
  );
}
