import type {
  AiModelChoice,
  AiProviderKind,
  AiStatus,
} from "../../shared/ai-protocol";

import { EFFORTS, type Effort } from "./providers/types";

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type ProviderSettings = {
  baseUrl: string;
  model: string;
  /** Undefined: the provider's default. */
  effort?: Effort;
  /**
   * The models listed by "Test connection" (or Ollama's scan), which the
   * app may switch between. Kept until the next listing.
   */
  models?: string[];
  /** Context window per listed model, where the listing reported one. */
  contexts?: Record<string, number>;
};

/** At most this many choices are offered to the app. */
const MAX_CHOICES = 200;

export type FrameConfig = {
  active: AiProviderKind | null;
  /** Keep keys in persistent storage instead of sessionStorage. */
  remember: boolean;
  providers: Partial<Record<AiProviderKind, ProviderSettings>>;
};

export type ProviderInfo = {
  label: string;
  /** The default endpoint (the first of `endpoints` when there are several). */
  baseUrl: string;
  defaultModel: string;
  needsKey: boolean;
  /**
   * The endpoint is fixed (or one of `endpoints`), so the key can only ever
   * go to a known origin.
   */
  fixedUrl: boolean;
  /** Fixed endpoints to choose from, such as a region or a plan. */
  endpoints?: readonly { label: string; url: string }[];
  /**
   * Offered in the model list until "Test connection" lists the real ones,
   * for servers whose model listing is missing or incomplete.
   */
  suggestedModels?: readonly string[];
  /** Runs on this computer, so it is not offered on phones and tablets. */
  desktopOnly?: boolean;
};

export const PROVIDERS: Record<AiProviderKind, ProviderInfo> = {
  anthropic: {
    label: "Anthropic",
    baseUrl: "https://api.anthropic.com",
    defaultModel: "",
    needsKey: true,
    fixedUrl: true,
  },
  gemini: {
    label: "Google Gemini",
    // Gemini's OpenAI-compatible API: same adapter as OpenAI.
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "",
    needsKey: true,
    fixedUrl: true,
  },
  openai: {
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "",
    needsKey: true,
    fixedUrl: true,
  },
  // The three below speak the OpenAI API and allow browser requests (CORS).
  deepseek: {
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com",
    defaultModel: "",
    needsKey: true,
    fixedUrl: true,
  },
  zai: {
    label: "Z.AI (GLM)",
    baseUrl: "https://api.z.ai/api/paas/v4",
    defaultModel: "",
    needsKey: true,
    fixedUrl: true,
    // open.bigmodel.cn does not answer browser preflights, so it is not offered.
    endpoints: [
      { label: "API", url: "https://api.z.ai/api/paas/v4" },
      { label: "Coding Plan", url: "https://api.z.ai/api/coding/paas/v4" },
    ],
    suggestedModels: ["glm-5.3", "glm-5.3-flash"],
  },
  minimax: {
    label: "MiniMax",
    baseUrl: "https://api.minimax.io/v1",
    defaultModel: "",
    needsKey: true,
    fixedUrl: true,
    endpoints: [
      { label: "Global", url: "https://api.minimax.io/v1" },
      { label: "China", url: "https://api.minimaxi.com/v1" },
    ],
    // MiniMax has no model listing endpoint.
    suggestedModels: ["MiniMax-M3", "MiniMax-M2.7"],
  },
  ollama: {
    label: "Ollama (this computer)",
    baseUrl: "http://localhost:11434/v1",
    defaultModel: "",
    needsKey: false,
    fixedUrl: false,
    desktopOnly: true,
  },
  custom: {
    label: "Other OpenAI-compatible endpoint",
    baseUrl: "",
    defaultModel: "",
    needsKey: false,
    fixedUrl: false,
  },
  // The "key" is the bridge token printed by `npm run ai-cli-bridge`.
  cli: {
    label: "Local CLI (Claude Code, Codex, Antigravity, Cursor)",
    baseUrl: "http://127.0.0.1:3010",
    defaultModel: "",
    needsKey: true,
    fixedUrl: false,
    desktopOnly: true,
  },
};

export const PROVIDER_KINDS = Object.keys(PROVIDERS) as AiProviderKind[];

/**
 * The endpoint a fixed-URL provider uses: `baseUrl` when it is one of the
 * provider's endpoints, else the default. Other providers take any URL.
 */
