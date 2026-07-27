import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Aircraft } from "../data/adsb";
import { ZRH } from "../data/airports";
import { buildAirport } from "../domain/airport";
import { AirportContext } from "../hooks/useAirport";
import type { AircraftWithAssignment } from "../hooks/useLiveTraffic";
import { FlightDetails } from "./FlightDetails";

// GPWS drives audio; stub it. Route lookup is mocked (mutable) to avoid the network.
vi.mock("../hooks/useGpws", () => ({ useGpws: () => ({ callout: null }) }));
const h = vi.hoisted(() => ({ route: null as unknown }));
vi.mock("../hooks/useFlightRoute", () => ({
  useFlightRoute: () => ({ data: h.route, isLoading: false, isError: false }),
}));

const AP = buildAirport(ZRH);

const madToZrh = {
  callsign: "AEA81TY",
  flightIata: "UX81TY",
  airlineName: "Air Europa",
  airlineIata: "UX",
  origin: { iata: "MAD", icao: "LEMD", name: null, municipality: "Madrid", countryIso: "ES" },
  destination: { iata: "ZRH", icao: "LSZH", name: null, municipality: "Zürich", countryIso: "CH" },
};

function item(verticalRateFpm: number): AircraftWithAssignment {
  const ac: Aircraft = {
    hex: "abc123",
    flight: "AEA81TY",
    lat: 47.5,
    lon: 8.7,
    altFt: 3900,
    altGeomFt: 4200,
    onGround: false,
    gs: 233,
    track: 70,
    verticalRateFpm,
    seenPos: 1,
    type: "B738",
    typeDesc: "Boeing 737-800",
    registration: "EC-LXV",
  };
  return { ac, assignment: null };
}

function renderCard(it: AircraftWithAssignment) {
  return render(
    <AirportContext.Provider value={AP}>
      <FlightDetails
        item={it}
        status={{ label: null }}
        lastUpdated={1_000_000}
        cockpitActive={false}
        cockpitAudio={false}
        onClear={() => {}}
      />
    </AirportContext.Provider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  h.route = madToZrh;
});
afterEach(cleanup);

