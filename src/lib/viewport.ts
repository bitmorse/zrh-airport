import { SVG_W, SVG_H } from "./projection";

/**
 * Zoom / pan maths for the SVG map. State is `{ zoom, cx, cy }` where zoom is the
 * scale factor (1 = full extent) and cx/cy are the normalized view centre in
 * [0,1]. Everything is derived into an SVG `viewBox`, so the render stays crisp.
 */

/**
 * Extra pan room beyond the ±field world, in world-fractions (the world is ~56 km wide,
 * so 1.0 = 56 km). Lets the map zoom/pan out to a *regional* view — enough to frame a
 * searched flight that's a few hundred km from the field, with the country basemap for
 * context. The tangent-plane projection (see lib/geo `toLocalMeters`) stays recognisable
 * out to ~this range; beyond it a target is clamped to the edge rather than misplaced.
 */
export const REGIONAL_PAN = 26; // ≈ ±1450 km around the field
const META_HALF = 0.5 + REGIONAL_PAN; // half-extent of the pannable meta-world, world-fractions

// Zoom 1 = the ±field world (~56 km across, long finals visible). Below 1 opens the
// regional view; MIN_ZOOM frames the whole regional basemap. `reset()` returns to 1.
export const MIN_ZOOM = 1 / (2 * META_HALF);
export const MAX_ZOOM = 64; // close stand/runway detail (zoom right in on individual gates)
/** Default zoom: frames the runways (~14 km view) like the original map. */
export const DEFAULT_ZOOM = 4;
/**
 * Ceiling for an automatic reveal (selecting/tracking a plane): frame the target
 * comfortably without pixel-peeping. Passing this to `fitPoints` (instead of the
 * current zoom) lets a reveal adapt in *both* directions — zoom in on a near-field
 * target, out on a distant one.
 */
export const REVEAL_MAX_ZOOM = 14;
/**
 * Reveal zoom for a *searched* flight — centres and zooms in on the aircraft itself
 * (~6 km view) wherever it is, near the home field or at another airport. Moderate rather
 * than max, so it frames the plane with a little context and a moving one doesn't leave
 * the frame the instant it's revealed.
 */
export const SEARCH_REVEAL_ZOOM = 9;

export interface ViewState {
  zoom: number;
  cx: number;
  cy: number;
}

export interface ViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function clampZoom(zoom: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
}

/**
 * Clamp the view centre so the visible box stays within the pannable meta-world (the
 * basemap: the ±field world plus REGIONAL_PAN either side). The centre may roam freely at
 * *any* zoom — so the map is a true tracker, able to centre and zoom right in on a flight
 * anywhere in range, not just near the home field — and only pins to 0.5 once zoomed out
 * far enough to see the whole region. `reset()` still returns home (zoom 1, centred).
 */
export function clampCenter(zoom: number, c: number): number {
  const half = 1 / (2 * zoom); // half the visible fraction of the (field) world
  const reach = META_HALF - half; // how far the centre may leave 0.5 before the box hits the meta-edge
  if (reach <= 0) return 0.5; // zoomed out far enough to see the whole region — centre it
  return Math.max(0.5 - reach, Math.min(0.5 + reach, c));
}

export function normalizeView(v: ViewState): ViewState {
  const zoom = clampZoom(v.zoom);
  return { zoom, cx: clampCenter(zoom, v.cx), cy: clampCenter(zoom, v.cy) };
}

export function computeViewBox(v: ViewState): ViewBox {
  const { zoom, cx, cy } = normalizeView(v);
  const w = SVG_W / zoom;
  const h = SVG_H / zoom;
  return { x: cx * SVG_W - w / 2, y: cy * SVG_H - h / 2, w, h };
}

export function viewBoxString(v: ViewState): string {
  const b = computeViewBox(v);
  return `${b.x.toFixed(1)} ${b.y.toFixed(1)} ${b.w.toFixed(1)} ${b.h.toFixed(1)}`;
}

/**
 * Zoom by `factor` about a focus point given as fractions (fx,fy) of the current
 * *viewport* (0,0 = top-left, 1,1 = bottom-right). Keeps that world point under
 * the cursor after zooming.
 */
export function zoomAtPoint(
  v: ViewState,
  factor: number,
  fx: number,
  fy: number,
): ViewState {
  const cur = normalizeView(v);
  const nextZoom = clampZoom(cur.zoom * factor);
  if (nextZoom === cur.zoom) return cur;

  const box = computeViewBox(cur);
  // World coordinate (as a fraction of the whole world) under the focus point.
  const worldFx = (box.x + fx * box.w) / SVG_W;
  const worldFy = (box.y + fy * box.h) / SVG_H;
  // New half-extents (as world fractions) at the new zoom.
  const halfW = 1 / (2 * nextZoom);
  const halfH = 1 / (2 * nextZoom);
  // Solve for centre so the focus point stays at the same viewport fraction.
  const cx = worldFx + (0.5 - fx) * (2 * halfW);
  const cy = worldFy + (0.5 - fy) * (2 * halfH);
  return normalizeView({ zoom: nextZoom, cx, cy });
}

/** Is an SVG point comfortably inside the current view (with an edge inset)? */
export function isPointVisible(
  v: ViewState,
  pt: { x: number; y: number },
  insetFrac = 0.08,
): boolean {
  const b = computeViewBox(v);
  const ix = b.w * insetFrac;
  const iy = b.h * insetFrac;
  return (
    pt.x >= b.x + ix && pt.x <= b.x + b.w - ix && pt.y >= b.y + iy && pt.y <= b.y + b.h - iy
  );
}

/**
 * A view that frames the given SVG points with margin, clamped at `maxZoom`. Pass
 * `REVEAL_MAX_ZOOM` to adapt in *or* out toward a comfortable framing, or the current
 * zoom to only ever zoom out / pan.
 */
export function fitPoints(
  points: { x: number; y: number }[],
  maxZoom = MAX_ZOOM,
  marginFrac = 0.1,
): ViewState {
  if (points.length === 0) return normalizeView({ zoom: DEFAULT_ZOOM, cx: 0.5, cy: 0.5 });
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  // A small breathing margin: proportional to the span, with a modest floor so a
  // single-point / near-coincident fit still frames tightly (no big white border).
  const mx = Math.max((maxX - minX) * marginFrac, SVG_W * 0.03);
  const my = Math.max((maxY - minY) * marginFrac, SVG_H * 0.03);
  const w = maxX - minX + 2 * mx;
  const h = maxY - minY + 2 * my;
  const fitZoom = Math.min(SVG_W / w, SVG_H / h);
  return normalizeView({
    zoom: clampZoom(Math.min(maxZoom, fitZoom)),
    cx: (minX + maxX) / 2 / SVG_W,
    cy: (minY + maxY) / 2 / SVG_H,
  });
}

/** Pan by a fraction of the current viewport (e.g. from a drag delta). */
export function panBy(v: ViewState, dxFrac: number, dyFrac: number): ViewState {
  const cur = normalizeView(v);
  const visW = 1 / cur.zoom;
  const visH = 1 / cur.zoom;
  return normalizeView({
    zoom: cur.zoom,
    cx: cur.cx + dxFrac * visW,
    cy: cur.cy + dyFrac * visH,
  });
}
