import type { AiProviderKind, AiStatus } from "../../shared/ai-protocol";

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type ProviderSettings = { baseUrl: string; model: string };

export type FrameConfig = {
  active: AiProviderKind | null;
  /** Keep keys in localStorage instead of sessionStorage. */
  remember: boolean;
  providers: Partial<Record<AiProviderKind, ProviderSettings>>;
};

export const PROVIDERS: Record<
  AiProviderKind,
  {
    label: string;
    baseUrl: string;
    defaultModel: string;
    needsKey: boolean;
    /** The endpoint is fixed, so the key can only ever go to this origin. */
    fixedUrl: boolean;
  }
> = {
  anthropic: {
    label: "Anthropic",
    baseUrl: "https://api.anthropic.com",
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
  ollama: {
    label: "Ollama (this computer)",
    baseUrl: "http://localhost:11434/v1",
    defaultModel: "",
    needsKey: false,
    fixedUrl: false,
  },
  custom: {
    label: "Other OpenAI-compatible endpoint",
    baseUrl: "",
    defaultModel: "",
    needsKey: false,
    fixedUrl: false,
  },
};

export const PROVIDER_KINDS = Object.keys(PROVIDERS) as AiProviderKind[];

const CONFIG_KEY = "ng-ai:config";
const keyEntry = (provider: AiProviderKind) => `ng-ai:key:${provider}`;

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

export function isLocalEndpoint(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl.trim()).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  } catch {
    return false;
  }
}

/**
 * A plain-http endpoint is only acceptable on this machine: anywhere else the
 * key would cross the network unencrypted.
 */
export function endpointProblem(baseUrl: string): string | null {
  const origin = originOf(baseUrl);
  if (!origin) return "Enter a full URL, for example https://example.com/v1";
  if (origin.startsWith("http:") && !isLocalEndpoint(baseUrl)) {
    return "Use https for endpoints that are not on this computer";
  }
  return null;
}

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
    private readonly local: StorageLike
  ) {}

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
    return {
      baseUrl: defaults.fixedUrl
        ? defaults.baseUrl
        : normalizeEndpoint(provider, saved?.baseUrl || defaults.baseUrl),
      model: saved?.model || defaults.defaultModel,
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
      ? defaults.baseUrl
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
    write(this.local, CONFIG_KEY, {
      active: provider,
      remember: options.remember,
      providers: {
        ...config.providers,
        [provider]: { baseUrl, model: settings.model.trim() },
      },
    } satisfies FrameConfig);
  }

  /** What a chat request needs, or null when the active provider is unusable. */
  activeProvider(): {
    provider: AiProviderKind;
    baseUrl: string;
    model: string;
    apiKey: string | null;
  } | null {
    const { active } = this.loadConfig();
    if (!active) return null;
    const { baseUrl, model } = this.settingsFor(active);
    if (!model || endpointProblem(baseUrl)) return null;
    const apiKey = this.getKey(active, baseUrl);
    if (PROVIDERS[active].needsKey && !apiKey) return null;
    return { provider: active, baseUrl, model, apiKey };
  }

  status(): AiStatus {
    const active = this.activeProvider();
    if (!active) {
      return { configured: false, provider: null, model: null, local: false };
    }
    return {
      configured: true,
      provider: active.provider,
      model: active.model,
      local: isLocalEndpoint(active.baseUrl),
    };
  }
}
