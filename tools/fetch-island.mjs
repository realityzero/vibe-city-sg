// Fetches the raw OpenStreetMap data for the whole of Singapore (outside the detailed core) from Overpass, one
// 0.05 degree cell at a time, and caches each cell under tools/cache/island/. Sequential, paced and retried with
// backoff so a full run stays polite to the public server. Data © OpenStreetMap contributors, ODbL.
// Run: node tools/fetch-island.mjs [--force]
import { writeFile, mkdir, access } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const cacheDir = join(here, 'cache', 'island');
// Main island, Sentosa, Jurong Island, Ubin and Tekong. Cells are fetched on this grid; empty sea cells cost a few ms.
export const ISLAND = { s: 1.15, w: 103.59, n: 1.48, e: 104.1 };
export const CELL = 0.05;
// Two public servers, one request in flight on each.
const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
const UA = 'VibeCitySG/0.1 (browser game prototype)';

const ROADS = 'motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified|residential|living_street|road';
const cellQuery = bb => `[out:json][timeout:240];
(
  way["building"](${bb});
  relation["building"]["type"="multipolygon"](${bb});
  way["highway"~"^(${ROADS})$"](${bb});
  way["natural"~"^(water|wood|scrub|grassland|wetland|beach|sand)$"](${bb});
  relation["natural"~"^(water|wood|scrub|wetland)$"](${bb});
  way["waterway"~"^(riverbank|canal|river|dock)$"](${bb});
  way["landuse"~"^(grass|forest|recreation_ground|village_green|meadow|cemetery|reservoir|basin|farmland|orchard|military)$"](${bb});
  relation["landuse"~"^(forest|reservoir|grass|military)$"](${bb});
  way["leisure"~"^(park|garden|golf_course|nature_reserve|pitch)$"](${bb});
  relation["leisure"~"^(park|nature_reserve|golf_course)$"](${bb});
  way["aeroway"~"^(runway|taxiway|apron)$"](${bb});
);
out body geom qt;`;
// the ground's paving between the buildings: service roads, footpaths and car parks (tools/build-island.mjs strokes them
// into the ground mask), cached apart as p<i>_<j>.json
const pavingQuery = bb => `[out:json][timeout:240];
(
  way["highway"~"^(service|footway|pedestrian|path|cycleway|steps)$"](${bb});
  way["amenity"="parking"](${bb});
  relation["amenity"="parking"](${bb});
);
out tags geom qt;`;
const coastQuery = `[out:json][timeout:240];
way["natural"="coastline"](${ISLAND.s - 0.03},${ISLAND.w - 0.03},${ISLAND.n + 0.03},${ISLAND.e + 0.03});
out body geom qt;`;

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function exists(p) { try { await access(p); return true; } catch { return false; } }

async function fetchTo(out, q, label, endpoint) {
  if (await exists(out) && !process.argv.includes('--force')) return 'cached';
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      const t0 = Date.now();
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'data=' + encodeURIComponent(q),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const txt = await res.text();
      const json = JSON.parse(txt);
      if (json.remark && /runtime error|timed out/i.test(json.remark)) throw new Error(json.remark);
      await writeFile(out, txt);
      console.log(`${label}: ${json.elements.length} elements, ${(txt.length / 1e6).toFixed(1)} MB, ${((Date.now() - t0) / 1000).toFixed(1)} s (${new URL(endpoint).host})`);
      return 'fetched';
    } catch (e) {
      const wait = 10000 * 2 ** Math.min(attempt, 4);
      console.warn(`${label} attempt ${attempt} on ${new URL(endpoint).host} failed: ${e.message}; retrying in ${wait / 1000} s`);
      await sleep(wait);
    }
  }
  throw new Error(`failed to fetch ${label}`);
}

export function cells() {
  const out = [];
  for (let i = 0; ISLAND.s + i * CELL < ISLAND.n - 1e-9; i++)
    for (let j = 0; ISLAND.w + j * CELL < ISLAND.e - 1e-9; j++) {
      const s = +(ISLAND.s + i * CELL).toFixed(3), w = +(ISLAND.w + j * CELL).toFixed(3);
      out.push({ name: `c${i}_${j}`, s, w, n: +(s + CELL).toFixed(3), e: +(w + CELL).toFixed(3) });
    }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await mkdir(cacheDir, { recursive: true });
  await fetchTo(join(cacheDir, 'coastline.json'), coastQuery, 'coastline', ENDPOINTS[0]);
  // one request in flight per server at a time, each server pulling the next cell from a shared queue
  const queue = cells();
  await Promise.all(ENDPOINTS.map(async endpoint => {
    for (let c; (c = queue.shift());) {
      const bb = `${c.s},${c.w},${c.n},${c.e}`;
      if (await fetchTo(join(cacheDir, `${c.name}.json`), cellQuery(bb), c.name, endpoint) === 'fetched') await sleep(3000);
      if (await fetchTo(join(cacheDir, `p${c.name.slice(1)}.json`), pavingQuery(bb), 'p' + c.name.slice(1), endpoint) === 'fetched') await sleep(3000);
    }
  }));
  console.log('done');
}
