#!/usr/bin/env node
/**
 * Graph-load performance harness.
 *
 * Drives the built app in headless Chromium through the store/controller that
 * `perf-probe` exposes, and records phase timings, long tasks and main-thread
 * heap for import, a single edit, a database switch and two algorithms.
 *
 * Prerequisite: a build with the probe enabled.
 *   VITE_BENCHMARK_TIMING=true npm run build
 *
 * Usage:
 *   node scripts/perf/run-perf.mjs [--tiers s,m,l] [--label name] [--port 4173]
 *     [--runs 1] [--persistent on|off] [--steps a,b] [--gpu] [--headed]
 *
 * By default Chromium renders with SwiftShader (software WebGL), so frame
 * times measure CPU rasterisation, not what a user with a GPU sees: an idle
 * frame of a 100k-node graph alone takes ~2 s. Algorithm steps therefore
 * record `idleFrameMs` and `renderNetMs` (render minus two idle frames).
 * `--gpu` drops SwiftShader for the hardware GPU; `--headed` shows the window,
 * which some drivers need before they hand out a GPU context. The renderer
 * actually used is saved per tier as `glRenderer`.
 *
 * Every step also reports `glLive`: WebGL framebuffers, buffers and textures
 * created minus deleted during the step. The `repeat` step runs one algorithm
 * ten times; a count that grows with each run is a GPU memory leak.
 *
 * --persistent on (default) mirrors the import dialog's default: Kuzu in its
 * worker, saved to IDBFS. off uses the in-memory JS graph manager.
 *
 * Results go to scripts/perf/results/<label>.json and a summary is printed.
 */
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");

const TIERS = {
  s: { nodes: 10_000, edges: 50_000 },
  m: { nodes: 100_000, edges: 200_000 },
  l: { nodes: 500_000, edges: 1_000_000 },
};

function parseArgs(argv) {
  const args = {
    tiers: ["s", "m"],
    label: "run",
    port: 4173,
    runs: 1,
    persistent: true,
    steps: null,
    gpu: false,
    headed: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    const value = argv[i + 1];
    if (key === "--gpu" || key === "--headed") {
      args[key.slice(2)] = true;
      continue;
    }
    if (key === "--tiers") args.tiers = value.split(",");
    else if (key === "--label") args.label = value;
    else if (key === "--port") args.port = Number(value);
    else if (key === "--runs") args.runs = Number(value);
    else if (key === "--persistent") args.persistent = value !== "off";
    else if (key === "--steps") args.steps = value.split(",");
    else continue;
    i++;
  }
  return args;
}

/** Deterministic sparse graph: a ring for connectivity plus LCG-random edges. */
function generateGraph({ nodes, edges }) {
  const dir = join(HERE, ".data");
  mkdirSync(dir, { recursive: true });
  const nodesPath = join(dir, `nodes-${nodes}.csv`);
  const edgesPath = join(dir, `edges-${nodes}-${edges}.csv`);
  if (!existsSync(nodesPath)) {
    const lines = ["nodes"];
    for (let i = 0; i < nodes; i++) lines.push(String(i));
    writeFileSync(nodesPath, lines.join("\n") + "\n");
  }
  if (!existsSync(edgesPath)) {
    const lines = ["source,target"];
    let seed = 12345;
    const rand = () => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return seed;
    };
    for (let i = 0; i < edges; i++) {
      if (i < nodes) {
        lines.push(`${i},${(i + 1) % nodes}`);
      } else {
        const a = rand() % nodes;
        let b = rand() % nodes;
        if (b === a) b = (b + 1) % nodes;
        lines.push(`${a},${b}`);
      }
    }
    writeFileSync(edgesPath, lines.join("\n") + "\n");
  }
  return {
    nodesText: readFileSync(nodesPath, "utf8"),
    edgesText: readFileSync(edgesPath, "utf8"),
  };
}

