/**
 * Higher finite scores rank first. Non-finite values rank last.
 * Returns a negative number when `a` should appear before `b`.
 */
export function compareScoreDesc(a: number, b: number): number {
  const aOk = Number.isFinite(a);
  const bOk = Number.isFinite(b);
  if (aOk && bOk) return b - a;
  if (aOk) return -1;
  if (bOk) return 1;
  return 0;
}

/**
 * Indices of the top `k` scores, best first.
 * Uses a bounded heap so the caller does not clone and sort the full list.
 */
export function selectTopKIndices(
  count: number,
  k: number,
  scoreAt: (index: number) => number
): number[] {
  if (count <= 0 || k <= 0) return [];
  const limit = Math.min(k, count);

  if (limit === count) {
    const indices = new Array<number>(count);
    for (let i = 0; i < count; i++) indices[i] = i;
    indices.sort((a, b) => compareScoreDesc(scoreAt(a), scoreAt(b)));
    return indices;
  }

  const heap: number[] = [];
  const worse = (index: number) =>
    compareScoreDesc(scoreAt(index), scoreAt(heap[0])) > 0;

  const siftUp = (pos: number) => {
    while (pos > 0) {
      const parent = (pos - 1) >> 1;
      if (compareScoreDesc(scoreAt(heap[pos]), scoreAt(heap[parent])) <= 0) {
        break;
      }
      const tmp = heap[parent];
      heap[parent] = heap[pos];
      heap[pos] = tmp;
      pos = parent;
    }
  };

  const siftDown = (pos: number) => {
    const size = heap.length;
    for (;;) {
      const left = pos * 2 + 1;
      const right = left + 1;
      let worst = pos;
      if (
        left < size &&
        compareScoreDesc(scoreAt(heap[left]), scoreAt(heap[worst])) > 0
      ) {
        worst = left;
      }
      if (
        right < size &&
        compareScoreDesc(scoreAt(heap[right]), scoreAt(heap[worst])) > 0
      ) {
        worst = right;
      }
      if (worst === pos) break;
      const tmp = heap[pos];
      heap[pos] = heap[worst];
      heap[worst] = tmp;
      pos = worst;
    }
  };

  for (let i = 0; i < count; i++) {
    if (heap.length < limit) {
      heap.push(i);
      siftUp(heap.length - 1);
      continue;
    }
    if (worse(i)) continue;
    heap[0] = i;
    siftDown(0);
  }

  heap.sort((a, b) => compareScoreDesc(scoreAt(a), scoreAt(b)));
  return heap;
}

export function selectTopK<T>(
  items: readonly T[],
  k: number,
  scoreOf: (item: T) => number
): T[] {
  const indices = selectTopKIndices(items.length, k, (index) =>
    scoreOf(items[index])
  );
  const selected: T[] = new Array(indices.length);
  for (let i = 0; i < indices.length; i++) selected[i] = items[indices[i]];
  return selected;
}
