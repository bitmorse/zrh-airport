import { describe, expect, it } from "vitest";
import type { Aircraft } from "../data/adsb";
import type { FlightState } from "./flightState";
import { matchLocalHex } from "./trackedMatch";

const flight = (hex: string, flightCs: string, reg: string | null): FlightState =>
  ({ hex, ac: { hex, flight: flightCs, registration: reg } as Aircraft }) as FlightState;

const feed: FlightState[] = [
  flight("4b1620", "AUA801C", "OE-LBZ"), // the plane, broadcasting the suffixed callsign
  flight("aaa111", "SWR40", "HB-JHA"),
];

describe("matchLocalHex", () => {
  it("matches by ICAO callsign despite the broadcast suffix (AUA801 vs AUA801C)", () => {
    expect(matchLocalHex({ callsign: "AUA801", registration: null }, feed)).toBe("4b1620");
  });

  it("matches by registration regardless of callsign (airframe identity)", () => {
    expect(matchLocalHex({ callsign: "ZZZ999", registration: "OELBZ" }, feed)).toBe("4b1620");
  });

  it("prefers registration over callsign", () => {
    expect(matchLocalHex({ callsign: "SWR40", registration: "OE-LBZ" }, feed)).toBe("4b1620");
  });

  it("returns null when the flight isn't on local radar", () => {
    expect(matchLocalHex({ callsign: "DLH123", registration: "D-AIMA" }, feed)).toBeNull();
  });

  it("doesn't false-match on a too-short callsign prefix", () => {
    expect(matchLocalHex({ callsign: "AU", registration: null }, feed)).toBeNull();
  });
});
