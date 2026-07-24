/**
 * Bake per-airport gate coordinates from OpenStreetMap into src/data/gates.json.
 *
 * Queries the Overpass API for `aeroway=gate` nodes (which carry a `ref` matching the
 * gate labels a flight API returns, e.g. "A84") around each supported airport, and writes
 * a compact { icao: { ref: [lat, lon] } } map. Run on demand to refresh:
 *
 *     node scripts/fetch-gates.mjs
 *
 * Data © OpenStreetMap contributors, ODbL. Coverage varies by airport; unmapped gates
 * simply won't resolve (the app falls back to the airport reference point).
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "data", "gates.json");
const OVERPASS = "https://overpass-api.de/api/interpreter";

// ICAO + reference point (from src/data/airports.ts). Half-box in degrees is generous
// enough to cover a large airport's terminals.
const AIRPORTS = [
  { icao: "LSZH", lat: 47.4647, lon: 8.5492 },
  { icao: "LSGG", lat: 46.238098, lon: 6.10895 },
  { icao: "LFSB", lat: 47.60068, lon: 7.521117 },
  { icao: "LIMC", lat: 45.6306, lon: 8.72811 },
  { icao: "EDDF", lat: 50.026706, lon: 8.55835 },
  { icao: "LOWW", lat: 48.110298, lon: 16.5697 },
  { icao: "LGAV", lat: 37.936401, lon: 23.9445 },
  { icao: "VHHH", lat: 22.31184, lon: 113.914862 },
  { icao: "VTBS", lat: 13.6811, lon: 100.747 },
];
const HALF_LAT = 0.06;
const HALF_LON = 0.09;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchGates({ icao, lat, lon }) {
  const bbox = [lat - HALF_LAT, lon - HALF_LON, lat + HALF_LAT, lon + HALF_LON].join(",");
  const query = `[out:json][timeout:60];node["aeroway"="gate"](${bbox});out;`;
  const res = await fetch(OVERPASS, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "data=" + encodeURIComponent(query),
  });
  if (!res.ok) throw new Error(`${icao}: HTTP ${res.status}`);
  const { elements } = await res.json();
  const gates = {};
  for (const el of elements) {
    const ref = el.tags?.ref;
    if (!ref || el.lat == null || el.lon == null) continue;
    // First node wins for a given ref (rare duplicates); round to ~1 m.
    if (!(ref in gates)) gates[ref] = [Number(el.lat.toFixed(5)), Number(el.lon.toFixed(5))];
  }
  return gates;
}

const out = {};
for (const ap of AIRPORTS) {
  try {
    const gates = await fetchGates(ap);
    const n = Object.keys(gates).length;
    if (n > 0) out[ap.icao] = gates;
    console.log(`${ap.icao}: ${n} gates`);
  } catch (err) {
    console.error(`${ap.icao}: ${err.message}`);
  }
  await sleep(2000); // be polite to the shared Overpass instance
}

writeFileSync(OUT, JSON.stringify(out) + "\n");
console.log(`\nWrote ${OUT} (${Object.keys(out).length} airports)`);
