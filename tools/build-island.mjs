// Converts the cached whole-island Overpass cells (tools/fetch-island.mjs) into the streamed outer world:
//   public/data/island/index.json   tile grid, per-tile counts, the far land and the map overview files
//   public/data/island/t<i>_<j>.bin one 1 km tile (gzip): buildings, road pieces, paving strokes, ground classes at 4 m
//   public/data/island/far.bin      coarse land of every tile (gzip), drawn where no tile is loaded
//   public/data/island/map.bin      coast, water, green and major roads for the map screen and radar (gzip)
// Everything the detailed core (public/data/city.json) already draws is left out: its buildings and roads are the OSM
// ways the core's own query returned (tools/cache/buildings.json, roads.json), so an outer road starts at the node
// where the core's way ends. Same projection as tools/build-city.mjs. Data © OpenStreetMap contributors, ODbL.
// Run: node tools/build-island.mjs
import { readFile, writeFile, mkdir, readdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { execSync } from 'node:child_process';
import { cells } from './fetch-island.mjs';
import { ISLAND_FORMAT, ISLAND_TILE, ISLAND_RES, MASK, PIECE, BLD } from '../src/world/islandFormat.js';

const here = dirname(fileURLToPath(import.meta.url));
const cache = join(here, 'cache');
const outDir = join(here, '..', 'public', 'data', 'island');

const LAT0 = 1.287, LON0 = 103.849;
const KX = Math.cos(LAT0 * Math.PI / 180) * 111320;
const KZ = 110574;
const proj = (lat, lon) => [(lon - LON0) * KX, -(lat - LAT0) * KZ];
const CORE_BBOX = { s: 1.268, w: 103.822, n: 1.306, e: 103.876 };
const [CXMIN, CZMAX] = proj(CORE_BBOX.s, CORE_BBOX.w), [CXMAX, CZMIN] = proj(CORE_BBOX.n, CORE_BBOX.e);
const T = ISLAND_TILE, RES = ISLAND_RES, N = T / RES;
const inCore = ([x, z]) => x > CXMIN && x < CXMAX && z > CZMIN && z < CZMAX;
const r1 = v => Math.round(v * 10) / 10;

// ---------- load and dedupe the cells ----------
console.time('load');
const els = new Map();
for (const c of cells()) {
  const f = join(cache, 'island', `${c.name}.json`);
  if (!existsSync(f)) { console.warn(`missing cell ${c.name}: run node tools/fetch-island.mjs`); continue; }
  for (const el of JSON.parse(await readFile(f, 'utf8')).elements) els.set(el.type[0] + el.id, el);
}
const coastEls = JSON.parse(await readFile(join(cache, 'island', 'coastline.json'), 'utf8')).elements;
// what the core draws itself: the ways and relations its own query returned
const coreIds = new Set();
for (const n of ['buildings', 'roads']) {
  const f = join(cache, `${n}.json`);
  if (!existsSync(f)) { console.error(`tools/cache/${n}.json missing: run node tools/fetch-osm.mjs first (the core's own data)`); process.exit(1); }
  for (const el of JSON.parse(await readFile(f, 'utf8')).elements) coreIds.add(el.type[0] + el.id);
}
console.timeEnd('load');
console.log(`${els.size} elements, ${coreIds.size} core ways`);

// ---------- geometry helpers ----------
const key = g => `${g.lat.toFixed(7)},${g.lon.toFixed(7)}`;
const parseNum = v => { if (v == null) return NaN; const m = String(v).replace(',', '.').match(/-?[\d.]+/); return m ? parseFloat(m[0]) : NaN; };
function ringArea(r) { let a = 0; for (let i = 0, n = r.length; i < n; i++) { const p = r[i], q = r[(i + 1) % n]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; }
function dropClosing(r) { if (r.length > 1) { const a = r[0], b = r[r.length - 1]; if (Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6) r.pop(); } return r; }
function centroid(r) { let x = 0, z = 0; for (const p of r) { x += p[0]; z += p[1]; } return [x / r.length, z / r.length]; }
// Douglas-Peucker on an open polyline of [x, z, ...]; pin(p): a vertex that must stay (a junction)
function simplify(pts, eps, pin = null) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  if (pin) for (let i = 1; i < pts.length - 1; i++) if (pin(pts[i])) keep[i] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop(); let best = -1, bd = eps;
    let pinned = -1; for (let i = a + 1; i < b; i++) if (keep[i]) { pinned = i; break; }
    if (pinned > 0) { stack.push([a, pinned], [pinned, b]); continue; }
    const [ax, az] = pts[a], [bx, bz] = pts[b], dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz) || 1e-9;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((pts[i][0] - ax) * dz - (pts[i][1] - az) * dx) / L; if (d > bd) { bd = d; best = i; } }
    if (best > 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
const simplifyRing = (r, eps) => { if (r.length < 4) return r; const s = simplify([...r, r[0]], eps); s.pop(); return s.length >= 3 ? s : r; };
function assembleRings(ways) {
  const segs = ways.filter(w => w.length >= 2).map(w => w.slice());
  const rings = [];
  while (segs.length) {
    let ring = segs.shift(), guard = 0;
    while (key(ring[0]) !== key(ring[ring.length - 1]) && guard++ < 100000) {
      const endK = key(ring[ring.length - 1]);
      let found = -1, rev = false;
      for (let i = 0; i < segs.length; i++) {
        if (key(segs[i][0]) === endK) { found = i; break; }
        if (key(segs[i][segs[i].length - 1]) === endK) { found = i; rev = true; break; }
      }
      if (found < 0) break;
      let s = segs.splice(found, 1)[0];
      if (rev) s = s.slice().reverse();
      ring = ring.concat(s.slice(1));
    }
    if (ring.length >= 4 && key(ring[0]) === key(ring[ring.length - 1])) rings.push(ring);
  }
  return rings;
}
/** [{outer, holes}] in projected coords for a closed way or a multipolygon relation */
function polygonsOf(el) {
  if (el.type === 'way') {
    if (!el.geometry || el.geometry.length < 4 || key(el.geometry[0]) !== key(el.geometry[el.geometry.length - 1])) return [];
    return [{ outer: dropClosing(el.geometry.map(g => proj(g.lat, g.lon))), holes: [] }];
  }
  if (el.type !== 'relation' || !el.members) return [];
  const outers = assembleRings(el.members.filter(m => m.type === 'way' && m.role !== 'inner' && m.geometry).map(m => m.geometry));
  const inners = assembleRings(el.members.filter(m => m.type === 'way' && m.role === 'inner' && m.geometry).map(m => m.geometry));
  return outers.map(o => ({ outer: dropClosing(o.map(g => proj(g.lat, g.lon))), holes: inners.map(i => dropClosing(i.map(g => proj(g.lat, g.lon)))) }));
}
const bboxOf = r => { let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity; for (const [x, z] of r) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z; } return [x0, z0, x1, z1]; };
const tileOf = (x, z) => [Math.floor(x / T), Math.floor(z / T)];
const tileKey = (i, j) => `${i},${j}`;

