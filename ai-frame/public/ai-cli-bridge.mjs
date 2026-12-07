#!/usr/bin/env node
/**
 * Local CLI bridge for AI assist.
 *
 * Lets the AI frame use a model through a command-line agent that is already
 * installed and signed in on this computer: Claude Code (`claude`), Codex
 * (`codex`), Antigravity (`agy`) or Cursor (`cursor-agent`). The frame cannot start processes, so this
 * small server does it: it listens on 127.0.0.1 only, takes one prompt per
 * request, runs the CLI once in print mode and returns its final answer.
 *
 * This file is served by NovaGraph's AI settings page and is complete on its
 * own: it needs Node.js 18 or later and nothing else. Run it with the origin
 * of the AI settings page it should serve (the settings page shows the exact
 * command):
 *
 *   node ai-cli-bridge.mjs --origin https://ai.novagraph.example
 *
 * Options (or environment variables):
 *   --origin <url>[,<url>]   AI_FRAME_ORIGIN     who may call (required in practice)
 *   --port <n>               AI_CLI_BRIDGE_PORT  default: first free of 3010,
 *                                                11435, 23010, 33010, 43010
 *   --token <text>           AI_CLI_BRIDGE_TOKEN default: generated and stored
 *   --timeout <seconds>      AI_CLI_BRIDGE_TIMEOUT_MS (in ms) default 300 s
 *
 * Who may call it:
 * - Only the AI frame's origin (`Origin` header, checked and used for CORS).
 * - Only with the bridge token (`Authorization: Bearer <token>`), which the
 *   user pastes into the frame's settings like an API key. Any web page can
 *   send requests to 127.0.0.1; the token is what stops them.
 * - Only under the host names 127.0.0.1 / localhost (DNS rebinding).
 *
 * What the CLI may do: it runs in a fresh empty directory with its own tools
 * switched off or left at "ask", which print mode turns into "deny". The
 * frame describes AI assist's tools in the prompt and reads the call back
 * from the answer text, so the agent never needs one of its own.
 *
 * The prompt goes to whichever cloud model the CLI uses; this bridge only
 * makes the CLI reachable from the browser.
 */
import { spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** `--name value` / `--name=value` from the command line. */
function option(name) {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === `--${name}`) return args[i + 1] ?? null;
    if (args[i].startsWith(`--${name}=`)) {
      return args[i].slice(name.length + 3);
    }
  }
  return null;
}

