export function simulationPauseAfterGraphChange(input: {
  isLargeGraph: boolean;
  wasLargeGraph: boolean;
  userStartedLargeGraph: boolean;
}): { paused: boolean | null; userStartedLargeGraph: boolean } {
  if (!input.isLargeGraph) {
    return { paused: false, userStartedLargeGraph: false };
  }
  if (!input.wasLargeGraph) {
    return { paused: true, userStartedLargeGraph: false };
  }
  if (input.userStartedLargeGraph) {
    return { paused: null, userStartedLargeGraph: true };
  }
  return { paused: true, userStartedLargeGraph: false };
}
