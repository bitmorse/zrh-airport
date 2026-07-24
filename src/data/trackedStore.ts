import type { Aircraft } from "./adsb";
import type { LatLon } from "../lib/geo";
import { normalizeQuery } from "./flightQuery";

/**
 * Local persistence for the *tracked* flight's last-known state. A searched / permalinked
 * flight is resolved from slow, staggered sources (ADS-B, then AeroAPI), so on a reload
 * the chain would briefly fall back to the origin guess ("on the ground") before the real
 * state arrives. We stash the last real position here and seed from it on load, so a
 * refresh shows the flight where we last saw it and the data sources update from there.
 */
const KEY = "zrh-tracked-v1";
const TTL_MS = 12 * 60 * 60 * 1000; // ignore a snapshot older than this

export type TrackedFixSource = "live" | "lookup";

export interface TrackedSnapshot {
  ac: Aircraft;
  /** Epoch ms of the fix. */
  at: number;
  source: TrackedFixSource;
  /** The flight's recent track (oldest → newest), so it's drawn straight after a reload. */
  trail: LatLon[];
}

export function saveTrackedSnapshot(
  query: string,
  ac: Aircraft,
  source: TrackedFixSource,
  at: number,
  trail: LatLon[],
): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ q: normalizeQuery(query), ac, source, at, trail }));
  } catch {
    /* storage unavailable / full — persistence is best-effort */
  }
}

/** The stored snapshot for `query`, if it matches and isn't stale. */
export function loadTrackedSnapshot(query: string): TrackedSnapshot | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as {
      q?: string;
      ac?: Aircraft;
      source?: string;
      at?: number;
      trail?: LatLon[];
    };
    if (!d?.ac || d.q !== normalizeQuery(query) || typeof d.at !== "number") return null;
    if (Date.now() - d.at > TTL_MS) return null;
    return {
      ac: d.ac,
      at: d.at,
      source: d.source === "lookup" ? "lookup" : "live",
      trail: Array.isArray(d.trail) ? d.trail : [],
    };
  } catch {
    return null;
  }
}