function normalizeOrigin(value) {
  try {
    const url = new URL(String(value).trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

const IS_WINDOWS = process.platform === "win32";
const HOST = "127.0.0.1";
/**
 * Without --port, the first of these that can be opened. Windows reserves
 * port ranges for Hyper-V, WSL and Docker that vary per machine, and a
 * reserved port fails with EACCES. The AI settings page tries the same list
 * (`BRIDGE_PORTS` in ai-frame/src/providers/local-cli.ts).
 */
export const DEFAULT_PORTS = [3010, 11435, 23010, 33010, 43010];
const PORT_OPTION =
  Number(option("port") ?? process.env.AI_CLI_BRIDGE_PORT) || null;
const TIMEOUT_MS =
  Number(option("timeout")) * 1000 ||
  Number(process.env.AI_CLI_BRIDGE_TIMEOUT_MS) ||
  300_000;
const MAX_BODY_BYTES = 1024 * 1024;
const MAX_RUNNING = 2;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const TOKEN_FILE = join(
  IS_WINDOWS
    ? process.env.APPDATA || join(homedir(), "AppData", "Roaming")
    : process.env.XDG_CONFIG_HOME || join(homedir(), ".config"),
  "novagraph",
  "ai-cli-bridge-token"
);
const TOKEN_OVERRIDE =
  option("token")?.trim() || process.env.AI_CLI_BRIDGE_TOKEN?.trim() || null;

/**
 * Origins allowed to call: the AI settings page. Without --origin, the local
 * development and production servers of a NovaGraph checkout.
 */
const ALLOWED_ORIGINS = new Set(
  (
    option("origin") ??
    process.env.AI_FRAME_ORIGIN ??
    process.env.VITE_AI_FRAME_ORIGIN ??
    "http://localhost:5174,http://localhost:3001"
  )
    .split(",")
    .map((value) => normalizeOrigin(value))
    .filter(Boolean)
);

// ---------------------------------------------------------------------------
// CLIs

/** `cli` or `cli:model`; the model part is passed to the CLI as is. */
export function parseModel(value) {
  if (typeof value !== "string") return null;
  const match = /^(claude|codex|agy|cursor)(?::([\w.\-/[\]]{1,100}))?$/.exec(
    value.trim()
  );
  return match ? { cli: match[1], model: match[2] ?? null } : null;
}

const count = (value) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;

/** The program a CLI id runs; the id unless the spec names another. */
const binOf = (cli) => CLIS[cli]?.bin ?? cli;

/** Each CLI: how to run one prompt, and how to read what it printed. */
export const CLIS = {
  claude: {
    label: "Claude Code",
    login: "claude auth login",
    /** `claude auth status` prints JSON with `loggedIn`. */
    async signedIn() {
      const result = await run("claude", ["auth", "status"], {
        stdin: "",
        cwd: tmpdir(),
        timeoutMs: 20_000,
      });
      const body = lastJson(result.stdout);
      return typeof body?.loggedIn === "boolean" ? body.loggedIn : null;
    },
    /** Aliases Claude Code resolves to the current model of each tier. */
    async models() {
      return ["claude", "claude:opus", "claude:sonnet", "claude:haiku"];
    },
    efforts: ["low", "medium", "high", "xhigh", "max"],
    async command({ model, effort, system, prompt, dir }) {
      const systemFile = join(dir, "system.md");
      await writeFile(systemFile, system);
      return {
        args: [
          "-p",
          // stream-json (needs --verbose) also carries the plan's usage
          // limits (`rate_limit_event`); the last line is the result.
          "--output-format",
          "stream-json",
          "--verbose",
          // No built-in tools, no MCP servers, no saved session.
          "--tools",
          "",
          "--strict-mcp-config",
          "--no-session-persistence",
          "--system-prompt-file",
          systemFile,
          ...(model ? ["--model", model] : []),
          ...(effort ? ["--effort", effort] : []),
        ],
        stdin: prompt,
      };
    },
    read(stdout) {
      const events = jsonLines(stdout);
      const body = events.findLast((event) => event.type === "result");
      if (!body || typeof body.result !== "string") return null;
      const rate = events.findLast(
        (event) => event.type === "rate_limit_event"
      )?.rate_limit_info;
      if (rate) rememberLimits("claude", claudeLimits(rate));
      const usage = body.usage ?? {};
      const input = count(usage.input_tokens);
      const read = count(usage.cache_read_input_tokens);
      const write = count(usage.cache_creation_input_tokens);
      const modelUsed = Object.keys(body.modelUsage ?? {})[0] ?? null;
      const contextWindow = count(body.modelUsage?.[modelUsed]?.contextWindow);
      return {
        ok: body.is_error !== true,
        text: body.result,
        model: modelUsed,
        contextTokens: contextWindow,
        stopReason:
          typeof body.stop_reason === "string" ? body.stop_reason : null,
        usage: {
          inputTokens:
            input === null ? null : input + (read ?? 0) + (write ?? 0),
          outputTokens: count(usage.output_tokens),
          cacheReadTokens: read,
          cacheWriteTokens: write,
        },
      };
    },
  },

  codex: {
    label: "Codex",
    /** The plan's usage windows, from Codex's app-server; spends nothing. */
    async limits() {
      const result = await codexRateLimits();
      if (result) rememberLimits("codex", result);
      return result;
    },
    login: "codex login",
    /** `codex login status` exits 0 only when signed in. */
    async signedIn() {
      const result = await run("codex", ["login", "status"], {
        stdin: "",
        cwd: tmpdir(),
        timeoutMs: 20_000,
      });
      if (result.reason) return null;
      return (
        result.code === 0 && /logged in/i.test(result.stdout + result.stderr)
      );
    },
    /** The models Codex last listed for this account, from its own cache. */
    async models() {
      const ids = [];
      try {
        const cache = JSON.parse(
          await readFile(
            join(
              process.env.CODEX_HOME || join(homedir(), ".codex"),
              "models_cache.json"
            ),
            "utf8"
          )
        );
        for (const entry of cache.models ?? []) {
          if (typeof entry?.slug === "string" && entry.visibility !== "hide") {
            ids.push(`codex:${entry.slug}`);
          }
        }
      } catch {
        // No cache yet: the CLI's default model only.
      }
      return ["codex", ...ids];
    },
    efforts: ["low", "medium", "high", "xhigh"],
    async command({ model, effort, system, prompt, dir }) {
      return {
        args: [
          "exec",
          "--json",
          // Shell commands the model asks for may only read, and only here.
          "--sandbox",
          "read-only",
          "--cd",
          dir,
          "--skip-git-repo-check",
          "--ephemeral",
          "--ignore-rules",
          // Skip the user's MCP servers, hooks and profile; sign-in is kept.
          "--ignore-user-config",
          ...(model ? ["--model", model] : []),
          ...(effort // A bare word is not TOML, so Codex takes it as a string; no quotes
            ? // to survive cmd.exe on Windows.
              ["-c", `model_reasoning_effort=${effort}`]
            : []),
          "-",
        ],
        // Codex has no system prompt option for exec; it leads the prompt.
        stdin: `${system}\n\n${prompt}`,
      };
    },
    read(stdout) {
      let text = null;
      let usage = null;
      let error = null;
      for (const event of jsonLines(stdout)) {
        if (
          event.type === "item.completed" &&
          event.item?.type === "agent_message" &&
          typeof event.item.text === "string"
        ) {
          text = event.item.text;
        } else if (event.type === "turn.completed") {
          const u = event.usage ?? {};
          usage = {
            inputTokens: count(u.input_tokens),
            outputTokens: count(u.output_tokens),
            cacheReadTokens: count(u.cached_input_tokens),
            cacheWriteTokens: count(u.cache_write_input_tokens),
          };
        } else if (event.type === "turn.failed") {
          error = event.error?.message ?? "Codex failed";
        } else if (
          event.type === "error" &&
          typeof event.message === "string"
        ) {
          error = event.message;
        }
      }
      if (error !== null && text === null) {
        return { ok: false, text: error, model: null, usage, stopReason: null };
      }
      if (text === null) return null;
      return { ok: true, text, model: null, usage, stopReason: "stop" };
    },
  },

  agy: {
    label: "Antigravity",
    login: "agy",
    /** agy has no status command; listing models needs a signed-in account. */
    async signedIn() {
      agyModelCache = null;
      try {
        return (await agyModelIds()).length > 0;
      } catch {
        return false;
      }
    },
    /**
     * agy lists one id per model and effort (`gemini-3.8-flash-high`) and
     * takes the same as `--model gemini-3.8-flash --effort high`. The
     * settings page shows effort separately, so list each model once.
     */
    async models() {
      const bases = new Set(
        (await agyModelIds()).map((id) => id.replace(EFFORT_SUFFIX, ""))
      );
      return ["agy", ...[...bases].map((id) => `agy:${id}`)];
    },
    efforts: ["low", "medium", "high", "xhigh", "max"],
    async command({ model, effort, system, prompt }) {
      let name = model;
      let level = effort;
      if (name && level) {
        // `--model x-high --effort low` is refused: use the base name, and
        // only with a level that model has; otherwise the model's default.
        const ids = await agyModelIds();
        const base = name.replace(EFFORT_SUFFIX, "");
        if (ids.includes(`${base}-${level}`)) name = base;
        else level = null;
      }
      return {
        // stream-json input reads the prompt from stdin: a long prompt would
        // not fit in a command-line argument.
        args: [
          "--input-format",
          "stream-json",
          "--output-format",
          "stream-json",
          "--disable-slash-commands",
          "--sandbox",
          ...(name ? ["--model", name] : []),
          ...(level ? ["--effort", level] : []),
          "-p=",
        ],
        // agy has no system prompt option; it leads the prompt.
        stdin: `${JSON.stringify({
          event: "user",
          message: { content: `${system}\n\n${prompt}` },
        })}\n`,
      };
    },
    read(stdout) {
      const result = jsonLines(stdout).findLast(
        (event) => event.event === "result"
      )?.result;
      if (!result) return null;
      const u = result.usage ?? {};
      return {
        ok: result.status === "SUCCESS",
        text:
          result.status === "SUCCESS"
            ? String(result.response ?? "")
            : String(result.error || result.response || "agy failed"),
        model: null,
        stopReason: result.finished_reason ?? "stop",
        usage: {
          inputTokens: count(u.input_tokens),
          outputTokens: count(u.output_tokens),
          cacheReadTokens: count(u.cache_read_tokens),
          cacheWriteTokens: null,
        },
      };
    },
  },
  cursor: {
    label: "Cursor",
    bin: "cursor-agent",
    login: "cursor-agent login",
    /** `cursor-agent status --format json` reports `isAuthenticated`. */
    async signedIn() {
      const result = await run("cursor-agent", ["status", "--format", "json"], {
        stdin: "",
        cwd: tmpdir(),
        timeoutMs: 20_000,
      });
      const body = lastJson(result.stdout);
      return typeof body?.isAuthenticated === "boolean"
        ? body.isAuthenticated
        : null;
    },
    /**
     * `cursor-agent models` prints `<id> - <name>` per line. The effort is
     * part of the id (`gpt-5.3-codex-high`), so there is no separate level.
     */
    async models() {
      const result = await run("cursor-agent", ["models"], {
        stdin: "",
        cwd: tmpdir(),
        timeoutMs: 30_000,
      });
      const ids = result.stdout
        .split("\n")
        .map((line) => /^([\w.\-/[\]]{1,100}) - /.exec(line.trim())?.[1])
        .filter((id) => id && id !== "auto");
      return ["cursor", ...ids.map((id) => `cursor:${id}`)];
    },
    efforts: [],
    async command({ model, system, prompt, dir }) {
      return {
        args: [
          "-p",
          "--output-format",
          "json",
          // Ask mode is read-only; the empty folder is the whole workspace.
          // No --sandbox: it fails outright where the OS lacks support.
          "--mode",
          "ask",
          "--trust",
          "--workspace",
          dir,
          ...(model ? ["--model", model] : []),
        ],
        // No system prompt option; it leads the prompt.
        stdin: `${system}\n\n${prompt}`,
      };
    },
    read(stdout) {
      const body = lastJson(stdout);
      if (!body || body.type !== "result" || typeof body.result !== "string") {
        return null;
      }
      const u = body.usage ?? {};
      return {
        ok: body.is_error !== true,
        text: body.result,
        model: null,
        stopReason: "stop",
        usage: {
          inputTokens: count(u.inputTokens),
          outputTokens: count(u.outputTokens),
          cacheReadTokens: count(u.cacheReadTokens),
          cacheWriteTokens: count(u.cacheWriteTokens),
        },
      };
    },
  },
};

let agyModelCache = null;

/**
 * The latest plan usage seen per CLI: `{ windows: [{ label, usedPercent,
 * resetsAt }], plan }`, resetsAt in epoch ms. Claude Code reports it with
 * each answer; Codex is asked through its app-server.
 */
const planLimits = new Map();

function rememberLimits(cli, limits) {
  if (limits && limits.windows.length) {
    planLimits.set(cli, { ...limits, at: Date.now() });
  }
}

const WINDOW_LABEL = {
  five_hour: "5-hour",
  seven_day: "Weekly",
  seven_day_opus: "Weekly (Opus)",
  seven_day_sonnet: "Weekly (Sonnet)",
};

/** Claude Code's `rate_limit_info`: utilization 0..1 per window. */
function claudeLimits(info) {
  const windows = Object.entries(info?.unifiedWindows ?? {})
    .map(([key, window]) => ({
      label: WINDOW_LABEL[key] ?? key.replace(/_/g, " "),
      usedPercent:
        typeof window?.utilization === "number"
          ? Math.round(window.utilization * 100)
          : null,
      resetsAt:
        typeof window?.resetsAt === "number" ? window.resetsAt * 1000 : null,
    }))
    .filter((window) => window.usedPercent !== null);
  return { windows, plan: null };
}

const minutesLabel = (minutes) =>
  minutes === 300
    ? "5-hour"
    : minutes === 10080
      ? "Weekly"
      : minutes % 1440 === 0
        ? `${minutes / 1440}-day`
        : `${Math.round(minutes / 60)}-hour`;

/**
 * Codex's `account/rateLimits/read` over its app-server (JSON-RPC on
 * stdio). The server is stopped as soon as it has answered.
 */
function codexRateLimits() {
  return new Promise((resolve) => {
    const path = which("codex");
    if (!path) return resolve(null);
    const viaShell = IS_WINDOWS && /^\.(cmd|bat)$/i.test(extname(path));
    const child = viaShell
      ? spawn([path, "app-server"].map(cmdQuote).join(" "), {
          cwd: tmpdir(),
          stdio: ["pipe", "pipe", "ignore"],
          shell: true,
          windowsHide: true,
        })
      : spawn(path, ["app-server"], {
          cwd: tmpdir(),
          stdio: ["pipe", "pipe", "ignore"],
          detached: !IS_WINDOWS,
          windowsHide: true,
        });
    let buffer = "";
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        if (!IS_WINDOWS) process.kill(-child.pid, "SIGTERM");
        else spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
      } catch {
        // Already gone.
      }
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), 15_000);
    child.on("error", () => finish(null));
    child.on("close", () => finish(null));
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      for (const message of jsonLines(buffer)) {
        if (message.id !== 2) continue;
        const limits = message.result?.rateLimits;
        if (!limits) return finish(null);
        const windows = [limits.primary, limits.secondary]
          .filter((w) => w && typeof w.usedPercent === "number")
          .map((w) => ({
            label: minutesLabel(w.windowDurationMins),
            usedPercent: Math.round(w.usedPercent),
            resetsAt: typeof w.resetsAt === "number" ? w.resetsAt * 1000 : null,
          }));
        return finish({ windows, plan: limits.planType ?? null });
      }
    });
    child.stdin.on("error", () => undefined);
    child.stdin.write(
      [
        {
          id: 1,
          method: "initialize",
          params: { clientInfo: { name: "novagraph-bridge", version: "1" } },
        },
        { method: "initialized" },
        { id: 2, method: "account/rateLimits/read" },
      ]
        .map((message) => JSON.stringify(message))
        .join("\n") + "\n"
    );
  });
}

