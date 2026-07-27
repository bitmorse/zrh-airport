import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";
import type { Aircraft } from "../data/adsb";
import type { FlightRoute } from "../data/flightInfo";
import type { LatLon } from "../lib/geo";
import { classifyQuery, fetchTrackedAircraft, normalizeQuery } from "../data/flightQuery";
import {
  fetchFlightLookup,
  fetchFlightPosition,
  type FlightLookup,
  type FlightPosition,
} from "../data/flightLookup";
import { gatePosition } from "../data/gates";
import {
  loadTrackedSnapshot,
  saveTrackedSnapshot,
  type TrackedSnapshot,
} from "../data/trackedStore";
import { useFlightRoute } from "./useFlightRoute";

/** Where the shown position comes from: our live ADS-B, the paid AeroAPI lookup (an
 *  off-radar fix), this session's last ADS-B fix, the departure gate, or a guess at the
 *  route origin. */
export type PositionSource = "live" | "lookup" | "last-seen" | "gate" | "origin";

export interface TrackedFlight {
  /** The aircraft to show — a live fix, an AeroAPI fix, the last one we saw, or a guess.
   *  Null only while resolving with nothing to place yet. */
  aircraft: Aircraft | null;
  /** Broadcast (ICAO) callsign we matched, for the readout + shareable link. */
  callsign: string | null;
  route: FlightRoute | null;
  /** Rich on-request enrichment (gate / status / scheduled times), when available. */
  lookup: FlightLookup | null;
  /** The tracked flight's accumulated track (oldest → newest) — a global feed doesn't
   *  land in the airport trail store, so we build it here from the poll positions. */
  trail: LatLon[];
  /** How `aircraft`'s position was obtained (null while searching with nothing to show). */
  positionSource: PositionSource | null;
  /** When we last had a *live* ADS-B fix (for a "last seen 3 min ago" note); null if never. */
  lastLiveAt: number | null;
  /** Epoch ms of the shown position's fix, for dead-reckoning from the *right* time (not
   *  the airport feed clock). Null for a stationary guess (gate / origin). */
  posAt: number | null;
  lastUpdated: number | null;
  error: Error | null;
}

// One aircraft is cheap to poll a little faster than the whole airport feed.
const FOLLOW_POLL_MS = 6000;
// Cap the accumulated track (oldest points drop off).
const TRAIL_MAX = 250;

/** An aircraft built from an AeroAPI position fix (off our ADS-B radar). `id` is the
 *  stable synthetic identity (shared across every fallback source) so the marker doesn't
 *  churn its hex/callsign as the data source changes. */
function aircraftFromPosition(pos: FlightPosition | null, id: string): Aircraft | null {
  if (!pos || pos.lat == null || pos.lon == null) return null;
  const onGround = pos.updateType === "X" || (pos.altitude != null && pos.altitude <= 0);
  return synthetic(id, pos.lat, pos.lon, {
    onGround,
    // AeroAPI altitude is in hundreds of feet / flight level — ×100 for feet.
    altFt: pos.altitude != null ? pos.altitude * 100 : null,
    gs: pos.groundspeed,
    track: pos.heading,
    type: pos.aircraftType,
  });
}

/** A synthetic Aircraft with a non-hex id, so it never collides with a real ICAO hex. */
function synthetic(id: string, lat: number, lon: number, over: Partial<Aircraft>): Aircraft {
  return {
    hex: `est-${normalizeQuery(id)}`,
    flight: id,
    lat,
    lon,
    altFt: null,
    altGeomFt: null,
    onGround: false,
    gs: null,
    track: null,
    verticalRateFpm: null,
    seenPos: null,
    type: null,
    typeDesc: null,
    registration: null,
    ...over,
  };
}

/** The designator to look up on AeroAPI. Prefer **what the user searched** — a flight
 *  number or registration pins the exact leg on FlightAware (which resolves an IATA/ICAO
 *  flight number or a dashless tail). The ADS-B *broadcast* callsign is only a fallback (for
 *  a hex search): it can differ from the marketing flight number and map to a *different*
 *  leg in the schedule DB (e.g. LH1285 broadcasts DLH3RJ, which resolves to another flight),
 *  enriching the card with the wrong route. A raw hex isn't a valid ident. */
