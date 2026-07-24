import { memo } from "react";
import type { CurrentWind } from "../data/airportWeather";
import type { AircraftWithAssignment } from "../hooks/useLiveTraffic";
import { useSmoothClock } from "../hooks/useSmoothClock";
import { reckonPosition } from "../lib/reckon";
import { Plane } from "./Plane";

/**
 * Renders aircraft with dead reckoning: between polls each airborne aircraft is
 * advanced along its track at its groundspeed so the icons glide smoothly instead
 * of jumping. Positions snap back to truth on the next poll.
 */
function PlaneLayerImpl({
  aircraft,
  lastUpdated,
  zoom,
  selectedHex,
  searchedHex,
  searchEstimated,
  onSelect,
  wind,
}: {
  aircraft: AircraftWithAssignment[];
  lastUpdated: number | null;
  /** Current map zoom — passed to each glyph so it stays legible when zoomed out. */
  zoom?: number;
  selectedHex?: string | null;
  /** The flight the user searched for (gets the accent ring). */
  searchedHex?: string | null;
  /** True when the searched flight's position is a guess (last-seen / origin). */
  searchEstimated?: boolean;
  onSelect?: (hex: string) => void;
  /** Current airport wind for the optional crosswind arrows; null/undefined = off. */
  wind?: CurrentWind | null;
}) {
  const now = useSmoothClock();
  return (
    <g>
      {aircraft.map((item) => {
        const isSearched = item.ac.hex === searchedHex;
        return (
          <Plane
            key={item.ac.hex}
            item={item}
            pos={reckonPosition(item.ac, item.posAt ?? lastUpdated, now)}
            zoom={zoom}
            selected={item.ac.hex === selectedHex}
            searched={isSearched}
            estimated={isSearched && searchEstimated}
            onSelect={onSelect}
            wind={wind}
          />
        );
      })}
    </g>
  );
}

// Memoised so unrelated map re-renders (GPS/heading/selection/locate) don't rebuild
// every plane; the shared smooth-clock drives the dead-reckoning animation.
export const PlaneLayer = memo(PlaneLayerImpl);