/** The latest known plan usage for `cli`, refreshed when it can be asked. */
async function limitsFor(cli, maxAgeMs) {
  const known = planLimits.get(cli);
  if (CLIS[cli].limits && (!known || Date.now() - known.at > maxAgeMs)) {
    await CLIS[cli].limits().catch(() => null);
  }
  const latest = planLimits.get(cli);
  if (!latest) return null;
  const { at: _at, ...limits } = latest;
  return limits;
}

const EFFORT_SUFFIX = /-(low|medium|high|xhigh|max)$/;

/** `agy models` prints `<id>\t<name>` per line; cached for a while. */
async function agyModelIds() {
  const now = Date.now();
  if (!agyModelCache || now - agyModelCache.at > 10 * 60_000) {
    const result = await run("agy", ["models"], {
      stdin: "",
      cwd: tmpdir(),
      timeoutMs: 30_000,
    });
    const ids = result.stdout
      .split("\n")
      .map((line) => /^([\w.-]+)\t/.exec(line)?.[1])
      .filter(Boolean);
    agyModelCache = { at: now, ids };
  }
  return agyModelCache.ids;
}

function jsonLines(text) {
  const events = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      events.push(JSON.parse(trimmed));
    } catch {
      // Not an event line.
    }
  }
  return events;
}

