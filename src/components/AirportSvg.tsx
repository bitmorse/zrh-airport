import { memo, useEffect, useRef } from "react";
import type { CurrentWind } from "../data/airportWeather";
import type { FlightState } from "../domain/flightState";
import { useAirport } from "../hooks/useAirport";
import type { AircraftWithAssignment } from "../hooks/useLiveTraffic";
import { useViewport } from "../hooks/useViewport";
import type { LatLon } from "../lib/geo";
import { projectToSvg, SVG_W, SVG_H } from "../lib/projection";
import { MIN_ZOOM, SEARCH_REVEAL_ZOOM } from "../lib/viewport";
import { PlaneLayer } from "./PlaneLayer";
import { WindChip } from "./WindChip";
import { PoiLayer } from "./PoiLayer";
import { RunwayHeat } from "./RunwayHeat";
import { TrailLayer } from "./TrailLayer";
import { UserLayer } from "./UserLayer";
import { WorldBasemap } from "./WorldBasemap";
import { MyLocationIcon, RefreshIcon, ZoomInIcon, ZoomOutIcon } from "./icons";

function AirportSvgImpl({
  aircraft,
  byHex,
  counts,
  lastUpdated,
  selectedHex,
  searchedHex,
  searchEstimated,
  trail,
  trailBase,
  userPosition,
  heading,
  fenceRadiusM,
  recording,
  locateNonce,
  revealNonce,
  onLocate,
  onInteract,
  onSelect,
  wind,
}: {
  aircraft: AircraftWithAssignment[];
  /** Canonical joined state — used to resolve the selected aircraft (one index lookup). */
  byHex?: ReadonlyMap<string, FlightState>;
  counts: Record<string, number>;
  lastUpdated: number | null;
  selectedHex?: string | null;
  /** The flight the user searched for — highlighted with an accent ring. */
  searchedHex?: string | null;
  /** True when the searched flight's position is a guess (last-seen / origin). */
  searchEstimated?: boolean;
  trail?: LatLon[];
  /** Dead-reckoning base for the trail's leading end (a tracked flight's fix time). */
  trailBase?: number;
  userPosition?: LatLon | null;
  heading?: number | null;
  fenceRadiusM?: number;
  recording?: boolean;
  locateNonce?: number;
  /** Bumped to re-centre the selected/tracked flight on demand (board "locate" tap). */
  revealNonce?: number;
  onLocate?: () => void;
  /** Fired when the user directly manipulates the map (pan/zoom), to mark activity. */
  onInteract?: () => void;
  onSelect?: (hex: string) => void;
  /** Current airport wind for the optional overlay (chip + crosswind arrows). */
  wind?: CurrentWind | null;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const airport = useAirport();
  const { viewBox, zoom, zoomIn, zoomOut, reset, focusOn, centerOn, isTargetVisible, isDragging, bind } =
    useViewport(svgRef, onInteract);

  // Recenter on the user each time the locate button is tapped — once a fix exists.
  // The nonce (bumped per tap) also handles the case where GPS wasn't ready at tap.
  const centeredNonce = useRef<number | null>(null);
  useEffect(() => {
    if (locateNonce == null || locateNonce === centeredNonce.current || !userPosition) return;
    centeredNonce.current = locateNonce;
    centerOn(projectToSvg(airport.config.arp, userPosition));
  }, [locateNonce, userPosition, airport, centerOn]);

  const projectTarget = (hex: string) => {
    const sel = byHex?.get(hex);
    return sel ? projectToSvg(airport.config.arp, { lat: sel.ac.lat, lon: sel.ac.lon }) : null;
  };

  // When a flight is selected, reveal it once. A searched flight is centred and zoomed in
  // on *itself* wherever it is (the map is a tracker, not bound to the home field); a
  // tapped local plane is framed with the field, snapping back once if it drifts off.
  const focusedHex = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedHex) {
      focusedHex.current = null;
      return;
    }
    const target = projectTarget(selectedHex);
    if (!target) return; // not in this poll yet — retry on the next
    const searched = selectedHex === searchedHex;
    if (focusedHex.current !== selectedHex) {
      focusedHex.current = selectedHex; // new selection → reveal
      if (searched) centerOn(target, SEARCH_REVEAL_ZOOM);
      else focusOn(target, { x: SVG_W / 2, y: SVG_H / 2 });
    } else if (!searched && !isTargetVisible(target)) {
      focusOn(target, { x: SVG_W / 2, y: SVG_H / 2 }); // local plane drifted off — snap back
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedHex, searchedHex, byHex, airport, focusOn, centerOn, isTargetVisible]);

  // "Locate" from the board's pinned row: re-centre the tracked flight on demand, even if
  // it's already selected (e.g. after the user panned away or watched other traffic).
  const locatedNonce = useRef<number | null>(null);
  useEffect(() => {
    if (revealNonce == null || revealNonce === locatedNonce.current || !selectedHex) return;
    locatedNonce.current = revealNonce;
    const target = projectTarget(selectedHex);
    if (target) centerOn(target, SEARCH_REVEAL_ZOOM);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealNonce, selectedHex, byHex, airport, centerOn]);

  return (
    <div className="relative h-full w-full">
      <svg
        ref={svgRef}
        viewBox={viewBox}
        preserveAspectRatio="xMidYMid slice"
        className="h-full w-full select-none"
        style={{ touchAction: "none", cursor: isDragging ? "grabbing" : "grab" }}
        role="img"
        aria-label={`Schematic map of ${airport.config.name} runways with live traffic`}
        {...bind}
      >
      {/* Radar scope — the cleanest white surface (light radar per design). */}
      <rect
        x={0}
        y={0}
        width={SVG_W}
        height={SVG_H}
        fill="var(--color-surface-container-lowest)"
      />

      {/* Country outlines under everything — a speck at the default zoom, but context
          once the map zooms out to frame a searched flight far from the field. */}
      <WorldBasemap arp={airport.config.arp} />

      {/* Range rings around the airport reference point (centre of the frame). */}
      {[0.33, 0.66, 1].map((r) => (
        <circle
          key={r}
          cx={SVG_W / 2}
          cy={SVG_H / 2}
          r={(SVG_H / 2) * r}
          fill="none"
          stroke="var(--color-outline-variant)"
          strokeWidth={1}
          strokeDasharray="4 6"
        />
      ))}

      {/* North arrow. */}
      <g transform={`translate(${SVG_W - 34} 34)`}>
        <line
          x1={0}
          y1={16}
          x2={0}
          y2={-14}
          stroke="var(--color-on-surface-variant)"
          strokeWidth={1.5}
        />
        <path d="M0,-18 L4,-10 L-4,-10 Z" fill="var(--color-on-surface-variant)" />
        <text
          x={0}
          y={30}
          textAnchor="middle"
          fontSize={11}
          fill="var(--color-on-surface-variant)"
        >
          N
        </text>
      </g>

      {airport.stripPairs.map((pair) => (
        <RunwayHeat key={pair[0].strip} ends={pair} counts={counts} />
      ))}

      <PoiLayer />

      {trail && (
        <TrailLayer
          points={trail}
          ac={selectedHex ? byHex?.get(selectedHex)?.ac : undefined}
          lastUpdated={trailBase ?? lastUpdated}
        />
      )}

      <PlaneLayer
        aircraft={aircraft}
        lastUpdated={lastUpdated}
        zoom={zoom}
        selectedHex={selectedHex}
        searchedHex={searchedHex}
        searchEstimated={searchEstimated}
        onSelect={onSelect}
        wind={wind}
      />

      {userPosition && (
        <UserLayer
          userPos={userPosition}
          heading={heading ?? null}
          radiusM={fenceRadiusM ?? 0}
          recording={!!recording}
        />
      )}
      </svg>

      {wind && <WindChip wind={wind} />}

      <div className="absolute left-2 top-2 flex flex-col gap-1">
        <ZoomButton label="Zoom in" onClick={zoomIn} disabled={zoom >= 8}>
          <ZoomInIcon size={18} />
        </ZoomButton>
        <ZoomButton label="Zoom out" onClick={zoomOut} disabled={zoom <= MIN_ZOOM * 1.001}>
          <ZoomOutIcon size={18} />
        </ZoomButton>
        <ZoomButton label="Reset view" onClick={reset} disabled={zoom === 1}>
          <RefreshIcon size={18} />
        </ZoomButton>
        {onLocate && (
          <ZoomButton
            label="Show my location"
            onClick={onLocate}
            active={!!userPosition}
          >
            <MyLocationIcon size={18} />
          </ZoomButton>
        )}
      </div>
    </div>
  );
}

function ZoomButton({
  label,
  onClick,
  disabled,
  active,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={`flex h-8 w-8 items-center justify-center border leading-none disabled:opacity-30 ${
        active
          ? "border-primary bg-primary text-on-primary hover:bg-primary-container"
          : "border-border bg-surface-container-lowest text-on-surface-variant hover:bg-surface-container"
      }`}
    >
      {children}
    </button>
  );
}

// Memoised: the 1 s clock in App re-renders the status text every second, but the
// map only needs to update when traffic data (a new poll) actually changes.
export const AirportSvg = memo(AirportSvgImpl);
