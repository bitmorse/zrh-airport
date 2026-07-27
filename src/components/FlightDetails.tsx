import type { Aircraft } from "../data/adsb";
import type { FlightLookup } from "../data/flightLookup";
import type { FlightStatus } from "../domain/flightStatus";
import { fieldRelation, routeConflict } from "../domain/routeCheck";
import { useAirport } from "../hooks/useAirport";
import { useFlightRoute } from "../hooks/useFlightRoute";
import { useGpws } from "../hooks/useGpws";
import type { AircraftWithAssignment } from "../hooks/useLiveTraffic";
import { useNow } from "../hooks/useNow";
import { useSmoothClock } from "../hooks/useSmoothClock";
import { useSettings } from "../hooks/useSettings";
import { etaToDestination, humanDuration, localHhmm } from "../lib/flightEta";
import type { Units } from "../lib/format";
import { formatAltitude, formatSpeed } from "../lib/format";
import { elapsedSec, reckonAltFt } from "../lib/reckon";
import { CloseIcon } from "./icons";

/** Compact relative age of a data point, e.g. "4s" / "3m" / "1h". */
function formatAge(sec: number): string {
  if (sec < 1) return "now";
  if (sec < 60) return `${Math.round(sec)}s`;
  if (sec < 3600) return `${Math.round(sec / 60)}m`;
  return `${Math.round(sec / 3600)}h`;
}

/** Live altitude + speed, dead-reckoned at ~10 Hz, plus the single "data age" number
 *  (how old the shown position fix is, whatever source it came from). */
function MotionReadout({
  ac,
  lastUpdated,
  fixAt,
  fieldElevationFt,
  geoidFt,
  units,
}: {
  ac: Aircraft;
  lastUpdated: number | null;
  fixAt: number | null;
  fieldElevationFt: number;
  geoidFt: number;
  units: Units;
}) {
  const now = useSmoothClock();
  const elapsed = elapsedSec(lastUpdated, now);
  const ageSec = fixAt != null ? Math.max(0, (now - fixAt) / 1000) : null;
  const reckon = (base: number | null, extra = 0) =>
    base == null ? null : Math.max(0, reckonAltFt(base, ac.verticalRateFpm, elapsed) - extra);

  let altText: string;
  if (ac.onGround) {
    altText = formatAltitude(0, units);
  } else {
    const gnss = reckon(ac.altGeomFt, fieldElevationFt + geoidFt);
    const baro = reckon(ac.altFt, fieldElevationFt);
    const alt = gnss ?? baro;
    altText = alt != null ? formatAltitude(alt, units) : "—";
  }

  return (
    <p className="mt-1 font-mono text-[11px] text-on-surface-variant">
      {altText}
      {" · "}
      {ac.gs != null ? formatSpeed(ac.gs, units) : "—"}
      {ageSec != null && (
        <span className="text-muted"> · {ageSec < 2 ? "live" : `${formatAge(ageSec)} old`}</span>
      )}
    </p>
  );
}

/** Colour a phase/status pill. Handles our phase words and AeroAPI status strings. */
function pillClass(label: string): string {
  const l = label.toLowerCase();
  if (/cancel|divert/.test(l)) return "bg-status-alert text-on-primary";
  if (/approach|landing|just landed|arrived/.test(l)) return "bg-status-arrival text-on-primary";
  if (/climb|depart|takeoff/.test(l)) return "bg-status-departure text-on-primary";
  if (/runway|waiting|cleared|en route|airborne/.test(l)) return "bg-status-cleared text-on-primary";
  return "bg-surface-container text-on-surface-variant"; // scheduled / taxiing / ground / unknown
}

/** Local HH:MM from an ISO8601 UTC string, or null. */
function fmtTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? localHhmm(ms) : null;
}

/** Whole minutes of delay, or null when under a minute / unknown. */
function delayMin(sec: number | null | undefined): number | null {
  return sec != null && sec >= 60 ? Math.round(sec / 60) : null;
}