export function fixedEndpoint(
  provider: AiProviderKind,
  baseUrl: string | undefined
): string {
  const info = PROVIDERS[provider];
  const wanted = (baseUrl ?? "").trim().replace(/\/+$/, "");
  return info.endpoints?.some((e) => e.url === wanted) ? wanted : info.baseUrl;
}

/**
 * Effort levels each provider accepts, lowest first. Anthropic's
 * `output_config.effort`; `reasoning_effort` for OpenAI-compatible servers
 * ("none" turns thinking off); a CLI's own option (`--effort`,
 * `model_reasoning_effort`). Keys `cli:<cli>` are per CLI.
 */
export const EFFORT_LEVELS: Record<string, readonly Effort[]> = {
  anthropic: ["low", "medium", "high", "xhigh", "max"],
  openai: ["none", "low", "medium", "high", "xhigh"],
  gemini: ["none", "low", "medium", "high"],
  ollama: ["none", "low", "medium", "high"],
  custom: ["none", "low", "medium", "high"],
  "cli:claude": ["low", "medium", "high", "xhigh", "max"],
  "cli:codex": ["low", "medium", "high", "xhigh"],
  "cli:agy": ["low", "medium", "high", "xhigh", "max"],
  // DeepSeek's `reasoning_effort`; "none" turns thinking off.
  deepseek: ["none", "low", "high", "max"],
  // Z.AI's `thinking: { type }`: off or on, no levels.
  zai: ["none", "high"],
  // MiniMax models always think and take no setting; Cursor's effort is part
  // of the model name.
};

/** The levels for `provider` and, for a local CLI, the model naming it. */
export function effortLevels(
  provider: AiProviderKind,
  model = ""
): readonly Effort[] {
  if (provider === "cli") {
    return EFFORT_LEVELS[`cli:${model.split(":")[0]}`] ?? [];
  }
  return EFFORT_LEVELS[provider] ?? [];
}

const readEffort = (value: unknown): Effort | undefined =>
  typeof value === "string" && (EFFORTS as readonly string[]).includes(value)
    ? (value as Effort)
    : undefined;

const CONFIG_KEY = "ng-ai:config";
const LAST_USED_KEY = "ng-ai:last-used";
const keyEntry = (provider: AiProviderKind) => `ng-ai:key:${provider}`;

/** Settings and keys unused for this long are deleted. */
export const MAX_IDLE_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_IDLE_DAYS = Math.round(MAX_IDLE_MS / (24 * 60 * 60 * 1000));
/** Use within this long of the last recorded one is not written again. */
const TOUCH_INTERVAL_MS = 60 * 60 * 1000;

type StoredKey = { origin: string; key: string };

export function originOf(baseUrl: string): string | null {
  try {
    const url = new URL(baseUrl.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

/**
 * The URL the adapter should use. Trailing slashes are dropped. Ollama's
 * OpenAI-compatible API lives under `/v1`, and people naturally type just the
 * server address (`http://localhost:11434`), so for Ollama a bare address or
 * the native `/api` path is turned into `/v1`.
 */
export function normalizeEndpoint(
  provider: AiProviderKind,
  baseUrl: string
): string {
  const trimmed = baseUrl.trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return trimmed;
  }
  let path = url.pathname.replace(/\/+$/, "");
  if (provider === "ollama" && (path === "" || path === "/api")) path = "/v1";
  return `${url.origin}${path}`;
}

/** Server root for Ollama's native API (`/api/tags`, `/api/show`). */
export function ollamaRoot(baseUrl: string): string {
  try {
    const url = new URL(baseUrl.trim());
    const path = url.pathname.replace(/\/+$/, "").replace(/\/(v1|api)$/, "");
    return `${url.origin}${path}`;
  } catch {
    return baseUrl.trim().replace(/\/+$/, "");
  }
}

/**
 * This machine, as the frame's CSP can name it. IPv6 loopback (`[::1]`) is
 * not one: a CSP host source cannot be an IPv6 address, so the browser
 * would block the request.
 */
export function isLocalEndpoint(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl.trim()).hostname;
    return host === "localhost" || host === "127.0.0.1";
  } catch {
    return false;
  }
}

/**
 * A plain-http endpoint is only acceptable on this machine: anywhere else the
 * key would cross the network unencrypted.
 */
