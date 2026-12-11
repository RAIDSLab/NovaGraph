import type { ResultSummary } from "./result-summary";

/**
 * A result as AI assist keeps it: what it is, right away, and its card (the
 * summary sent to the model), only when something needs it. Building a card
 * sorts and scans the whole result, which on a large graph is a noticeable
 * pause; most results are never asked about, so most cards are never built.
 */
export type ResultSource = {
  kind: "algorithm" | "query";
  /** "Page Rank (Damping 0.85)", or the query text. */
  title: string;
  /** What produced it, without parameters: safe to show with sharing off. */
  name: string;
  /** From a generated algorithm. */
  unverified?: true;
  /** Builds the card from the result's data, held until released. */
  build: () => ResultSummary;
};

export type LazyCard = {
  /** The card, built now if needed; null once released without one. */
  get(): ResultSummary | null;
  /** The card only if it was already built. */
  peek(): ResultSummary | null;
  /** True while a card exists or can still be built. */
  available(): boolean;
  /**
   * Let go of the result's data. A card already built is kept, without its
   * reader (which holds the full lists). `buildFirst` builds the card first,
   * so the result can still be described after its data is gone.
   */
  release(buildFirst: boolean): void;
};

export function lazyCard(build: () => ResultSummary): LazyCard {
  let builder: (() => ResultSummary) | null = build;
  let card: ResultSummary | null = null;
  const get = () => {
    if (!card && builder) card = builder();
    return card;
  };
  return {
    get,
    peek: () => card,
    available: () => card !== null || builder !== null,
    release(buildFirst) {
      if (buildFirst) get();
      builder = null;
      if (card?.read) {
        const kept: ResultSummary = { ...card };
        delete kept.read;
        card = kept;
      }
    },
  };
}

/** A card that already exists (tests, or a summary built elsewhere). */
export const readyCard = (summary: ResultSummary): LazyCard =>
  lazyCard(() => summary);

/** A result whose data is gone and whose card was never built. */
export function unavailableCard(): LazyCard {
  const card = lazyCard(() => {
    throw new Error("unreachable");
  });
  card.release(false);
  return card;
}