async function startServer(port) {
  if (!existsSync(join(ROOT, "build/client/index.html"))) {
    throw new Error(
      "build/client is missing. Run `VITE_BENCHMARK_TIMING=true npm run build` first."
    );
  }
  const server = spawn(process.execPath, ["scripts/spa-server.mjs"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const url = `http://localhost:${port}`;
  for (let i = 0; i < 50; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return { server, url };
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  server.kill();
  throw new Error(`Server did not start on ${url}`);
}

/** Main-thread JS heap after a forced GC, in MB. */
async function heapMb(cdp) {
  await cdp.send("HeapProfiler.collectGarbage");
  const { usedSize } = await cdp.send("Runtime.getHeapUsage");
  return Math.round(usedSize / 1e6);
}

/**
 * Runs before any page script: counts live WebGL objects so a step can tell
 * whether it released what it allocated.
 */
const GL_COUNTER = () => {
  const live = { framebuffers: 0, buffers: 0, textures: 0 };
  window.__glLive = () => ({ ...live });
  const kinds = [
    ["createFramebuffer", "deleteFramebuffer", "framebuffers"],
    ["createBuffer", "deleteBuffer", "buffers"],
    ["createTexture", "deleteTexture", "textures"],
  ];
  for (const Ctx of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
    if (!Ctx) continue;
    for (const [create, del, key] of kinds) {
      const origCreate = Ctx.prototype[create];
      const origDelete = Ctx.prototype[del];
      Ctx.prototype[create] = function (...a) {
        const obj = origCreate.apply(this, a);
        if (obj) live[key]++;
        return obj;
      };
      Ctx.prototype[del] = function (obj, ...a) {
        // Count each object once even if the caller deletes it twice.
        if (obj && !obj.__perfDeleted) {
          obj.__perfDeleted = true;
          live[key]--;
        }
        return origDelete.call(this, obj, ...a);
      };
    }
  }
};

/** Installed once per page: long-task observer and helpers used by steps. */
const PAGE_SETUP = () => {
  const w = window;
  w.__perfLongTasks = [];
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      w.__perfLongTasks.push({ start: entry.startTime, ms: entry.duration });
    }
  }).observe({ type: "longtask", buffered: true });
  w.__perfFrames = () =>
    new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  w.__perfFrame = () => new Promise((r) => requestAnimationFrame(r));
  /** Median of three frame intervals while nothing changes. */
  w.__perfIdleFrame = async () => {
    await w.__perfFrame();
    const gaps = [];
    for (let i = 0; i < 3; i++) {
      const s = performance.now();
      await w.__perfFrame();
      gaps.push(performance.now() - s);
    }
    return Math.round(gaps.sort((a, b) => a - b)[1]);
  };
  w.__perfGlDelta = (before) => {
    const now = w.__glLive();
    return {
      framebuffers: now.framebuffers - before.framebuffers,
      buffers: now.buffers - before.buffers,
      textures: now.textures - before.textures,
    };
  };
  w.__perfFindAlgorithm = (title) => {
    for (const group of w.__novagraphPerf.algorithms) {
      const found = group.algorithms.find((a) => a.title === title);
      if (found) return found;
    }
    throw new Error(`No algorithm titled ${title}`);
  };
  w.__perfWindow = (fromTs) => {
    const perf = w.__novagraphPerf;
    const phases = {};
    for (const entry of perf.entries) {
      if (entry.ts < fromTs) continue;
      phases[entry.name] = Math.round((phases[entry.name] ?? 0) + entry.ms);
    }
    const tasks = w.__perfLongTasks.filter((t) => t.start >= fromTs);
    return {
      phases,
      longTaskCount: tasks.length,
      longTaskTotalMs: Math.round(tasks.reduce((s, t) => s + t.ms, 0)),
      longTaskMaxMs: Math.round(tasks.reduce((m, t) => Math.max(m, t.ms), 0)),
    };
  };
  // Mirrors scale-budget.ts: above this the app holds the igraph sync until a run.
  w.__perfSyncDeferred = () => {
    const g = w.__novagraphPerf.store.database.graph;
    return g.nodes.length > 100_000 || g.edges.length > 200_000;
  };
  w.__perfWaitFor = async (name, fromTs, timeoutMs) => {
    if (name === "igraph.workerSync" && w.__perfSyncDeferred()) return false;
    const deadline = performance.now() + timeoutMs;
    while (performance.now() < deadline) {
      if (w.__novagraphPerf.entries.some((e) => e.name === name && e.ts >= fromTs))
        return true;
      await new Promise((r) => setTimeout(r, 50));
    }
    return false;
  };
};

