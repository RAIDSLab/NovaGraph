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

if (!appOrigin) {
  root.textContent =
    "This AI frame was built without VITE_APP_ORIGIN, so it cannot be used.";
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

  if (window.parent !== window) {
    window.parent.postMessage(
      { type: AI_FRAME_READY, version: AI_PROTOCOL_VERSION },
      appOrigin
    );
  }
}
