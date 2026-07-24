import gatesRaw from "./gates.json";

/**
 * Airport gate/stand coordinates, baked from OpenStreetMap (`aeroway=gate` nodes) by
 * scripts/fetch-gates.mjs. Keyed by ICAO → gate ref → [lat, lon]. Used to place a searched
 * flight at its actual stand when a flight API gives us the gate ("A84") but the aircraft
 * isn't broadcasting yet. Coverage varies; an unknown airport/gate resolves to null and
 * the caller falls back to the airport reference point. Data © OpenStreetMap (ODbL).
 */
type GateMap = Record<string, Record<string, [number, number]>>;
// JSON tuples widen to number[]; the shape is authored as [lat, lon] pairs.
const GATES = gatesRaw as unknown as GateMap;

const norm = (s: string): string => s.toUpperCase().replace(/\s+/g, "");

/**
 * Match a gate ref against one airport's gate map, returning [lat, lon] or null. Handles
 * OSM's compound refs (a node tagged for several stands: "A54/A56", "B14;B60",
 * "C15/C15A+C15B") by testing membership, after an exact / normalized-exact hit.
 */
export function matchGate(
  gates: Record<string, [number, number]> | undefined,
  ref: string,
): [number, number] | null {
  if (!gates) return null;
  if (gates[ref]) return gates[ref];
  const target = norm(ref);
  for (const [key, coord] of Object.entries(gates)) {
    if (norm(key) === target) return coord;
    if (norm(key).split(/[/;+]/).includes(target)) return coord;
  }
  return null;
}

export interface Gate {
  ref: string;
  lat: number;
  lon: number;
}

/** Every known gate/stand at an airport (for plotting), or [] when we have none. */
export function airportGates(icao: string | null | undefined): Gate[] {
  if (!icao) return [];
  const map = GATES[icao.toUpperCase()];
  if (!map) return [];
  return Object.entries(map).map(([ref, [lat, lon]]) => ({ ref, lat, lon }));
}

/** Coordinates of a gate at an airport, or null when we don't have it. */
export function gatePosition(
  icao: string | null | undefined,
  ref: string | null | undefined,
): { lat: number; lon: number } | null {
  if (!icao || !ref) return null;
  const hit = matchGate(GATES[icao.toUpperCase()], ref);
  return hit ? { lat: hit[0], lon: hit[1] } : null;
}
