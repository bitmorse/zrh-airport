import { describe, expect, it } from "vitest";
import { SVG_H, SVG_W } from "./projection";
import {
  MAX_ZOOM,
  MIN_ZOOM,
  clampCenter,
  clampZoom,
  computeViewBox,
  fitPoints,
  isPointVisible,
  panBy,
  REVEAL_MAX_ZOOM,
  SEARCH_REVEAL_ZOOM,
  zoomAtPoint,
} from "./viewport";

describe("clampZoom", () => {
  it("clamps to [MIN_ZOOM, MAX_ZOOM]", () => {
    expect(clampZoom(0.00001)).toBe(MIN_ZOOM);
    expect(clampZoom(999)).toBe(MAX_ZOOM);
    expect(clampZoom(3)).toBe(3);
    expect(MIN_ZOOM).toBeLessThan(1); // regional zoom-out is enabled
  });
});

describe("clampCenter", () => {
  it("lets the centre roam at any zoom so a flight anywhere in range can be centred", () => {
    // Zoomed in (a tracker, not locked to the home field): a plane well outside the field
    // world can still be centred.
    expect(clampCenter(8, 5)).toBeCloseTo(5);
    expect(clampCenter(1, 3)).toBeCloseTo(3);
  });
  it("keeps the box within the pannable meta-world (can't pan past the basemap)", () => {
    // A centre far beyond the region is clamped to the meta-world edge.
    expect(clampCenter(8, 1000)).toBeLessThan(30);
  });
  it("pins to 0.5 once zoomed out far enough to see the whole region", () => {
    expect(clampCenter(MIN_ZOOM, 8)).toBeCloseTo(0.5);
  });
});

describe("computeViewBox", () => {
  it("fills the world at zoom 1", () => {
    const b = computeViewBox({ zoom: 1, cx: 0.5, cy: 0.5 });
    expect(b.x).toBeCloseTo(0);
    expect(b.w).toBeCloseTo(SVG_W);
  });
  it("halves dimensions at zoom 2", () => {
    const b = computeViewBox({ zoom: 2, cx: 0.5, cy: 0.5 });
    expect(b.w).toBeCloseTo(SVG_W / 2);
  });
});

describe("zoomAtPoint", () => {
  it("keeps the focus point stationary while zooming in", () => {
    const start = { zoom: 1, cx: 0.5, cy: 0.5 };
    // Focus on the top-left corner of the viewport.
    const zoomed = zoomAtPoint(start, 2, 0, 0);
    const box = computeViewBox(zoomed);
    // The world point that was at the top-left should still be at the top-left.
    expect(box.x).toBeCloseTo(0, 1);
    expect(box.y).toBeCloseTo(0, 1);
    expect(zoomed.zoom).toBe(2);
  });
  it("does not move when already at max zoom", () => {
    const start = { zoom: MAX_ZOOM, cx: 0.5, cy: 0.5 };
    expect(zoomAtPoint(start, 2, 0.3, 0.7)).toEqual(start);
  });
});

describe("panBy", () => {
  it("shifts the centre and re-clamps to the pannable meta-world", () => {
    const panned = panBy({ zoom: 2, cx: 0.5, cy: 0.5 }, 0.25, 0);
    expect(panned.cx).toBeGreaterThan(0.5);
    // Panning now roams past the field world into the basemap (a tracker), bounded only by
    // the meta-world edge — not pinned at the old field edge of 0.75.
    const far = panBy({ zoom: 2, cx: 0.5, cy: 0.5 }, 5, 0);
    expect(far.cx).toBeGreaterThan(1);
    expect(far.cx).toBeLessThan(30);
  });
});

describe("isPointVisible", () => {
  const view = { zoom: 4, cx: 0.5, cy: 0.5 }; // centred, quarter-width box
  it("is true for the centre, false for a point outside the box", () => {
    expect(isPointVisible(view, { x: SVG_W / 2, y: SVG_H / 2 })).toBe(true);
    expect(isPointVisible(view, { x: 0, y: 0 })).toBe(false); // world corner, off-screen
  });
});

describe("fitPoints", () => {
  it("frames two points centred between them", () => {
    const v = fitPoints([
      { x: SVG_W * 0.4, y: SVG_H / 2 },
      { x: SVG_W * 0.6, y: SVG_H / 2 },
    ]);
    expect(v.cx).toBeCloseTo(0.5, 2);
    expect(isPointVisible(v, { x: SVG_W * 0.4, y: SVG_H / 2 })).toBe(true);
    expect(isPointVisible(v, { x: SVG_W * 0.6, y: SVG_H / 2 })).toBe(true);
  });

  it("never zooms in past the given max (only zooms out to reveal)", () => {
    // Two nearby points would fit at high zoom, but maxZoom caps it.
    const v = fitPoints([{ x: SVG_W / 2, y: SVG_H / 2 }, { x: SVG_W / 2 + 5, y: SVG_H / 2 }], 3);
    expect(v.zoom).toBeLessThanOrEqual(3);
  });

  it("zooms out to fit a far-apart pair (the whole field world, plus margin)", () => {
    const v = fitPoints([{ x: 0, y: 0 }, { x: SVG_W, y: SVG_H }], MAX_ZOOM);
    expect(v.zoom).toBeCloseTo(1 / 1.2, 5); // 10% margin each side → slightly out from zoom 1
  });

  it("zooms out below 1 to fit a regional pair far outside the field world", () => {
    // Two points ~700 km apart project well beyond SVG_W; fitting both opens below zoom 1.
    const v = fitPoints([{ x: SVG_W / 2, y: SVG_H / 2 }, { x: SVG_W * 12, y: SVG_H / 2 }], MAX_ZOOM);
    expect(v.zoom).toBeLessThan(1);
    expect(v.zoom).toBeGreaterThanOrEqual(MIN_ZOOM);
  });

  it("zooms in on a single far target and centres on it (a tracker, not field-locked)", () => {
    // A plane at another airport projects well east of the field world. The search reveal
    // zooms in on it (SEARCH_REVEAL_ZOOM) and centres there — the clamp no longer pins back.
    const v = fitPoints([{ x: SVG_W * 11, y: SVG_H / 2 }], SEARCH_REVEAL_ZOOM);
    expect(v.zoom).toBeCloseTo(SEARCH_REVEAL_ZOOM, 5);
    const b = computeViewBox(v);
    expect((b.x + b.w / 2) / SVG_W).toBeGreaterThan(10); // centred on the far target
  });

  it("adapts IN toward REVEAL_MAX_ZOOM for a near-field target (the reveal fix)", () => {
    // Plane close to the field centre: a reveal should zoom IN to a tight frame,
    // not stay at the wide default. Bounded by REVEAL_MAX_ZOOM.
    const v = fitPoints(
      [{ x: SVG_W / 2, y: SVG_H / 2 }, { x: SVG_W * 0.55, y: SVG_H / 2 }],
      REVEAL_MAX_ZOOM,
    );
    // Tight margins → the airport fills the frame (was ~5 with the old 20% margin).
    expect(v.zoom).toBeGreaterThan(8);
    expect(v.zoom).toBeLessThanOrEqual(REVEAL_MAX_ZOOM);
  });
});
