import type { AiErrorCode } from "../../shared/ai-protocol";

export type GateOptions = {
  maxBytes: number;
  maxPerMinute: number;
  now?: () => number;
};

export const DEFAULT_LIMITS = { maxBytes: 256 * 1024, maxPerMinute: 20 };

/**
 * Bounds what the embedding page can spend with the user's key: one request
 * at a time, a size cap, and a per-minute cap. The app is a different origin
 * with far more third-party code, so the frame does not assume it behaves.
 */
export class RequestGate {
  private active = false;
  private starts: number[] = [];
  private readonly now: () => number;

  constructor(private readonly options: GateOptions) {
    this.now = options.now ?? Date.now;
  }

  /** Reserve the slot, or say why the request is rejected. */
  enter(sizeBytes: number): AiErrorCode | null {
    if (sizeBytes > this.options.maxBytes) return "too-large";
    if (this.active) return "busy";
    const now = this.now();
    this.starts = this.starts.filter((t) => now - t < 60_000);
    if (this.starts.length >= this.options.maxPerMinute) return "rate-limited";
    this.starts.push(now);
    this.active = true;
    return null;
  }

  leave() {
    this.active = false;
  }
}
