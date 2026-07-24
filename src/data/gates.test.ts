import { describe, expect, it } from "vitest";
import { matchGate } from "./gates";

const gates: Record<string, [number, number]> = {
  A84: [47.46, 8.55],
  E45: [47.4615, 8.5546],
  "A54/A56": [50.03, 8.53], // OSM compound ref (one node, several stands)
  "B14;B60": [50.04, 8.54],
};

describe("matchGate", () => {
  it("matches an exact ref", () => {
    expect(matchGate(gates, "A84")).toEqual([47.46, 8.55]);
  });

  it("matches case/space-insensitively", () => {
    expect(matchGate(gates, " e45 ")).toEqual([47.4615, 8.5546]);
  });

  it("matches a member of a compound ref", () => {
    expect(matchGate(gates, "A56")).toEqual([50.03, 8.53]); // from "A54/A56"
    expect(matchGate(gates, "B60")).toEqual([50.04, 8.54]); // from "B14;B60"
  });

  it("returns null for an unknown gate or missing airport", () => {
    expect(matchGate(gates, "Z9")).toBeNull();
    expect(matchGate(undefined, "A84")).toBeNull();
  });
});
