import type { AiProviderKind } from "../../shared/ai-protocol";

import {
  endpointProblem,
  isLocalEndpoint,
  PROVIDER_KINDS,
  PROVIDERS,
  type KeyStore,
} from "./key-store";
import { ProviderError, type Provider } from "./providers/types";

type Attrs = Record<string, string | boolean | undefined>;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === undefined || value === false) continue;
    if (name === "class") node.className = String(value);
    else if (name === "text") node.textContent = String(value);
    else node.setAttribute(name, value === true ? "" : value);
  }
  node.append(...children);
  return node;
}

const maskKey = (key: string) => `••••${key.slice(-4)}`;

export function mountSettings(
  root: HTMLElement,
  deps: {
    store: KeyStore;
    providerFor: (kind: AiProviderKind) => Provider;
    onChange: () => void;
  }
) {
  const { store } = deps;
  let provider: AiProviderKind = store.loadConfig().active ?? "anthropic";

  const providerSelect = el("select", { id: "provider" });
  for (const kind of PROVIDER_KINDS) {
    providerSelect.append(
      el("option", { value: kind, text: PROVIDERS[kind].label })
    );
  }

  const urlInput = el("input", {
    id: "base-url",
    type: "url",
    spellcheck: "false",
    autocomplete: "off",
  });
  const keyInput = el("input", {
    id: "api-key",
    type: "password",
    autocomplete: "off",
    spellcheck: "false",
  });
  const keyState = el("span", { class: "hint" });
  const clearKey = el("button", {
    type: "button",
    class: "link",
    text: "Remove key",
  });
  const modelInput = el("input", {
    id: "model",
    type: "text",
    list: "models",
    spellcheck: "false",
    autocomplete: "off",
    placeholder: "Test the connection to list models",
  });
  const modelList = el("datalist", { id: "models" });
  const remember = el("input", { id: "remember", type: "checkbox" });
  const testButton = el("button", {
    type: "button",
    class: "secondary",
    text: "Test connection",
  });
  const saveButton = el("button", { type: "submit", text: "Save" });
  const message = el("p", { class: "message", role: "status" });
  const note = el("div", { class: "note" });

  const keyRow = el(
    "label",
    { class: "field" },
    el("span", { text: "API key" }),
    keyInput,
    el("span", { class: "row" }, keyState, clearKey)
  );

  const form = el(
    "form",
    { novalidate: true },
    el(
      "label",
      { class: "field" },
      el("span", { text: "Provider" }),
      providerSelect
    ),
    el("label", { class: "field" }, el("span", { text: "Endpoint" }), urlInput),
    keyRow,
    el(
      "label",
      { class: "field" },
      el("span", { text: "Model" }),
      modelInput,
      modelList
    ),
    el(
      "label",
      { class: "check" },
      remember,
      el("span", {
        text: "Remember the key on this device (do not tick on a shared computer)",
      })
    ),
    note,
    el("div", { class: "actions" }, testButton, saveButton),
    message
  );

  root.replaceChildren(
    el("h1", { text: "AI assist" }),
    el("p", {
      class: "lead",
      text: "Your key is stored only in this browser and sent only to the endpoint below. NovaGraph's servers never see it. When you ask a question, your question and the graph's schema (table and property names) are sent to the model; nodes and edges are not.",
    }),
    form
  );

  const setMessage = (text: string, kind: "ok" | "error" | "" = "") => {
    message.textContent = text;
    message.dataset.kind = kind;
  };

  function renderNote() {
    const origin = window.location.origin;
    const lines: (Node | string)[] = [];
    if (provider === "ollama") {
      lines.push(
        el("p", {
          text: "Everything stays on this computer. Ollama must allow requests from this page; start it with:",
        }),
        el("code", { text: `OLLAMA_ORIGINS=${origin} ollama serve` }),
        el("p", {
          text: "Do not set OLLAMA_ORIGINS to *: that lets any website use your local models. Pick a model that supports tool calling.",
        })
      );
    } else if (provider === "custom") {
      lines.push(
        el("p", {
          text: `The server must speak the OpenAI Chat Completions API and allow requests from ${origin} (CORS). The key is tied to this endpoint: change the URL and you will be asked for it again.`,
        })
      );
    } else {
      lines.push(
        el("p", {
          text: "Use a dedicated key with a spending limit, so a leaked key has a bounded cost and can be revoked on its own.",
        })
      );
    }
    note.replaceChildren(...lines);
  }

  function renderKeyState() {
    const saved = store.getKey(provider, urlInput.value);
    keyState.textContent = saved
      ? `Saved key ${maskKey(saved)}`
      : "No key saved";
    clearKey.hidden = !saved;
    keyInput.placeholder = saved
      ? "Leave empty to keep the saved key"
      : PROVIDERS[provider].needsKey
        ? "Paste your API key"
        : "Optional";
  }

  function loadProvider() {
    const settings = store.settingsFor(provider);
    providerSelect.value = provider;
    urlInput.value = settings.baseUrl;
    urlInput.readOnly = PROVIDERS[provider].fixedUrl;
    modelInput.value = settings.model;
    keyInput.value = "";
    modelList.replaceChildren();
    remember.checked = store.loadConfig().remember;
    renderKeyState();
    renderNote();
    setMessage("");
  }

  /** Key to use right now: what was just typed, else the one saved for this origin. */
  const currentKey = () =>
    keyInput.value.trim() || store.getKey(provider, urlInput.value);

  function validate(requireModel: boolean): string | null {
    const problem = endpointProblem(urlInput.value);
    if (problem) return problem;
    if (PROVIDERS[provider].needsKey && !currentKey())
      return "Enter an API key";
    if (requireModel && !modelInput.value.trim()) return "Choose a model";
    return null;
  }

  providerSelect.addEventListener("change", () => {
    provider = providerSelect.value as AiProviderKind;
    loadProvider();
  });
  urlInput.addEventListener("input", renderKeyState);

  clearKey.addEventListener("click", () => {
    store.clearKey(provider);
    renderKeyState();
    setMessage("Key removed");
    deps.onChange();
  });

  testButton.addEventListener("click", async () => {
    const problem = validate(false);
    if (problem) return setMessage(problem, "error");
    testButton.disabled = true;
    setMessage("Connecting…");
    try {
      const models = await deps
        .providerFor(provider)
        .listModels({ baseUrl: urlInput.value.trim(), apiKey: currentKey() });
      modelList.replaceChildren(
        ...models.map((id) => el("option", { value: id }))
      );
      if (!modelInput.value && models.length === 1)
        modelInput.value = models[0];
      setMessage(
        models.length
          ? `Connected. ${models.length} models available.`
          : "Connected, but the endpoint lists no models.",
        "ok"
      );
    } catch (error) {
      setMessage(
        error instanceof ProviderError ? error.message : "Connection failed",
        "error"
      );
    } finally {
      testButton.disabled = false;
    }
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const problem = validate(true);
    if (problem) return setMessage(problem, "error");
    store.save(
      provider,
      { baseUrl: urlInput.value, model: modelInput.value },
      { newKey: keyInput.value, remember: remember.checked }
    );
    keyInput.value = "";
    renderKeyState();
    setMessage(
      isLocalEndpoint(urlInput.value)
        ? "Saved. Requests stay on this computer."
        : "Saved.",
      "ok"
    );
    deps.onChange();
  });

  loadProvider();
}
