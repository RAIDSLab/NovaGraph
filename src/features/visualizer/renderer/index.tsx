import {
  Cosmograph,
  CosmographProvider,
  useCosmograph,
  type CosmographRef,
} from "@cosmograph/react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type SetStateAction,
} from "react";
import { observer } from "mobx-react-lite";

import type { GraphEdge, GraphNode } from "../types";
import { useStore } from "../hooks/use-store";
import {
  buildLabelToIdMap,
  deriveSliceColorMap,
  resolveLabel,
} from "../layer-slice";
import LayerSliceControls from "../layer-slice/LayerSliceControls";
import { useCompareComputation } from "../compare/use-compare-computation";

import GraphRendererHeader from "./header";
import GraphRendererFooter from "./footer";
import { useGraphRendererHelpers } from "./hooks/use-graph-renderer-helpers";
import { useZoomControls } from "./hooks/use-zoom-controls";
import NodeMetadata from "./node-metadata";
import GraphLegend from "./legend";
import {
  ALGORITHM_RENDER_DONE_EVENT,
  ALGORITHM_RUN_STATE_EVENT,
  FOCUS_NODE_EVENT,
  HOVER_NODE_EVENT,
  type AlgorithmRenderDoneDetail,
  type AlgorithmRunStateDetail,
  type FocusNodeDetail,
  type HoverNodeDetail,
} from "./events";
import { RENDER_DEFAULTS, SIMULATION_DEFAULTS } from "./constant";
import { simulationPauseAfterGraphChange } from "./simulation-pause";

import { cn } from "~/lib/utils";
import { MODE, type ColorMap, type SizeMap } from "~/igraph/types";

/** Neighbour labels shown on the canvas for a clicked node. */
const MAX_NEIGHBOR_LABELS = 30;
/** Delays (ms) after a pan, zoom or click before re-picking those labels. */
const NEIGHBOR_LABEL_PICK_DELAYS = [150, 800];
/** While the layout runs, labels are re-picked at most this often (ms). */
const NEIGHBOR_LABEL_TICK_INTERVAL = 1000;

const GraphRenderer = observer(({ className }: { className?: string }) => {
  const { database } = useStore();
  const { nodes, edges } = database.graph;

  return (
    <CosmographProvider key={database.name} nodes={nodes} links={edges}>
      <GraphCanvas className={className} />
    </CosmographProvider>
  );
});

