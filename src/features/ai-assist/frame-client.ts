import {
  AI_FRAME_CONNECT,
  AI_FRAME_READY,
  AI_PROTOCOL_VERSION,
  type AiCallMeta,
  isAiResponse,
  type AiChatMessage,
  type AiErrorCode,
  type AiReasoning,
  type AiRequest,
  type AiEffort,
  type AiStatus,
  type AiToolCall,
  type AiToolChoice,
  type AiToolDefinition,
} from "../../../shared/ai-protocol";

const CHAT_TIMEOUT_MS = 180_000;

export class AiAssistError extends Error {
  constructor(
    readonly code: AiErrorCode | "not-connected" | "timeout",
    message: string,
    /** Time the frame spent on the provider call before it failed. */
    readonly latencyMs?: number
  ) {
    super(message);
    this.name = "AiAssistError";
  }
}

type ChatResult = {
  toolCall: AiToolCall | null;
  text: string;
  reasoning: string | null;
  meta: AiCallMeta;
};

type Pending = {
  resolve: (value: ChatResult) => void;
  reject: (error: AiAssistError) => void;
  cleanup: () => void;
};

export type FrameProblem = "version-mismatch";

/** Only the frame itself, on its own origin, may open the channel. */
export function isReadyFromFrame(
  event: Pick<MessageEvent, "origin" | "source" | "data">,
  frameOrigin: string,
  frameWindow: unknown
): boolean {
  return (
    event.origin === frameOrigin &&
    event.source === frameWindow &&
    typeof event.data === "object" &&
    event.data !== null &&
    (event.data as { type?: unknown }).type === AI_FRAME_READY
  );
}

/**
 * The app's side of the channel to the AI frame. It can ask for the status
 * and send chat requests; it has no way to read the key or change where
 * requests go, because the protocol has no such message.
 */
export class AiFrameClient {
  private port: MessagePort | null = null;
  private pending = new Map<string, Pending>();
  private theme: "light" | "dark" | null = null;

  constructor(
    private readonly frameOrigin: string,
    private readonly onStatus: (
      status: AiStatus | null,
      saved?: boolean
    ) => void,
    private readonly onProblem: (problem: FrameProblem | null) => void = () =>
      undefined
  ) {}

  /** Start listening for `iframe` to announce itself. Returns a detach function. */
  attach(iframe: HTMLIFrameElement): () => void {
    const onMessage = (event: MessageEvent) => {
      if (!isReadyFromFrame(event, this.frameOrigin, iframe.contentWindow)) {
        return;
      }
      const version = (event.data as { version?: unknown }).version;
      if (version !== AI_PROTOCOL_VERSION) {
        // App and frame are deployed separately; one is out of date.
        this.disconnect();
        this.onProblem("version-mismatch");
        return;
      }
      this.onProblem(null);
      this.connect(iframe);
    };
    window.addEventListener("message", onMessage);
    // The frame may already be loaded (its ready message is sent once). A
    // connect sent to a frame that is still loading is dropped by the
    // browser, and the ready message then triggers a second attempt.
    this.connect(iframe);
    return () => {
      window.removeEventListener("message", onMessage);
      this.disconnect();
    };
  }

  private connect(iframe: HTMLIFrameElement) {
    this.port?.close();
    const channel = new MessageChannel();
    this.port = channel.port1;
    this.port.onmessage = (event) => this.receive(event.data);
    iframe.contentWindow?.postMessage(
      { type: AI_FRAME_CONNECT, version: AI_PROTOCOL_VERSION },
      this.frameOrigin,
      [channel.port2]
    );
    if (this.theme) this.send({ type: "theme", theme: this.theme });
    this.send({ type: "status" });
  }

  private disconnect() {
    this.port?.close();
    this.port = null;
    for (const [, pending] of this.pending) {
      pending.cleanup();
      pending.reject(
        new AiAssistError("not-connected", "AI assist was closed")
      );
    }
    this.pending.clear();
    this.onStatus(null);
  }

  private send(request: AiRequest) {
    this.port?.postMessage(request);
  }

  private receive(data: unknown) {
    if (!isAiResponse(data)) return;
    if (data.type === "status") {
      this.onStatus(data.status, data.saved === true);
      return;
    }
    const pending = this.pending.get(data.id);
    if (!pending) return;
    this.pending.delete(data.id);
    pending.cleanup();
    if (data.type === "result") {
      pending.resolve({
        toolCall: data.toolCall,
        text: data.text,
        reasoning: data.reasoning,
        meta: data.meta,
      });
    } else {
      pending.reject(
        new AiAssistError(data.code, data.message, data.latencyMs)
      );
    }
  }

  /**
   * Switch to one of the models the user listed in the frame's settings
   * (`status.choices`). The frame checks it and answers with a status.
   */
  select(model: string, effort: AiEffort | null) {
    this.send({ type: "select", model, effort });
  }

  setTheme(theme: "light" | "dark") {
    this.theme = theme;
    this.send({ type: "theme", theme });
  }

  chat(
    request: {
      system: string[];
      tools: AiToolDefinition[];
      messages: AiChatMessage[];
      toolChoice?: AiToolChoice;
      reasoning?: AiReasoning;
    },
    signal?: AbortSignal
  ): Promise<ChatResult> {
    if (!this.port) {
      return Promise.reject(
        new AiAssistError("not-connected", "AI assist is still loading")
      );
    }
    const id = crypto.randomUUID();
    return new Promise<ChatResult>((resolve, reject) => {
      const abort = () => {
        this.send({ type: "cancel", id });
        this.pending.delete(id);
        cleanup();
        reject(new AiAssistError("cancelled", "Request cancelled"));
      };
      const timer = window.setTimeout(() => {
        this.send({ type: "cancel", id });
        this.pending.delete(id);
        cleanup();
        reject(
          new AiAssistError("timeout", "The model took too long to answer")
        );
      }, CHAT_TIMEOUT_MS);
      const cleanup = () => {
        window.clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
      };
      if (signal?.aborted) return abort();
      signal?.addEventListener("abort", abort);
      this.pending.set(id, { resolve, reject, cleanup });
      this.send({ type: "chat", id, ...request });
    });
  }
}