function lastJson(text) {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    return jsonLines(trimmed).at(-1) ?? null;
  }
}

/**
 * Where a command is on PATH, or null. On Windows, npm installs CLIs as
 * `.cmd` shims, so the PATHEXT extensions are tried too.
 */
function which(command) {
  const extensions = IS_WINDOWS
    ? (process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";")
    : [""];
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    for (const ext of extensions) {
      const candidate = join(dir.replace(/^"|"$/g, ""), command + ext);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

/**
 * A `.cmd` / `.bat` shim can only be started through cmd.exe, which parses
 * the whole line: quote every argument. Prompts never go through here (they
 * are sent on stdin), only flags, model names and temp file paths.
 */
const cmdQuote = (arg) => `"${String(arg).replace(/"/g, '""')}"`;

/**
 * Run a command to completion. The child gets its own process group so that
 * cancelling also stops anything it started.
 */
function run(command, args, { stdin, cwd, timeoutMs, signal }) {
  return new Promise((resolve) => {
    const path = which(command) ?? command;
    const viaShell = IS_WINDOWS && /^\.(cmd|bat)$/i.test(extname(path));
    const child = viaShell
      ? spawn([path, ...args].map(cmdQuote).join(" "), {
          cwd,
          env: { ...process.env, NO_COLOR: "1" },
          stdio: ["pipe", "pipe", "pipe"],
          shell: true,
          windowsHide: true,
        })
      : spawn(path, args, {
          cwd,
          env: { ...process.env, NO_COLOR: "1" },
          stdio: ["pipe", "pipe", "pipe"],
          detached: !IS_WINDOWS,
          windowsHide: true,
        });
    let stdout = "";
    let stderr = "";
    let reason = null;
    const kill = (why) => {
      if (reason || child.exitCode !== null) return;
      reason = why;
      try {
        if (!IS_WINDOWS) process.kill(-child.pid, "SIGTERM");
        // The whole tree: a shim's cmd.exe and the CLI under it.
        else spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
      } catch {
        // Already gone.
      }
    };
    const timer = setTimeout(() => kill("timeout"), timeoutMs);
    const onAbort = () => kill("cancelled");
    signal?.addEventListener("abort", onAbort, { once: true });

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      if (stdout.length > MAX_OUTPUT_BYTES) kill("too-large");
    });
    child.stderr.on("data", (chunk) => {
      if (stderr.length < 64 * 1024) stderr += chunk;
    });
    child.stdin.on("error", () => {
      // The CLI exited before reading everything; its exit is reported below.
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve({
        code: null,
        stdout,
        stderr: String(error.message),
        reason: "spawn",
      });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve({ code, stdout, stderr, reason });
    });
    child.stdin.end(stdin);
  });
}

