import { memo, useMemo } from "react";
import { airportGates } from "../data/gates";
import { useAirport } from "../hooks/useAirport";
import { projectToSvg } from "../lib/projection";

// Gates are only useful up close (a cluster of stands is meaningless from far out), so
// they fade in with zoom: dots appear once the field fills the frame, labels a bit later.
const DOTS_MIN_ZOOM = 3.5;
const LABELS_MIN_ZOOM = 6;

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
  const showLabels = zoom >= LABELS_MIN_ZOOM;

  return (
    <g style={{ pointerEvents: "none" }}>
      {gates.map((g) => (
        <g key={g.ref} transform={`translate(${g.x.toFixed(1)} ${g.y.toFixed(1)})`}>
          <circle r={1.6} fill="var(--color-outline)" opacity={0.55} />
          {showLabels && (
            <text
              x={2.6}
              y={0.5}
              fontSize={4}
              dominantBaseline="middle"
              fill="var(--color-on-surface-variant)"
              opacity={0.7}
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

// Memoised: re-renders only when the zoom bucket changes, never from the 1 s clock.
export const GateLayer = memo(GateLayerImpl);
