import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { Aircraft } from "../data/adsb";
import { ZRH } from "../data/airports";
import { buildAirport } from "../domain/airport";
import { AirportContext } from "../hooks/useAirport";
import type { AircraftWithAssignment } from "../hooks/useLiveTraffic";
import { Plane } from "./Plane";

afterEach(cleanup);

const AP = buildAirport(ZRH);

// ~500 km north of Zürich — well outside the ±25 km field world (would normally be culled).
const far: AircraftWithAssignment = {
  ac: { hex: "abc123", flight: "OS146", lat: 51.96, lon: 8.55, onGround: false, track: 180 } as Aircraft,
  assignment: null,
};

function renderPlane(props: Parameters<typeof Plane>[0]) {
  return render(
    <AirportContext.Provider value={AP}>
      <svg>
        <Plane {...props} />
      </svg>
    </AirportContext.Provider>,
  );
}

describe("Plane", () => {
  it("culls a distant, unselected aircraft", () => {
    const { container } = renderPlane({ item: far });
    expect(container.querySelector("path")).toBeNull();
  });

  it("still draws a distant aircraft once it's selected (search reveal)", () => {
    const { container } = renderPlane({ item: far, selected: true });
    expect(container.querySelector("path")).not.toBeNull(); // the glyph survives the cull
  });

  it("adds an accent ring for the searched flight", () => {
    const { container } = renderPlane({ item: far, selected: true, searched: true });
    expect(container.querySelector("circle[r='13']")).not.toBeNull();
  });

  it("dashes the target box when the position is estimated", () => {
    const { container } = renderPlane({ item: far, selected: true, searched: true, estimated: true });
    const rect = container.querySelector("rect");
    expect(rect?.getAttribute("stroke-dasharray")).toBe("3 3");
  });

  it("counter-scales the glyph when zoomed out so it stays legible", () => {
    // Zoomed out (below the default), the marker grows to hold a constant screen size.
    const { container } = renderPlane({ item: far, selected: true, zoom: 0.95 });
    const t = container.querySelector("g[transform]")?.getAttribute("transform") ?? "";
    const scale = Number(t.match(/scale\(([\d.]+)\)/)?.[1]);
    expect(scale).toBeGreaterThan(3);
  });

  it("does not scale the glyph at the default zoom (normal airport view unchanged)", () => {
    const near: AircraftWithAssignment = {
      ac: { hex: "d1", flight: "X", lat: 47.4647, lon: 8.5492, onGround: false, track: 0 } as Aircraft,
      assignment: null,
    };
    const { container } = renderPlane({ item: near, selected: true, zoom: 4 });
    const t = container.querySelector("g[transform]")?.getAttribute("transform") ?? "";
    expect(t).toContain("scale(1.00)");
  });
});