export function endpointProblem(
  baseUrl: string,
  provider?: AiProviderKind
): string | null {
  const origin = originOf(baseUrl);
  if (!origin) return "Enter a full URL, for example https://example.com/v1";
  if (new URL(origin).hostname.startsWith("[")) {
    return "IPv6 addresses are not supported. Use localhost or 127.0.0.1 for this computer, or a host name.";
  }
  if (provider === "cli" && !isLocalEndpoint(baseUrl)) {
    return "The CLI bridge runs on this computer: use http://127.0.0.1:<port>";
  }
  if (origin.startsWith("http:") && !isLocalEndpoint(baseUrl)) {
    return "Use https for endpoints that are not on this computer";
  }
  return null;
}

/**
 * The model itself runs on this computer. A local CLI does not count: the
 * bridge is local, but the CLI sends the prompt to its cloud model.
 */
export const isLocalModel = (provider: AiProviderKind, baseUrl: string) =>
  provider !== "cli" && isLocalEndpoint(baseUrl);

function readJson<T>(storage: StorageLike, key: string): T | null {
  try {
    const raw = storage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(storage: StorageLike, key: string, value: unknown) {
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // Quota or private-mode failures leave the previous value in place.
  }
}

function remove(storage: StorageLike, key: string) {
  try {
    storage.removeItem(key);
  } catch {
    // Nothing to remove.
  }
}

/**
 * Settings and keys for the AI frame. A key is stored together with the
 * origin it was entered for and is only ever returned for that origin, so
 * pointing a provider at a different endpoint can never send it an old key.
 */
export class KeyStore {
  constructor(
    private readonly session: StorageLike,
    private readonly local: StorageLike,
    private readonly now: () => number = Date.now
  ) {}

  /**
   * Delete everything when the settings have not been used for
   * `MAX_IDLE_MS`. Stored settings without a last-used time (saved before
   * this existed) start counting now. Returns whether anything was deleted.
   */
  expireIfIdle(): boolean {
    const raw = readJson<number>(this.local, LAST_USED_KEY);
    const lastUsed =
      typeof raw === "number" && Number.isFinite(raw) ? raw : null;
    if (lastUsed === null) {
      if (this.local.getItem(CONFIG_KEY) !== null) this.markUsed(true);
      return false;
    }
    if (this.now() - lastUsed < MAX_IDLE_MS) return false;
    this.forgetAll();
    return true;
  }

  /** Record a use, which restarts the idle clock. */
  markUsed(force = false) {
    const now = this.now();
    const last = readJson<number>(this.local, LAST_USED_KEY);
    if (!force && typeof last === "number" && now - last < TOUCH_INTERVAL_MS) {
      return;
    }
    write(this.local, LAST_USED_KEY, now);
  }

  /** Remove all settings and keys, in both scopes. */
  forgetAll() {
    for (const provider of PROVIDER_KINDS) this.clearKey(provider);
    remove(this.local, CONFIG_KEY);
    remove(this.local, LAST_USED_KEY);
  }

  loadConfig(): FrameConfig {
    const stored = readJson<Partial<FrameConfig>>(this.local, CONFIG_KEY);
    const active =
      stored?.active && PROVIDER_KINDS.includes(stored.active)
        ? stored.active
        : null;
    return {
      active,
      remember: stored?.remember === true,
      providers: stored?.providers ?? {},
    };
  }

  settingsFor(provider: AiProviderKind): ProviderSettings {
    const defaults = PROVIDERS[provider];
    const saved = this.loadConfig().providers[provider];
    const model = saved?.model || defaults.defaultModel;
    const effort = readEffort(saved?.effort);
    const models = Array.isArray(saved?.models)
      ? saved.models.filter((m): m is string => typeof m === "string")
      : undefined;
    return {
      baseUrl: defaults.fixedUrl
        ? fixedEndpoint(provider, saved?.baseUrl)
        : normalizeEndpoint(provider, saved?.baseUrl || defaults.baseUrl),
      model,
      // A level the provider (or the CLI) does not take falls back to default.
      effort:
        effort && effortLevels(provider, model).includes(effort)
          ? effort
          : undefined,
      models,
      contexts:
        saved?.contexts && typeof saved.contexts === "object"
          ? saved.contexts
          : undefined,
    };
  }

  /** The key for `provider`, or null unless it was saved for `baseUrl`'s origin. */
  getKey(provider: AiProviderKind, baseUrl: string): string | null {
    const origin = originOf(baseUrl);
    if (!origin) return null;
    const stored =
      readJson<StoredKey>(this.session, keyEntry(provider)) ??
      readJson<StoredKey>(this.local, keyEntry(provider));
    if (!stored || stored.origin !== origin || !stored.key) return null;
    return stored.key;
  }

  clearKey(provider: AiProviderKind) {
    remove(this.session, keyEntry(provider));
    remove(this.local, keyEntry(provider));
  }

  /**
   * Save a provider's settings and make it the active one. `newKey` replaces
   * the stored key; without it the existing key is kept only if the endpoint
   * origin is unchanged.
   */
  save(
    provider: AiProviderKind,
    settings: ProviderSettings,
    options: { newKey?: string; remember: boolean }
  ) {
    const defaults = PROVIDERS[provider];
    const baseUrl = defaults.fixedUrl
      ? fixedEndpoint(provider, settings.baseUrl)
      : normalizeEndpoint(provider, settings.baseUrl);
    const origin = originOf(baseUrl);
    if (!origin) throw new Error("Invalid endpoint URL");

    const key = options.newKey?.trim() || this.getKey(provider, baseUrl);
    this.clearKey(provider);
    if (key) {
      write(options.remember ? this.local : this.session, keyEntry(provider), {
        origin,
        key,
      } satisfies StoredKey);
    }

    const config = this.loadConfig();
    // A new listing replaces the old one; without one the old one is kept.
    const models = (
      settings.models ?? config.providers[provider]?.models
    )?.slice(0, MAX_CHOICES);
    const contexts = settings.models
      ? settings.contexts
      : config.providers[provider]?.contexts;
    write(this.local, CONFIG_KEY, {
      active: provider,
      remember: options.remember,
      providers: {
        ...config.providers,
        [provider]: {
          baseUrl,
          model: settings.model.trim(),
          ...(settings.effort ? { effort: settings.effort } : {}),
          ...(models ? { models } : {}),
          ...(contexts ? { contexts } : {}),
        },
      },
    } satisfies FrameConfig);
    this.markUsed(true);
  }

  /** The context window recorded for `model` when it was listed, or null. */
  contextFor(provider: AiProviderKind, model: string): number | null {
    const value = this.settingsFor(provider).contexts?.[model];
    return typeof value === "number" && value > 0 ? value : null;
  }

  /** The models the app may switch to, each with its effort levels. */
  choices(): AiModelChoice[] {
    const active = this.activeProvider();
    if (!active) return [];
    const { models = [] } = this.settingsFor(active.provider);
    const names = [...new Set([active.model, ...models])].slice(0, MAX_CHOICES);
    return names.map((model) => ({
      model,
      efforts: [...effortLevels(active.provider, model)],
    }));
  }

  /**
   * The app's "select" request: switch the active provider to one of its
   * listed models and one of that model's effort levels. Anything not on
   * those lists is refused; the endpoint and key are left alone.
   */
  select(model: string, effort: Effort | null): boolean {
    const config = this.loadConfig();
    const active = config.active;
    if (!active || !this.activeProvider()) return false;
    const choice = this.choices().find((c) => c.model === model);
    if (!choice) return false;
    if (effort !== null && !choice.efforts.includes(effort)) return false;
    const current = config.providers[active];
    if (!current) return false;
    const next: ProviderSettings = { ...current, model };
    if (effort) next.effort = effort;
    else delete next.effort;
    write(this.local, CONFIG_KEY, {
      ...config,
      providers: { ...config.providers, [active]: next },
    } satisfies FrameConfig);
    this.markUsed(true);
    return true;
  }

  /** What a chat request needs, or null when the active provider is unusable. */
  activeProvider(): {
    provider: AiProviderKind;
    baseUrl: string;
    model: string;
    apiKey: string | null;
    effort: Effort | undefined;
  } | null {
    const { active } = this.loadConfig();
    if (!active) return null;
    const { baseUrl, model, effort } = this.settingsFor(active);
    if (!model || endpointProblem(baseUrl, active)) return null;
    const apiKey = this.getKey(active, baseUrl);
    if (PROVIDERS[active].needsKey && !apiKey) return null;
    return { provider: active, baseUrl, model, apiKey, effort };
  }

  status(): AiStatus {
    const active = this.activeProvider();
    if (!active) {
      return {
        configured: false,
        provider: null,
        model: null,
        effort: null,
        choices: [],
        local: false,
      };
    }
    return {
      configured: true,
      provider: active.provider,
      model: active.model,
      effort: active.effort ?? null,
      choices: this.choices(),
      local: isLocalModel(active.provider, active.baseUrl),
    };
  }
}
