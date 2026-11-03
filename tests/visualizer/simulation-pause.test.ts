import { describe, expect, test } from "vitest";

import { simulationPauseAfterGraphChange } from "~/features/visualizer/renderer/simulation-pause";

describe("simulationPauseAfterGraphChange", () => {
  test("a small graph starts the simulation", () => {
    expect(
      simulationPauseAfterGraphChange({
        isLargeGraph: false,
        wasLargeGraph: false,
        userStartedLargeGraph: false,
      })
    ).toEqual({ paused: false, userStartedLargeGraph: false });
  });

  test("crossing into a large graph pauses", () => {
    expect(
      simulationPauseAfterGraphChange({
        isLargeGraph: true,
        wasLargeGraph: false,
        userStartedLargeGraph: true,
      })
    ).toEqual({ paused: true, userStartedLargeGraph: false });
  });

  test("staying large after Play does not change pause", () => {
    expect(
      simulationPauseAfterGraphChange({
        isLargeGraph: true,
        wasLargeGraph: true,
        userStartedLargeGraph: true,
      })
    ).toEqual({ paused: null, userStartedLargeGraph: true });
  });

  test("staying large without Play stays paused", () => {
    expect(
      simulationPauseAfterGraphChange({
        isLargeGraph: true,
        wasLargeGraph: true,
        userStartedLargeGraph: false,
      })
    ).toEqual({ paused: true, userStartedLargeGraph: false });
  });
});