// ---------- rasters, one per tile, filled lazily ----------
// R: 255 land / 128 pond / 0 water; G: 255 park, 180 woods, 100 pitch (as public/data/ground.png)
const tiles = new Map(); // key -> { i, j, R, G, buildings: [], pieces: [], strokes: [] }
const tileAt = (i, j) => {
  const k = tileKey(i, j);
  let t = tiles.get(k);
  if (!t) tiles.set(k, t = { i, j, R: null, G: null, buildings: [], pieces: [], strokes: [] });
  return t;
};
// paving strokes and areas go to every tile they reach (each tile's worker paints its own texels); a line is cut into
// the runs of segments within its radius of the tile (its vertices are stored relative to the tile, in 16 bits)
const pavedIds = new Set();
function paveLine(pts, r, b) {
  const runs = new Map();
  for (let k = 0; k + 1 < pts.length; k++) {
    const [ax, az] = pts[k], [bx, bz] = pts[k + 1];
    for (let i = Math.floor((Math.min(ax, bx) - r) / T); i <= Math.floor((Math.max(ax, bx) + r) / T); i++)
      for (let j = Math.floor((Math.min(az, bz) - r) / T); j <= Math.floor((Math.max(az, bz) + r) / T); j++) {
        const kk = tileKey(i, j); let list = runs.get(kk); if (!list) runs.set(kk, list = []);
        let run = list[list.length - 1]; if (!run || run.last !== k) list.push(run = { i, j, pts: [pts[k]], last: k });
        run.pts.push(pts[k + 1]); run.last = k + 1;
      }
  }
  for (const list of runs.values()) for (const run of list) tileAt(run.i, run.j).strokes.push({ pts: run.pts, r, b });
}
function paveArea(ring, b) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const [x, z] of ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  for (let i = Math.floor(x0 / T); i <= Math.floor(x1 / T); i++) for (let j = Math.floor(z0 / T); j <= Math.floor(z1 / T); j++) tileAt(i, j).strokes.push({ pts: [...ring, ring[0]], r: 0, b, area: true });
}
// even-odd scanline fill of polygon rings over every tile they touch, at texel centres
function fillRings(rings, fn) {
  const [x0, z0, x1, z1] = bboxOf(rings[0]);
  const j0 = Math.floor((z0 / RES) - 0.5), j1 = Math.ceil((z1 / RES) - 0.5);
  const edges = [];
  for (const r of rings) for (let i = 0, n = r.length; i < n; i++) { const p = r[i], q = r[(i + 1) % n]; if (p[1] !== q[1]) edges.push(p[0], p[1], q[0], q[1]); }
  const xs = [];
  for (let gj = j0; gj <= j1; gj++) {
    const z = (gj + 0.5) * RES; xs.length = 0;
    for (let e = 0; e < edges.length; e += 4) {
      const az = edges[e + 1], bz = edges[e + 3];
      if ((az > z) !== (bz > z)) xs.push(edges[e] + (z - az) * (edges[e + 2] - edges[e]) / (bz - az));
    }
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const gi0 = Math.ceil(xs[k] / RES - 0.5), gi1 = Math.floor(xs[k + 1] / RES - 0.5);
      for (let gi = Math.max(gi0, Math.floor(x0 / RES) - 1); gi <= Math.min(gi1, Math.ceil(x1 / RES) + 1); gi++) fn(gi, gj);
    }
  }
}
// stroke a polyline of [x, z] with radius r at texel centres
function strokeLine(pts, r, fn) {
  for (let s = 0; s + 1 < pts.length; s++) {
    const [ax, az] = pts[s], [bx, bz] = pts[s + 1], dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1e-9;
    const gi0 = Math.floor((Math.min(ax, bx) - r) / RES), gi1 = Math.ceil((Math.max(ax, bx) + r) / RES);
    const gj0 = Math.floor((Math.min(az, bz) - r) / RES), gj1 = Math.ceil((Math.max(az, bz) + r) / RES);
    for (let gj = gj0; gj <= gj1; gj++) for (let gi = gi0; gi <= gi1; gi++) {
      const x = (gi + 0.5) * RES, z = (gj + 0.5) * RES, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
      if (Math.hypot(x - ax - dx * t, z - az - dz * t) <= r) fn(gi, gj);
    }
  }
}
const texel = (gi, gj) => {
  const i = Math.floor(gi / N), j = Math.floor(gj / N), t = tiles.get(tileKey(i, j));
  return t && t.R ? [t, (gj - j * N) * N + (gi - i * N)] : [null, 0];
};

