import type { AiProviderKind } from "../../shared/ai-protocol";

import {
  endpointProblem,
  isLocalEndpoint,
  PROVIDER_KINDS,
  PROVIDERS,
  type KeyStore,
} from "./key-store";
import { scanOllamaModels, type OllamaModel } from "./providers/ollama";
import { ProviderError, type Provider } from "./providers/types";

const formatBytes = (bytes: number) =>
  bytes >= 1e9
    ? `${(bytes / 1e9).toFixed(1)} GB`
    : `${Math.round(bytes / 1e6)} MB`;

const formatTokens = (tokens: number) =>
  tokens >= 1024 ? `${Math.round(tokens / 1024)}k` : String(tokens);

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

/** How each provider is presented in the picker. */
const PROVIDER_CARD: Record<AiProviderKind, { title: string; sub: string }> = {
  anthropic: { title: "Anthropic", sub: "Cloud · API key" },
  openai: { title: "OpenAI", sub: "Cloud · API key" },
  ollama: { title: "Ollama", sub: "This computer · no key" },
  custom: { title: "Custom", sub: "OpenAI-compatible endpoint" },
};

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

export function mountSettings(
  root: HTMLElement,
  deps: {
    store: KeyStore;
    providerFor: (kind: AiProviderKind) => Provider;
    /** Settings changed in a way the app should hear about (key removed). */
    onChange: () => void;
    /** The user saved; the app closes the dialog. */
    onSaved: () => void;
  }
) {
  const { store } = deps;
  let provider: AiProviderKind = store.loadConfig().active ?? "anthropic";

  const providerRadios = PROVIDER_KINDS.map((kind) =>
    el("input", {
      type: "radio",
      name: "provider",
      value: kind,
      id: `provider-${kind}`,
    })
  );
  const providerPicker = el(
    "fieldset",
    { class: "providers" },
    el("legend", { text: "Provider" }),
    ...PROVIDER_KINDS.map((kind, index) =>
      el(
        "label",
        { class: "provider", for: `provider-${kind}` },
        providerRadios[index],
        el("span", { class: "title", text: PROVIDER_CARD[kind].title }),
        el("span", { class: "sub", text: PROVIDER_CARD[kind].sub })
      )
    )
  );
  /** For a provider with a fixed endpoint, where requests go. */
  const fixedEndpoint = el("p", { class: "hint" });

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
  });
  const modelList = el("datalist", { id: "models" });
  /** Ollama only: installed models with their capabilities, to pick from. */
  const scanned = el("div", { class: "models", role: "radiogroup" });
  scanned.setAttribute("aria-label", "Installed models");
  const modelHint = el("p", { class: "hint warn" });
  const remember = el("input", { id: "remember", type: "checkbox" });
  const testButton = el("button", {
    type: "button",
    class: "secondary small",
    text: "Test connection",
  });
  const saveButton = el("button", { type: "submit", text: "Save" });
  const message = el("p", { class: "message", role: "status" });
  const noteBody = el("div", { class: "note-body" });
  const noteTitle = el("summary");
  const note = el("details", { class: "note" }, noteTitle, noteBody);

  const endpointField = el(
    "div",
    { class: "field" },
    el("label", { for: "base-url", text: "Endpoint" }),
    urlInput
  );
  const keyLabel = el("label", { for: "api-key", text: "API key" });
  const keyField = el(
    "div",
    { class: "field" },
    keyLabel,
    keyInput,
    el("span", { class: "row" }, keyState, clearKey),
    el(
      "label",
      { class: "check" },
      remember,
      el("span", {
        text: "Remember the key on this device (not on a shared computer)",
      })
    )
  );
  /** Ollama rarely needs a key, so it sits folded away there. */
  const keyFold = el(
    "details",
    { class: "fold" },
    el("summary", { text: "API key (optional)" })
  );
  const keySlot = el("div");

  const modelField = el(
    "div",
    { class: "field" },
    el(
      "span",
      { class: "label-row" },
      el("label", { for: "model", text: "Model" }),
      testButton
    ),
    scanned,
    modelInput,
    modelList,
    modelHint
  );

  const form = el(
    "form",
    { novalidate: true },
    el(
      "div",
      { class: "body" },
      providerPicker,
      fixedEndpoint,
      endpointField,
      keySlot,
      modelField,
      note,
      el("p", {
        class: "privacy",
        text: "Your key is stored only in this browser and sent only to the endpoint above; NovaGraph's servers never see it. With each question, the question and the graph's table and property names are sent to the model; nodes and edges are not.",
      })
    ),
    el("div", { class: "actions" }, message, saveButton)
  );

  root.replaceChildren(form);

  const setMessage = (text: string, kind: "ok" | "error" | "" = "") => {
    message.textContent = text;
    message.dataset.kind = kind;
  };

  function renderNote() {
    const origin = window.location.origin;
    const lines: (Node | string)[] = [];
    if (provider === "ollama") {
      noteTitle.textContent = "How to connect Ollama";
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
      noteTitle.textContent = "Endpoint requirements";
      lines.push(
        el("p", {
          text: `The server must speak the OpenAI Chat Completions API and allow requests from ${origin} (CORS). The key is tied to this endpoint: change the URL and you will be asked for it again.`,
        })
      );
    } else {
      noteTitle.textContent = "About API keys";
      lines.push(
        el("p", {
          text: "Use a dedicated key with a spending limit, so a leaked key has a bounded cost and can be revoked on its own.",
        })
      );
    }
    noteBody.replaceChildren(...lines);
    // Open the instructions while this provider is not set up yet.
    note.open = !store.settingsFor(provider).model;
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
    const info = PROVIDERS[provider];
    for (const radio of providerRadios)
      radio.checked = radio.value === provider;
    urlInput.value = settings.baseUrl;
    endpointField.hidden = info.fixedUrl;
    fixedEndpoint.hidden = !info.fixedUrl;
    fixedEndpoint.textContent = `Requests go to ${hostOf(info.baseUrl)}.`;
    keyLabel.textContent = info.needsKey ? "API key" : "API key (optional)";
    if (provider === "ollama") {
      keyFold.append(keyField);
      keyFold.open = !!store.getKey(provider, settings.baseUrl);
      keySlot.replaceChildren(keyFold);
    } else {
      keySlot.replaceChildren(keyField);
    }
    modelInput.value = settings.model;
    keyInput.value = "";
    modelList.replaceChildren();
    scanned.replaceChildren();
    scannedModels = [];
    renderModelHint();
    testButton.textContent =
      provider === "ollama" ? "Scan models" : "Test connection";
    modelInput.placeholder =
      provider === "ollama"
        ? "Scan to list installed models, or type a name"
        : "Test the connection to list models, or type a name";
    remember.checked = store.loadConfig().remember;
    renderKeyState();
    renderNote();
    setMessage("");
  }

  let scannedModels: OllamaModel[] = [];

  /** What AI assist needs to know about the chosen model, if it was scanned. */
  function renderModelHint() {
    const model = scannedModels.find((m) => m.name === modelInput.value.trim());
    const problems: string[] = [];
    if (model?.tools === false) {
      problems.push(
        "This model does not support tool calling, which AI assist relies on; answers may not follow the expected format."
      );
    }
    if (model && (model.configuredContext ?? 0) < 32_768) {
      problems.push(
        model.configuredContext
          ? `It runs with a ${formatTokens(model.configuredContext)} context. A request with conversation history and a shared result is about 7,000 to 8,000 tokens, and the model also needs room to answer; 32k or more is safer.`
          : "No num_ctx is set for it, so Ollama's default context applies, which may cut off AI assist's instructions. Use a model with num_ctx set (32k or more) or set OLLAMA_CONTEXT_LENGTH."
      );
    }
    modelHint.textContent = problems.join(" ");
    modelHint.hidden = problems.length === 0;
    for (const option of scanned.querySelectorAll<HTMLElement>(
      "[data-model]"
    )) {
      const selected = option.dataset.model === modelInput.value.trim();
      option.setAttribute("aria-checked", String(selected));
      option.classList.toggle("selected", selected);
    }
  }

  function renderScanned() {
    scanned.replaceChildren(
      ...scannedModels.map((model) => {
        const facts = [
          model.parameterSize,
          model.quantization,
          model.sizeBytes ? formatBytes(model.sizeBytes) : null,
          model.configuredContext
            ? `${formatTokens(model.configuredContext)} context`
            : model.maxContext
              ? `up to ${formatTokens(model.maxContext)}, num_ctx not set`
              : null,
        ].filter(Boolean);
        const badge =
          model.tools === true
            ? el("span", { class: "badge ok", text: "tools" })
            : model.tools === false
              ? el("span", { class: "badge warn", text: "no tools" })
              : el("span", { class: "badge", text: "tools unknown" });
        const option = el(
          "button",
          { type: "button", class: "model", role: "radio" },
          el(
            "span",
            { class: "row" },
            el("span", { class: "name", text: model.name }),
            badge
          ),
          el("span", { class: "hint", text: facts.join(" · ") })
        );
        option.dataset.model = model.name;
        option.addEventListener("click", () => {
          modelInput.value = model.name;
          renderModelHint();
          // Picking a usable model is the choice the dialog was opened
          // for: save it right away, which closes the dialog. A model
          // without tool calling stays selected with its warning instead.
          if (model.tools !== false) form.requestSubmit();
        });
        return option;
      })
    );
    renderModelHint();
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

  for (const radio of providerRadios) {
    radio.addEventListener("change", () => {
      if (!radio.checked) return;
      provider = radio.value as AiProviderKind;
      loadProvider();
    });
  }
  urlInput.addEventListener("input", renderKeyState);
  modelInput.addEventListener("input", renderModelHint);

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
    if (provider === "ollama") {
      try {
        scannedModels = await scanOllamaModels(urlInput.value);
        const usable = scannedModels.filter((m) => m.tools !== false);
        if (!modelInput.value.trim() && usable.length > 0) {
          modelInput.value = usable[0].name;
        }
        modelList.replaceChildren(
          ...scannedModels.map((m) => el("option", { value: m.name }))
        );
        renderScanned();
        setMessage(
          scannedModels.length
            ? `Found ${scannedModels.length} installed ${scannedModels.length === 1 ? "model" : "models"}. Pick one to use it.`
            : "Ollama is running but has no models. Install one with: ollama pull <model>",
          scannedModels.length ? "ok" : "error"
        );
      } catch (error) {
        scannedModels = [];
        renderScanned();
        setMessage(
          error instanceof ProviderError ? error.message : "Scan failed",
          "error"
        );
      } finally {
        testButton.disabled = false;
      }
      return;
    }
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
          ? `Connected. ${models.length} ${models.length === 1 ? "model" : "models"} available.`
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
    urlInput.value = store.settingsFor(provider).baseUrl;
    renderKeyState();
    setMessage(
      isLocalEndpoint(urlInput.value)
        ? "Saved. Requests stay on this computer."
        : "Saved.",
      "ok"
    );
    deps.onSaved();
  });

  loadProvider();
}
