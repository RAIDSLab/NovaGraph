import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronUp, ChevronDown, Sparkles } from "lucide-react";
import { observer } from "mobx-react-lite";
import { toast } from "sonner";

import { useStore } from "../hooks/use-store";
import { convertQueryToVisualizationResult } from "../queries";
import { isReadOnlyCypher } from "../queries/cypher-text";
import type { ExecuteQueryResult } from "../types";
import { useVisualizerUi } from "../user-guide/ui-context";

import { shouldKeepCanvasOnQueryError } from "./query-error";
import AlgorithmCodeTabContent from "./algorithm-code";
import CypherTabContent from "./cypher";
import OutputTabContent from "./output";
import CodeOutputTabs from "./tabs";
import { DrawerActionsSlotContext } from "./actions-slot";

import { cn } from "~/lib/utils";
import { Button } from "~/components/ui/button";
import { Tabs, TabsContent } from "~/components/ui/tabs";
import { conversation, isAiAssistAvailable } from "~/features/ai-assist";
import {
  fixQuestion,
  queryIssue,
  type QueryIssue,
} from "~/features/ai-assist/query-fix";

const DEFAULT_DRAWER_HEIGHT_PX = 500;
const MIN_DRAWER_HEIGHT_PX = 250;
const MIN_GRAPH_HEIGHT_PX = 250;

