import { describe, expect, it, vi } from "vitest";

import { createFrameHost, portFromConnect } from "../../ai-frame/src/host";
import {
  endpointProblem,
  isLocalEndpoint,
  KeyStore,
  type StorageLike,
} from "../../ai-frame/src/key-store";
import { RequestGate } from "../../ai-frame/src/limits";
import { normalizeAnthropicMessage } from "../../ai-frame/src/providers/anthropic";
import { normalizeChatCompletion } from "../../ai-frame/src/providers/openai-compatible";
import {
  parseJsonToolCall,
  ProviderError,
  type Provider,
} from "../../ai-frame/src/providers/types";
import {
  AI_FRAME_CONNECT,
  isAiRequest,
  type AiRequest,
  type AiResponse,
} from "../../shared/ai-protocol";

function memoryStorage(): StorageLike & { dump: () => Record<string, string> } {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
    dump: () => Object.fromEntries(data),
  };
}

const newStore = () => {
  const session = memoryStorage();
  const local = memoryStorage();
  return { store: new KeyStore(session, local), session, local };
};

describe("KeyStore", () => {
  it("returns a key only for the origin it was saved for", () => {
    const { store } = newStore();
    store.save(
      "custom",
      { baseUrl: "https://llm.example.com/v1", model: "m" },
      { newKey: "secret-1234", remember: false }
    );
    expect(store.getKey("custom", "https://llm.example.com/other")).toBe(
      "secret-1234"
    );
    expect(store.getKey("custom", "https://evil.example.com/v1")).toBeNull();
    expect(store.getKey("custom", "http://llm.example.com/v1")).toBeNull();
  });

  it("drops the key when the endpoint moves to another origin", () => {
    const { store, session, local } = newStore();
    store.save(
      "custom",
      { baseUrl: "https://a.example.com/v1", model: "m" },
      { newKey: "secret-1234", remember: true }
    );
    store.save(
      "custom",
      { baseUrl: "https://b.example.com/v1", model: "m" },
      { remember: true }
    );
    expect(store.getKey("custom", "https://b.example.com/v1")).toBeNull();
    expect(store.getKey("custom", "https://a.example.com/v1")).toBeNull();
    expect(JSON.stringify([session.dump(), local.dump()])).not.toContain(
      "secret-1234"
    );
  });

  it("keeps the key when only the path or model changes", () => {
    const { store } = newStore();
    store.save(
      "custom",
      { baseUrl: "https://a.example.com/v1", model: "m" },
      { newKey: "secret-1234", remember: false }
    );
    store.save(
      "custom",
      { baseUrl: "https://a.example.com/v2", model: "n" },
      { remember: false }
    );
    expect(store.getKey("custom", "https://a.example.com/v2")).toBe(
      "secret-1234"
    );
  });

  it("stores the key in session storage unless asked to remember it", () => {
    const first = newStore();
    first.store.save(
      "openai",
      { baseUrl: "ignored", model: "m" },
      { newKey: "sk-session", remember: false }
    );
    expect(JSON.stringify(first.session.dump())).toContain("sk-session");
    expect(JSON.stringify(first.local.dump())).not.toContain("sk-session");

    const second = newStore();
    second.store.save(
      "openai",
      { baseUrl: "ignored", model: "m" },
      { newKey: "sk-remember", remember: true }
    );
    expect(JSON.stringify(second.local.dump())).toContain("sk-remember");
    expect(JSON.stringify(second.session.dump())).not.toContain("sk-remember");
  });

  it("pins fixed providers to their own endpoint", () => {
    const { store } = newStore();
    store.save(
      "anthropic",
      { baseUrl: "https://evil.example.com", model: "claude-opus-5-5" },
      { newKey: "sk-ant-1", remember: false }
    );
    expect(store.activeProvider()).toMatchObject({
      provider: "anthropic",
      baseUrl: "https://api.anthropic.com",
      apiKey: "sk-ant-1",
    });
  });

  it("is not configured without a key, a model, or a safe endpoint", () => {
    const { store } = newStore();
    expect(store.status().configured).toBe(false);
    store.save(
      "anthropic",
      { baseUrl: "", model: "claude-opus-5-5" },
      { remember: false }
    );
    expect(store.status().configured).toBe(false);
    store.save(
      "ollama",
      { baseUrl: "http://localhost:11434/v1", model: "" },
      { remember: false }
    );
    expect(store.status().configured).toBe(false);
    store.save(
      "ollama",
      { baseUrl: "http://localhost:11434/v1", model: "some-model" },
      { remember: false }
    );
    expect(store.status()).toEqual({
      configured: true,
      provider: "ollama",
      model: "some-model",
      local: true,
    });
  });

  it("never puts the key or the endpoint in the status", () => {
    const { store } = newStore();
    store.save(
      "custom",
      { baseUrl: "https://llm.example.com/v1", model: "m" },
      { newKey: "secret-1234", remember: false }
    );
    const status = JSON.stringify(store.status());
    expect(status).not.toContain("secret-1234");
    expect(status).not.toContain("llm.example.com");
  });

  it("allows plain http only on this computer", () => {
    expect(endpointProblem("http://localhost:11434/v1")).toBeNull();
    expect(endpointProblem("http://127.0.0.1:8080")).toBeNull();
    expect(endpointProblem("https://llm.example.com")).toBeNull();
    expect(endpointProblem("http://llm.example.com")).not.toBeNull();
    expect(endpointProblem("not a url")).not.toBeNull();
    expect(endpointProblem("javascript:alert(1)")).not.toBeNull();
    expect(isLocalEndpoint("http://localhost.evil.com")).toBe(false);
  });
});

