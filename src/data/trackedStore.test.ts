import { afterEach, describe, expect, it } from "vitest";
import type { Aircraft } from "./adsb";
import { loadTrackedSnapshot, saveTrackedSnapshot } from "./trackedStore";

afterEach(() => localStorage.clear());

const ac = { hex: "4b1620", flight: "AUA801C", lat: 47, lon: 15, onGround: false, altFt: 36000 } as Aircraft;

describe("trackedStore", () => {
  it("round-trips a snapshot for the same query (space/case-insensitive)", () => {
    const at = Date.now();
    saveTrackedSnapshot("OS 801", ac, "live", at);
    const snap = loadTrackedSnapshot("os801");
    expect(snap?.ac.hex).toBe("4b1620");
    expect(snap?.source).toBe("live");
    expect(snap?.at).toBe(at);
  });

  it("does not return a snapshot saved under a different query", () => {
    saveTrackedSnapshot("OS801", ac, "lookup", Date.now());
    expect(loadTrackedSnapshot("LX40")).toBeNull();
  });

  it("ignores a stale snapshot beyond the TTL", () => {
    saveTrackedSnapshot("OS801", ac, "live", Date.now() - 24 * 60 * 60 * 1000);
    expect(loadTrackedSnapshot("OS801")).toBeNull();
  });
});
