# AI frame

A small page served from **its own origin** and embedded by the app in an
iframe. It is the only place a user's model API key exists.

## Why a separate origin

Browser storage is isolated per origin. The app loads a lot of third-party
code (WebGL renderer, WASM database, UI libraries); if the key lived there,
any of that code could read it. Here it cannot: the app can only send chat
requests over a `MessageChannel` and gets back the model's answer.

The server for this origin serves static files only. It never receives the
key and never proxies a request; the browser talks to the model provider
directly.

## What it does

- Settings UI: provider, endpoint, key, model, effort, test connection
  (`src/settings-ui.ts`).
- Effort: the levels each provider takes are in `EFFORT_LEVELS`
  (`src/key-store.ts`). Sent as `output_config.effort` to Anthropic (default
  `low`), `reasoning_effort` to OpenAI-compatible servers (none by default;
  dropped if the server rejects it), and as the CLI's own option through the
  bridge. A request's `reasoning: "none"` overrides it.
- Stores the key together with the origin it was entered for and returns it
  only for that origin (`src/key-store.ts`). Session storage by default,
  IndexedDB when the user ticks "remember" (`src/idb-storage.ts`; settings
  live there too). Settings and keys unused for 30 days are deleted
  (`MAX_IDLE_MS`).
- Accepts a connection only from the app's origin (`src/host.ts`,
  `portFromConnect`) and limits request size, concurrency and rate
  (`src/limits.ts`).
- Calls the model: the Anthropic SDK for Anthropic, plain `fetch` for
  OpenAI-compatible servers including Ollama, Google Gemini (its
  OpenAI-compatible API at `generativelanguage.googleapis.com/v1beta/openai`),
  DeepSeek (`api.deepseek.com`), Z.AI (`api.z.ai`, API or Coding Plan) and
  MiniMax (`api.minimax.io` or `api.minimaxi.com`), all of which allow
  browser requests, and for the local CLI bridge (`src/providers/`), which
  runs Claude Code, Codex, Antigravity or Cursor (`cursor-agent`). Z.AI's
  China endpoint (`open.bigmodel.cn`) does not answer CORS preflights, so it
  is not offered. On phones and tablets Ollama and the CLI bridge are hidden
  (`shared/device.ts`).

The message protocol is in [`shared/ai-protocol.ts`](../shared/ai-protocol.ts).
It has no message that reads or changes the key or the endpoint; keep it so.

## Rules for changes here

- No new dependencies without a strong reason: every package in this bundle
  runs next to the key.
- No inline scripts or styles and no third-party resources; the CSP
  (`server/security-headers.mjs`) forbids them.
- Never put the key, request headers or the endpoint URL in a message to the
  app, an error message or a log.

## Running it

|                         | App                                  | AI frame                                   |
| ----------------------- | ------------------------------------ | ------------------------------------------ |
| Development             | `npm run dev` (5173)                 | `npm run dev:ai-frame` (5174)              |
| Production build        | `build/client`                       | `build/ai-frame`                           |
| Local production server | `npm run start` (PORT, default 3000) | same process (AI_FRAME_PORT, default 3001) |

Both builds read two variables (for example from `.env` at the repository root):

```
VITE_APP_ORIGIN=http://localhost:5173
VITE_AI_FRAME_ORIGIN=http://localhost:5174
```

`VITE_AI_FRAME_ORIGIN` turns AI assist on in the app; without it the app has
no AI entry points and creates no iframe. `VITE_APP_ORIGIN` is the only
origin the frame will talk to and the only one allowed to embed it.

`npm run build` writes a `_headers` file into each build directory for static
hosts. The local server sends the same headers; for it, set `APP_ORIGIN` and
`AI_FRAME_ORIGIN` at run time to the same values.

## Local CLI bridge

The **Local CLI** provider uses a command-line agent that is already installed
and signed in on the user's computer, with its own subscription: Claude Code
(`claude`), Codex (`codex`) or Antigravity (`agy`). The frame cannot start
processes, so a small program on that computer does it:
[`public/ai-cli-bridge.mjs`](public/ai-cli-bridge.mjs). It is one file with no
dependencies, built into the frame as `/ai-cli-bridge.mjs`, so users who only
open NovaGraph in a browser get it from the same site. The settings page shows
the command for this site, for example:

```
curl -fsSLO https://ai.example.com/ai-cli-bridge.mjs && node ai-cli-bridge.mjs --origin https://ai.example.com
iwr https://ai.example.com/ai-cli-bridge.mjs -OutFile ai-cli-bridge.mjs; node ai-cli-bridge.mjs --origin https://ai.example.com
```

It needs Node.js 18 or later. In a checkout, `npm run ai-cli-bridge` starts
the same file for the local development and production origins.

For each question it runs the CLI once in print mode (`claude -p`,
`codex exec`, `agy -p`) in a fresh empty folder and returns the final answer.
The CLIs have no channel for AI assist's tools, so the tools are described in
the prompt and the call is read back from the answer text
(`src/providers/local-cli.ts`).

- Model names: `claude`, `codex` or `agy` uses the CLI's default model;
  `claude:opus`, `codex:<model>`, `agy:<model>` pick one. "Test connection"
  lists what is installed.
- The bridge listens on `127.0.0.1` only and accepts a request only from the
  origin given with `--origin`, under the host name `127.0.0.1` or
  `localhost`, and with its token. Any web page can send requests to
  localhost; the token is what stops them. It is created on first start
  (`~/.config/novagraph/ai-cli-bridge-token`, mode 600; `%APPDATA%\novagraph`
  on Windows) and is entered in the settings like an API key.
- An https site calling `127.0.0.1` is a private network request; the bridge
  answers Chrome's preflight for it. The frame's CSP already allows
  `http://127.0.0.1:*`.
- The CLI's own tools are off: Claude Code runs with `--tools ""` and no MCP
  servers, Codex with a read-only sandbox and without the user's config, and
  agy in its sandbox, where print mode denies every tool that would ask. On
  Windows, npm's `.cmd` shims are started through cmd.exe with every argument
  quoted; the prompt always goes on stdin.
- The bridge is local but the model is not: the CLI sends the prompt to its
  cloud model. The frame reports this provider as not local, so results are
  not shared by default and the full rules pack is used.

| Option          | Variable                        | Default                                       |
| --------------- | ------------------------------- | --------------------------------------------- |
| `--origin`      | `AI_FRAME_ORIGIN`               | `http://localhost:5174,http://localhost:3001` |
| `--port`        | `AI_CLI_BRIDGE_PORT`            | `3010`                                        |
| `--token`       | `AI_CLI_BRIDGE_TOKEN`           | generated and stored                          |
| `--timeout` (s) | `AI_CLI_BRIDGE_TIMEOUT_MS` (ms) | 300 s                                         |