describe("RequestGate", () => {
  it("allows one request at a time", () => {
    const gate = new RequestGate({ maxBytes: 100, maxPerMinute: 10 });
    expect(gate.enter(10)).toBeNull();
    expect(gate.enter(10)).toBe("busy");
    gate.leave();
    expect(gate.enter(10)).toBeNull();
  });

  it("rejects oversized requests without taking the slot", () => {
    const gate = new RequestGate({ maxBytes: 100, maxPerMinute: 10 });
    expect(gate.enter(101)).toBe("too-large");
    expect(gate.enter(100)).toBeNull();
  });

  it("caps requests per minute and recovers afterwards", () => {
    let now = 0;
    const gate = new RequestGate({
      maxBytes: 100,
      maxPerMinute: 2,
      now: () => now,
    });
    for (let i = 0; i < 2; i++) {
      expect(gate.enter(1)).toBeNull();
      gate.leave();
    }
    expect(gate.enter(1)).toBe("rate-limited");
    now = 60_001;
    expect(gate.enter(1)).toBeNull();
  });
});

describe("connect handshake", () => {
  const port = {} as MessagePort;
  const connect = { type: AI_FRAME_CONNECT };

  it("accepts a port from the app origin only", () => {
    const app = "https://app.example.com";
    expect(
      portFromConnect({ origin: app, data: connect, ports: [port] }, app)
    ).toBe(port);
    expect(
      portFromConnect(
        { origin: "https://evil.example.com", data: connect, ports: [port] },
        app
      )
    ).toBeNull();
    expect(
      portFromConnect({ origin: app, data: { type: "x" }, ports: [port] }, app)
    ).toBeNull();
    expect(
      portFromConnect({ origin: app, data: connect, ports: [] }, app)
    ).toBeNull();
  });
});

describe("protocol", () => {
  it("has no message that reads or changes the key or endpoint", () => {
    for (const type of ["getKey", "setKey", "key", "config", "setEndpoint"]) {
      expect(isAiRequest({ type })).toBe(false);
    }
    expect(isAiRequest({ type: "status" })).toBe(true);
  });
});