// ---------- land from the coastline ----------
console.time('coast');
const coastWays = coastEls.filter(e => e.type === 'way' && e.geometry).map(e => e.geometry);
// Singapore's islands: the closed rings, less those of the neighbours the fetched box takes in (Batam and its islets
// south of the eastern straits; Johor's shore never closes inside the box and drops out by itself)
const inSingapore = (lat, lon) => lat > 1.15 && lat < 1.475 && lon > 103.6 && (lon < 103.86 || lat > 1.205);
const coastRings = assembleRings(coastWays).filter(r => { const la = r.reduce((s, g) => s + g.lat, 0) / r.length, lo = r.reduce((s, g) => s + g.lon, 0) / r.length; return inSingapore(la, lo); })
  .map(r => dropClosing(r.map(g => proj(g.lat, g.lon))));
console.log(`coast: ${coastWays.length} ways -> ${coastRings.length} Singapore rings`);
// every tile any land ring touches gets rasters, all water to start with
for (const r of coastRings) {
  const [x0, z0, x1, z1] = bboxOf(r);
  for (let i = Math.floor(x0 / T); i <= Math.floor(x1 / T); i++) for (let j = Math.floor(z0 / T); j <= Math.floor(z1 / T); j++) {
    const t = tileAt(i, j); if (!t.R) { t.R = new Uint8Array(N * N); t.G = new Uint8Array(N * N); }
  }
}
for (const r of coastRings) {
  // (each ring alone: an island in a lagoon would be a hole otherwise; Singapore has none mapped as coastline)
  fillRings([r], (gi, gj) => { const [t, k] = texel(gi, gj); if (t) t.R[k] = 255; });
}
// what counts as Singapore's: within 250 m of its land (a 125 m grid), so a feature over the strait in Johor stays out
const NEAR = 125, near = new Set();
for (const t of tiles.values()) for (let k = 0; k < N * N; k++) if (t.R[k]) {
  const x = t.i * T + (k % N + 0.5) * RES, z = t.j * T + (Math.floor(k / N) + 0.5) * RES;
  near.add(`${Math.floor(x / NEAR)},${Math.floor(z / NEAR)}`);
}
for (const c of [...near]) { const [a, b] = c.split(',').map(Number); for (let da = -2; da <= 2; da++) for (let db = -2; db <= 2; db++) near.add(`${a + da},${b + db}`); }
const ours = (x, z) => near.has(`${Math.floor(x / NEAR)},${Math.floor(z / NEAR)}`);
console.timeEnd('coast');

