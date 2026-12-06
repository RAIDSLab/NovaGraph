import type { AiProviderKind } from "../../shared/ai-protocol";
import { isHandheld } from "../../shared/device";

import {
  effortLevels,
  endpointProblem,
  isLocalModel,
  PROVIDER_KINDS,
  PROVIDERS,
  type KeyStore,
  MAX_IDLE_DAYS,
} from "./key-store";
import { scanOllamaModels, type OllamaModel } from "./providers/ollama";
import {
  CLI_BIN,
  CLI_KINDS,
  joinCliModel,
  locateBridge,
  scanCliBridge,
  splitCliModel,
  type CliKind,
} from "./providers/local-cli";
import {
  describeProviderError,
  ProviderError,
  type Effort,
  type Provider,
} from "./providers/types";

const EFFORT_LABEL: Record<Effort, string> = {
  none: "Off",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};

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
  anthropic: { title: "Anthropic", sub: "" },
  openai: { title: "OpenAI", sub: "" },
  gemini: { title: "Gemini", sub: "" },
  deepseek: { title: "DeepSeek", sub: "" },
  zai: { title: "Z.AI", sub: "" },
  minimax: { title: "MiniMax", sub: "" },
  ollama: { title: "Ollama", sub: "No key" },
  cli: { title: "Local CLI", sub: "Claude Code, Codex…" },
  custom: { title: "Custom", sub: "OpenAI-compatible" },
};

/** The picker's sections, in order. */
const PROVIDER_GROUPS: { title: string; kinds: AiProviderKind[] }[] = [
  {
    title: "Cloud",
    kinds: ["anthropic", "openai", "gemini", "deepseek", "zai", "minimax"],
  },
  { title: "Local & custom", kinds: ["ollama", "cli", "custom"] },
];