const CodeOutputDrawer = observer(({ className }: { className?: string }) => {
  const {
    database,
    setCypher,
    setGraphState,
    setActiveResponse,
    databaseDrawerStateMap,
    controller,
    cypherDraftRevision,
    algorithmDraftRevision,
    codeRunRequest,
    takeCodeRunRequest,
  } = useStore();
  const { outputDrawerOpen, setOutputDrawerOpen, setAlgorithmSidebarOpen } =
    useVisualizerUi();
  const { cypher, activeAlgorithm, activeResponse } =
    databaseDrawerStateMap[database!.name];

  // States
  const [tabValue, setTabValue] = useState("cypher");
  const [drawerHeight, setDrawerHeight] = useState(DEFAULT_DRAWER_HEIGHT_PX);
  const [isResizing, setIsResizing] = useState(false);
  const drawerRef = useRef<HTMLDivElement>(null);
  const [actionsSlot, setActionsSlot] = useState<HTMLDivElement | null>(null);

  const showCodeTab = database!.persistent;

  const clampDrawerHeight = useCallback((height: number) => {
    const container = drawerRef.current?.parentElement;
    const maxHeight = container
      ? container.getBoundingClientRect().height - MIN_GRAPH_HEIGHT_PX
      : DEFAULT_DRAWER_HEIGHT_PX * 2;
    return Math.min(
      Math.max(height, MIN_DRAWER_HEIGHT_PX),
      Math.max(maxHeight, MIN_DRAWER_HEIGHT_PX)
    );
  }, []);

  const handleResizeStart = useCallback((event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setIsResizing(true);
  }, []);

  useEffect(() => {
    if (!isResizing) return;

    const handleMouseMove = (event: MouseEvent) => {
      const container = drawerRef.current?.parentElement;
      if (!container) return;
      const containerBottom = container.getBoundingClientRect().bottom;
      setDrawerHeight(clampDrawerHeight(containerBottom - event.clientY));
    };

    const handleMouseUp = () => {
      setIsResizing(false);
    };

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
    document.body.style.cursor = "ns-resize";
    document.body.style.userSelect = "none";

    return () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, [isResizing, clampDrawerHeight]);

  // Default to open when response internal value is changed
  useEffect(() => {
    if (!!activeResponse) {
      setOutputDrawerOpen(true);
      setDrawerHeight((height) => Math.max(height, DEFAULT_DRAWER_HEIGHT_PX));
      setTabValue("output");
    } else {
      setTabValue(showCodeTab ? "cypher" : "output");
    }
  }, [activeResponse, activeAlgorithm, showCodeTab, setOutputDrawerOpen]);

  // A Cypher draft placed in the editor from outside (AI assist): show it.
  // Declared after the effect above so it wins when both run in one commit.
  useEffect(() => {
    if (cypherDraftRevision === 0 || !showCodeTab) return;
    setOutputDrawerOpen(true);
    setTabValue("cypher");
  }, [cypherDraftRevision, showCodeTab, setOutputDrawerOpen]);

  // An algorithm draft placed in the Code tab from outside (AI assist).
  useEffect(() => {
    if (algorithmDraftRevision === 0 || !showCodeTab) return;
    setOutputDrawerOpen(true);
    setTabValue("code");
  }, [algorithmDraftRevision, showCodeTab, setOutputDrawerOpen]);

  // An error or an empty result from the last query run, offered to AI
  // assist. Shown above both tabs: a run switches to Output.
  const [issue, setIssue] = useState<QueryIssue | null>(null);
  useEffect(() => {
    if (issue && issue.query.trim() !== cypher.trim()) setIssue(null);
  }, [cypher, issue]);
  useEffect(() => {
    if (activeAlgorithm) setIssue(null);
  }, [activeAlgorithm]);

  const onQuery = (result: ExecuteQueryResult) => {
    const visualizationResult = convertQueryToVisualizationResult(result);
    setActiveResponse(visualizationResult);
    setIssue(isAiAssistAvailable() ? queryIssue(cypher, result) : null);
  };

  const onSuccessQuery = (result: ExecuteQueryResult, query: string) => {
    setGraphState(
      {
        nodes: result.nodes,
        edges: result.edges,
        nodeTables: result.nodeTables,
        edgeTables: result.edgeTables,
        // Preserve current directed flag (result.directed is added in MainController)
        directed: (result as any).directed ?? database.graph.directed,
      },
      // A read leaves the graph as it was: earlier results stay current.
      { edited: !isReadOnlyCypher(query) }
    );
    onQuery(result);
    toast.success("Query executed successfully!");
  };

  // A query an approved AI assist plan runs, as the Run button would.
  useEffect(() => {
    if (!codeRunRequest) return;
    const request = takeCodeRunRequest();
    if (!request) return;
    void (async () => {
      try {
        // Typed as the editor's Run button types it (see CypherTabContent).
        const result = (await controller.db.executeCliQuery(
          request.query
        )) as ExecuteQueryResult;
        if (result.success) {
          onSuccessQuery(result, request.query);
          request.done({ ok: true });
        } else {
          onErrorQuery(result, request.query);
          const message = (result.failedQueries ?? [])
            .map((failed: { message?: string }) => failed.message)
            .filter(Boolean)
            .join("; ");
          request.done({ ok: false, message: message || "The query failed." });
        }
      } catch (error) {
        request.done({ ok: false, message: String(error) });
      }
    })();
    // Runs once per request; the handlers read the current state.
  }, [codeRunRequest]);

  const onErrorQuery = (result: ExecuteQueryResult, query: string) => {
    if (!shouldKeepCanvasOnQueryError(result)) {
      setGraphState(
        {
          nodes: result.nodes,
          edges: result.edges,
          nodeTables: result.nodeTables,
          edgeTables: result.edgeTables,
          directed: (result as any).directed ?? database.graph.directed,
        },
        // Statements before the failing one may have written.
        { edited: !isReadOnlyCypher(query) }
      );
    }
    onQuery(result);
    toast.error("Some queries failed", {
      action: {
        label: "See problems",
        onClick: () => setTabValue("problems"),
      },
    });
  };

  return (
    <div
      ref={drawerRef}
      style={
        {
          "--drawer-height": `${drawerHeight}px`,
        } as React.CSSProperties
      }
      className={cn(
        "bg-gradient-to-br from-neutral-low/20 to-neutral/20",
        className
      )}
    >
      <div
        className={cn(
          "relative",
          !isResizing && "transition-all duration-250 ease-in-out",
          outputDrawerOpen ? "h-[var(--drawer-height)]" : "h-12"
        )}
      >
        {outputDrawerOpen && (
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize code output panel"
            className={cn(
              "absolute -top-1 left-0 right-0 z-10 flex h-2 items-center justify-center",
              "cursor-ns-resize touch-none",
              "hover:bg-neutral-low/60 active:bg-neutral-low"
            )}
            onMouseDown={handleResizeStart}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="h-1 w-10 rounded-full bg-border" />
          </div>
        )}

        <Tabs
          value={showCodeTab ? tabValue : "output"}
          onValueChange={(value) => {
            setTabValue(value);
            setOutputDrawerOpen(true);
          }}
          className="h-full gap-0"
        >
          {/* Header: tab switcher, the active tab's buttons, collapse toggle */}
          <div
            data-guide="output"
            className="flex h-12 shrink-0 cursor-pointer items-center gap-2 border-t border-b border-border px-3 hover:bg-neutral-low/40"
            onClick={() => setOutputDrawerOpen(!outputDrawerOpen)}
          >
            <div onClick={(event) => event.stopPropagation()}>
              {showCodeTab ? (
                <CodeOutputTabs enableOutput={!!activeResponse} />
              ) : (
                <span className="px-2 text-sm font-medium text-typography-primary">
                  Output
                </span>
              )}
            </div>
            <div className="flex-1" />
            <div
              ref={setActionsSlot}
              className="flex min-w-0 items-center gap-2 empty:hidden"
              onClick={(event) => event.stopPropagation()}
            />
            <Button
              variant="ghost"
              size="sm"
              className="h-7 w-7 shrink-0 p-0 text-typography-primary hover:text-typography-secondary"
              title={outputDrawerOpen ? "Collapse panel" : "Expand panel"}
            >
              {outputDrawerOpen ? (
                <ChevronDown className="h-4 w-4" />
              ) : (
                <ChevronUp className="h-4 w-4" />
              )}
            </Button>
          </div>

          {/* Content */}
          {outputDrawerOpen && (
            <DrawerActionsSlotContext.Provider value={actionsSlot}>
              <div className="flex h-[calc(var(--drawer-height)-48px)] min-h-0 flex-col gap-2 overflow-hidden px-4 pt-2 pb-3">
                {issue && (
                  <div
                    role="status"
                    className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm"
                  >
                    <span className="min-w-0 flex-1 text-typography-secondary">
                      {issue.kind === "error"
                        ? "The query failed."
                        : "The query ran but returned no rows."}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1"
                      onClick={() => {
                        conversation.requestFix(fixQuestion(issue));
                        setAlgorithmSidebarOpen(true);
                      }}
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Ask AI to fix
                    </Button>
                  </div>
                )}
                {showCodeTab && (
                  <>
                    <TabsContent
                      value="cypher"
                      className="flex min-h-0 flex-col overflow-hidden"
                    >
                      <CypherTabContent
                        cypher={cypher}
                        setCypher={setCypher}
                        // Use CLI wrapper to support UNDIRECTED DSL on undirected graphs
                        runQuery={controller.db.executeCliQuery.bind(
                          controller.db
                        )}
                        onSuccessQuery={onSuccessQuery}
                        onErrorQuery={onErrorQuery}
                      />
                    </TabsContent>
                    <TabsContent
                      value="code"
                      className="flex min-h-0 flex-col overflow-hidden"
                    >
                      <AlgorithmCodeTabContent />
                    </TabsContent>
                  </>
                )}
                {/* Content for Output */}
                <TabsContent
                  value="output"
                  className="flex min-h-0 flex-1 flex-col overflow-hidden"
                >
                  <OutputTabContent
                    activeAlgorithm={activeAlgorithm}
                    activeResponse={activeResponse}
                  />
                </TabsContent>
              </div>
            </DrawerActionsSlotContext.Provider>
          )}
        </Tabs>
      </div>
    </div>
  );
});

export default CodeOutputDrawer;
