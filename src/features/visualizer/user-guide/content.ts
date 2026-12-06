import { isAiAssistAvailable } from "~/features/ai-assist/config";

export const TOUR_SEEN_KEY = "novagraph.user-guide.tour-seen";

export type GuideAction =
  | "start-tour"
  | "open-import"
  | "open-create-node"
  | "open-algorithms"
  | "open-settings"
  | "open-output"
  | "close-guide";

export type GuideSectionId =
  | "start"
  | "import"
  | "build"
  | "canvas"
  | "algorithms"
  | "query"
  | "custom-code"
  | "ai"
  | "export";

export type GuideSection = {
  id: GuideSectionId;
  title: string;
  keywords: string[];
  body: string[];
  clip?: "import" | "visualizer" | "algorithm_query" | "query" | "export";
  cta?: { label: string; action: GuideAction };
};

const ALL_GUIDE_SECTIONS: GuideSection[] = [
  {
    id: "start",
    title: "Getting Started",
    keywords: ["tour", "overview", "layout", "workspace", "help"],
    body: [
      "NovaGraph is a local-first graph workspace: import or build a graph, run an algorithm, and read the result on the canvas.",
      "Left: algorithms. Center: graph canvas. Right: Graph Options. Bottom: Cypher/Code/Output.",
      "Nothing leaves this browser tab. Take the tour once to see each control in place.",
    ],
    cta: { label: "Take a tour", action: "start-tour" },
  },
  {
    id: "import",
    title: "Import and workspaces",
    keywords: [
      "csv",
      "json",
      "txt",
      "graphml",
      "gexf",
      "auto",
      "database",
      "workspace",
      "directed",
      "persistent",
      "in-memory",
    ],
    body: [
      "Open Database at the top-left of the canvas to switch workspaces or create a graph.",
      "Import CSV, JSON, TXT, GraphML, or GEXF, or use Auto to generate a sample graph.",
      "Directed Graph controls whether edges have direction. Persistent workspaces survive a refresh on this device; in-memory graphs do not.",
    ],
    cta: { label: "Open Import", action: "open-import" },
    clip: "import",
  },
  {
    id: "build",
    title: "Build a graph",
    keywords: ["node", "edge", "schema", "create", "edit", "attributes"],
    body: [
      "Use + Node to add a typed node. If no node table exists yet, you will define a schema first.",
      "Click a node on the canvas to edit attributes, add edges, or delete it.",
      "On an undirected graph, edge creation does not emphasize from/to direction.",
    ],
    cta: { label: "Create a node", action: "open-create-node" },
  },
  {
    id: "canvas",
    title: "Canvas",
    keywords: [
      "zoom",
      "labels",
      "pause",
      "simulation",
      "search",
      "layout",
      "gravity",
      "node size",
      "lod",
      "performance",
      "options",
      "settings",
    ],
    body: [
      "The canvas is a force-directed WebGL view. Pause, restart, fit, zoom, and toggle labels from the footer.",
      "Search in the top-right jumps to a node by its label.",
      "Graph Options on the right controls layout gravity, node size, link visibility, and large-graph behavior. Large graphs may load paused with labels off.",
      "These change how the canvas looks, not the stored graph. The panel starts closed; open it from the chevron on the right edge.",
    ],
    cta: { label: "Open Graph Options", action: "open-settings" },
    clip: "visualizer",
  },
  {
    id: "algorithms",
    title: "Algorithms",
    keywords: [
      "pagerank",
      "bfs",
      "dfs",
      "dijkstra",
      "community",
      "centrality",
      "path",
      "compare",
    ],
    body: [
      "The left sidebar groups traversal, path finding, centrality, community detection, and similarity.",
      "Pick an algorithm, fill any inputs, and run it. Results color and size the graph and fill the Output table.",
      "Compare keeps recent runs so you can diff scores or partitions against a baseline.",
    ],
    cta: { label: "Open algorithm sidebar", action: "open-algorithms" },
    clip: "algorithm_query",
  },
  {
    id: "query",
    title: "Query",
    keywords: ["cypher", "cli", "sql", "kuzu", "query"],
    body: [
      "The bottom panel is optional. Expand the Cypher/Code/Output panel to inspect algorithm tables or run a query.",
      "The Cypher tab (Kuzu Cypher / CLI) is available only on persistent workspaces.",
      "In-memory graphs still show Output after an algorithm run; they do not execute queries.",
    ],
    cta: { label: "Open Cypher/Code/Output", action: "open-output" },
    clip: "query",
  },
  {
    id: "custom-code",
    title: "Custom algorithms",
    keywords: [
      "assemblyscript",
      "wasm",
      "custom algorithm",
      "code tab",
      "write algorithm",
    ],
    body: [
      "The Code tab lets you write a small AssemblyScript algorithm for the loaded graph. Name it, pick an output kind, and define function run(...): void.",
      "Code requirements next to the editor list the graph API and typing rules. Run algorithm compiles the code in the browser and opens the usual parameter dialog.",
      "AI assist can also draft a custom algorithm into this tab. Persistent workspaces only.",
    ],
    cta: { label: "Open Cypher/Code/Output", action: "open-output" },
  },
  {
    id: "ai",
    title: "AI assist",
    keywords: [
      "ai",
      "assistant",
      "natural language",
      "llm",
      "model",
      "api key",
      "ollama",
      "anthropic",
      "openai",
      "gemini",
      "deepseek",
      "z.ai",
      "glm",
      "minimax",
      "cursor",
      "effort",
      "cli",
      "claude code",
      "codex",
      "antigravity",
    ],
    body: [
      "Open the AI tab at the top of the left sidebar and describe what you want. AI assist picks an algorithm and opens its dialog, drafts a read-only query for the Cypher tab, or writes a custom algorithm into the Code tab on persistent workspaces. Each answer says why it was chosen.",
      "Nothing runs until you submit the dialog, press Run query, or press Run algorithm. Anything still missing, such as a start node, is marked in the dialog. If AI assist needs more from you, answer with one of the offered choices or by searching for a node.",
      "Follow-up questions are understood in context: the last few turns are sent along. Every answer stays in the conversation, so you can reopen a proposal, see the steps taken and the model's reasoning, or retry.",
      'With "Share results with the model" on, AI assist can explain the result on screen and suggest next analyses: click Explain, or ask about it. A summary of that result (top entries, node names, numbers) is sent with your question. Sharing is on by default for a model on this computer and off for remote models.',
      "You choose the model in AI assist settings: Anthropic, OpenAI, Google Gemini, DeepSeek, Z.AI (GLM), MiniMax, Ollama on this computer, another OpenAI-compatible endpoint, or command-line agents installed and signed in on your computer (Claude Code, Codex, Antigravity or Cursor) through a small bridge program; the settings show the command that downloads and starts it, and you turn on the agents you want to use. On a phone or tablet only the cloud providers are offered. Effort sets how long the model thinks: higher levels can help with harder questions but are slower and cost more. Your key stays in this browser and is sent only to that endpoint. Your questions and the graph's table and property names are sent to the model; results only when you share them.",
    ],
    cta: { label: "Open algorithm sidebar", action: "open-algorithms" },
  },
  {
    id: "export",
    title: "Export",
    keywords: ["json", "yaml", "download", "results", "save"],
    body: [
      "After an algorithm (or query) produces Output, use Export to download JSON or YAML.",
      "Export writes the current result table, not a full workspace dump.",
      "Open the bottom panel first if Output is collapsed.",
    ],
    cta: { label: "Open Code/Output", action: "open-output" },
    clip: "export",
  },
];