/**
 * The selected aircraft as a compact flight-status card: a status pill, the flight number
 * + type, a delay-aware arrival headline, live altitude/speed, an origin→destination strip
 * with times, and the airline + the identifiers that aren't already in the header
 * (callsign, registration). Data: live ADS-B, adsbdb (route), AeroAPI (gate/schedule).
 */
export function FlightDetails({
  item,
  status,
  lastUpdated,
  fixAt,
  estimatedNote,
  lookup,
  cockpitActive,
  cockpitAudio,
  onClear,
}: {
  item: AircraftWithAssignment | null;
  /** Meaningful phase phrase for the selected aircraft (e.g. "just landed"). */
  status: FlightStatus | null;
  lastUpdated: number | null;
  /** When the shown position fix was taken (any source) — for the single data-age number. */
  fixAt?: number | null;
  /** Short note when the shown position is a guess (searched flight, not a live fix). */
  estimatedNote?: string | null;
  /** On-request AeroAPI enrichment (gate / status / scheduled times) for a searched flight. */
  lookup?: FlightLookup | null;
  /** Cockpit sim is enabled — run the GPWS state machine + show the callout readout. */
  cockpitActive: boolean;
  /** GPWS audio may play (sim on, not muted, not recording). */
  cockpitAudio: boolean;
  onClear: () => void;
}) {
  const callsign = item?.ac.flight ?? null;
  const route = useFlightRoute(callsign);
  const [{ units }] = useSettings();
  const { iata, icao, fieldElevationFt, geoidFt } = useAirport().config;
  const { callout } = useGpws(item, { active: cockpitActive, audible: cockpitAudio });
  const now = useNow(1000);

  if (!item) {
    return (
      <div className="text-sm">
        <h2 className="font-semibold uppercase tracking-wide text-on-surface">Flight lookup</h2>
        <p className="mt-1 text-xs text-muted">
          Tap a plane on the map, or any movement in the boards, to see its type, route and
          live altitude — the map recentres on it and draws its track.
        </p>
      </div>
    );
  }

  const { ac, assignment } = item;
  const r = route.data;

  // For a searched flight, FlightAware (`lookup`, queried by the flight number the user
  // typed) is the authoritative plan; adsbdb (`r`) is keyed on the *broadcast* callsign,
  // which can resolve to a different leg, so it's only trusted when there's no lookup (a
  // plain tapped flight). This flips the source priority whenever a lookup is present.
  const searched = !!lookup;

  // Identifiers — each shown once. The header carries the flight number + type; the
  // callsign (ICAO) and registration go in the identity line below (callsign only when it
  // differs from the flight number). A synthetic "est-" hex means ac.flight is the query,
  // not a broadcast callsign, so we take the ICAO from the lookup/route instead.
  const flightNo =
    (searched ? lookup?.identIata : r?.flightIata) ??
    lookup?.identIata ??
    r?.flightIata ??
    ac.flight?.trim() ??
    ac.hex.toUpperCase();
  const acType = ac.type ?? lookup?.aircraftType ?? null;
  const airlineName = (searched ? lookup?.operator : r?.airlineName) ?? r?.airlineName ?? lookup?.operator ?? null;
  const registration = ac.registration ?? lookup?.registration ?? null;
  const isSynthetic = ac.hex.startsWith("est-");
  const callsignIcao =
    (!isSynthetic && ac.flight?.trim()) || lookup?.identIcao || r?.callsign || null;

  // A stale or estimated fix can carry a misleading "airborne" flag (a jet parked at 0 kt
  // still tagged not-on-ground), which is how a landed flight reads "Airborne". Trust the
  // motion instead — nothing airborne moves below ~30 kt — so the phase stays honest.
  const grounded = ac.onGround || (ac.gs != null && ac.gs < 30);
  const pillLabel = lookup?.status ?? status?.label ?? (grounded ? "On ground" : "Airborne");

  // Route endpoints + times. A searched flight's origin/destination come from FlightAware;
  // a tapped flight's from adsbdb. Times/gates are FlightAware-only regardless. The endpoints
  // are read into locals first (both sources), then ordered by `searched`.
  const fa = { o: lookup?.origin, d: lookup?.destination };
  const ad = { o: r?.origin, d: r?.destination };
  const code = (e: { iata?: string | null; icao?: string | null } | null | undefined) =>
    e?.iata ?? e?.icao ?? null;
  const oCode = searched ? code(fa.o) ?? code(ad.o) : code(ad.o) ?? code(fa.o);
  const dCode = searched ? code(fa.d) ?? code(ad.d) : code(ad.d) ?? code(fa.d);
  const depTime = fmtTime(lookup?.actualOut ?? lookup?.estimatedOut ?? lookup?.scheduledOut);

  // Two distinct arrival moments — FlightAware "…On" is wheels-on (touchdown); "…In" is
  // gate/block-in, taxi minutes later. The headline counts down to the *landing*; the route
  // strip's arrival time is the *gate* time (labelled as such), so both read unambiguously.
  const onIso = lookup?.actualOn ?? lookup?.estimatedOn ?? lookup?.scheduledOn;
  const inIso = lookup?.actualIn ?? lookup?.estimatedIn ?? lookup?.scheduledIn;
  // Live ADS-B ETA to the field — freshest touchdown estimate, so it wins over the schedule
  // (the data-priority the radar earns), and matches the board's arrival countdown. Skipped
  // for a searched flight: its only coordinates come from adsbdb's broadcast-callsign route,
  // which can be the wrong leg, so we lean on FlightAware's wheels-on estimate instead.
  const landEta = searched ? null : etaToDestination(ac, r?.destination, now);
  const onMs = onIso ? Date.parse(onIso) : NaN;
  const inMs = inIso ? Date.parse(inIso) : NaN;
  const depDelay = delayMin(lookup?.departureDelay);
  const arrDelay = delayMin(lookup?.arrivalDelay);

  // Route-strip arrival = gate/block-in time when known (that's the "arrives at gate" moment
  // people read a flight board for), else the live touchdown estimate. `arrIsGate` drives
  // the caption so a live estimate isn't mislabelled as a gate time.
  const arrIsGate = Number.isFinite(inMs);
  const arrTime = fmtTime(inIso) ?? (landEta ? localHhmm(landEta.arriveAtMs) : null);

  // Touchdown-focused headline, by data priority: landed/blocked facts → live ADS-B
  // countdown to the runway → FlightAware wheels-on estimate (off-radar) → gate time only as
  // a last resort → the phase word.
  let headline: string;
  if (lookup?.actualIn) {
    headline = dCode ? `Arrived ${dCode}` : "Arrived"; // blocked in at the gate
  } else if (lookup?.actualOn && ac.onGround) {
    headline = dCode ? `Landed ${dCode}` : "Landed"; // wheels down, taxiing to the gate
  } else if (!ac.onGround && landEta && dCode) {
    headline =
      landEta.etaSec <= 75 ? `Landing ${dCode}` : `Lands ${dCode} in ${humanDuration(landEta.etaSec)}`;
  } else if (!ac.onGround && Number.isFinite(onMs) && dCode) {
    const remS = (onMs - now) / 1000;
    headline = remS <= 60 ? `Landing ${dCode}` : `Lands ${dCode} in ${humanDuration(remS)}`;
  } else if (Number.isFinite(inMs) && dCode) {
    const remS = (inMs - now) / 1000;
    headline = remS <= 60 ? `Arriving ${dCode}` : `Arrives ${dCode} in ${humanDuration(remS)}`;
  } else {
    const phase = status?.label ?? (grounded ? "on the ground" : "airborne");
    headline = phase.charAt(0).toUpperCase() + phase.slice(1);
  }

  const conflict = routeConflict(r, iata, icao, fieldRelation(ac, assignment));

  return (
    <div className="text-sm">
      {/* Header: status pill · flight number + type · close. */}
      <div className="flex items-start justify-between gap-2">
        <span
          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${pillClass(pillLabel)}`}
        >
          {pillLabel}
        </span>
        <div className="flex items-start gap-1">
          <div className="text-right">
            <div className="font-mono text-base font-semibold text-on-surface">{flightNo}</div>
            {acType && <div className="text-[11px] text-muted">{acType}</div>}
          </div>
          <button
            onClick={onClear}
            aria-label="Clear selection"
            className="shrink-0 px-1 text-muted hover:bg-surface-container hover:text-on-surface"
          >
            <CloseIcon size={16} />
          </button>
        </div>
      </div>

      {/* Headline: the timing. */}
      <h2 className="mt-2 text-lg font-semibold leading-tight text-on-surface">{headline}</h2>
      {estimatedNote && <p className="mt-0.5 text-[11px] text-muted">{estimatedNote}</p>}
      <MotionReadout
        ac={ac}
        lastUpdated={lastUpdated}
        fixAt={fixAt ?? null}
        fieldElevationFt={fieldElevationFt}
        geoidFt={geoidFt ?? 0}
        units={units}
      />

      {/* Origin → destination with times (no DEPARTS/ARRIVES labels — the arrow says it).
          The arrival time is the gate/block-in moment (captioned), distinct from the landing
          countdown above; captions also surface the departure/arrival gate when known. */}
      {(oCode || dCode) && (
        <div className="mt-3 flex items-start justify-between gap-2 border-t border-border pt-2 font-mono text-sm">
          <span className="flex flex-col whitespace-nowrap">
            <span>
              <span className="font-semibold text-status-arrival">{oCode ?? "—"}</span>
              {depTime && <span className="ml-1.5 text-on-surface-variant">{depTime}</span>}
              {depDelay != null && <span className="ml-1 text-[11px] text-status-alert">+{depDelay}m</span>}
            </span>
            {lookup?.gateOrigin && (
              <span className="text-[10px] font-normal text-muted">gate {lookup.gateOrigin}</span>
            )}
          </span>
          <span aria-hidden className="mt-0.5 text-on-surface-variant">✈</span>
          <span className="flex flex-col items-end whitespace-nowrap text-right">
            <span>
              {arrTime && <span className="mr-1.5 text-status-cleared">{arrTime}</span>}
              {arrDelay != null && <span className="mr-1 text-[11px] text-status-alert">+{arrDelay}m</span>}
              <span className="font-semibold text-status-arrival">{dCode ?? "—"}</span>
            </span>
            {arrTime && (
              <span className="text-[10px] font-normal text-muted">
                {arrIsGate
                  ? lookup?.gateDestination
                    ? `gate ${lookup.gateDestination}`
                    : "at gate"
                  : "est. landing"}
              </span>
            )}
          </span>
        </div>
      )}

      {conflict && (
        <p className="mt-2 border-l-2 border-status-departure bg-surface-container-high px-2 py-1 text-[11px] leading-relaxed text-on-surface">
          {conflict === "departing-inbound-route"
            ? `Departing ${iata} on the callsign's inbound leg — reused for the turnaround, so this isn't the live destination.`
            : `Arriving ${iata} on the callsign's outbound leg — may be reused for the turnaround.`}
        </p>
      )}

      {callout && (
        <p
          className="mt-2 w-fit bg-status-alert px-1.5 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wide text-on-primary"
          title="GPWS callout just triggered (estimated height above field — the data layer, independent of the audio)"
        >
          GPWS: {callout}!
        </p>
      )}

      {/* Identity: airline + the ids not already in the header (callsign, registration). */}
      <p className="mt-3 border-t border-border pt-2 text-xs text-on-surface">
        {airlineName ?? "Airline unknown"}
        {callsignIcao && callsignIcao !== flightNo && (
          <span className="text-muted">
            {" · "}
            <span className="font-mono text-on-surface-variant">{callsignIcao}</span>
          </span>
        )}
        {registration && (
          <span className="text-muted">
            {" · reg "}
            <span className="font-mono font-semibold text-status-arrival">{registration}</span>
          </span>
        )}
      </p>
      <p className="mt-1 text-[10px] text-muted">via {lookup ? "FlightAware" : "adsbdb"}</p>
    </div>
  );
}
