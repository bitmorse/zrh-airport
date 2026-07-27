import { describe, expect, it } from "vitest";
import { lookupIdent } from "./useTrackedFlight";

describe("lookupIdent (what FlightAware gets queried with)", () => {
  it("prefers the searched flight number over the broadcast callsign", () => {
    // LH1285 broadcasts DLH3RJ, which resolves to a different leg upstream — so query by
    // what the user searched, not the callsign, to get the right flight plan.
    expect(lookupIdent("LH1285", "DLH3RJ")).toBe("LH1285");
  });

  it("prefers a searched registration over the broadcast callsign (dashless)", () => {
    expect(lookupIdent("hb-jlq", "EDW131")).toBe("HBJLQ");
  });

  it("uses a flight-number query (normalised) when no callsign yet", () => {
    expect(lookupIdent("os 146", null)).toBe("OS146");
  });

  it("falls back to the broadcast callsign for a hex search (hex isn't a valid ident)", () => {
    expect(lookupIdent("4b1620", "SWR72")).toBe("SWR72");
  });

  it("is null for a bare hex with nothing else, and for nothing at all", () => {
    expect(lookupIdent("4b1620", null)).toBeNull();
    expect(lookupIdent(null, null)).toBeNull();
  });
});
