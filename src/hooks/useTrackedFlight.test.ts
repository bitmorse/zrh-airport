import { describe, expect, it } from "vitest";
import { lookupIdent } from "./useTrackedFlight";

describe("lookupIdent (which searches get the paid AeroAPI enrichment)", () => {
  it("prefers the resolved broadcast callsign", () => {
    expect(lookupIdent("hb-jlq", "EDW131")).toBe("EDW131");
  });

  it("uses a flight-number query (normalised) when no callsign yet", () => {
    expect(lookupIdent("os 146", null)).toBe("OS146");
  });

  it("uses a registration query too (dashless) — reg searches unify with flight-number", () => {
    expect(lookupIdent("hb-jlq", null)).toBe("HBJLQ");
  });

  it("won't look up a bare hex (not a valid AeroAPI ident)", () => {
    expect(lookupIdent("4b1620", null)).toBeNull();
  });

  it("is null with nothing to look up", () => {
    expect(lookupIdent(null, null)).toBeNull();
  });
});