describe("FlightDetails route sanity-check", () => {
  it("warns when the aircraft is departing ZRH but the route ends at ZRH (stale inbound callsign)", () => {
    renderCard(item(1500)); // climbing out
    expect(screen.getByText("MAD")).toBeInTheDocument();
    expect(screen.getByText(/inbound leg/i)).toBeInTheDocument();
    expect(screen.getByText(/Departing ZRH/i)).toBeInTheDocument();
  });

  it("shows the route without a warning for a normal arrival into ZRH", () => {
    renderCard(item(-800)); // descending toward the field
    expect(screen.getByText("MAD")).toBeInTheDocument();
    expect(screen.queryByText(/inbound leg/i)).toBeNull();
  });

  it("renders the AeroAPI schedule (status, gate, times) for a searched flight", () => {
    h.route = null; // off radar: no adsbdb route, only the AeroAPI lookup
    render(
      <AirportContext.Provider value={AP}>
        <FlightDetails
          item={item(0)}
          status={{ label: null }}
          lastUpdated={1_000_000}
          lookup={{
            faFlightId: "AUA146-1",
            identIata: "OS146",
            aircraftType: "A320",
            operator: "Austrian",
            status: "Scheduled",
            progressPercent: 0,
            cancelled: false,
            diverted: false,
            positionOnly: false,
            origin: { icao: "LSZH", iata: "ZRH", name: "Zurich", city: "Zurich" },
            destination: { icao: "LOWW", iata: "VIE", name: "Vienna", city: "Vienna" },
            gateOrigin: "A84",
            gateDestination: "F",
            terminalDestination: "3",
            scheduledOut: "2026-07-23T18:50:00Z",
            estimatedOut: "2026-07-23T19:00:00Z",
            departureDelay: 600,
            scheduledIn: "2026-07-23T20:10:00Z",
            estimatedIn: "2026-07-23T20:13:00Z",
            arrivalDelay: 180,
          } as unknown as Parameters<typeof FlightDetails>[0]["lookup"]}
          cockpitActive={false}
          cockpitAudio={false}
          onClear={() => {}}
        />
      </AirportContext.Provider>,
    );
    expect(screen.getByText("Scheduled")).toBeInTheDocument(); // status pill from AeroAPI
    expect(screen.getByText("ZRH")).toBeInTheDocument(); // origin code
    expect(screen.getByText("VIE")).toBeInTheDocument(); // destination code
    expect(screen.getByText("+10m")).toBeInTheDocument(); // 600 s departure delay
    expect(screen.getByText(/FlightAware/)).toBeInTheDocument(); // source line
  });

  it("counts down to the runway (wheels-on), not the gate, for a searched flight on approach", () => {
    h.route = null; // off-radar searched flight: FlightAware is the source, not adsbdb
    const ac: Aircraft = { ...item(-700).ac, gs: 150 }; // airborne
    const onIso = new Date(Date.now() + 2 * 60_000).toISOString(); // wheels-on ~2 min
    const inIso = new Date(Date.now() + 14 * 60_000).toISOString(); // gate/block-in ~14 min
    render(
      <AirportContext.Provider value={AP}>
        <FlightDetails
          item={{ ac, assignment: null }}
          status={{ label: null }}
          lastUpdated={Date.now()}
          fixAt={Date.now()}
          lookup={{
            destination: { icao: "LSZH", iata: "ZRH", name: "Zurich", city: "Zurich" },
            gateDestination: "A34",
            scheduledOn: onIso,
            estimatedOn: onIso,
            scheduledIn: inIso,
            estimatedIn: inIso,
          } as unknown as Parameters<typeof FlightDetails>[0]["lookup"]}
          cockpitActive={false}
          cockpitAudio={false}
          onClear={() => {}}
        />
      </AirportContext.Provider>,
    );
    // Headline counts down to the ~2 min touchdown, never the ~14 min gate time.
    expect(screen.getByRole("heading", { level: 2 }).textContent).toMatch(/Land(s|ing) ZRH/);
    expect(screen.queryByText(/Arrives ZRH in/)).toBeNull();
    // The gate/block-in time is still shown, explicitly labelled as the gate.
    expect(screen.getByText(/gate A34/i)).toBeInTheDocument();
  });

  it("takes a searched flight's route from FlightAware, not adsbdb's broadcast-callsign leg", () => {
    // adsbdb returns the WRONG leg for the broadcast callsign (HEL→MUC); FlightAware, queried
    // by the flight number, has the correct ATH→FRA. The card must show FlightAware's.
    h.route = {
      callsign: "DLH3RJ",
      flightIata: "LH3RJ",
      airlineName: "Wrong Airline",
      origin: { iata: "HEL", icao: "EFHK", name: null, municipality: "Helsinki", countryIso: "FI" },
      destination: { iata: "MUC", icao: "EDDM", name: null, municipality: "Munich", countryIso: "DE" },
    };
    const ac: Aircraft = { ...item(0).ac, flight: "DLH3RJ", gs: 0 };
    render(
      <AirportContext.Provider value={AP}>
        <FlightDetails
          item={{ ac, assignment: null }}
          status={{ label: null }}
          lastUpdated={Date.now()}
          lookup={{
            identIata: "LH1285",
            operator: "Lufthansa",
            origin: { icao: "LGAV", iata: "ATH", name: "Athens", city: "Athens" },
            destination: { icao: "EDDF", iata: "FRA", name: "Frankfurt", city: "Frankfurt" },
          } as unknown as Parameters<typeof FlightDetails>[0]["lookup"]}
          cockpitActive={false}
          cockpitAudio={false}
          onClear={() => {}}
        />
      </AirportContext.Provider>,
    );
    expect(screen.getByText("ATH")).toBeInTheDocument();
    expect(screen.getByText("FRA")).toBeInTheDocument();
    expect(screen.getByText("LH1285")).toBeInTheDocument(); // header flight number, not LH3RJ
    expect(screen.queryByText("HEL")).toBeNull();
    expect(screen.queryByText("MUC")).toBeNull();
    expect(screen.queryByText("LH3RJ")).toBeNull();
  });

  it("reads a stopped fix as on the ground, not 'Airborne', despite a stale on-ground flag", () => {
    h.route = null; // bare reg search: no route, no FlightAware — just the airframe
    const base = item(0).ac;
    const ac: Aircraft = { ...base, onGround: false, gs: 0, altFt: 0, altGeomFt: 0 };
    render(
      <AirportContext.Provider value={AP}>
        <FlightDetails
          item={{ ac, assignment: null }}
          status={{ label: null }}
          lastUpdated={Date.now()}
          estimatedNote="Est. · last seen 3 min ago"
          cockpitActive={false}
          cockpitAudio={false}
          onClear={() => {}}
        />
      </AirportContext.Provider>,
    );
    expect(screen.getByRole("heading", { level: 2 }).textContent).toMatch(/on the ground/i);
    expect(screen.queryByText(/airborne/i)).toBeNull();
  });

  it("shows the flight number + type in the header and airline · callsign · reg once each", () => {
    renderCard(item(-800));
    expect(screen.getByText("UX81TY")).toBeInTheDocument(); // IATA flight number (header, once)
    expect(screen.getByText("B738")).toBeInTheDocument(); // aircraft type (header, once)
    expect(screen.getByText(/Air Europa/)).toBeInTheDocument(); // airline
    expect(screen.getByText("AEA81TY")).toBeInTheDocument(); // ICAO callsign (differs from flight no)
    expect(screen.getByText("EC-LXV")).toBeInTheDocument(); // registration (once)
  });
});
