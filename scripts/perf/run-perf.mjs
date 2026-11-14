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
 *     [--runs 1] [--persistent on|off]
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
  const args = { tiers: ["s", "m"], label: "run", port: 4173, runs: 1, persistent: true, steps: null };
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    const value = argv[i + 1];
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
      const start = performance.now();
      // eslint-disable-next-line no-new-func
      const step = new Function("store", "w", "arg", `return (${source})(store, w, arg);`);
      const marks = await step(store, w, arg);
      const totalMs = Math.round(performance.now() - start);
      return { totalMs, marks, ...w.__perfWindow(start) };
    },
    { source: fn.toString(), arg }
  );
  result.heapMb = await heapMb(cdp);
  console.log(
    `  ${name.padEnd(16)} total=${String(result.totalMs).padStart(6)}ms  ` +
      `longTasks=${result.longTaskTotalMs}ms (max ${result.longTaskMaxMs})  heap=${result.heapMb}MB`
  );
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

async function stepAlgorithm(store, w, { algorithm, args }) {
  const igraph = store.controller.getAlgorithm();
  const t0 = performance.now();
  const response = await igraph[algorithm](...args);
  const t1 = performance.now();
  store.setActiveResponse(response);
  const t2 = performance.now();
  await w.__perfFrames();
  const t3 = performance.now();
  return {
    runMs: Math.round(t1 - t0),
    storeSetMs: Math.round(t2 - t1),
    renderMs: Math.round(t3 - t2),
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
  const out = { tier: tierKey, ...tier, persistent, baseHeapMb: await heapMb(cdp), steps: {} };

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
  const browser = await chromium.launch({
    headless: true,
    executablePath: chromeExecutable(),
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--js-flags=--expose-gc"],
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