// ---------- water and green ----------
console.time('areas');
const GREEN = el => {
  const t = el.tags || {};
  if (['park', 'garden', 'nature_reserve', 'recreation_ground', 'village_green'].includes(t.leisure) || ['grass', 'meadow', 'village_green', 'recreation_ground', 'cemetery'].includes(t.landuse) || ['grassland'].includes(t.natural)) return 255;
  if (t.landuse === 'forest' || ['wood', 'scrub', 'wetland'].includes(t.natural)) return 180;
  if (t.leisure === 'pitch' || t.leisure === 'golf_course' || t.landuse === 'farmland' || t.landuse === 'orchard') return 100;
  return 0;
};
const isWaterArea = t => t.natural === 'water' || ['riverbank', 'dock'].includes(t.waterway) || ['reservoir', 'basin'].includes(t.landuse);
const mapWater = [], mapGreen = [];
let nWater = 0, nGreen = 0;
for (const el of els.values()) {
  const t = el.tags || {};
  if (t.building || t.highway) continue;
  const g = GREEN(el);
  const g0 = el.geometry?.[0] || el.members?.find(m => m.geometry)?.geometry?.[0];
  if (!g0 || !ours(...proj(g0.lat, g0.lon))) continue;
  if (isWaterArea(t)) {
    for (const poly of polygonsOf(el)) {
      if (poly.outer.length < 3) continue;
      const area = Math.abs(ringArea(poly.outer));
      const small = area < 15000 && !['river', 'reservoir', 'canal'].includes(t.water) && !t.waterway && t.landuse !== 'reservoir';
      fillRings([poly.outer, ...poly.holes], (gi, gj) => { const [tt, k] = texel(gi, gj); if (tt && tt.R[k] > 0) tt.R[k] = small ? Math.min(tt.R[k], 128) : 0; });
      if (area > 4000) mapWater.push([poly.outer, ...poly.holes]);
      nWater++;
    }
  } else if (el.type === 'way' && ['river', 'canal'].includes(t.waterway) && el.geometry && t.tunnel !== 'culvert' && !t.tunnel) {
    const w = parseFloat(t.width) > 0 ? parseFloat(t.width) : t.waterway === 'river' ? 10 : 6;
    strokeLine(el.geometry.map(g => proj(g.lat, g.lon)), w / 2, (gi, gj) => { const [tt, k] = texel(gi, gj); if (tt) tt.R[k] = 0; });
  } else if (g) {
    for (const poly of polygonsOf(el)) {
      if (poly.outer.length < 3) continue;
      fillRings([poly.outer, ...poly.holes], (gi, gj) => { const [tt, k] = texel(gi, gj); if (tt) tt.G[k] = Math.max(tt.G[k], g === 100 ? (tt.G[k] || 100) : g); });
      if (Math.abs(ringArea(poly.outer)) > 20000) mapGreen.push({ g, rings: [poly.outer, ...poly.holes] });
      nGreen++;
    }
  } else if (el.type === 'way' && ['runway', 'taxiway'].includes(t.aeroway) && el.geometry) {
    const w = parseFloat(t.width) > 0 ? parseFloat(t.width) : t.aeroway === 'runway' ? 60 : 23;
    paveLine(el.geometry.map(g => proj(g.lat, g.lon)), w / 2, 200);
  } else if (el.type === 'way' && t.aeroway === 'apron') {
    for (const poly of polygonsOf(el)) paveArea(poly.outer, 200);
  }
}
// the paving between the buildings (tools/fetch-island.mjs p<i>_<j>.json), as build-city.mjs paves the core: service
// roads and car parks asphalt, footpaths paving slabs, pedestrian streets a plaza (no bridges or tunnels)
let nPaving = 0;
for (const c of cells()) {
  const f = join(cache, 'island', `p${c.name.slice(1)}.json`);
  if (!existsSync(f)) { console.warn(`missing paving cell p${c.name.slice(1)}: the ground between buildings stays grass there`); continue; }
  for (const el of JSON.parse(await readFile(f, 'utf8')).elements) {
    const t = el.tags || {}, id = el.type[0] + el.id;
    if (pavedIds.has(id) || !el.geometry && !el.members) continue; pavedIds.add(id);
    if (t.amenity === 'parking') { for (const poly of polygonsOf(el)) if (poly.outer.length >= 3 && ours(...centroid(poly.outer)) && !poly.outer.every(inCore)) { paveArea(poly.outer, 200); nPaving++; } continue; }
    if (el.type !== 'way' || !el.geometry || (t.bridge && t.bridge !== 'no') || (t.tunnel && t.tunnel !== 'no') || (parseNum(t.layer) || 0) < 0) continue;
    const pts = el.geometry.map(g => proj(g.lat, g.lon));
    if (!ours(...pts[0]) || pts.every(inCore)) continue;
    const hw = t.highway, closed = pts.length > 3 && key(el.geometry[0]) === key(el.geometry[el.geometry.length - 1]);
    if (hw === 'pedestrian' && (t.area === 'yes' || closed)) paveArea(pts, 255);
    else if (hw === 'service') paveLine(pts, 3.3, 200);
    else if (hw === 'pedestrian') paveLine(pts, 3, 255);
    else paveLine(pts, hw === 'footway' || hw === 'steps' ? 1.5 : 1.2, 220);
    nPaving++;
  }
}
console.timeEnd('areas');
console.log(`water areas ${nWater}, green areas ${nGreen}, paving ${nPaving}`);