export function lookupIdent(query: string | null, callsign: string | null): string | null {
  if (query) {
    const kind = classifyQuery(query);
    if (kind === "flight" || kind === "reg") return normalizeQuery(query);
  }
  return callsign ?? null;
}

/**
 * Resolve a single flight globally and keep it fresh. Position, in priority order: our
 * **live** ADS-B fix; else this session's **last-seen** ADS-B fix; else a paid AeroAPI
 * **lookup** fix (for a flight off our radar — parked or out of range); else a best-guess
 * at the route **origin**. The AeroAPI calls are paid, so they fire *only* when our ADS-B
 * came up empty (never for a broadcasting flight, never on the 6 s poll) — one call each,
 * cached, no auto-retry — and only exist because the user explicitly searched.
 */
export function useTrackedFlight(query: string | null): TrackedFlight {
  // Free ADS-B lookup, polled while following.
  const q = useQuery({
    queryKey: ["track", query],
    queryFn: ({ signal }) => fetchTrackedAircraft(query!, signal),
    enabled: !!query,
    refetchInterval: FOLLOW_POLL_MS,
    refetchOnWindowFocus: true,
    staleTime: FOLLOW_POLL_MS / 2,
    retry: 1,
  });

  const live = q.data?.aircraft ?? null;
  const callsign = q.data?.callsign ?? null;

  // Last-known real position. Seeded synchronously from localStorage on a query change, so
  // a refresh / permalink shows the flight where we last saw it (in flight) instead of the
  // origin guess, then the live sources update it. Kept fresh in-session below.
  const lastKnown = useRef<{ q: string | null | undefined; snap: TrackedSnapshot | null }>({
    q: undefined,
    snap: null,
  });
  const trailRef = useRef<LatLon[]>([]);
  if (lastKnown.current.q !== query) {
    const snap = query ? loadTrackedSnapshot(query) : null;
    lastKnown.current = { q: query, snap };
    trailRef.current = snap?.trail ? [...snap.trail] : []; // seed the track from storage
  }

  // Paid AeroAPI enrichment — one-shot, no poll. Enabled only once the ADS-B lookup has
  // settled without a live fix (so a broadcasting flight never triggers a billed call).
  const ident = lookupIdent(query, callsign);
  const lookupQ = useQuery({
    queryKey: ["flightLookup", ident],
    queryFn: ({ signal }) => fetchFlightLookup(ident!, signal),
    enabled: !!ident && q.isFetched && !live,
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    refetchInterval: false,
    refetchOnWindowFocus: false,
    retry: 0,
  });
  const lookup = lookupQ.data ?? null;

  // Free route (airline + origin→dest, with coords) — keyed by the broadcast callsign, else
  // the callsign the AeroAPI lookup resolved (so a bare registration search still gets a
  // full route once the lookup lands), else the raw query.
  const route = useFlightRoute(callsign ?? lookup?.identIcao ?? query).data ?? null;

  // Paid position — to pin an off-radar flight we have no live ADS-B fix for. Refreshed on
  // a slow interval (just under the dead-reckoning window) so the marker glides from the
  // fix and periodically snaps to fresh truth, rather than dead-reckoning forever from one
  // stale fix. Still off-radar-only (never for a broadcasting flight).
  const faId = lookup?.faFlightId ?? null;
  const posQ = useQuery({
    queryKey: ["flightPosition", faId],
    queryFn: ({ signal }) => fetchFlightPosition(faId!, signal),
    enabled: !!faId && !live,
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
    retry: 0,
  });

  // One stable identity for every non-live source, so the marker keeps the same hex +
  // callsign (and the map doesn't re-reveal / flip labels) as the fallback shifts. Memoised
  // so the synthetic aircraft keeps a stable object identity between renders (no data
  // change → no downstream re-render), which keeps a long watch smooth.
  const id = ident ?? (query ? normalizeQuery(query) : "");
  const lookupAc = useMemo(() => aircraftFromPosition(posQ.data ?? null, id), [posQ.data, id]);

  // Fold any fresh real fix (live, else an AeroAPI position) into the last-known snapshot,
  // in memory now and persisted (below) so it survives a reload.
  const freshFix = live ?? lookupAc;
  if (freshFix) {
    lastKnown.current.snap = {
      ac: freshFix,
      at: (live ? q.dataUpdatedAt : posQ.dataUpdatedAt) || Date.now(),
      source: live ? "live" : "lookup",
      trail: trailRef.current,
    };
  }
  useEffect(() => {
    if (!query) return;
    const fix = live ?? lookupAc;
    if (!fix) return;
    const at = (live ? q.dataUpdatedAt : posQ.dataUpdatedAt) || Date.now();
    // Append this fix to the track (skip an unchanged position), then persist both.
    const t = trailRef.current;
    const last = t[t.length - 1];
    if (!last || last.lat !== fix.lat || last.lon !== fix.lon) {
      t.push({ lat: fix.lat, lon: fix.lon });
      if (t.length > TRAIL_MAX) t.shift();
    }
    saveTrackedSnapshot(query, fix, live ? "live" : "lookup", at, t);
    // Persist on each committed fetch; the fix objects themselves are read as current.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, q.dataUpdatedAt, posQ.dataUpdatedAt]);

  // Arrived at the gate: a live/AeroAPI position is now a stale ghost (it landed minutes
  // ago and taxied in), so once FlightAware reports block-in, park the marker at the actual
  // destination stand when we can place it. Freshest truth beats a stale fix — the data
  // priority. Memoised for a stable identity through the watch.
  const destIcao = lookup?.destination?.icao ?? route?.destination?.icao;
  const arrivedGuess = useMemo<Aircraft | null>(() => {
    if (!lookup?.actualIn) return null;
    const g = gatePosition(destIcao, lookup?.gateDestination);
    return g ? synthetic(id, g.lat, g.lon, { onGround: true }) : null;
  }, [lookup?.actualIn, destIcao, lookup?.gateDestination, id]);

  // Parked-before-pushback guess (departure gate from OSM, else the airport reference
  // point) — memoised for a stable identity so an idle "not departed yet" flight doesn't
  // re-render downstream on the 1 Hz clock.
  const originIcao = lookup?.origin?.icao ?? route?.origin?.icao;
  const guess = useMemo<{ ac: Aircraft; source: PositionSource } | null>(() => {
    const gate = gatePosition(originIcao, lookup?.gateOrigin);
    if (gate) return { ac: synthetic(id, gate.lat, gate.lon, { onGround: true }), source: "gate" };
    const o = route?.origin;
    if (o && o.lat != null && o.lon != null)
      return { ac: synthetic(id, o.lat, o.lon, { onGround: true }), source: "origin" };
    return null;
  }, [originIcao, lookup?.gateOrigin, route?.origin, id]);

  // Display priority: live ADS-B → fresh AeroAPI fix → last-known (session or restored) →
  // departure gate → route-origin guess. `posAt` is the fix's own timestamp, so the map
  // dead-reckons from when the position was actually taken (a gate/origin guess is static
  // → null, no reckoning).
  let aircraft: Aircraft | null = null;
  let positionSource: PositionSource | null = null;
  let posAt: number | null = null;
  if (live) {
    aircraft = live;
    positionSource = "live";
    posAt = q.dataUpdatedAt || null;
  } else if (arrivedGuess) {
    // Arrived — parked at the destination stand, overriding any stale live/AeroAPI fix.
    aircraft = arrivedGuess;
    positionSource = "gate";
  } else if (lookupAc) {
    aircraft = lookupAc;
    positionSource = "lookup";
    const ts = posQ.data?.timestamp ? Date.parse(posQ.data.timestamp) : NaN;
    posAt = (Number.isFinite(ts) ? ts : posQ.dataUpdatedAt) || null;
  } else if (lastKnown.current.snap) {
    aircraft = lastKnown.current.snap.ac;
    positionSource = "last-seen";
    posAt = lastKnown.current.snap.at || null;
  } else if (guess) {
    aircraft = guess.ac;
    positionSource = guess.source;
  }

  return {
    aircraft,
    callsign,
    route,
    lookup,
    trail: trailRef.current,
    positionSource,
    lastLiveAt: lastKnown.current.snap?.at ?? null,
    posAt,
    lastUpdated: q.dataUpdatedAt || null,
    error: (q.error as Error) ?? null,
  };
}
