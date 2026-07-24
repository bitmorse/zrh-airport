import type { FlightState } from "./flightState";

/**
 * Identify the searched/tracked flight within the local radar feed, so the same physical
 * aircraft resolved two ways — the global search (IATA `OS801` → FlightAware) and the
 * local ADS-B feed (broadcast callsign `AUA801C`, real hex) — is treated as ONE flight.
 *
 * We can't dedupe on hex: when the global ADS-B lookup misses (it queries `AUA801` but the
 * plane broadcasts `AUA801C`) the tracker falls back to a synthetic hex that never equals
 * the local real hex. So match on a stable identity instead — registration (the airframe)
 * or the ICAO callsign, prefix-tolerant to absorb the broadcast suffix.
 */

const normCs = (s: string | null | undefined): string => (s ?? "").toUpperCase().replace(/\s/g, "");
const normReg = (s: string | null | undefined): string =>
  (s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

export interface TrackedIdentity {
  /** ICAO callsign we expect it to broadcast, e.g. "AUA801" (may lack the live suffix). */
  callsign: string | null;
  registration: string | null;
}

/** Two callsigns refer to the same flight if one is a prefix of the other (AUA801 vs
 *  AUA801C) — guarded by a minimum length so short strings can't false-match. */
function callsignMatch(a: string, b: string): boolean {
  if (a.length < 4 || b.length < 4) return false;
  return a === b || a.startsWith(b) || b.startsWith(a);
}

/**
 * The local flight's hex that is the same aircraft as `ident`, or null when the tracked
 * flight isn't on our local radar. Registration (airframe) wins; ICAO callsign is the
 * fallback.
 */
export function matchLocalHex(ident: TrackedIdentity, flights: FlightState[]): string | null {
  const reg = normReg(ident.registration);
  if (reg) {
    for (const f of flights) if (normReg(f.ac.registration) === reg) return f.hex;
  }
  const cs = normCs(ident.callsign);
  if (cs) {
    for (const f of flights) if (callsignMatch(cs, normCs(f.ac.flight))) return f.hex;
  }
  return null;
}
