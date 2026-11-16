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

- Settings UI: provider, endpoint, key, model, test connection (`src/settings-ui.ts`).
- Stores the key together with the origin it was entered for and returns it
  only for that origin (`src/key-store.ts`). Session storage by default,
  local storage when the user ticks "remember".
- Accepts a connection only from the app's origin (`src/host.ts`,
  `portFromConnect`) and limits request size, concurrency and rate
  (`src/limits.ts`).
- Calls the model: the Anthropic SDK for Anthropic, plain `fetch` for
  OpenAI-compatible servers including Ollama (`src/providers/`).

The message protocol is in [`shared/ai-protocol.ts`](../shared/ai-protocol.ts).
It has no message that reads or changes the key or the endpoint; keep it so.

## Rules for changes here

- No new dependencies without a strong reason: every package in this bundle
  runs next to the key.
- No inline scripts or styles and no third-party resources; the CSP
  (`scripts/security-headers.mjs`) forbids them.
- Never put the key, request headers or the endpoint URL in a message to the
  app, an error message or a log.

## Running it

| | App | AI frame |
| --- | --- | --- |
| Development | `npm run dev` (5173) | `npm run dev:ai-frame` (5174) |
| Production build | `build/client` | `build/ai-frame` |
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
