import {
  AI_FRAME_READY,
  AI_PROTOCOL_VERSION,
  isAiRequest,
  normalizeOrigin,
} from "../../shared/ai-protocol";

import { createFrameHost, portFromConnect } from "./host";
import { KeyStore } from "./key-store";
import { DEFAULT_LIMITS, RequestGate } from "./limits";
import { providerFor } from "./providers";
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
  const store = new KeyStore(window.sessionStorage, window.localStorage);
  let port: MessagePort | null = null;

  const host = createFrameHost({
    store,
    gate: new RequestGate(DEFAULT_LIMITS),
    providerFor,
    post: (message) => port?.postMessage(message),
    onTheme: setTheme,
  });

  mountSettings(root, {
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
