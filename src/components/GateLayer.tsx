import { memo, useMemo } from "react";
import { airportGates } from "../data/gates";
import { useAirport } from "../hooks/useAirport";
import { projectToSvg } from "../lib/projection";
import { DEFAULT_ZOOM } from "../lib/viewport";

// Gates are only useful over the field itself: show the dots at the default airport view
// and closer, hiding them only when the map zooms *out* past 1x to the regional view
// (framing a far-off searched flight), where a cluster of stands is just noise. Labels
// fade in once zoomed in enough to read them without overlapping.
const DOTS_MIN_ZOOM = 1;
const LABELS_MIN_ZOOM = 4;
// Counter-scale the glyphs with zoom (like the plane markers) so a dot stays a roughly
// constant, subtle size on screen instead of vanishing when zoomed out.
const MAX_SCALE = 12;
function glyphScale(zoom: number): number {
  return Math.min(MAX_SCALE, Math.max(1, DEFAULT_ZOOM / zoom));
}

/**
 * Plots the airport's gates/stands (OSM `aeroway=gate`, baked to gates.json) as subtle
 * dots in the map's coordinate space, so they pan/zoom with the field and give a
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
  const s = glyphScale(zoom);
  const showLabels = zoom >= LABELS_MIN_ZOOM;

  return (
    <g style={{ pointerEvents: "none" }}>
      {gates.map((g) => (
        <g key={g.ref} transform={`translate(${g.x.toFixed(1)} ${g.y.toFixed(1)}) scale(${s.toFixed(2)})`}>
          <circle r={2} fill="var(--color-outline)" opacity={0.5} />
          {showLabels && (
            <text
              x={3.5}
              y={0.5}
              fontSize={5}
              dominantBaseline="middle"
              fill="var(--color-on-surface-variant)"
              opacity={0.75}
              style={{ userSelect: "none", fontFamily: "var(--font-sans)" }}
            >
              {g.ref}
            </text>
          )}
        </g>
      ))}
    </g>
  );
}

// Memoised: re-renders only when the zoom prop changes, never from the 1 s clock.
export const GateLayer = memo(GateLayerImpl);
