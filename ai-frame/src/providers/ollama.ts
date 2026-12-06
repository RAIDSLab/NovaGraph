import { ollamaRoot } from "../key-store";

import { ProviderError } from "./types";

/** A model installed in the user's Ollama, as reported by its native API. */
export type OllamaModel = {
  name: string;
  sizeBytes: number | null;
  family: string | null;
  parameterSize: string | null;
  quantization: string | null;
  /** True / false when Ollama reports capabilities; null for older versions. */
  tools: boolean | null;
  /** `num_ctx` set in the model's Modelfile: the context it actually runs with. */
  configuredContext: number | null;
  /** The longest context the model's architecture supports. */
  maxContext: number | null;
};

async function call(
  root: string,
  path: string,
  init: { method: "GET" } | { method: "POST"; body: unknown },
  signal?: AbortSignal
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${root}${path}`, {
      method: init.method,
      headers:
        init.method === "POST"
          ? { "Content-Type": "application/json" }
          : undefined,
      body: init.method === "POST" ? JSON.stringify(init.body) : undefined,
      signal,
      redirect: "error",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new ProviderError("cancelled", "Request cancelled");
    }
    throw new ProviderError(
      "network",
      "Could not reach Ollama. Check that it is running and that OLLAMA_ORIGINS includes this page."
    );
  }
  if (!response.ok) {
    throw new ProviderError(
      response.status === 404 ? "bad-request" : "provider",
      response.status === 404
        ? "This does not look like an Ollama server."
        : `Ollama answered ${response.status}.`,
      response.status === 404 ? `No ${path} at ${root}.` : null
    );
  }
  return response.json();
}

const num = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;
const str = (value: unknown) =>
  typeof value === "string" && value ? value : null;

/** `num_ctx 131072` inside the Modelfile parameters text. */
export function readConfiguredContext(parameters: unknown): number | null {
  if (typeof parameters !== "string") return null;
  const match = /^\s*num_ctx\s+(\d+)\s*$/m.exec(parameters);
  return match ? Number(match[1]) : null;
}

/** `<architecture>.context_length` in `model_info`. */
export function readMaxContext(modelInfo: unknown): number | null {
  if (typeof modelInfo !== "object" || modelInfo === null) return null;
  for (const [key, value] of Object.entries(modelInfo)) {
    if (key.endsWith(".context_length")) return num(value);
  }
  return null;
}

export function readShow(
  show: unknown
): Pick<OllamaModel, "tools" | "configuredContext" | "maxContext"> {
  const record = (show ?? {}) as Record<string, unknown>;
  const capabilities = Array.isArray(record.capabilities)
    ? record.capabilities
    : null;
  return {
    tools: capabilities ? capabilities.includes("tools") : null,
    configuredContext: readConfiguredContext(record.parameters),
    maxContext: readMaxContext(record.model_info),
  };
}

/**
 * List installed models with what matters for AI assist: whether the model
 * can call tools and how much context it runs with. Uses Ollama's native API
 * (`/api/tags`, `/api/show`), which is next to the OpenAI-compatible `/v1`.
 */
export async function scanOllamaModels(
  baseUrl: string,
  signal?: AbortSignal
): Promise<OllamaModel[]> {
  const root = ollamaRoot(baseUrl);
  const tags = (await call(root, "/api/tags", { method: "GET" }, signal)) as {
    models?: {
      name?: unknown;
      model?: unknown;
      size?: unknown;
      details?: Record<string, unknown>;
    }[];
  } | null;

  const listed = (tags?.models ?? [])
    .map((entry) => ({
      name: str(entry.name) ?? str(entry.model),
      sizeBytes: num(entry.size),
      family: str(entry.details?.family),
      parameterSize: str(entry.details?.parameter_size),
      quantization: str(entry.details?.quantization_level),
    }))
    .filter((entry): entry is typeof entry & { name: string } => !!entry.name)
    .sort((a, b) => a.name.localeCompare(b.name));

  // Details are best-effort: a model that fails to describe itself is still
  // listed, with its capabilities unknown.
  const details = await Promise.all(
    listed.map((entry) =>
      call(
        root,
        "/api/show",
        { method: "POST", body: { model: entry.name } },
        signal
      )
        .then(readShow)
        .catch((error) => {
          if (error instanceof ProviderError && error.code === "cancelled") {
            throw error;
          }
          return { tools: null, configuredContext: null, maxContext: null };
        })
    )
  );
  return listed.map((entry, index) => ({ ...entry, ...details[index] }));
}