/** The AI assist section is listed only in builds where the feature exists. */
export const GUIDE_SECTIONS: GuideSection[] = ALL_GUIDE_SECTIONS.filter(
  (section) => section.id !== "ai" || isAiAssistAvailable()
);

export type TourPlacement = "right" | "left" | "bottom";

export type TourPanelLayout = {
  algorithms?: boolean;
  settings?: boolean;
  output?: boolean;
};

export const DEFAULT_TOUR_PANEL_LAYOUT = {
  algorithms: true,
  settings: false,
  output: false,
} as const satisfies Required<TourPanelLayout>;

export const resolveTourPanelLayout = (
  prepare?: TourPanelLayout
): Required<TourPanelLayout> => ({
  algorithms: prepare?.algorithms ?? DEFAULT_TOUR_PANEL_LAYOUT.algorithms,
  settings: prepare?.settings ?? DEFAULT_TOUR_PANEL_LAYOUT.settings,
  output: prepare?.output ?? DEFAULT_TOUR_PANEL_LAYOUT.output,
});

export type TourStep = {
  id: string;
  title: string;
  body: string;
  selector: string;
  placement: TourPlacement;
  prepare?: TourPanelLayout;
};

export const TOUR_STEPS: TourStep[] = [
  {
    id: "import",
    title: "Import or switch a workspace",
    body: "Open Database to import CSV, JSON, GraphML, GEXF, or a generated graph, and to switch local workspaces.",
    selector: '[data-guide="import"]',
    placement: "bottom",
  },
  {
    id: "algorithms",
    title: "Run an algorithm",
    body: "Choose a built-in algorithm here. Results map onto node color, size, and the Output table — no code required.",
    selector: '[data-guide="algorithms"]',
    placement: "right",
  },
  {
    id: "canvas",
    title: "Explore the canvas",
    body: "Pause the layout, fit the graph, zoom, and toggle labels. Search in the top-right finds a node by label.",
    selector: '[data-guide="canvas"]',
    placement: "bottom",
  },
  {
    id: "settings",
    title: "Tune Graph Options",
    body: "Gravity, node size, and large-graph defaults live here. They only affect the view.",
    selector: '[data-guide="settings"]',
    placement: "left",
    prepare: { settings: true },
  },
  {
    id: "output",
    title: "Read Cypher, Code and Output",
    body: "Algorithm tables, optional Cypher, and custom algorithm code live in this drawer. Export JSON or YAML from Output after a run.",
    selector: '[data-guide="output"]',
    placement: "bottom",
    prepare: { output: true },
  },
  {
    id: "user-guide",
    title: "Reopen this guide anytime",
    body: "User guide in the header, or press ?, opens the handbook. You can replay this tour from Getting Started.",
    selector: '[data-guide="user-guide"]',
    placement: "left",
  },
];