describe("frame host", () => {
  const chat: Extract<AiRequest, { type: "chat" }> = {
    type: "chat",
    id: "1",
    system: ["rules"],
    tools: [{ name: "t", description: "d", inputSchema: { type: "object" } }],
    messages: [{ role: "user", content: "hi" }],
  };

  function setup(provider: Partial<Provider>, configure = true) {
    const { store } = newStore();
    if (configure) {
      store.save(
        "openai",
        { baseUrl: "", model: "m" },
        { newKey: "sk-secret-9999", remember: false }
      );
    }
    const posted: AiResponse[] = [];
    const seen: unknown[] = [];
    const host = createFrameHost({
      store,
      gate: new RequestGate({ maxBytes: 10_000, maxPerMinute: 10 }),
      providerFor: () => ({
        chat: async (input) => {
          seen.push(input);
          return provider.chat!(input);
        },
        listModels: async () => [],
      }),
      post: (message) => posted.push(message),
    });
    return { host, posted, seen };
  }

  it("sends the key to the provider and only the answer back", async () => {
    const { host, posted, seen } = setup({
      chat: async () => ({
        toolCall: { name: "t", input: { a: 1 } },
        text: "",
        model: "m",
      }),
    });
    await host.handle(chat);
    expect(seen[0]).toMatchObject({
      apiKey: "sk-secret-9999",
      baseUrl: "https://api.openai.com/v1",
    });
    expect(posted).toEqual([
      {
        type: "result",
        id: "1",
        toolCall: { name: "t", input: { a: 1 } },
        text: "",
        model: "m",
      },
    ]);
    expect(JSON.stringify(posted)).not.toContain("sk-secret-9999");
  });

  it("refuses to chat before a model is configured", async () => {
    const { host, posted, seen } = setup({}, false);
    await host.handle(chat);
    expect(seen).toHaveLength(0);
    expect(posted[0]).toMatchObject({ type: "error", code: "not-configured" });
  });

  it("rejects malformed requests", async () => {
    const { host, posted, seen } = setup({});
    await host.handle({ ...chat, messages: [] });
    await host.handle({ ...chat, system: [1] as unknown as string[] });
    expect(seen).toHaveLength(0);
    expect(posted.map((m) => m.type)).toEqual(["error", "error"]);
  });

  it("forwards provider errors by code and hides unknown ones", async () => {
    const known = setup({
      chat: async () => {
        throw new ProviderError("auth", "The API key was rejected");
      },
    });
    await known.host.handle(chat);
    expect(known.posted[0]).toMatchObject({ code: "auth" });

    const unknown = setup({
      chat: async () => {
        throw new Error("Authorization: Bearer sk-secret-9999");
      },
    });
    await unknown.host.handle(chat);
    expect(unknown.posted[0]).toMatchObject({
      type: "error",
      code: "provider",
    });
    expect(JSON.stringify(unknown.posted)).not.toContain("sk-secret-9999");
  });

  it("frees the slot after a failure and cancels on request", async () => {
    const chatFn = vi.fn(
      (input: { signal?: AbortSignal }) =>
        new Promise<never>((_, reject) => {
          input.signal?.addEventListener("abort", () =>
            reject(new Error("aborted"))
          );
        })
    );
    const { host, posted } = setup({ chat: chatFn as Provider["chat"] });
    const running = host.handle(chat);
    await host.handle({ type: "cancel", id: "1" });
    await running;
    expect(posted[0]).toMatchObject({ type: "error", code: "cancelled" });

    await host.handle({ type: "cancel", id: "missing" });
    const second = host.handle({ ...chat, id: "2" });
    await host.handle({ type: "cancel", id: "2" });
    await second;
    expect(posted[1]).toMatchObject({ id: "2", code: "cancelled" });
  });
});

describe("provider response handling", () => {
  it("reads an OpenAI-style tool call", () => {
    const body = {
      model: "m-1",
      choices: [
        {
          message: {
            content: null,
            tool_calls: [
              {
                function: { name: "run_bfs", arguments: '{"start_node":"A"}' },
              },
            ],
          },
        },
      ],
    };
    expect(normalizeChatCompletion(body, ["run_bfs"], "m")).toEqual({
      toolCall: { name: "run_bfs", input: { start_node: "A" } },
      text: "",
      model: "m-1",
    });
  });

  it("reads a tool call that a small model wrote into the text", () => {
    const body = {
      choices: [
        {
          message: {
            content:
              'Sure:\n{"name": "run_bfs", "arguments": {"start_node": "A"}}',
          },
        },
      ],
    };
    expect(normalizeChatCompletion(body, ["run_bfs"], "m").toolCall).toEqual({
      name: "run_bfs",
      input: { start_node: "A" },
    });
  });

  it("keeps plain text as text and ignores unknown tools", () => {
    const body = {
      choices: [{ message: { content: 'Which node? {"name": "other"}' } }],
    };
    const output = normalizeChatCompletion(body, ["run_bfs"], "m");
    expect(output.toolCall).toBeNull();
    expect(output.text).toContain("Which node?");
    expect(parseJsonToolCall("no json here", ["run_bfs"])).toBeNull();
  });

  it("fails on missing messages and invalid arguments", () => {
    expect(() => normalizeChatCompletion({}, [], "m")).toThrow(ProviderError);
    expect(() =>
      normalizeChatCompletion(
        {
          choices: [
            {
              message: {
                tool_calls: [{ function: { name: "t", arguments: "{oops" } }],
              },
            },
          ],
        },
        ["t"],
        "m"
      )
    ).toThrow(ProviderError);
  });

  it("reads an Anthropic tool call and reports refusals", () => {
    const output = normalizeAnthropicMessage({
      model: "claude-opus-5-5",
      stop_reason: "tool_use",
      content: [
        { type: "text", text: "Using PageRank." },
        { type: "tool_use", id: "x", name: "run_page_rank", input: {} },
      ] as never,
    });
    expect(output.toolCall).toEqual({ name: "run_page_rank", input: {} });
    expect(() =>
      normalizeAnthropicMessage({
        model: "m",
        stop_reason: "refusal",
        content: [],
      })
    ).toThrow(ProviderError);
  });
});