async function runStep(page, cdp, name, fn, arg) {
  const result = await page.evaluate(
    async ({ source, arg }) => {
      const w = window;
      const store = w.__novagraphPerf.store;
      const glBefore = w.__glLive();
      const start = performance.now();
      // eslint-disable-next-line no-new-func
      const step = new Function("store", "w", "arg", `return (${source})(store, w, arg);`);
      const marks = await step(store, w, arg);
      const totalMs = Math.round(performance.now() - start);
      return {
        totalMs,
        marks,
        glLive: w.__perfGlDelta(glBefore),
        ...w.__perfWindow(start),
      };
    },
    { source: fn.toString(), arg }
  );
  result.heapMb = await heapMb(cdp);
  const net = result.marks?.renderNetMs;
  const gl = result.glLive;
  console.log(
    `  ${name.padEnd(16)} total=${String(result.totalMs).padStart(6)}ms  ` +
      `longTasks=${result.longTaskTotalMs}ms (max ${result.longTaskMaxMs})  heap=${result.heapMb}MB` +
      (net != null ? `  commit=${result.marks.commitMs}ms renderNet=${net}ms (idle frame ${result.marks.idleFrameMs}ms)` : "") +
      `  glLive=+${gl.framebuffers}fb/+${gl.buffers}buf/+${gl.textures}tex`
  );
  if (result.marks?.perRunGl) console.log(`    framebuffers left per run: ${result.marks.perRunGl}`);
  return result;
}

// --- steps (serialised into the page; only use `store`, `w`, `arg`) ---

async function stepImport(store, w, { name, nodesText, edgesText, persistent }) {
  const db = store.controller.db;
  const t0 = performance.now();
  // Same order as the CSV import dialog.
  await db.createDatabase(name, { isDirected: true, persistent });
  if (persistent) await db.connectToDatabase(name);
  const result = await db.importFromCSV(
    name,
    nodesText,
    edgesText,
    "nodes",
    "edges",
    true,
    persistent
  );
  if (persistent) await db.saveDatabase();
  const t1 = performance.now();
  store.addAndSetDatabase(name, result, persistent);
  const t2 = performance.now();
  await w.__perfFrames();
  const t3 = performance.now();
  const synced = await w.__perfWaitFor("igraph.workerSync", t1, 120_000);
  const t4 = performance.now();
  return {
    kuzuImportMs: Math.round(t1 - t0),
    storeSetMs: Math.round(t2 - t1),
    renderMs: Math.round(t3 - t2),
    igraphSyncMs: synced ? Math.round(t4 - t3) : null,
  };
}

async function stepEdit(store, w, { id }) {
  const db = store.controller.db;
  const t0 = performance.now();
  const result = await db.createNode("nodes", {
    nodes: { value: id, success: true },
  });
  const t1 = performance.now();
  store.setGraphState({ ...result, directed: store.database.graph.directed });
  const t2 = performance.now();
  await w.__perfFrames();
  const t3 = performance.now();
  const synced = await w.__perfWaitFor("igraph.workerSync", t1, 120_000);
  const t4 = performance.now();
  return {
    kuzuWriteMs: Math.round(t1 - t0),
    storeSetMs: Math.round(t2 - t1),
    renderMs: Math.round(t3 - t2),
    igraphSyncMs: synced ? Math.round(t4 - t3) : null,
  };
}

async function stepSwitch(store, w, { away, back }) {
  await store.switchDatabase(away);
  await w.__perfFrames();
  const t0 = performance.now();
  await store.switchDatabase(back);
  const t1 = performance.now();
  await w.__perfFrames();
  const t2 = performance.now();
  return {
    switchMs: Math.round(t1 - t0),
    renderMs: Math.round(t2 - t1),
  };
}