const GraphCanvas = observer(({ className }: { className?: string }) => {
  const {
    database,
    gravity,
    nodeSizeScale,
    databaseDrawerStateMap,
    largeGraphEdgeThreshold,
    defaultShowDynamicLabels,
    linkVisibilityDistanceNear,
    linkVisibilityDistanceFar,
    simulationDecay,
    autoPauseOnSimulationEnd,
    graphRevision,
  } = useStore();
  const {
    activeResponse,
    activeAlgorithm,
    activeGraphRevision,
    layerSlice,
    runHistory,
    baselineIndex,
    diffHighlight,
  } = databaseDrawerStateMap[database!.name];

  const { nodes, edges, nodesMap, nodeTables, directed } = database.graph;

  const baseline = diffHighlight ? runHistory[baselineIndex] : undefined;
  const compareComputation = useCompareComputation({
    previousSummary: baseline?.summary,
    previousAlgorithm: baseline?.algorithm,
    previousRevisionMatches: baseline
      ? baseline.graphRevision === graphRevision
      : false,
    currentResponse: diffHighlight ? activeResponse : null,
    currentAlgorithm: activeAlgorithm,
    currentRevisionMatches: activeGraphRevision === graphRevision,
    nodes,
  });
  const diffCategories = compareComputation?.diff.categories ?? null;

  const { sizes, colors, mode, nodeColorBuffer, nodeSizeBuffer } =
    useMemo(() => {
      const result: {
        sizes: SizeMap;
        colors: ColorMap;
        mode: number;
        nodeColorBuffer?: Float32Array;
        nodeSizeBuffer?: Float32Array;
      } = {
        sizes: {},
        colors: {},
        mode: MODE.COLOR_SHADE_DEFAULT,
      };
      if (layerSlice?.active && layerSlice.steps.length > 0) {
        const derived = deriveSliceColorMap(
          layerSlice.steps,
          layerSlice.currentIndex
        );
        result.colors = derived.colorMap;
        result.mode = derived.mode;
        return result;
      }
      if (!!activeResponse) {
        !!activeResponse.sizeMap && (result.sizes = activeResponse.sizeMap);
        result.colors = activeResponse.colorMap ?? {};
        result.mode = activeResponse.mode;
        result.nodeColorBuffer = activeResponse.nodeColor;
        result.nodeSizeBuffer = activeResponse.nodeSize;
      }
      return result;
    }, [activeResponse, layerSlice]);

  // Cosmograph's ref only updates on first mount, and context can briefly hold a
  // wrapper whose inner cosmos Graph has not been created (or was destroy()'d).
  const cosmographRef = useRef<CosmographRef<GraphNode, GraphEdge> | null>(
    null
  );
  const liveGraphRef = useRef<CosmographRef<GraphNode, GraphEdge> | null>(null);
  const { cosmograph } = useCosmograph<GraphNode, GraphEdge>() ?? {};
  if (cosmograph) liveGraphRef.current = cosmograph;
  const getCosmograph = useCallback(() => {
    const fromContext = cosmograph ?? liveGraphRef.current;
    const fromRef = cosmographRef.current;
    if (fromContext?.cosmos) return fromContext;
    if (fromRef?.cosmos) return fromRef;
    return fromContext ?? fromRef ?? null;
  }, [cosmograph]);

  const isLargeGraph = edges.length > largeGraphEdgeThreshold;

  // States
  const [isSimulationPaused, setIsSimulationPaused] = useState(true);
  const [showDynamicLabels, setShowDynamicLabels] = useState(
    defaultShowDynamicLabels && !isLargeGraph
  );
  const [clickedNode, setClickedNode] = useState<GraphNode | null>(null);
  const forcedPauseByAlgorithmRef = useRef(false);
  const pausedBeforeAlgorithmRef = useRef<boolean | null>(null);
  const activeRunIdRef = useRef<string | null>(null);
  const wasLargeGraphRef = useRef(false);
  const userStartedLargeGraphRef = useRef(false);
  const [graphMountKey, setGraphMountKey] = useState(0);

  // Hooks
  const { nodeSize, nodeColor, linkColor, linkWidth } = useGraphRendererHelpers(
    {
      nodes,
      edges,
      mode,
      colors,
      sizes,
      nodeColor: nodeColorBuffer,
      nodeSize: nodeSizeBuffer,
      directed: database.graph.directed,
      diffCategories,
    }
  );
  const { zoomToNode } = useZoomControls(getCosmograph);

  const legendTitle = layerSlice?.active
    ? "Layer slice"
    : activeResponse?.type === "query"
      ? "Query result"
      : (activeAlgorithm?.title ?? "Result");

  const disableSimulation = isLargeGraph && isSimulationPaused;

  // Labels still follow the latest graph. Pause does not: a new array on an
  // already-large graph must not cancel Play.
  useEffect(() => {
    setShowDynamicLabels(defaultShowDynamicLabels && !isLargeGraph);
  }, [nodes, edges, isLargeGraph, defaultShowDynamicLabels]);

  useEffect(() => {
    const decision = simulationPauseAfterGraphChange({
      isLargeGraph,
      wasLargeGraph: wasLargeGraphRef.current,
      userStartedLargeGraph: userStartedLargeGraphRef.current,
    });
    wasLargeGraphRef.current = isLargeGraph;
    userStartedLargeGraphRef.current = decision.userStartedLargeGraph;
    if (decision.paused != null) setIsSimulationPaused(decision.paused);
  }, [nodes, edges, isLargeGraph]);

  const setSimulationPaused = useCallback(
    (value: SetStateAction<boolean>) => {
      setIsSimulationPaused((prev) => {
        const next = typeof value === "function" ? value(prev) : value;
        if (isLargeGraph && !forcedPauseByAlgorithmRef.current) {
          userStartedLargeGraphRef.current = !next;
        }
        return next;
      });
    },
    [isLargeGraph]
  );

  const prevDisableSimulationRef = useRef(disableSimulation);
  useEffect(() => {
    if (
      prevDisableSimulationRef.current &&
      !disableSimulation &&
      isLargeGraph
    ) {
      setGraphMountKey((key) => key + 1);
    }
    prevDisableSimulationRef.current = disableSimulation;
  }, [disableSimulation, isLargeGraph]);

  // Start/pause simulation based on isSimulationPaused state
  useEffect(() => {
    const graph = getCosmograph();
    if (isSimulationPaused) {
      graph?.pause();
    } else {
      graph?.start();
    }
  }, [getCosmograph, isSimulationPaused, graphMountKey]);

  // Auto-pause when the simulation has cooled down, unless the algorithm run
  // handshake has currently forced the pause state (managed elsewhere).
  const handleSimulationEnd = useCallback(() => {
    if (forcedPauseByAlgorithmRef.current) return;
    if (!autoPauseOnSimulationEnd) return;
    userStartedLargeGraphRef.current = false;
    setIsSimulationPaused(true);
  }, [autoPauseOnSimulationEnd]);

  const pixelRatio = useMemo(() => {
    if (typeof window === "undefined") return RENDER_DEFAULTS.PIXEL_RATIO_CAP;
    return Math.min(
      window.devicePixelRatio || 1,
      RENDER_DEFAULTS.PIXEL_RATIO_CAP
    );
  }, []);

  useEffect(() => {
    const handleAlgorithmState = (event: Event) => {
      const detail =
        (event as CustomEvent<AlgorithmRunStateDetail>).detail ?? null;
      if (!detail) return;

      if (detail.running) {
        activeRunIdRef.current = detail.runId ?? null;
        if (!forcedPauseByAlgorithmRef.current) {
          pausedBeforeAlgorithmRef.current = isSimulationPaused;
          forcedPauseByAlgorithmRef.current = true;
        }
        setIsSimulationPaused(true);
        return;
      }

      if (forcedPauseByAlgorithmRef.current) {
        const shouldStayPaused = pausedBeforeAlgorithmRef.current ?? false;
        setIsSimulationPaused(shouldStayPaused);
        pausedBeforeAlgorithmRef.current = null;
        forcedPauseByAlgorithmRef.current = false;
      }
      activeRunIdRef.current = null;
    };

    window.addEventListener(ALGORITHM_RUN_STATE_EVENT, handleAlgorithmState);
    return () =>
      window.removeEventListener(
        ALGORITHM_RUN_STATE_EVENT,
        handleAlgorithmState
      );
  }, [isSimulationPaused]);

  useEffect(() => {
    const pendingRunId = activeRunIdRef.current;
    if (!pendingRunId || !activeResponse) return;

    // Wait for two frames so the algorithm result has reached the canvas.
    let raf2: number | null = null;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        window.dispatchEvent(
          new CustomEvent<AlgorithmRenderDoneDetail>(
            ALGORITHM_RENDER_DONE_EVENT,
            {
              detail: { runId: pendingRunId },
            }
          )
        );
      });
    });

    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2 !== null) {
        window.cancelAnimationFrame(raf2);
      }
    };
  }, [activeResponse, nodes, edges]);

  // Compute outgoing edges only for the selected node to avoid full O(E)
  // adjacency rebuilding on every render/data change.
  const clickedNodeOutgoingEdges = useMemo(() => {
    if (!clickedNode) return [] as [GraphNode, GraphEdge][];
    const selectedNodeId = clickedNode.id;
    const outgoingEdges: [GraphNode, GraphEdge][] = [];

    for (let i = 0; i < edges.length; i++) {
      const edge = edges[i];

      if (edge.source === selectedNodeId) {
        const target = nodesMap.get(edge.target);
        if (target) outgoingEdges.push([target, edge]);
      }

      if (
        !directed &&
        edge.target === selectedNodeId &&
        edge.source !== selectedNodeId
      ) {
        const source = nodesMap.get(edge.source);
        if (source) outgoingEdges.push([source, edge]);
      }
    }

    return outgoingEdges;
  }, [clickedNode, nodesMap, edges, directed]);

  // Canvas labels for a clicked node: the node itself plus up to
  // MAX_NEIGHBOR_LABELS of its 1-hop neighbours (incoming and outgoing). A hub
  // can have hundreds of neighbours, and labelling all of them hides the graph;
  // the sidebar's Edges list still has every one. Neighbours are ranked by
  // degree here, and the ones inside the visible canvas are picked below.
  const rankedNeighbors = useMemo(() => {
    if (!clickedNode) return [] as GraphNode[];

    const selectedNodeId = clickedNode.id;
    const neighborIds = new Set<string>();

    for (let i = 0; i < edges.length; i++) {
      const edge = edges[i];
      if (edge.source === selectedNodeId) neighborIds.add(edge.target);
      if (edge.target === selectedNodeId) neighborIds.add(edge.source);
    }
    neighborIds.delete(selectedNodeId);

    let ranked = [...neighborIds];
    if (ranked.length > MAX_NEIGHBOR_LABELS) {
      const degree = new Map<string, number>();
      for (const id of ranked) degree.set(id, 0);
      for (let i = 0; i < edges.length; i++) {
        const { source, target } = edges[i];
        const s = degree.get(source);
        if (s !== undefined) degree.set(source, s + 1);
        if (target !== source) {
          const t = degree.get(target);
          if (t !== undefined) degree.set(target, t + 1);
        }
      }
      ranked = ranked.sort(
        (a, b) => degree.get(b)! - degree.get(a)! || (a < b ? -1 : 1)
      );
    }

    const neighbors: GraphNode[] = [];
    for (const id of ranked) {
      const neighbor = nodesMap.get(id);
      if (neighbor) neighbors.push(neighbor);
    }
    return neighbors;
  }, [clickedNode, nodesMap, edges]);

  // Neighbours whose position is on screen, best-connected first. Keyed by the
  // clicked node so a pick never outlives the node it was made for.
  const canvasAreaRef = useRef<HTMLDivElement | null>(null);
  const [visibleNeighbors, setVisibleNeighbors] = useState<{
    forId: string;
    nodes: GraphNode[];
  } | null>(null);
  const hasHiddenNeighbors = rankedNeighbors.length > MAX_NEIGHBOR_LABELS;

  const pickVisibleNeighbors = useCallback(() => {
    if (!clickedNode || !hasHiddenNeighbors) return;
    const graph = getCosmograph();
    const canvas = canvasAreaRef.current?.querySelector("canvas");
    let positions: Map<string, [number, number]> | undefined;
    try {
      positions = graph?.getNodePositionsMap();
    } catch {
      positions = undefined;
    }
    if (!graph || !canvas || !positions || positions.size === 0) return;

    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const picked: GraphNode[] = [];
    for (const node of rankedNeighbors) {
      const position = positions.get(node.id);
      if (!position) continue;
      const screen = graph.spaceToScreenPosition(position);
      if (!screen) continue;
      const [x, y] = screen;
      if (x < 0 || y < 0 || x > width || y > height) continue;
      picked.push(node);
      if (picked.length >= MAX_NEIGHBOR_LABELS) break;
    }

    setVisibleNeighbors((prev) =>
      prev?.forId === clickedNode.id &&
      prev.nodes.length === picked.length &&
      prev.nodes.every((node, i) => node === picked[i])
        ? prev
        : { forId: clickedNode.id, nodes: picked }
    );
  }, [clickedNode, hasHiddenNeighbors, rankedNeighbors, getCosmograph]);

  // Re-pick once the view settles: after a pan, zoom, resize or the zoom
  // animation that follows a click. Two passes, so short and animated
  // (zoomToNode, about 700 ms) changes are both caught.
  const pickRef = useRef(pickVisibleNeighbors);
  pickRef.current = pickVisibleNeighbors;
  const pickTimersRef = useRef<number[]>([]);
  const schedulePick = useCallback(() => {
    for (const timer of pickTimersRef.current) window.clearTimeout(timer);
    pickTimersRef.current = NEIGHBOR_LABEL_PICK_DELAYS.map((delay) =>
      window.setTimeout(() => pickRef.current(), delay)
    );
  }, []);
  const lastTickPickRef = useRef(0);
  const handleSimulationTick = useCallback(() => {
    // Positions move while the layout runs: re-pick now and then.
    const now = performance.now();
    if (now - lastTickPickRef.current < NEIGHBOR_LABEL_TICK_INTERVAL) return;
    lastTickPickRef.current = now;
    pickRef.current();
  }, []);

  useEffect(() => {
    if (!clickedNode || !hasHiddenNeighbors) return;
    pickRef.current();
    schedulePick();
    const area = canvasAreaRef.current;
    if (!area) return;
    const onSettle = () => schedulePick();
    area.addEventListener("wheel", onSettle, { passive: true });
    area.addEventListener("pointerup", onSettle);
    const resize = new ResizeObserver(onSettle);
    resize.observe(area);
    return () => {
      area.removeEventListener("wheel", onSettle);
      area.removeEventListener("pointerup", onSettle);
      resize.disconnect();
      for (const timer of pickTimersRef.current) window.clearTimeout(timer);
      pickTimersRef.current = [];
    };
  }, [clickedNode, hasHiddenNeighbors, schedulePick]);

  const clickedNodeNeighborhood = useMemo(() => {
    if (!clickedNode) return [] as GraphNode[];
    const chosen =
      hasHiddenNeighbors && visibleNeighbors?.forId === clickedNode.id
        ? visibleNeighbors.nodes
        : rankedNeighbors.slice(0, MAX_NEIGHBOR_LABELS);
    return [clickedNode, ...chosen];
  }, [clickedNode, hasHiddenNeighbors, visibleNeighbors, rankedNeighbors]);

  // All edges touching the clicked node, for the details card.
  const clickedNodeDegree = useMemo(() => {
    if (!clickedNode) return 0;
    const id = clickedNode.id;
    let degree = 0;
    for (let i = 0; i < edges.length; i++) {
      if (edges[i].source === id || edges[i].target === id) degree++;
    }
    return degree;
  }, [clickedNode, edges]);

  // Text from a query's `_label` column, shown on the canvas while that query
  // result is active. A clicked node's neighbourhood takes precedence.
  const annotationLabels =
    !layerSlice?.active && activeResponse?.type === "query"
      ? activeResponse.nodeLabels
      : undefined;
  const annotatedNodes = useMemo(() => {
    if (!annotationLabels) return undefined;
    const annotated: GraphNode[] = [];
    for (const id of Object.keys(annotationLabels)) {
      const node = nodesMap.get(id);
      if (node) annotated.push(node);
    }
    return annotated.length > 0 ? annotated : undefined;
  }, [annotationLabels, nodesMap]);
  const clickedNodeId = clickedNode?.id;
  const nodeLabelClassName = useCallback(
    (node: GraphNode) => (node.id === clickedNodeId ? "ng-label-selected" : ""),
    [clickedNodeId]
  );
  const nodeLabelAccessor = useCallback(
    (node: GraphNode) => {
      const name = String(node._primaryKeyValue);
      const note = annotationLabels?.[node.id];
      return note ? `${name} · ${note}` : name;
    },
    [annotationLabels]
  );

  // Change clicked node value when nodes change
  useEffect(() => {
    if (!clickedNode) return;
    const updatedNode = nodesMap.get(clickedNode.id);
    if (updatedNode) {
      setClickedNode(updatedNode);
    } else {
      setClickedNode(null);
    }
  }, [nodes]);

  const clickedNodeSchema = useMemo(() => {
    if (clickedNode) {
      return (
        nodeTables.find((n) => n.tableName === clickedNode.tableName) ?? null
      );
    }
    return null;
  }, [clickedNode, nodeTables]);

  const selectNode = (node: GraphNode | null | undefined) => {
    zoomToNode(node);
    getCosmograph()?.focusNode(node ?? undefined);
    setClickedNode(node ?? null);
  };

  const selectNodeRef = useRef(selectNode);
  selectNodeRef.current = selectNode;
  const clickedNodeRef = useRef(clickedNode);
  clickedNodeRef.current = clickedNode;

  // Label index for clickable output labels: built on the first click, then
  // reused until the node array changes.
  const labelToIdRef = useRef<{
    nodes: GraphNode[];
    map: ReturnType<typeof buildLabelToIdMap>;
  } | null>(null);

  // Jump to a node from algorithm output (clickable labels).
  useEffect(() => {
    const handleFocusNode = (event: Event) => {
      const detail = (event as CustomEvent<FocusNodeDetail>).detail;
      if (!detail?.label) return;

      if (labelToIdRef.current?.nodes !== nodes) {
        labelToIdRef.current = { nodes, map: buildLabelToIdMap(nodes) };
      }
      const labelToId = labelToIdRef.current.map;
      const id = resolveLabel(detail.label, labelToId);
      if (!id) return;

      const node = nodesMap.get(id);
      if (node) selectNodeRef.current(node);
    };

    // Hovering a node in the results rings it on the canvas without moving
    // the view; leaving restores the ring of the selected node, if any.
    const handleHoverNode = (event: Event) => {
      const detail = (event as CustomEvent<HoverNodeDetail>).detail;
      const graph = getCosmograph();
      if (!graph) return;
      if (!detail?.label) {
        graph.focusNode(clickedNodeRef.current ?? undefined);
        return;
      }
      if (labelToIdRef.current?.nodes !== nodes) {
        labelToIdRef.current = { nodes, map: buildLabelToIdMap(nodes) };
      }
      const id = resolveLabel(detail.label, labelToIdRef.current.map);
      const node = id ? nodesMap.get(id) : undefined;
      if (node) graph.focusNode(node);
    };

    window.addEventListener(FOCUS_NODE_EVENT, handleFocusNode);
    window.addEventListener(HOVER_NODE_EVENT, handleHoverNode);
    return () => {
      window.removeEventListener(FOCUS_NODE_EVENT, handleFocusNode);
      window.removeEventListener(HOVER_NODE_EVENT, handleHoverNode);
    };
  }, [nodes, nodesMap, getCosmograph]);

  const unselectNode = (_: GraphNode | null | undefined) => {
    getCosmograph()?.unselectNodes();
    getCosmograph()?.focusNode(undefined);
    setClickedNode(null);
  };

  return (
    <div
      ref={canvasAreaRef}
      data-guide="canvas"
      className={cn("flex flex-col w-full h-full relative", className)}
    >
      {/* Main Graph Visualizer */}
      <Cosmograph
        key={graphMountKey}
        ref={cosmographRef}
        nodes={nodes}
        links={edges}
        onClick={selectNode}
        initialZoomLevel={RENDER_DEFAULTS.INITIAL_ZOOM_LEVEL}
        pixelRatio={pixelRatio}
        nodeSize={nodeSize}
        nodeColor={nodeColor}
        nodeGreyoutOpacity={RENDER_DEFAULTS.NODE_GREYOUT_OPACITY}
        nodeLabelAccessor={nodeLabelAccessor}
        nodeLabelClassName={nodeLabelClassName}
        focusedNodeRingColor="#5f5ffa"
        nodeSizeScale={nodeSizeScale}
        linkColor={linkColor}
        linkWidth={linkWidth}
        linkArrows={directed}
        linkGreyoutOpacity={RENDER_DEFAULTS.LINK_GREYOUT_OPACITY}
        linkVisibilityDistanceRange={[
          linkVisibilityDistanceNear,
          linkVisibilityDistanceFar,
        ]}
        linkVisibilityMinTransparency={
          RENDER_DEFAULTS.LINK_VISIBILITY_MIN_TRANSPARENCY
        }
        simulationLinkDistance={SIMULATION_DEFAULTS.LINK_DISTANCE}
        simulationLinkSpring={SIMULATION_DEFAULTS.LINK_SPRING}
        simulationDecay={simulationDecay}
        simulationRepulsion={SIMULATION_DEFAULTS.REPULSION}
        simulationGravity={gravity}
        disableSimulation={disableSimulation}
        onSimulationEnd={handleSimulationEnd}
        onSimulationTick={hasHiddenNeighbors ? handleSimulationTick : undefined}
        // A selected node's own labels replace the dynamic ones.
        showDynamicLabels={showDynamicLabels && !clickedNode}
        showLabelsFor={clickedNode ? clickedNodeNeighborhood : annotatedNodes}
        showHoveredNodeLabel={true}
        hoveredNodeRingColor="#5f5ffa"
        renderHoveredNodeRing={true}
        backgroundColor="transparent"
        hoveredNodeLabelColor="white"
        nodeLabelColor="white"
        className="bg-page relative z-0 flex-1"
      />

      {/* Node Attributes Form */}
      {!!clickedNode && !!clickedNodeSchema && (
        <NodeMetadata
          key={clickedNode.id}
          node={clickedNode}
          nodeSchema={clickedNodeSchema}
          outgoingEdges={clickedNodeOutgoingEdges}
          degree={clickedNodeDegree}
          directed={directed}
          onClose={() => unselectNode(clickedNode)}
        />
      )}

      {/* Top Gradient Overlay */}
      <GradientOverlay position="top" />

      {/* Visualizer Header */}
      <GraphRendererHeader onSelectNode={selectNode} />

      {/* Bottom Gradient Overlay */}
      <GradientOverlay position="bottom" />

      {/* Layer Slice slider (post-run overlay) */}
      <div className="pointer-events-none absolute bottom-14 left-1/2 z-10 -translate-x-1/2 px-4">
        <LayerSliceControls />
      </div>

      {/* Legend for the active result */}
      {!diffCategories && (activeResponse || layerSlice?.active) && (
        <div className="pointer-events-none absolute bottom-4 left-4 z-20">
          <GraphLegend
            title={legendTitle}
            colors={colors}
            sizes={sizes}
            mode={mode}
            nodeColor={nodeColorBuffer}
            nodeSize={nodeSizeBuffer}
            scoreRange={
              activeResponse?.type === "query" && !layerSlice?.active
                ? activeResponse.scoreRange
                : undefined
            }
            missingLabel={
              activeAlgorithm?.id === "mst" ? "Not in tree" : undefined
            }
            groupNames={
              activeResponse?.type === "query" && !layerSlice?.active
                ? activeResponse.groupNames
                : undefined
            }
          />
        </div>
      )}

      {/* Footer */}
      <GraphRendererFooter
        getCosmograph={getCosmograph}
        isSimulationPaused={isSimulationPaused}
        setIsSimulationPaused={setSimulationPaused}
        showDynamicLabels={showDynamicLabels}
        setShowDynamicLabels={setShowDynamicLabels}
      />
    </div>
  );
});

function GradientOverlay({ position }: { position: "top" | "bottom" }) {
  return (
    <div
      tabIndex={-1}
      className={cn(
        "w-full h-16 absolute left-0 pointer-events-none",
        position === "top"
          ? "bg-gradient-to-t from-transparent to-page to-50% top-0"
          : "bg-gradient-to-b from-transparent to-page to-50% bottom-0"
      )}
    />
  );
}

export default GraphRenderer;