/** Where to get a key, for providers people may not have used before. */
const KEY_SOURCE: Partial<Record<AiProviderKind, string>> = {
  anthropic: "console.anthropic.com",
  openai: "platform.openai.com",
  gemini: "aistudio.google.com",
  deepseek: "platform.deepseek.com",
  zai: "z.ai",
  minimax: "platform.minimax.io, or platform.minimaxi.com for China",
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
  const handheld = isHandheld();
  const savedActive = store.loadConfig().active;
  /**
   * Offered here: everything on a computer; on a phone or tablet, not what
   * runs on this computer, unless it is already the saved choice.
   */
  const offered = (kind: AiProviderKind) =>
    !handheld || !PROVIDERS[kind].desktopOnly || kind === savedActive;
  let provider: AiProviderKind =
    savedActive && offered(savedActive) ? savedActive : "anthropic";

  const providerRadios = PROVIDER_KINDS.filter(offered).map((kind) =>
    el("input", {
      type: "radio",
      name: "provider",
      value: kind,
      id: `provider-${kind}`,
    })
  );
  const radioFor = (kind: AiProviderKind) =>
    providerRadios.find((radio) => radio.value === kind)!;
  const providerPicker = el(
    "fieldset",
    { class: "providers" },
    el("legend", { class: "sr-only", text: "Provider" }),
    ...PROVIDER_GROUPS.map(({ title, kinds }) => {
      const shown = kinds.filter(offered);
      if (shown.length === 0) return "";
      return el(
        "div",
        { class: "provider-group" },
        el("span", { class: "group-title", text: title }),
        el(
          "div",
          { class: "provider-grid" },
          ...shown.map((kind) =>
            el(
              "label",
              { class: "provider", for: `provider-${kind}` },
              radioFor(kind),
              el("span", { class: "title", text: PROVIDER_CARD[kind].title }),
              PROVIDER_CARD[kind].sub
                ? el("span", { class: "sub", text: PROVIDER_CARD[kind].sub })
                : ""
            )
          )
        )
      );
    }),
    handheld
      ? el("p", {
          class: "hint small",
          text: "Ollama and local CLIs need a computer.",
        })
      : ""
  );
  /** For a provider with several fixed endpoints (region, plan): which one. */
  const endpointPicker = el("div", { class: "segments", role: "radiogroup" });
  endpointPicker.setAttribute("aria-label", "Endpoint");
  const endpointChoiceField = el(
    "div",
    { class: "field" },
    el("span", { class: "label", text: "Endpoint" }),
    endpointPicker
  );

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
  /**
   * A dropdown in the dialog's own style for a known list of models (the
   * browser's datalist popup cannot be styled). "Other model…" reveals the
   * text field for a name that is not listed.
   */
  const selectLabel = el("span", { class: "select-value" });
  const selectTrigger = el(
    "button",
    {
      type: "button",
      class: "select-trigger",
      "aria-haspopup": "listbox",
      "aria-expanded": "false",
      "aria-label": "Model",
    },
    selectLabel,
    el("span", { class: "chevron", "aria-hidden": "true" })
  );
  const selectMenu = el("div", { class: "select-menu", role: "listbox" });
  selectMenu.hidden = true;
  const modelSelect = el("div", { class: "select" }, selectTrigger, selectMenu);
  /** Ollama only: installed models with their capabilities, to pick from. */
  const scanned = el("div", { class: "models", role: "radiogroup" });
  scanned.setAttribute("aria-label", "Installed models");
  const modelHint = el("p", { class: "hint warn" });
  /** Local CLI only: which CLI the bridge runs. */
  const cliPicker = el("div", { class: "agents", role: "group" });
  cliPicker.setAttribute("aria-label", "Command-line agents");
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
  const keyStateRow = el("span", { class: "row" }, keyState, clearKey);
  const rememberText = el("span");
  const keyField = el(
    "div",
    { class: "field" },
    keyLabel,
    keyInput,
    keyStateRow,
    el("label", { class: "check" }, remember, rememberText)
  );
  /** Ollama rarely needs a key, so it sits folded away there. */
  const keyFold = el(
    "details",
    { class: "fold" },
    el("summary", { text: "API key (optional)" })
  );
  const keySlot = el("div");

  const modelLabel = el("label", { for: "model", text: "Model" });
  const modelLabelRow = el("span", { class: "label-row" }, modelLabel);
  const cliLabelRow = el(
    "span",
    { class: "label-row" },
    el("span", { class: "label", text: "Agents" })
  );
  const cliField = el("div", { class: "field" }, cliLabelRow, cliPicker);
  /** How hard the model thinks; the levels depend on the provider. */
  const effortPicker = el("div", { class: "efforts", role: "radiogroup" });
  effortPicker.setAttribute("aria-label", "Effort");
  const effortHint = el("p", { class: "hint" });
  const effortField = el(
    "div",
    { class: "field" },
    el("span", { class: "label", text: "Effort" }),
    effortPicker,
    effortHint
  );
  const modelField = el(
    "div",
    { class: "field" },
    modelLabelRow,
    scanned,
    modelSelect,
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
      el(
        "section",
        { class: "group" },
        endpointChoiceField,
        endpointField,
        keySlot
      ),
      el("section", { class: "group" }, cliField, modelField, effortField),
      note,
      el("p", {
        class: "privacy",
        text: "Your key stays in this browser and goes only to this provider. Questions are sent with table and property names, never nodes or edges.",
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
        el("p", { text: "Start Ollama so this page may call it:" }),
        el("code", { text: `OLLAMA_ORIGINS=${origin} ollama serve` }),
        el("p", {
          text: "Never set OLLAMA_ORIGINS to *. Pick a model with tool calling.",
        })
      );
    } else if (provider === "cli") {
      noteTitle.textContent = "How to connect a CLI";
      const script = `${origin}/ai-cli-bridge.mjs`;
      let port = "";
      try {
        const url = new URL(store.settingsFor("cli").baseUrl);
        if (url.port && url.port !== "3010") port = ` --port ${url.port}`;
      } catch {
        // Invalid saved URL: the default port.
      }
      const run = `node ai-cli-bridge.mjs --origin ${origin}${port}`;
      lines.push(
        el("p", {
          text: "Uses the agents signed in on this computer, with their own subscriptions. Start the bridge (Node.js 18+):",
        }),
        el("p", { text: "macOS or Linux:" }),
        el("code", { text: `curl -fsSLO ${script} && ${run}` }),
        el("p", { text: "Windows (PowerShell):" }),
        el("code", {
          text: `iwr ${script} -OutFile ai-cli-bridge.mjs; ${run}`,
        }),
        el(
          "p",
          {},
          "Paste the token it prints, then test the connection. ",
          el("a", {
            href: script,
            target: "_blank",
            rel: "noopener noreferrer",
            text: "Read the script",
          }),
          "."
        ),
        el("p", {
          text: "The bridge listens only on this computer; the agent still sends questions to its cloud model.",
        })
      );
    } else if (provider === "custom") {
      noteTitle.textContent = "Endpoint requirements";
      lines.push(
        el("p", {
          text: `Needs the OpenAI Chat Completions API and CORS allowing ${origin}.`,
        })
      );
    } else {
      noteTitle.textContent = "Get a key";
      const where = KEY_SOURCE[provider];
      if (where) lines.push(el("p", { text: `From ${where}.` }));
      lines.push(
        el("p", {
          text: "A dedicated key with a spending limit is safest.",
        })
      );
    }
    noteBody.replaceChildren(...lines);
    // Open the instructions while this provider is not set up yet.
    note.open = !store.settingsFor(provider).model;
  }

  function renderKeyState() {
    const saved = store.getKey(provider, urlInput.value);
    const noun = provider === "cli" ? "token" : "key";
    keyState.textContent = saved ? `Saved ${noun} ${maskKey(saved)}` : "";
    keyStateRow.hidden = !saved;
    keyInput.placeholder = saved
      ? `Leave empty to keep the saved ${provider === "cli" ? "token" : "key"}`
      : provider === "cli"
        ? "Paste the token printed by the bridge"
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
    endpointChoiceField.hidden = !info.endpoints;
    renderEndpointChoice();
    const noun = provider === "cli" ? "token" : "key";
    clearKey.textContent = `Remove ${noun}`;
    rememberText.textContent = `Remember on this device (cleared after ${MAX_IDLE_DAYS} days unused)`;
    keyLabel.textContent =
      provider === "cli"
        ? "Bridge token"
        : info.needsKey
          ? "API key"
          : "API key (optional)";
    if (provider === "ollama") {
      keyFold.append(keyField);
      keyFold.open = !!store.getKey(provider, settings.baseUrl);
      keySlot.replaceChildren(keyFold);
    } else {
      keySlot.replaceChildren(keyField);
    }
    const isCli = provider === "cli";
    cliField.hidden = !isCli;
    (isCli ? cliLabelRow : modelLabelRow).append(testButton);
    modelLabel.textContent = "Model";
    if (isCli) {
      const saved = splitCliModel(settings.model);
      cliChoice = saved.cli;
      modelInput.value = saved.model;
      // What was saved stands until the next test: the chosen agents and
      // the models listed for them.
      cliInstalled = null;
      cliSignedIn = {};
      cliModels = {};
      cliEnabled = new Set(saved.cli ? [saved.cli] : []);
      for (const entry of settings.models ?? []) {
        const { cli, model } = splitCliModel(entry);
        if (!cli) continue;
        cliEnabled.add(cli);
        if (model) (cliModels[cli] ??= []).push(model);
      }
    } else {
      modelInput.value = settings.model;
    }
    keyInput.value = "";
    modelList.replaceChildren();
    scanned.replaceChildren();
    // Only Ollama's typed names get suggestions; listed models use the dropdown.
    if (provider === "ollama") modelInput.setAttribute("list", "models");
    else modelInput.removeAttribute("list");
    listedModels = [];
    otherModel = false;
    scannedModels = [];
    renderModelHint();
    testButton.textContent =
      provider === "ollama" ? "Scan models" : "Test connection";
    modelInput.placeholder =
      provider === "ollama"
        ? "Scan to list installed models, or type a name"
        : "Test the connection to list models, or type a name";
    effortChoice = settings.effort;
    renderModelSelect();
    renderCliPicker();
    renderEffort();
    remember.checked = store.loadConfig().remember;
    renderKeyState();
    renderNote();
    setMessage("");
  }

  let scannedModels: OllamaModel[] = [];

  /** A provider with several fixed endpoints: one button each. */
  function renderEndpointChoice() {
    const info = PROVIDERS[provider];
    const current = urlInput.value.trim();

    endpointPicker.replaceChildren(
      ...(info.endpoints ?? []).map(({ label, url }) => {
        const selected = url === current;
        const option = el("button", {
          type: "button",
          class: selected ? "segment selected" : "segment",
          role: "radio",
          "aria-checked": String(selected),
          text: label,
        });
        option.addEventListener("click", () => {
          if (urlInput.value === url) return;
          urlInput.value = url;
          // Models listed by another endpoint may not exist on this one.
          listedModels = [];
          otherModel = false;
          renderEndpointChoice();
          renderKeyState();
          renderModelSelect();
          setMessage("");
        });
        return option;
      })
    );
  }

  /** Undefined: the provider's default. */
  let effortChoice: Effort | undefined;

  function renderEffort() {
    const levels = effortLevels(
      provider,
      provider === "cli" ? (cliChoice ?? "") : ""
    );
    if (effortChoice && !levels.includes(effortChoice))
      effortChoice = undefined;
    effortField.hidden = levels.length === 0;
    effortPicker.replaceChildren(
      ...[undefined, ...levels].map((level) => {
        const selected = level === effortChoice;
        const option = el("button", {
          type: "button",
          class: selected ? "effort selected" : "effort",
          role: "radio",
          "aria-checked": String(selected),
          // Z.AI only switches thinking on or off.
          text: !level
            ? "Default"
            : provider === "zai" && level === "high"
              ? "On"
              : EFFORT_LABEL[level],
        });
        option.addEventListener("click", () => {
          effortChoice = level;
          renderEffort();
        });
        return option;
      })
    );
    // Only Anthropic's default differs from the model's own setting.
    effortHint.textContent =
      provider === "anthropic" ? "Default is Low; higher costs more." : "";
    effortHint.hidden = !effortHint.textContent;
  }

  /** Local CLI: the chosen CLI and what the bridge reported (null: not asked yet). */
  let cliChoice: CliKind | null = null;
  /** The agents the user chose to use; the app may switch among these. */
  let cliEnabled = new Set<CliKind>();
  let cliInstalled: Partial<Record<CliKind, boolean>> | null = null;
  let cliSignedIn: Partial<Record<CliKind, boolean | null>> = {};
  let cliLogin: Partial<Record<CliKind, string>> = {};
  let cliModels: Partial<Record<CliKind, string[]>> = {};

  /** Installed and signed in, as far as the last test could tell. */
  const cliUsable = (id: CliKind) =>
    cliInstalled?.[id] !== false && cliSignedIn[id] !== false;

  /** Keep the chosen model on an enabled agent; else the first one's default. */
  function settleCliChoice() {
    if (cliChoice && cliEnabled.has(cliChoice)) return;
    const next = CLI_KINDS.find(({ id }) => cliEnabled.has(id))?.id ?? null;
    if (next !== cliChoice) {
      cliChoice = next;
      modelInput.value = "";
      otherModel = false;
    }
  }

  function renderCliPicker() {
    if (provider !== "cli") return;
    settleCliChoice();
    cliPicker.replaceChildren(
      ...CLI_KINDS.map(({ id, label }) => {
        const installed = cliInstalled?.[id];
        const signedOut = installed === true && cliSignedIn[id] === false;
        const badge = signedOut
          ? el("span", { class: "badge warn", text: "sign in" })
          : installed === true
            ? el("span", { class: "badge ok", text: "ready" })
            : installed === false
              ? el("span", { class: "badge warn", text: "not found" })
              : "";
        const enabled = cliEnabled.has(id);
        const count = cliModels[id]?.length ?? 0;
        const option = el(
          "button",
          {
            type: "button",
            class: enabled ? "agent selected" : "agent",
            "aria-pressed": String(enabled),
            disabled: installed === false && !enabled,
          },
          el("span", { class: "tick", "aria-hidden": "true" }),
          el(
            "span",
            { class: "agent-text" },
            el(
              "span",
              { class: "row" },
              el("span", { class: "name", text: label }),
              badge
            ),
            el("span", {
              class: "hint",
              text:
                installed === false
                  ? `${CLI_BIN[id]} is not on PATH`
                  : signedOut
                    ? `Run ${cliLogin[id] ?? CLI_BIN[id]}, then test again`
                    : count
                      ? `${CLI_BIN[id]} · ${count} models`
                      : CLI_BIN[id],
            })
          )
        );
        option.addEventListener("click", () => {
          if (cliEnabled.has(id)) cliEnabled.delete(id);
          else cliEnabled.add(id);
          // Turning an agent on makes it the one in use when none was.
          if (cliEnabled.has(id) && !cliChoice) cliChoice = id;
          renderCliPicker();
          renderEffort();
        });
        return option;
      })
    );
    renderModelSelect();
    modelInput.disabled = !cliChoice;
    modelInput.placeholder = cliChoice
      ? `A ${CLI_KINDS.find((k) => k.id === cliChoice)!.label} model name`
      : "Choose an agent first";
  }

  /** Models the endpoint listed ("Test connection"), for the dropdown. */
  let listedModels: string[] = [];
  /** "Other model…" is chosen: the name is typed in the text field. */
  let otherModel = false;
  const OTHER = "\u0000other";

  type SelectOption = { value: string; label: string; hint?: string };

  function selectOptions(): SelectOption[] | null {
    if (provider === "ollama") return null;
    if (provider === "cli") {
      // One list across the chosen agents; values are `cli` / `cli:model`.
      const enabled = CLI_KINDS.filter(({ id }) => cliEnabled.has(id));
      if (enabled.length === 0) return null;
      return [
        ...enabled.flatMap(({ id, label }) => [
          { value: id, label: `${label} · Default` },
          ...(cliModels[id] ?? []).map((m) => ({
            value: `${id}:${m}`,
            label: `${label} · ${m}`,
          })),
        ]),
        { value: OTHER, label: "Other model…" },
      ];
    }
    const suggested = listedModels.length === 0;
    const names = suggested
      ? (PROVIDERS[provider].suggestedModels ?? [])
      : listedModels;
    if (names.length === 0) return null;
    return [
      ...names.map((m) => ({
        value: m,
        label: m,
        hint: suggested ? "suggested" : undefined,
      })),
      { value: OTHER, label: "Other model…" },
    ];
  }

  /** The option that matches the model field, or OTHER for a typed name. */
  function selectedValue(options: SelectOption[]): string | null {
    if (otherModel) return OTHER;
    const current =
      provider === "cli" && cliChoice
        ? joinCliModel(cliChoice, modelInput.value)
        : modelInput.value.trim();
    if (options.some((o) => o.value === current && o.value !== OTHER)) {
      return current;
    }
    return current ? OTHER : null;
  }

  function renderModelSelect() {
    closeSelect();
    const options = selectOptions();
    modelSelect.hidden = !options;
    if (!options) {
      modelInput.hidden = false;
      return;
    }
    const value = selectedValue(options);
    const chosen = options.find((o) => o.value === value);
    selectLabel.replaceChildren(
      chosen
        ? el("span", { text: chosen.label })
        : el("span", { class: "placeholder", text: "Choose a model" }),
      chosen?.hint && chosen.value !== OTHER
        ? el("span", { class: "hint", text: chosen.hint })
        : ""
    );
    modelInput.hidden = value !== OTHER;
    selectMenu.replaceChildren(
      ...options.map((option, index) => {
        const item = el(
          "div",
          {
            class: "select-option",
            role: "option",
            id: `model-option-${index}`,
            "aria-selected": String(option.value === value),
          },
          el("span", { text: option.label }),
          option.hint ? el("span", { class: "hint", text: option.hint }) : ""
        );
        item.dataset.value = option.value;
        // mousedown, not click: keep focus on the trigger.
        item.addEventListener("mousedown", (event) => {
          event.preventDefault();
          choose(option.value);
        });
        return item;
      })
    );
  }

  function choose(value: string) {
    otherModel = value === OTHER;
    if (otherModel) {
      // Keep a name typed earlier; a listed one is replaced by typing.
      if (selectOptions()?.some((o) => o.value === modelInput.value.trim())) {
        modelInput.value = "";
      }
    } else if (provider === "cli") {
      const picked = splitCliModel(value);
      cliChoice = picked.cli;
      modelInput.value = picked.model;
      renderEffort();
    } else {
      modelInput.value = value;
    }
    renderModelSelect();
    renderModelHint();
    if (otherModel) modelInput.focus();
    else selectTrigger.focus();
  }

  const items = () => [
    ...selectMenu.querySelectorAll<HTMLElement>(".select-option"),
  ];

  function setActive(index: number) {
    const all = items();
    if (all.length === 0) return;
    const next = (index + all.length) % all.length;
    all.forEach((item, i) => item.classList.toggle("active", i === next));
    selectTrigger.setAttribute("aria-activedescendant", all[next].id);
    all[next].scrollIntoView({ block: "nearest" });
  }

  function openSelect() {
    if (!selectMenu.hidden) return;
    selectMenu.hidden = false;
    selectTrigger.setAttribute("aria-expanded", "true");
    const all = items();
    const selected = all.findIndex(
      (item) => item.getAttribute("aria-selected") === "true"
    );
    setActive(Math.max(selected, 0));
    selectMenu.scrollIntoView({ block: "nearest" });
  }

  function closeSelect() {
    selectMenu.hidden = true;
    selectTrigger.setAttribute("aria-expanded", "false");
    selectTrigger.removeAttribute("aria-activedescendant");
  }

  selectTrigger.addEventListener("click", () =>
    selectMenu.hidden ? openSelect() : closeSelect()
  );
  selectTrigger.addEventListener("blur", closeSelect);
  selectTrigger.addEventListener("keydown", (event) => {
    const all = items();
    const active = all.findIndex((item) => item.classList.contains("active"));
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp":
        event.preventDefault();
        if (selectMenu.hidden) openSelect();
        else setActive(active + (event.key === "ArrowDown" ? 1 : -1));
        return;
      case "Home":
      case "End":
        if (selectMenu.hidden) return;
        event.preventDefault();
        setActive(event.key === "Home" ? 0 : all.length - 1);
        return;
      case "Enter":
      case " ":
        event.preventDefault();
        if (selectMenu.hidden) openSelect();
        else if (active >= 0) choose(all[active].dataset.value ?? "");
        return;
      case "Escape":
        if (!selectMenu.hidden) {
          event.preventDefault();
          event.stopPropagation();
          closeSelect();
        }
        return;
      case "Tab":
        closeSelect();
        return;
    }
  });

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

  /**
   * The models listed in this session, which the app may then switch
   * between from its chat panel; undefined keeps the earlier listing.
   */
  function listedForApp(): string[] | undefined {
    if (provider === "cli") {
      return CLI_KINDS.filter(
        ({ id }) => cliEnabled.has(id) && cliUsable(id)
      ).flatMap(({ id }) => [
        id,
        ...(cliModels[id] ?? []).map((model) => `${id}:${model}`),
      ]);
    }
    if (provider === "ollama") {
      return scannedModels.length
        ? scannedModels.filter((m) => m.tools !== false).map((m) => m.name)
        : undefined;
    }
    return listedModels.length ? listedModels : undefined;
  }

  /** Key to use right now: what was just typed, else the one saved for this origin. */
  const currentKey = () =>
    keyInput.value.trim() || store.getKey(provider, urlInput.value);

  function validate(requireModel: boolean): string | null {
    const problem = endpointProblem(urlInput.value, provider);
    if (problem) return problem;
    if (PROVIDERS[provider].needsKey && !currentKey())
      return provider === "cli" ? "Enter the bridge token" : "Enter an API key";
    if (provider === "cli") {
      if (requireModel && !cliChoice) return "Choose at least one agent";
      if (requireModel && cliInstalled?.[cliChoice!] === false) {
        return "That CLI was not found on this computer";
      }
      if (requireModel && cliSignedIn[cliChoice!] === false) {
        return `That CLI is not signed in. Run ${cliLogin[cliChoice!] ?? cliChoice} in a terminal, then test the connection again.`;
      }
      return null;
    }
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
  // Typing `codex:gpt-x` under "Other model…" picks that agent's effort levels.
  modelInput.addEventListener("input", () => {
    if (provider !== "cli") return;
    const typed = splitCliModel(modelInput.value).cli;
    if (typed && cliEnabled.has(typed) && typed !== cliChoice) {
      cliChoice = typed;
      renderEffort();
    }
  });
  modelInput.addEventListener("input", renderModelHint);

  clearKey.addEventListener("click", () => {
    store.clearKey(provider);
    renderKeyState();
    setMessage(provider === "cli" ? "Token removed" : "Key removed");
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
          error instanceof ProviderError
            ? describeProviderError(error)
            : "Scan failed",
          "error"
        );
      } finally {
        testButton.disabled = false;
      }
      return;
    }
    try {
      if (provider === "cli") {
        // The bridge may have moved to another port (Windows reserves some).
        const token = currentKey();
        const found = await locateBridge(urlInput.value.trim());
        if (found && found !== urlInput.value.trim()) {
          urlInput.value = found;
          // A saved token is tied to the old address; carry it over so
          // saving keeps it for the new one.
          if (token && !keyInput.value.trim()) keyInput.value = token;
          renderKeyState();
        }
      }
      if (provider === "cli") {
        const scan = await scanCliBridge({
          baseUrl: urlInput.value.trim(),
          apiKey: currentKey(),
        });
        cliInstalled = scan.installed;
        cliSignedIn = scan.signedIn;
        cliLogin = scan.login;
        cliModels = scan.models;
        const installed = CLI_KINDS.filter(({ id }) => scan.installed[id]);
        const ready = installed.filter(({ id }) => scan.signedIn[id] !== false);
        // Agents that are gone are dropped; none chosen yet: the first ready
        // one. The others stay off until the user turns them on.
        for (const id of cliEnabled) {
          if (!scan.installed[id]) cliEnabled.delete(id);
        }
        if (cliEnabled.size === 0 && ready[0]) cliEnabled.add(ready[0].id);
        if (cliChoice && !cliUsable(cliChoice)) {
          cliChoice =
            ready.find(({ id }) => cliEnabled.has(id))?.id ?? cliChoice;
          modelInput.value = "";
        }
        const signedOut = installed.filter(
          ({ id }) => scan.signedIn[id] === false
        );
        renderCliPicker();
        renderEffort();
        setMessage(
          ready.length
            ? `Connected. Ready: ${ready.map((k) => k.label).join(", ")}.${signedOut.length ? ` Not signed in: ${signedOut.map((k) => k.label).join(", ")}.` : ""}`
            : installed.length
              ? `Connected, but ${signedOut.map((k) => k.label).join(", ")} ${signedOut.length === 1 ? "is" : "are"} not signed in. Sign in in a terminal, then test again.`
              : "Connected, but none of Claude Code, Codex or Antigravity is on this computer's PATH.",
          ready.length ? "ok" : "error"
        );
        return;
      }
      let models: string[];
      try {
        models = await deps
          .providerFor(provider)
          .listModels({ baseUrl: urlInput.value.trim(), apiKey: currentKey() });
      } catch (error) {
        // No listing endpoint (404): the key cannot be checked this way.
        if (
          PROVIDERS[provider].suggestedModels &&
          error instanceof ProviderError &&
          error.code === "bad-request" &&
          /\b404\b/.test(error.message)
        ) {
          listedModels = [];
          renderModelSelect();
          setMessage(
            "This endpoint does not list models, so the key was not checked. Pick a suggested model or type one; the first question will tell if the key works.",
            ""
          );
          return;
        }
        throw error;
      }
      listedModels = models;
      if (!modelInput.value && models.length > 0) modelInput.value = models[0];
      otherModel = false;
      renderModelSelect();
      setMessage(
        models.length
          ? `Connected. ${models.length} ${models.length === 1 ? "model" : "models"} available.`
          : "Connected, but the endpoint lists no models.",
        "ok"
      );
    } catch (error) {
      setMessage(
        error instanceof ProviderError
          ? describeProviderError(error)
          : "Connection failed",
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
      {
        baseUrl: urlInput.value,
        model:
          provider === "cli" && cliChoice
            ? splitCliModel(modelInput.value).cli
              ? modelInput.value.trim()
              : joinCliModel(cliChoice, modelInput.value)
            : modelInput.value,
        effort: effortChoice,
        models: listedForApp(),
        contexts:
          provider === "ollama" && scannedModels.length
            ? Object.fromEntries(
                scannedModels
                  .filter((m) => m.configuredContext)
                  .map((m) => [m.name, m.configuredContext as number])
              )
            : undefined,
      },
      { newKey: keyInput.value, remember: remember.checked }
    );
    keyInput.value = "";
    urlInput.value = store.settingsFor(provider).baseUrl;
    if (provider === "cli") {
      modelInput.value = splitCliModel(store.settingsFor("cli").model).model;
    }
    renderKeyState();
    setMessage(
      isLocalModel(provider, urlInput.value)
        ? "Saved. Requests stay on this computer."
        : "Saved.",
      "ok"
    );
    deps.onSaved();
  });

  loadProvider();

  return {
    /** Show the stored settings again (the app switched model or effort). */
    reload() {
      const active = store.loadConfig().active;
      if (active && active === provider) {
        const { model, effort } = store.settingsFor(active);
        effortChoice = effort;
        if (provider === "cli") {
          const saved = splitCliModel(model);
          cliChoice = saved.cli;
          modelInput.value = saved.model;
        } else {
          modelInput.value = model;
        }
        otherModel = false;
        renderCliPicker();
        renderModelSelect();
        renderEffort();
      }
    },
  };
}