/**
 * Controller call plus `setActiveResponse`: the canvas path only.
 * `commitMs` is the synchronous React/Cosmograph work after the store update;
 * `renderMs` runs until the second frame after it.
 */
async function stepAlgorithm(store, w, { algorithm, args }) {
  const idleFrameMs = await w.__perfIdleFrame();
  const igraph = store.controller.getAlgorithm();
  const t0 = performance.now();
  const response = await igraph[algorithm](...args);
  const t1 = performance.now();
  store.setActiveResponse(response);
  const t2 = performance.now();
  await new Promise((r) => setTimeout(r, 0));
  const tc = performance.now();
  await w.__perfFrames();
  const t3 = performance.now();
  return {
    idleFrameMs,
    runMs: Math.round(t1 - t0),
    storeSetMs: Math.round(t2 - t1),
    commitMs: Math.round(tc - t2),
    renderMs: Math.round(t3 - t2),
    renderNetMs: Math.max(0, Math.round(t3 - t2 - 2 * idleFrameMs)),
  };
}

/**
 * What the Run button does: the definition's `wasmFunction`, then
 * `commitAlgorithmRun`, which also archives the previous run for Compare and
 * renders the output panel.
 */
async function stepUiAlgorithm(store, w, { title, args }) {
  const idleFrameMs = await w.__perfIdleFrame();
  const algorithm = w.__perfFindAlgorithm(title);
  const t0 = performance.now();
  const response = await algorithm.wasmFunction(store.controller.getAlgorithm(), args);
  const t1 = performance.now();
  store.commitAlgorithmRun(algorithm, response, "");
  const t2 = performance.now();
  await new Promise((r) => setTimeout(r, 0));
  const tc = performance.now();
  await w.__perfFrames();
  const t3 = performance.now();
  return {
    idleFrameMs,
    runMs: Math.round(t1 - t0),
    storeSetMs: Math.round(t2 - t1),
    commitMs: Math.round(tc - t2),
    renderMs: Math.round(t3 - t2),
    renderNetMs: Math.max(0, Math.round(t3 - t2 - 2 * idleFrameMs)),
  };
}

/** One algorithm `times` times; framebuffers left behind per run expose leaks. */
async function stepRepeat(store, w, { title, args, times }) {
  const algorithm = w.__perfFindAlgorithm(title);
  const perRun = [];
  const start = performance.now();
  for (let i = 0; i < times; i++) {
    const before = w.__glLive();
    const response = await algorithm.wasmFunction(store.controller.getAlgorithm(), args);
    store.commitAlgorithmRun(algorithm, response, "");
    await w.__perfFrames();
    perRun.push(w.__perfGlDelta(before).framebuffers);
  }
  return {
    runs: times,
    avgMs: Math.round((performance.now() - start) / times),
    perRunGl: perRun.join(","),
  };
}