// ---------- buildings ----------
console.time('buildings');
const parseColor = v => {
  if (!v) return -1;
  v = String(v).trim().toLowerCase();
  const named = { white: 0xf2f2ee, black: 0x2a2a2a, grey: 0x9a9a9a, gray: 0x9a9a9a, red: 0xb5483b, brown: 0x8a5a3b, yellow: 0xf0d36b, blue: 0x6b8fbf, green: 0x6f9e6a, beige: 0xe0d2b4, orange: 0xe08a3c, pink: 0xeab0c0, cream: 0xf3ead2, silver: 0xc0c4c8, maroon: 0x7a2f2f, lightgrey: 0xc8c8c8, darkgrey: 0x555555, tan: 0xd2b48c, ivory: 0xfffff0, purple: 0x8a6bb0, gold: 0xd4af37 };
  if (named[v] != null) return named[v];
  const m = v.match(/^#?([0-9a-f]{6}|[0-9a-f]{3})$/);
  if (!m) return -1;
  let h = m[1]; if (h.length === 3) h = h.split('').map(c => c + c).join('');
  return parseInt(h, 16);
};
// the core's style ids (the facade shader's; build-city.mjs)
const STYLE = { glass: 0, office: 1, resi: 2, hdb: 3, shophouse: 4, lowrise: 5, civic: 6, parking: 7, canopy: 8, industrial: 9, station: 10 };
const hash1 = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
let nBld = 0;
for (const el of els.values()) {
  const t = el.tags || {};
  if (!t.building || coreIds.has(el.type[0] + el.id)) continue;
  const btype = t.building;
  if (['no', 'construction', 'proposed', 'demolished', 'ruins', 'roof'].includes(btype)) continue;
  if (t.location === 'underground' || (parseNum(t.layer) < 0 && !t.height)) continue;
  for (const poly of polygonsOf(el)) {
    let outer = simplifyRing(poly.outer, 0.4);
    if (outer.length < 3) continue;
    const area = Math.abs(ringArea(outer));
    if (area < 8) continue;
    if (ringArea(outer) < 0) outer = outer.reverse();
    const [cx, cz] = centroid(outer);
    if (cx > CXMIN && cx < CXMAX && cz > CZMIN && cz < CZMAX) continue; // (an outline the core's fetch missed: the core's ground)
    if (!ours(cx, cz)) continue;
    const r = hash1(el.id * 0.731);
    let height = parseNum(t.height);
    const levels = parseNum(t['building:levels']);
    let minH = parseNum(t.min_height);
    if (!(minH >= 0)) minH = parseNum(t['building:min_level']) > 0 ? parseNum(t['building:min_level']) * 3.3 : 0;
    if (!(height > 0)) {
      if (levels > 0) height = levels * 3.3 + (levels > 6 ? 2 : 0.6);
      else if (['train_station', 'transportation'].includes(btype)) height = 5;
      else if (['house', 'detached', 'semidetached_house', 'terrace', 'bungalow'].includes(btype)) height = 8 + r * 3;
      else if (area < 40) height = 3.2 + r * 1.2;
      else if (area < 250) height = 9 + r * 4;
      else if (area < 900) height = 11 + r * 9;
      else height = 14 + r * 22;
    }
    if (height <= minH + 0.5) height = minH + 3;
    height = Math.min(height, 280);
    const lv = levels > 0 ? levels : Math.max(1, Math.round(height / 3.4));
    const res = t.residential || '';
    const hdb = /hdb/i.test(res) || /^(blk|block)\s*\d/i.test(t.name || '') || (t['addr:housenumber'] && /^\d{1,3}[A-Z]?$/.test(t['addr:housenumber']) && ['residential', 'apartments', 'yes'].includes(btype) && height > 16 && !t.name);
    let style;
    if (['train_station', 'transportation'].includes(btype)) style = STYLE.station;
    else if (btype === 'parking' || t.amenity === 'parking' || t.parking === 'multi-storey') style = STYLE.parking;
    else if (hdb && height > 16) style = STYLE.hdb;
    else if (['church', 'cathedral', 'temple', 'mosque', 'public', 'civic', 'government', 'museum', 'chapel', 'shrine', 'religious', 'courthouse', 'school', 'university', 'college', 'hospital'].includes(btype)) style = STYLE.civic;
    else if (['industrial', 'warehouse', 'service', 'storage_tank', 'hangar', 'factory', 'manufacture'].includes(btype)) style = STYLE.industrial;
    else if (height >= 45 && (t['building:material'] === 'glass' || ['commercial', 'office', 'hotel', 'retail', 'mixed_use'].includes(btype))) style = r < 0.5 ? STYLE.glass : STYLE.office;
    else if (['residential', 'apartments', 'dormitory', 'yes'].includes(btype) && height > 18) style = STYLE.resi;
    else if (['house', 'detached', 'semidetached_house', 'terrace', 'bungalow'].includes(btype)) style = STYLE.lowrise;
    else if (height <= 17 && area < 700 && lv <= 4 && ['retail', 'commercial', 'shop'].includes(btype)) style = STYLE.shophouse;
    else if (height <= 20) style = STYLE.lowrise;
    else style = height > 40 && r < 0.4 ? STYLE.glass : STYLE.office;
    const [ti, tj] = tileOf(cx, cz);
    tileAt(ti, tj).buildings.push({ ring: outer, h: height, m: minH, s: style, l: Math.min(255, lv), seed: el.id, c: parseColor(t['building:colour']), rc: parseColor(t['roof:colour']), area });
    nBld++;
  }
}
console.timeEnd('buildings');
console.log(`outer buildings ${nBld}`);

// ---------- roads ----------
console.time('roads');
const DRIVE = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link', 'road']);
const CLASS = { motorway: 0, trunk: 1, primary: 2, secondary: 3, tertiary: 4, unclassified: 5, residential: 5, living_street: 6, road: 5, motorway_link: 1, trunk_link: 2, primary_link: 3, secondary_link: 4, tertiary_link: 4 };
const DEFAULT_LANES = { motorway: 3, trunk: 3, primary: 4, secondary: 2, tertiary: 2, unclassified: 2, residential: 2, living_street: 1, road: 2, motorway_link: 1, trunk_link: 1, primary_link: 1, secondary_link: 1, tertiary_link: 1 };
const LANE_W = 3.3;
const nodeKey = (x, z) => `${Math.round(x * 10)},${Math.round(z * 10)}`;
const roads = [];
for (const el of els.values()) {
  const t = el.tags || {};
  if (el.type !== 'way' || !DRIVE.has(t.highway) || !el.geometry || el.geometry.length < 2 || coreIds.has('w' + el.id)) continue;
  if ((t.tunnel && t.tunnel !== 'no') || (parseNum(t.layer) || 0) < 0 || t.area === 'yes') continue;
  const hw = t.highway;
  const pts = el.geometry.map(g => proj(g.lat, g.lon));
  if (!pts.some(p => ours(p[0], p[1]))) continue;
  let oneway = t.oneway === 'yes' || t.oneway === '1' || t.oneway === 'true' || hw === 'motorway' || (/_link$/.test(hw) && t.oneway !== 'no') || t.junction === 'roundabout';
  if (t.oneway === '-1') { pts.reverse(); oneway = true; }
  if (t.oneway === 'no') oneway = false;
  let lanes = parseNum(t.lanes);
  if (!(lanes > 0)) lanes = DEFAULT_LANES[hw] || 2;
  if (!oneway && lanes < 2) lanes = 2;
  let lf, lb;
  if (oneway) { lf = lanes; lb = 0; }
  else { lf = parseNum(t['lanes:forward']); lb = parseNum(t['lanes:backward']); if (!(lf > 0) || !(lb > 0)) { lf = Math.ceil(lanes / 2); lb = Math.max(1, lanes - lf); } }
  lf = Math.min(15, lf); lb = Math.min(15, lb);
  roads.push({ pts, c: CLASS[hw] ?? 5, lf, lb, o: oneway, b: t.bridge && t.bridge !== 'no' ? 1 : 0, w: (lf + lb) * LANE_W + 0.6, major: (CLASS[hw] ?? 5) <= 4, name: t.name || '', ref: t.ref || '' });
}
// junctions: nodes three or more way-ends meet at (ends count once, middles twice), the core's ways included
const use = new Map(), halfW = new Map();
const count = (pts, w) => pts.forEach(([x, z], i) => { const k = nodeKey(x, z); use.set(k, (use.get(k) || 0) + (i === 0 || i === pts.length - 1 ? 1 : 2)); halfW.set(k, Math.max(halfW.get(k) || 0, w / 2)); });
for (const r of roads) count(r.pts, r.w);
for (const el of JSON.parse(await readFile(join(cache, 'roads.json'), 'utf8')).elements) {
  const t = el.tags || {};
  if (el.type === 'way' && DRIVE.has(t.highway) && el.geometry) count(el.geometry.map(g => proj(g.lat, g.lon)), 7);
}
const juncR = (x, z) => { const k = nodeKey(x, z); return (use.get(k) || 0) > 2 ? (halfW.get(k) || 3) + 1.2 : 0; };
let roadKm = 0, nPieces = 0;
for (const r of roads) {
  const P = r.pts, n = P.length;
  const S = [0]; for (let i = 1; i < n; i++) S.push(S[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
  roadKm += S[n - 1] / 1000;
  const J = P.map(([x, z]) => juncR(x, z));
  // cut where the polyline crosses a tile edge: each piece lies in one tile
  const pts = [[...P[0], S[0], J[0]]];
  for (let i = 1; i < n; i++) {
    const [ax, az] = P[i - 1], [bx, bz] = P[i], ts = [];
    for (const [a, b, o] of [[ax, bx, 0], [az, bz, 1]]) {
      const lo = Math.min(a, b), hi = Math.max(a, b);
      for (let e = Math.ceil(lo / T) * T; e < hi; e += T) if (e > lo) ts.push((e - a) / (b - a));
    }
    ts.sort((p, q) => p - q);
    for (const t of ts) pts.push([ax + (bx - ax) * t, az + (bz - az) * t, S[i - 1] + (S[i] - S[i - 1]) * t, 0, true]);
    pts.push([bx, bz, S[i], J[i]]);
  }
  let cur = null, curTile = null;
  const flush = () => {
    if (cur && cur.p.length >= 2) {
      const t = tileAt(...curTile); t.pieces.push(cur); nPieces++;
    }
  };
  for (let k = 0; k + 1 < pts.length; k++) {
    const a = pts[k], b = pts[k + 1];
    const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
    // (on into Johor; or a way OSM gained inside the core since its cache was fetched: the core draws its streets)
    if (!ours(mx, mz) || (mx > CXMIN && mx < CXMAX && mz > CZMIN && mz < CZMAX)) { flush(); cur = null; continue; }
    const tl = tileOf((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
    if (!cur || tl[0] !== curTile[0] || tl[1] !== curTile[1]) {
      flush();
      cur = { r, p: [a] }; curTile = tl;
    }
    cur.p.push(b);
  }
  flush();
}
// distances from each piece's ends to the junctions before and after it along its way (a piece cut at a tile edge
// still fades its markings into a junction in the next tile)
for (const t of tiles.values()) for (const pc of t.pieces) {
  pc.jb = 1e4; pc.rb = 0; pc.ja = 1e4; pc.ra = 0;
  const s0 = pc.p[0][2], s1 = pc.p[pc.p.length - 1][2], P = pc.r.pts;
  let acc = 0;
  for (let i = 0; i < P.length; i++) {
    if (i) acc += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
    const jr = juncR(P[i][0], P[i][1]); if (!jr) continue;
    if (acc < s0 - 1e-6 && s0 - acc < pc.jb) { pc.jb = s0 - acc; pc.rb = jr; }
    if (acc > s1 + 1e-6 && acc - s1 < pc.ja) { pc.ja = acc - s1; pc.ra = jr; }
  }
}
console.timeEnd('roads');
console.log(`outer roads ${roads.length} ways, ${roadKm.toFixed(0)} km, ${nPieces} tile pieces`);

// ---------- tiles: paving from roads (sidewalks), physics land under roads, encode ----------
const encodeTile = t => {
  // ground classes, 2 bits each: R (0 water, 1 pond, 2 land), G (0, 1 pitch, 2 woods, 3 park)
  const cls = new Uint8Array(N * N);
  if (t.R) for (let k = 0; k < N * N; k++) {
    const r = t.R[k] > 200 ? 2 : t.R[k] > 100 ? 1 : 0, g = t.G[k] >= 250 ? 3 : t.G[k] >= 150 ? 2 : t.G[k] >= 50 ? 1 : 0;
    cls[k] = r | (g << 2);
  }
  const ox = t.i * T, oz = t.j * T;
  const q = v => Math.max(-32768, Math.min(32767, Math.round(v * 10)));
  // buildings
  const bMeta = [], bVerts = [];
  for (const b of t.buildings) {
    bMeta.push(b);
    for (const [x, z] of b.ring) bVerts.push(q(x - ox), q(z - oz));
  }
  const pMeta = [], pVerts = [], pJ = [];
  for (const pc of t.pieces) {
    const pts = simplify(pc.p, 0.15, p => p[3] > 0);
    pMeta.push({ pc, n: pts.length, s0: pts[0][2] });
    for (const p of pts) { pVerts.push(q(p[0] - ox), q(p[1] - oz)); pJ.push(Math.min(255, Math.round(p[3] * 4))); }
  }
  const sVerts = [], sMeta = [];
  for (const s of t.strokes) { const pts = simplify(s.pts, 0.5); sMeta.push({ n: pts.length, r: s.r, b: s.b, area: s.area }); for (const [x, z] of pts) sVerts.push(q(x - ox), q(z - oz)); }
  // layout (little-endian, 4-byte aligned sections): header, building records, building vertices, road piece
  // records, road vertices, road junction radii, stroke records, stroke vertices, ground classes
  const head = new Uint32Array(ISLAND_FORMAT.headWords);
  const parts = [];
  const bRec = new ArrayBuffer(bMeta.length * BLD.bytes), bv = new DataView(bRec);
  bMeta.forEach((b, i) => {
    const o = i * BLD.bytes;
    bv.setUint16(o, b.ring.length, true); bv.setUint16(o + 2, Math.round(b.h * 10), true); bv.setUint16(o + 4, Math.round(b.m * 10), true);
    bv.setUint8(o + 6, b.s); bv.setUint8(o + 7, b.l); bv.setUint32(o + 8, b.seed % 4294967296, true);
    bv.setUint32(o + 12, b.c >= 0 ? b.c : 0xffffffff, true); bv.setUint32(o + 16, b.rc >= 0 ? b.rc : 0xffffffff, true);
  });
  const pRec = new ArrayBuffer(pMeta.length * PIECE.bytes), pv = new DataView(pRec);
  pMeta.forEach(({ pc, n, s0 }, i) => {
    const o = i * PIECE.bytes, r = pc.r;
    pv.setUint16(o, n, true); pv.setUint8(o + 2, r.c); pv.setUint8(o + 3, r.lf | (r.lb << 4));
    pv.setUint8(o + 4, (r.o ? 1 : 0) | (r.b ? 2 : 0)); pv.setUint8(o + 5, Math.min(255, Math.round(pc.rb * 4))); pv.setUint8(o + 6, Math.min(255, Math.round(pc.ra * 4)));
    pv.setFloat32(o + 8, s0, true); pv.setFloat32(o + 12, Math.min(1e4, pc.jb), true); pv.setFloat32(o + 16, Math.min(1e4, pc.ja), true);
  });
  const sRec = new ArrayBuffer(sMeta.length * 8), sv = new DataView(sRec);
  sMeta.forEach((s, i) => { sv.setUint16(i * 8, s.n, true); sv.setUint8(i * 8 + 2, s.b); sv.setUint8(i * 8 + 3, s.area ? 1 : 0); sv.setFloat32(i * 8 + 4, s.r, true); });
  const pad4 = a => { const b = new Uint8Array(Math.ceil(a.byteLength / 4) * 4); b.set(new Uint8Array(a.buffer || a, a.byteOffset || 0, a.byteLength)); return b; };
  const sec = [new Uint8Array(bRec), pad4(new Int16Array(bVerts)), new Uint8Array(pRec), pad4(new Int16Array(pVerts)), pad4(new Uint8Array(pJ)), new Uint8Array(sRec), pad4(new Int16Array(sVerts)), t.R ? cls : new Uint8Array(0)];
  head[0] = ISLAND_FORMAT.magic; head[1] = ISLAND_FORMAT.version; head[2] = bMeta.length; head[3] = bVerts.length / 2; head[4] = pMeta.length; head[5] = pVerts.length / 2; head[6] = sMeta.length; head[7] = sVerts.length / 2; head[8] = t.R ? N : 0;
  for (const s of sec) parts.push(s);
  const total = head.byteLength + parts.reduce((n, p) => n + p.byteLength, 0), buf = new Uint8Array(total);
  buf.set(new Uint8Array(head.buffer), 0); let o = head.byteLength; for (const p of parts) { buf.set(p, o); o += p.byteLength; }
  return { raw: buf, buildings: bMeta.length, roadM: t.pieces.reduce((s, pc) => s + pc.p[pc.p.length - 1][2] - pc.p[0][2], 0) };
};

// ---------- far land: every tile's land at 50 m, as cell corners for the runtime to triangulate ----------
const FAR = MASK.farCells;
const farOf = t => {
  if (!t.R) return null;
  const c = N / FAR, out = new Uint8Array((FAR + 1) * (FAR + 1));
  let any = 0;
  for (let j = 0; j <= FAR; j++) for (let i = 0; i <= FAR; i++) {
    // corner: land if most of the 4 m texels within half a cell of it are land; green share in the upper bits
    let land = 0, green = 0, n = 0;
    const y0 = Math.max(0, Math.round(j * c - c / 2)), y1 = Math.min(N, Math.round(j * c + c / 2)), x0 = Math.max(0, Math.round(i * c - c / 2)), x1 = Math.min(N, Math.round(i * c + c / 2));
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { n++; if (t.R[y * N + x] > 200) land++; if (t.G[y * N + x] >= 150) green++; }
    const v = n && land * 2 >= n ? 1 + Math.min(14, Math.round(green / n * 14)) : 0;
    out[j * (FAR + 1) + i] = v; any |= v;
  }
  return any ? out : null;
};

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });
const index = { format: ISLAND_FORMAT.version, tile: T, res: RES, core: { xmin: r1(CXMIN), xmax: r1(CXMAX), zmin: r1(CZMIN), zmax: r1(CZMAX) }, tiles: {}, attribution: '© OpenStreetMap contributors (ODbL)' };
let bytes = 0, files = 0, buildings = 0, roadM = 0;
const farParts = [];
for (const t of [...tiles.values()].sort((a, b) => a.j - b.j || a.i - b.i)) {
  const hasLand = t.R && t.R.some(v => v > 0);
  if (!hasLand && !t.buildings.length && !t.pieces.length) continue;
  const enc = encodeTile(t), gz = zlib.gzipSync(enc.raw, { level: 9 });
  await writeFile(join(outDir, `t${t.i}_${t.j}.bin`), gz);
  bytes += gz.length; files++; buildings += enc.buildings; roadM += enc.roadM;
  index.tiles[tileKey(t.i, t.j)] = [gz.length, enc.buildings, Math.round(enc.roadM)];
  const far = farOf(t); if (far) farParts.push({ i: t.i, j: t.j, far });
}
// far.bin: u32 count, then per tile i16 i, i16 j and (FAR+1)^2 corner codes
{
  const per = 4 + (FAR + 1) * (FAR + 1), buf = new Uint8Array(4 + farParts.length * Math.ceil(per / 4) * 4), dv = new DataView(buf.buffer);
  dv.setUint32(0, farParts.length, true);
  farParts.forEach((p, k) => { const o = 4 + k * Math.ceil(per / 4) * 4; dv.setInt16(o, p.i, true); dv.setInt16(o + 2, p.j, true); buf.set(p.far, o + 4); });
  const gz = zlib.gzipSync(buf, { level: 9 }); await writeFile(join(outDir, 'far.bin'), gz); bytes += gz.length; files++;
  index.far = { tiles: farParts.length, cells: FAR };
}
// map.bin: JSON (gzip) of the island's coast, water, green and major roads at map precision (1 m), for ui/mapRender.js
{
  const ri = v => Math.round(v);
  const flat = pts => pts.flatMap(([x, z]) => [ri(x), ri(z)]);
  const map = {
    coast: coastRings.map(r => flat(simplifyRing(r, 4))).filter(r => r.length >= 6),
    water: mapWater.map(rs => rs.map(r => flat(simplifyRing(r, 3))).filter(r => r.length >= 6)).filter(rs => rs.length),
    green: mapGreen.map(({ g, rings }) => ({ g, r: rings.map(r => flat(simplifyRing(r, 4))).filter(r => r.length >= 6) })).filter(o => o.r.length),
    roads: roads.filter(r => r.c <= 5).map(r => ({ c: r.c, w: r1(r.w), p: flat(simplify(r.pts, 2)) })),
  };
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(map)), { level: 9 });
  await writeFile(join(outDir, 'map.bin'), gz); bytes += gz.length; files++;
  index.map = { bytes: gz.length };
}
await writeFile(join(outDir, 'index.json'), JSON.stringify(index));
files++;
const nTiles = Object.keys(index.tiles).length;
console.log('\n| tiles | files | bytes | buildings | road km |\n|---:|---:|---:|---:|---:|');
console.log(`| ${nTiles} | ${files} | ${(bytes / 1048576).toFixed(2)} MB | ${buildings} | ${(roadM / 1000).toFixed(0)} |`);
try { console.log(execSync('node tools/deploy-size.mjs', { cwd: join(here, '..') }).toString()); }
catch (e) { console.log(e.stdout?.toString() || ''); console.error(e.stderr?.toString() || e.message); }
