import { memo, useMemo } from "react";
import { airportGates } from "../data/gates";
import { useAirport } from "../hooks/useAirport";
import { projectToSvg } from "../lib/projection";

// Gates are drawn at their true size in the map's coordinate space — like every real map
// feature they shrink into a subtle apron stipple when zoomed out and separate into
// individual stand marks as you zoom in, rather than counter-scaling up into overlapping
// blobs. No text labels: a terminal packs dozens of stands into a few hundred metres, so
// even the closest zoom can't spread that many refs without a wall of overlapping text
// (a searched flight's actual gate is named in its card instead). Hidden below the field
// view so the regional zoom-out stays clean.
const DOTS_MIN_ZOOM = 2;
// ~21 m radius in world terms (0.07 px/m): visible as a stand mark up close, a faint
// speck at the field overview. Opaque so overlapping neighbours read as one apron shape
// instead of stacking into dark blotches.
const DOT_R = 1.5;

/**
 * Plots the airport's gates/stands (OSM `aeroway=gate`, baked to gates.json) as subtle
 * stand marks in the map's coordinate space, so they pan/zoom with the field and give a
 * searched-but-parked flight some context. Zoom-gated to avoid clutter when zoomed out,
 * non-interactive (pointer events pass through to the map), and drawn under the planes.
 */
function GateLayerImpl({ zoom }: { zoom: number }) {
  const { arp, icao } = useAirport().config;
  // Project once per airport; the group is placed in map space, so pan/zoom is free.
  const gates = useMemo(
    () => airportGates(icao).map((g) => ({ ref: g.ref, ...projectToSvg(arp, g) })),
    [arp, icao],
  );

  if (zoom < DOTS_MIN_ZOOM || gates.length === 0) return null;

  return (
    <g style={{ pointerEvents: "none" }} fill="var(--color-outline-variant)">
      {gates.map((g) => (
        <circle key={g.ref} cx={g.x} cy={g.y} r={DOT_R} />
      ))}
    </g>
  );
}

// Memoised: re-renders only when the zoom prop changes, never from the 1 s clock.
export const GateLayer = memo(GateLayerImpl);