async function runTier(browser, url, tierKey, persistent, steps) {
  const want = (step) => !steps || steps.includes(step);
  const tier = TIERS[tierKey];
  console.log(`\nTier ${tierKey}: ${tier.nodes} nodes / ${tier.edges} edges`);
  const graph = generateGraph(tier);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(String(err)));
  const consoleLog = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
    consoleLog.push(`[${msg.type()}] ${msg.text()}`.slice(0, 400));
  });
  const cdp = await context.newCDPSession(page);
  await context.addInitScript(GL_COUNTER);

  await page.goto(`${url}/app`);
  try {
    await page.waitForFunction(() => window.__novagraphPerf?.store?.database, null, {
      timeout: 120_000,
    });
  } catch (error) {
    const probe = await page.evaluate(() => ({
      hasProbe: !!window.__novagraphPerf,
      hasStore: !!window.__novagraphPerf?.store,
      isolated: window.crossOriginIsolated,
    }));
    throw new Error(
      `App did not initialise: ${JSON.stringify(probe)}; errors: ${errors.slice(0, 5).join(" | ")}`
    );
  }
  await page.evaluate(PAGE_SETUP);
  const baseDb = await page.evaluate(() => window.__novagraphPerf.store.database.name);
  const glRenderer = await page.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl");
    const ext = gl?.getExtension("WEBGL_debug_renderer_info");
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "unknown";
  });
  console.log(`  WebGL renderer: ${glRenderer}`);
  const out = {
    tier: tierKey,
    ...tier,
    persistent,
    glRenderer,
    baseHeapMb: await heapMb(cdp),
    steps: {},
  };

  try {
    const name = `perf_${tierKey}`;
    out.steps.import = await runStep(page, cdp, "import", stepImport, {
      name,
      persistent,
      ...graph,
    });
    if (want("edit")) out.steps.edit = await runStep(page, cdp, "edit (add node)", stepEdit, { id: tier.nodes + 1 });
    if (want("switch")) out.steps.switch = await runStep(page, cdp, "switch back", stepSwitch, {
      away: baseDb,
      back: name,
    });
    if (want("pageRank")) out.steps.pageRank = await runStep(page, cdp, "pageRank", stepAlgorithm, {
      algorithm: "pageRank",
      args: [0.85],
    });
    if (want("bfs")) out.steps.bfs = await runStep(page, cdp, "bfs", stepAlgorithm, {
      algorithm: "bfs",
      args: [
        await page.evaluate(() => window.__novagraphPerf.store.database.graph.nodes[0].id),
      ],
    });
    if (want("uiLouvain")) out.steps.uiLouvain = await runStep(page, cdp, "ui louvain", stepUiAlgorithm, {
      title: "Louvain Algorithm",
      args: [1],
    });
    if (want("repeat")) out.steps.repeat = await runStep(page, cdp, "repeat pageRank", stepRepeat, {
      title: "Page Rank",
      args: [0.85],
      times: 10,
    });
  } catch (error) {
    error.consoleLog = consoleLog;
    error.partial = out;
    await context.close();
    throw error;
  }
  out.errors = errors;
  if (errors.length) console.log(`  page errors: ${errors.slice(0, 3).join(" | ")}`);
  await context.close();
  return out;
}

/** PERF_CHROME, else the newest full Chromium already in the Playwright cache. */
function chromeExecutable() {
  if (process.env.PERF_CHROME) return process.env.PERF_CHROME;
  const cache = join(homedir(), ".cache/ms-playwright");
  if (!existsSync(cache)) return undefined;
  const builds = readdirSync(cache)
    .filter((d) => /^chromium-\d+$/.test(d))
    .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
  for (const build of builds) {
    const bin = join(cache, build, "chrome-linux64/chrome");
    if (existsSync(bin)) return bin;
  }
  return undefined;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { server, url } = await startServer(args.port);
  const glArgs = args.gpu
    ? ["--ignore-gpu-blocklist", "--enable-gpu"]
    : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"];
  const browser = await chromium.launch({
    headless: !args.headed,
    executablePath: chromeExecutable(),
    args: [...glArgs, "--js-flags=--expose-gc"],
  });
  const results = [];
  try {
    for (let run = 0; run < args.runs; run++) {
      for (const tier of args.tiers) {
        try {
          results.push({ run, ...(await runTier(browser, url, tier, args.persistent, args.steps)) });
        } catch (error) {
          console.log(`  tier ${tier} failed: ${error.message.split("\n")[0]}`);
          if (process.env.PERF_DEBUG) console.log(error.consoleLog?.slice(-40).join("\n"));
          results.push({ ...(error.partial ?? { tier }), run, error: String(error.message) });
        }
      }
    }
  } finally {
    await browser.close();
    server.kill();
  }
  const outDir = join(HERE, "results");
  mkdirSync(outDir, { recursive: true });
  const file = join(outDir, `${args.label}.json`);
  writeFileSync(
    file,
    JSON.stringify({ label: args.label, date: new Date().toISOString(), results }, null, 2)
  );
  console.log(`\nSaved ${file}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