/** Run one prompt through a CLI and normalize the answer. */
export async function runPrompt({
  cli,
  model,
  effort,
  system,
  prompt,
  signal,
}) {
  const spec = CLIS[cli];
  if (!which(binOf(cli))) {
    return fail(
      404,
      "not-installed",
      `${spec.label} (${binOf(cli)}) is not installed or not on PATH.`
    );
  }
  const dir = await mkdtemp(join(tmpdir(), "novagraph-cli-"));
  try {
    const { args, stdin } = await spec.command({
      model,
      // Only a level this CLI takes; anything else: the CLI's default.
      effort: spec.efforts.includes(effort) ? effort : null,
      system,
      prompt,
      dir,
    });
    const result = await run(binOf(cli), args, {
      stdin,
      cwd: dir,
      timeoutMs: TIMEOUT_MS,
      signal,
    });
    if (result.reason === "cancelled") {
      return fail(499, "cancelled", "Request cancelled");
    }
    if (result.reason === "timeout") {
      return fail(
        504,
        "timeout",
        `${spec.label} did not answer within ${Math.round(TIMEOUT_MS / 1000)} s.`
      );
    }
    if (result.reason === "spawn") {
      return fail(
        500,
        "spawn",
        `Could not start ${binOf(cli)}: ${result.stderr}`
      );
    }
    const answer = spec.read(result.stdout);
    if (!answer) {
      const detail = (result.stderr || result.stdout).trim().slice(-600);
      return fail(
        502,
        "no-answer",
        `${spec.label} exited (code ${result.code}) without an answer.${detail ? ` ${detail}` : ""}`
      );
    }
    if (!answer.ok) {
      const auth = /log ?in|logged in|sign ?in|auth|credential|api key/i.test(
        answer.text
      );
      return fail(
        auth ? 401 : 502,
        auth ? "cli-auth" : "cli-error",
        `${spec.label}: ${answer.text.trim().slice(0, 600)}`
      );
    }
    // Codex is asked after the run, so the usage includes it.
    const limits = await limitsFor(cli, 0);
    return {
      status: 200,
      body: {
        limits,
        text: answer.text,
        model: answer.model ?? (model ? `${cli}:${model}` : cli),
        usage: answer.usage,
        stopReason: answer.stopReason,
        contextTokens: answer.contextTokens ?? null,
      },
    };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

const fail = (status, code, message) => ({
  status,
  body: { error: { code, message } },
});

// ---------------------------------------------------------------------------
// Token

async function loadToken() {
  if (TOKEN_OVERRIDE) return TOKEN_OVERRIDE;
  try {
    const saved = readFileSync(TOKEN_FILE, "utf8").trim();
    if (saved.length >= 32) return saved;
  } catch {
    // First run.
  }
  const token = `ngb_${randomBytes(24).toString("base64url")}`;
  await mkdir(dirname(TOKEN_FILE), { recursive: true, mode: 0o700 });
  await writeFile(TOKEN_FILE, `${token}\n`, { mode: 0o600 });
  await chmod(TOKEN_FILE, 0o600).catch(() => {});
  return token;
}

function tokenMatches(header, token) {
  const match = /^Bearer (.+)$/.exec(header ?? "");
  if (!match) return false;
  const given = Buffer.from(match[1].trim());
  const expected = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// ---------------------------------------------------------------------------
// Server

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("too-large"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

export function createBridge({
  token,
  allowedOrigins = ALLOWED_ORIGINS,
  port,
}) {
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  let running = 0;

  return createServer(async (request, response) => {
    const origin = request.headers.origin;
    const send = (status, body) => {
      response.writeHead(status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        Vary: "Origin",
        ...(origin && allowedOrigins.has(origin)
          ? {
              "Access-Control-Allow-Origin": origin,
              "Access-Control-Allow-Headers": "Authorization, Content-Type",
              "Access-Control-Allow-Methods": "GET, POST",
              "Access-Control-Max-Age": "600",
              // Chrome asks before an https page may call this computer
              // (Private Network Access); this is the bridge's consent.
              ...(request.headers["access-control-request-private-network"]
                ? { "Access-Control-Allow-Private-Network": "true" }
                : {}),
            }
          : {}),
      });
      response.end(body === null ? undefined : JSON.stringify(body));
    };

    if (!hosts.has(request.headers.host ?? "")) {
      return send(421, { error: { code: "host", message: "Wrong host" } });
    }
    if (!origin || !allowedOrigins.has(origin)) {
      return send(403, {
        error: {
          code: "origin",
          message: `Requests are accepted only from the AI frame (${[...allowedOrigins].join(", ")}). Start the bridge with --origin set to the AI settings page's origin.`,
        },
      });
    }
    if (request.method === "OPTIONS") return send(204, null);
    // For the settings page to find the bridge; runs nothing, needs no token.
    if (request.method === "GET" && request.url === "/v1/health") {
      return send(200, { bridge: "novagraph-ai-cli" });
    }
    if (!tokenMatches(request.headers.authorization, token)) {
      return send(401, {
        error: { code: "auth", message: "Wrong or missing bridge token." },
      });
    }

    const path = new URL(request.url ?? "/", "http://bridge").pathname;

    if (request.method === "GET" && path === "/v1/limits") {
      const cli = new URL(request.url ?? "/", "http://bridge").searchParams.get(
        "cli"
      );
      if (!cli || !CLIS[cli]) {
        return send(400, {
          error: { code: "bad-request", message: "Unknown CLI" },
        });
      }
      return send(200, { limits: await limitsFor(cli, 60_000) });
    }

    if (request.method === "GET" && path === "/v1/models") {
      // Each CLI in parallel: installed, signed in (no tokens spent), models.
      const found = await Promise.all(
        Object.entries(CLIS).map(async ([id, spec]) => {
          if (which(binOf(id)) === null) {
            return {
              id,
              label: spec.label,
              installed: false,
              signedIn: null,
              models: [],
            };
          }
          const signedIn = await spec.signedIn().catch(() => null);
          let models = [id];
          if (signedIn !== false) {
            models = await spec.models().catch(() => [id]);
          }
          return {
            id,
            label: spec.label,
            installed: true,
            signedIn,
            login: spec.login,
            models,
          };
        })
      );
      return send(200, {
        clis: found.map(({ models: _, ...cli }) => cli),
        models: found.flatMap((cli) =>
          cli.signedIn === false ? [] : cli.models
        ),
      });
    }

    if (request.method === "POST" && path === "/v1/run") {
      if (!/^application\/json\b/.test(request.headers["content-type"] ?? "")) {
        return send(415, {
          error: { code: "bad-request", message: "Send JSON" },
        });
      }
      let input;
      try {
        input = JSON.parse(await readBody(request));
      } catch (error) {
        const tooLarge =
          error instanceof Error && error.message === "too-large";
        return send(tooLarge ? 413 : 400, {
          error: {
            code: tooLarge ? "too-large" : "bad-request",
            message: tooLarge ? "The request is too large" : "Malformed JSON",
          },
        });
      }
      const target = parseModel(input?.model);
      if (
        !target ||
        typeof input.system !== "string" ||
        typeof input.prompt !== "string" ||
        !input.prompt.trim()
      ) {
        return send(400, {
          error: {
            code: "bad-request",
            message:
              "Expected { model: 'claude' | 'codex' | 'agy' | 'cursor' (optionally ':<model>'), system, prompt, effort? }",
          },
        });
      }
      if (running >= MAX_RUNNING) {
        return send(429, {
          error: { code: "busy", message: "Too many requests are running" },
        });
      }

      // The frame aborts its fetch to cancel; stop the CLI with it.
      const abort = new AbortController();
      response.on("close", () => {
        if (!response.writableEnded) abort.abort();
      });
      running += 1;
      const started = Date.now();
      try {
        const result = await runPrompt({
          ...target,
          effort: typeof input.effort === "string" ? input.effort : null,
          system: input.system,
          prompt: input.prompt,
          signal: abort.signal,
        });
        log(`${input.model} → ${result.status} in ${Date.now() - started} ms`);
        if (!abort.signal.aborted) send(result.status, result.body);
      } finally {
        running -= 1;
      }
      return;
    }

    return send(404, { error: { code: "not-found", message: "Unknown path" } });
  });
}

const log = (line) =>
  console.log(`[${new Date().toISOString().slice(11, 19)}] ${line}`);

/** Open the bridge on `port`, or reject with the listen error. */
function listen(token, port) {
  return new Promise((resolve, reject) => {
    const server = createBridge({ token, port });
    server.once("error", reject);
    server.listen(port, HOST, () => {
      server.off("error", reject);
      resolve(server);
    });
  });
}

async function main() {
  const token = await loadToken();
  const ports = PORT_OPTION ? [PORT_OPTION] : DEFAULT_PORTS;
  let port = null;
  const failures = [];
  for (const candidate of ports) {
    try {
      await listen(token, candidate);
      port = candidate;
      break;
    } catch (error) {
      failures.push(`${candidate}: ${error.code ?? error.message}`);
    }
  }
  if (port === null) {
    console.error(
      [
        `Could not open a port for the bridge (${failures.join(", ")}).`,
        "EADDRINUSE: another program uses the port. EACCES on Windows: the port is in a range Windows reserves; list them with",
        "  netsh interface ipv4 show excludedportrange protocol=tcp",
        "Choose a free port with --port <n> and enter http://127.0.0.1:<n> as the endpoint in AI settings.",
      ].join("\n")
    );
    process.exit(1);
  }

  const found = Object.entries(CLIS).map(
    ([id, spec]) =>
      `  ${which(binOf(id)) ? "✓" : "✗"} ${spec.label} (${binOf(id)})`
  );
  console.log(
    [
      `NovaGraph local CLI bridge on http://${HOST}:${port}`,
      ...(failures.length
        ? [`(ports not available: ${failures.join(", ")})`]
        : []),
      "",
      ...found,
      "",
      `Accepting requests from: ${[...ALLOWED_ORIGINS].join(", ")}`,
      "",
      "In AI assist settings choose Local CLI and paste this token:",
      `  ${token}`,
      TOKEN_OVERRIDE
        ? "(given on the command line)"
        : `(stored in ${TOKEN_FILE}; delete the file for a new one)`,
      ...(port === DEFAULT_PORTS[0]
        ? []
        : [
            "",
            `Endpoint: http://${HOST}:${port} ("Test connection" finds it; if not, enter it in AI settings).`,
          ]),
      "",
      "Keep this window open while you use AI assist. Ctrl+C stops the bridge.",
      "",
    ].join("\n")
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [major] = process.versions.node.split(".").map(Number);
  if (major < 18) {
    console.error(
      `The bridge needs Node.js 18 or later; this is ${process.version}.`
    );
    process.exit(1);
  } else if (process.argv.includes("--help") || process.argv.includes("-h")) {
    const header = readFileSync(fileURLToPath(import.meta.url), "utf8");
    console.log(
      header
        .slice(header.indexOf("/**"), header.indexOf("*/"))
        .replace(/^\s*\/?\*\*? ?/gm, "")
    );
  } else {
    void main();
  }
}
