import {
  AI_FRAME_READY,
  AI_PROTOCOL_VERSION,
  isAiRequest,
  normalizeOrigin,
} from "../../shared/ai-protocol";

import { createFrameHost, portFromConnect } from "./host";
import { IdbStorage } from "./idb-storage";
import { KeyStore } from "./key-store";
import { DEFAULT_LIMITS, RequestGate } from "./limits";
import { providerFor } from "./providers";
import { fetchCliLimits } from "./providers/local-cli";
import { mountSettings } from "./settings-ui";
import "./style.css";

const root = document.getElementById("root")!;
const appOrigin = normalizeOrigin(import.meta.env.VITE_APP_ORIGIN);

function setTheme(theme: "light" | "dark") {
  document.documentElement.dataset.theme = theme;
}

/**
 * The settings page only runs inside the app. `frame-ancestors` already stops
 * other sites from embedding it; this also refuses a top-level visit, so the
 * key form is never shown outside the app. `ancestorOrigins` (not in Firefox)
 * adds a check of the parent's origin where the browser offers it.
 */
function embeddedByApp(appOrigin: string): boolean {
  if (window.parent === window) return false;
  const ancestors = (
    window.location as Location & { ancestorOrigins?: DOMStringList }
  ).ancestorOrigins;
  return !ancestors || ancestors.length === 0 || ancestors[0] === appOrigin;
}

function showOnlyInApp(appOrigin: string) {
  const message = document.createElement("p");
  message.textContent = "AI settings open from inside NovaGraph. ";
  const link = document.createElement("a");
  link.href = `${appOrigin}/`;
  link.textContent = "Open NovaGraph";
  message.append(link);
  root.replaceChildren(message);
}

if (!appOrigin) {
  root.textContent =
    "This AI frame was built without VITE_APP_ORIGIN, so it cannot be used.";
} else if (!embeddedByApp(appOrigin)) {
  showOnlyInApp(appOrigin);
} else {
  void start(appOrigin);
}

async function start(appOrigin: string) {
  let legacy: Storage | undefined;
  try {
    legacy = window.localStorage;
  } catch {
    // Storage blocked: nothing to migrate.
  }
  const local = await IdbStorage.open(legacy);
  const store = new KeyStore(window.sessionStorage, local);
  store.expireIfIdle();
  let port: MessagePort | null = null;
  let settings: { reload: () => void } | null = null;

  const host = createFrameHost({
    store,
    gate: new RequestGate(DEFAULT_LIMITS),
    providerFor,
    post: (message) => port?.postMessage(message),
    onTheme: setTheme,
    onSelected: () => settings?.reload(),
    limitsFor: (active) => fetchCliLimits(active, active.model),
  });

  settings = mountSettings(root, {
    store,
    providerFor,
    onChange: () => host.postStatus(),
    onSaved: () => host.postStatus(true),
  });

  window.addEventListener("message", (event) => {
    const next = portFromConnect(event, appOrigin);
    if (!next) return;
    port?.close();
    port = next;
    port.onmessage = (message) => {
      if (isAiRequest(message.data)) void host.handle(message.data);
    };
    host.postStatus();
  });

  window.parent.postMessage(
    { type: AI_FRAME_READY, version: AI_PROTOCOL_VERSION },
    appOrigin
  );
}
