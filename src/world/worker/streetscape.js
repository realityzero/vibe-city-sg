// Everyday Singapore at street level, placed while the city is built: kopitiam tables, beer-brand umbrellas, planters,
// benches, shared bikes and pushcarts on open paving; potted plants along the five-foot-ways and aircon condensers on
// shophouse back walls; HDB estates get covered linkways between blocks and out to the bus stop or the road, mature
// trees on their greens, a playground and a fitness corner per precinct and now and then a wake's or a wedding's tent
// (the builder dresses void decks and hawker halls itself); big paved squares get trees every 13 m in grates or raised
// beds, paired benches, bins, planters, a bike rack, shelters, bollards along the kerb and, in the largest, a night
// market's stalls; small squares and building aprons a tree in a raised bed, bollards, and a bike rack, the blue
// recycling bin or a delivery rider's bicycle by their edge. The pieces are instanced on the main thread
// (world/streetfurniture.js: one draw call, near the camera only); this returns where they go. Linkways, one of a kind
// each, are written straight into the chunk's near-detail structure geometry. Placement is hash-seeded (the builder's
// sequential rand() would move every tree placed after it) and keeps clear of buildings, carriageways and the sidewalk
// lines beside them, footways, trees and landmark plazas. Every piece people would walk into is listed (x, z, radius,
// solid): pedestrians step round them and the solid ones get colliders near the player (world/treecolliders.js).
import { Kit, C, KINDS, hash, pick, linkway, PASAR } from '../streetpieces.js';

const KIND = Object.fromEntries(KINDS.map((k, i) => [k, i]));
// trees by type (world/vegetation.js KINDS): rain tree, angsana and tembusu on the squares; on the estate greens those,
// flame of the forest and yellow flame, and a coconut palm now and then
const SQUARE_TREES = [0, 2, 3], ESTATE_TREES = [0, 0, 2, 3, 3, 1, 7, 4];
// clearances past a carriageway's kerb, a service road's edge and a footway's line: furniture, and a tree on a verge
const KERB = [4.0, 1.8, 2.4], VERGE = [2.5, 1.5, 2.0];
// what people walk round among the pieces landmarks set out (solid, but for the bar tables they sit at)
const PLACED_R = { barTable: 1.0, treeBed: 1.45, bench: 0.8, bin: 0.35 };
const HALL_FITTINGS = new Set(['stall', 'fan', 'trays']);

// ---------------------------------------------------------------- placement
/**
 * ctx (from the city builder): city, M (meta), maskAt, occAt, occMark(x, z, r), roadGrid + RG, chunk(x, z) -> chunk,
 * exclusions (landmark footprints: rings of [x, z]), clearings (landmark plazas: {x, z, r}), placed (pieces landmarks
 * set out themselves), pip(x, z, ring),
 * setTag(name), plant(x, z, type, scale, rot) (a tree), and what the building loop collected: shopFronts, piers,
 * shopGoods, shopBacks, hdbBlocks, colonnade, hawkerHalls ([cx, cz, ux, uz, L, Wd]: each hall's box). Returns { pieces: Float32Array of (kind, x, y, z, yaw, h), obstacles: Float32Array
 * of (x, z, radius, solid), counts }.
 */
export function buildStreetscape(ctx) {
  const { city, M, maskAt, occAt, occMark, roadGrid, RG, pip } = ctx;
  const K = new Kit(), pieces = [], out = [], counts = {};
  const put = (kind, x, z, yaw, h, r, solid, y = 0) => {
    pieces.push(KIND[kind], x, y, z, yaw, h);
    if (r > 0) { out.push(x, z, r, solid ? 1 : 0); occMark(x, z, r + 0.5); }
    counts[kind] = (counts[kind] || 0) + 1;
  };
  // something to walk round at local (lx, lz) of a piece placed at (x, z, yaw)
  const obstacle = (x, z, yaw, lx, lz, r, solid) => out.push(x + lx * Math.cos(yaw) + lz * Math.sin(yaw), z - lx * Math.sin(yaw) + lz * Math.cos(yaw), r, solid ? 1 : 0);
  // pieces a landmark sets out itself, on its own ground (Clarke Quay's bar terraces, Merlion Park's trees and
  // benches): [kind, x, z, yaw, h]; a raised bed gets its tree (a rain tree)
  for (const [kind, x, z, yaw, h] of ctx.placed) {
    put(kind, x, z, yaw, h, PLACED_R[kind] || 0, kind !== 'barTable' && kind in PLACED_R);
    if (kind === 'treeBed') ctx.plant(x, z, 0, 0.6 + h * 0.15, h * 6.283);
  }

  // carriageways keep the sidewalk line beside them (hw + 2 m) and a little more clear; footways keep their line clear
  // (`kerb`: how far past a carriageway's, a service road's and a footway's edge or line, before pad)
  const roadsClear = (x, z, pad, kerb = KERB) => {
    const gx = Math.floor(x / RG), gz = Math.floor(z / RG);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const l = roadGrid.get((gx + dx) * 100003 + gz + dz); if (!l) continue;
      for (let k = 0; k < l.length; k += 2) {
        const r = city.roads[l[k]], i = l[k + 1];
        const ax = r.p[i * 2], az = r.p[i * 2 + 1], vx = r.p[i * 2 + 2] - ax, vz = r.p[i * 2 + 3] - az, L2 = vx * vx + vz * vz || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / L2));
        const d = Math.hypot(x - ax - vx * t, z - az - vz * t);
        const need = r.c < 7 ? r.w / 2 + kerb[0] : r.c === 7 ? r.w / 2 + kerb[1] : kerb[2];
        if (d < need + pad) return false;
      }
    }
    return true;
  };
  // nothing but road `own` near (x, z): no junction, side road, crossing or footpath meeting its kerb there
  const kerbOnly = (x, z, own) => {
    const gx = Math.floor(x / RG), gz = Math.floor(z / RG);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const l = roadGrid.get((gx + dx) * 100003 + gz + dz); if (!l) continue;
      for (let k = 0; k < l.length; k += 2) {
        const r = city.roads[l[k]], i = l[k + 1]; if (r === own) continue;
        const ax = r.p[i * 2], az = r.p[i * 2 + 1], vx = r.p[i * 2 + 2] - ax, vz = r.p[i * 2 + 3] - az, L2 = vx * vx + vz * vz || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / L2));
        if (Math.hypot(x - ax - vx * t, z - az - vz * t) < (r.c < 8 ? r.w / 2 + 6 : 2.5)) return false;
      }
    }
    return true;
  };
  // landmark ground: their footprints (the city leaves those buildings out) and plazas, by 50 m cell
  const ZC = 50, zones = new Map();
  const zone = (x0, z0, x1, z1, item) => {
    for (let gx = Math.floor(x0 / ZC); gx <= Math.floor(x1 / ZC); gx++) for (let gz = Math.floor(z0 / ZC); gz <= Math.floor(z1 / ZC); gz++) {
      const k = gx * 100003 + gz; let a = zones.get(k); if (!a) zones.set(k, a = []); a.push(item);
    }
  };
  for (const ring of ctx.exclusions) {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const p of ring) { x0 = Math.min(x0, p[0]); z0 = Math.min(z0, p[1]); x1 = Math.max(x1, p[0]); z1 = Math.max(z1, p[1]); }
    zone(x0, z0, x1, z1, { ring });
  }
  for (const c of ctx.clearings) zone(c.x - c.r, c.z - c.r, c.x + c.r, c.z + c.r, c);
  // within r of a landmark's plaza or inside its footprint
  const landmark = (x, z, r) => {
    for (let gx = Math.floor((x - r) / ZC); gx <= Math.floor((x + r) / ZC); gx++) for (let gz = Math.floor((z - r) / ZC); gz <= Math.floor((z + r) / ZC); gz++) {
      const a = zones.get(gx * 100003 + gz); if (!a) continue;
      for (const c of a) if (c.ring ? pip(x, z, c.ring) : (x - c.x) ** 2 + (z - c.z) ** 2 < (c.r + r) ** 2) return true;
    }
    return false;
  };
  // free ground of radius r: land, nothing built or planted, no road, no landmark plaza
  // (`kerb`, `pad`: how far off the roads, see roadsClear)
  const free = (x, z, r, kerb = KERB, pad = r) => {
    if (maskAt(x, z) < 200 || occAt(x, z) >= 110) return false;
    for (let k = 0; k < 8; k++) {
      const a = k * Math.PI / 4, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
      if (occAt(px, pz) >= 110 || maskAt(px, pz) < 200) return false;
    }
    return roadsClear(x, z, pad, kerb) && !landmark(x, z, r);
  };
  // ...and a walking strip along the facades (shop doors, lobbies) left clear
  const offWalls = (x, z, d) => {
    for (let k = 0; k < 8; k++) if (occAt(x + Math.cos(k * Math.PI / 4) * d, z + Math.sin(k * Math.PI / 4) * d) === 255) return false;
    return true;
  };

  // what is around a point, rasterised at 8 m: 1 food (restaurants, cafes, food courts, bars) within 28 m,
  // 2 a shopfront within 16 m
  const NC = 8, NW = Math.ceil((M.xmax - M.xmin) / NC), NH = Math.ceil((M.zmax - M.zmin) / NC), around = new Uint8Array(NW * NH);
  const stamp = (x, z, r, bit) => {
    for (let j = Math.max(0, Math.floor((z - r - M.zmin) / NC)); j <= Math.min(NH - 1, Math.floor((z + r - M.zmin) / NC)); j++)
      for (let i = Math.max(0, Math.floor((x - r - M.xmin) / NC)); i <= Math.min(NW - 1, Math.floor((x + r - M.xmin) / NC)); i++)
        if ((M.xmin + (i + 0.5) * NC - x) ** 2 + (M.zmin + (j + 0.5) * NC - z) ** 2 < r * r) around[j * NW + i] |= bit;
  };
  const FOOD = new Set(['food_court', 'restaurant', 'cafe', 'fast_food', 'marketplace', 'bar', 'pub']);
  for (const p of city.pois) if (FOOD.has(p.k)) stamp(p.x, p.z, 28, 1);
  for (let i = 0; i < ctx.shopFronts.length; i += 2) stamp(ctx.shopFronts[i], ctx.shopFronts[i + 1], 16, 2);
  const aroundAt = (x, z) => { const i = Math.floor((x - M.xmin) / NC), j = Math.floor((z - M.zmin) / NC); return i < 0 || j < 0 || i >= NW || j >= NH ? 0 : around[j * NW + i]; };

  // open paving: ground mask B 255 plaza, 220 sidewalk, 150 the apron round buildings (200 is a car park)
  const paved = (x, z) => { const b = maskAt(x, z, 2); return b >= 140 && (b < 190 || b >= 215); };

  // ---- open paving: eating out near food and shopfronts, planters and benches elsewhere
  // (an integer hash per cell: ~600k cells, a sine-based one cost more than everything placed)
  const cellHash = (i, j, k) => { let v = Math.imul(i, 0x27d4eb2d) ^ Math.imul(j, 0x165667b1) ^ Math.imul(k, 0x2545f491); v = Math.imul(v ^ (v >>> 15), 0x85ebca6b); v ^= v >>> 13; v = Math.imul(v, 0xc2b2ae35); return ((v ^ (v >>> 16)) >>> 0) / 4294967296; };
  const S = 6.5, NI = Math.floor((M.xmax - M.xmin) / S), NJ = Math.floor((M.zmax - M.zmin) / S);
  for (let j = 0; j < NJ; j++) for (let i = 0; i < NI; i++) {
    const h = cellHash(i, j, 1); if (h >= 0.3) continue; // (no cell above that gets anything)
    const x = M.xmin + (i + 0.5) * S, z = M.zmin + (j + 0.5) * S;
    const px = x + (cellHash(i, j, 2) - 0.5) * S * 0.5, pz = z + (cellHash(i, j, 3) - 0.5) * S * 0.5;
    if (!paved(px, pz)) continue;
    const a = aroundAt(px, pz), food = (a & 1) > 0, shops = (a & 2) > 0;
    if ((food || shops) && h < (food ? 0.3 : 0.2)) {
      // a few tables in a loose row, some under an umbrella; now and then a pushcart beside them
      if (occAt(px, pz) >= 110 || !roadsClear(px, pz, -2.6)) continue; // (every table of the row would be too close to a road)
      const yaw = hash(px, pz) * Math.PI, ux = Math.sin(yaw + Math.PI / 2), uz = Math.cos(yaw + Math.PI / 2);
      const n = 2 + Math.floor(hash(pz, px) * 3);
      for (let k = 0; k < n; k++) {
        const tx = px + ux * (k - (n - 1) / 2) * 2.5, tz = pz + uz * (k - (n - 1) / 2) * 2.5, hk = hash(tx, tz);
        if (!offWalls(tx, tz, 2.0) || !free(tx, tz, 1.15)) continue;
        put('kopitiam', tx, tz, yaw + hk, hk, 1.0, false);
        if (hk < 0.4) put('umbrella', tx, tz, hk * 6, hk * 2.5, 0, false);
      }
      if (h < 0.06 && offWalls(px + uz * 2.6, pz - ux * 2.6, 2.0) && free(px + uz * 2.6, pz - ux * 2.6, 1.1)) put('cart', px + uz * 2.6, pz - ux * 2.6, yaw, h * 9, 1.0, true);
    } else if (h < (maskAt(px, pz, 2) >= 250 ? 0.11 : 0.06)) {
      const yaw = Math.round(hash(pz, x) * 4) * Math.PI / 2;
      if (!offWalls(px, pz, 2.0) || !free(px, pz, 1.2)) continue;
      put('planter', px, pz, yaw, hash(px + 5, pz), 0.85, true);
      const bx = px + Math.sin(yaw) * 1.35, bz = pz + Math.cos(yaw) * 1.35;
      if (h < 0.06 && free(bx, bz, 0.9)) put('bench', bx, bz, yaw, 0, 0.8, true);
    }
  }
  // ---- shared bikes parked by MRT exits and bus stops
  for (const p of city.pois) {
    if (p.k !== 'subway_entrance' && p.k !== 'bus_stop') continue;
    const h = hash(p.x * 1.3, p.z * 0.7); if (h > 0.45) continue;
    for (let k = 0; k < 6; k++) {
      const a = (h * 7 + k) * 1.1, d = 5 + k * 1.5, x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d;
      if (!paved(x, z) || !free(x, z, 1.6)) continue;
      put('bikes', x, z, a, h * 2.2, 1.4, true); break;
    }
  }
  // ---- shophouses: potted plants by the five-foot-way piers, aircon condensers on the back walls
  for (const f of ctx.piers) {
    const h = hash(f[0] * 1.7, f[1] * 2.9); if (h > 0.28) continue;
    put('pot', f[0], f[1], h * 9, h * 3.5, 0, false, 0.12); // (on the five-foot-way's raised floor)
  }
  for (const [x, z, yaw] of ctx.shopGoods) {
    const h = hash(x * 2.1, z * 1.3); if (h > 0.5) continue;
    put('goods', x, z, yaw, h * 1.99, 0, false, 0.12);
  }
  for (const w of ctx.shopBacks) {
    const [px, pz, qx, qz, nx, nz, y0, fh, floors] = w, len = Math.hypot(qx - px, qz - pz), units = Math.max(1, Math.round(len / 5.5));
    const yaw = Math.atan2(nx, nz);
    for (let u = 0; u < units; u++) for (let f = 0; f < floors; f++) {
      const h = hash(px + u * 3.1 + f * 7.7, pz + u * 1.3); if (h > 0.45) continue;
      const t = (u + 0.25 + h * 1.1) / units, x = px + (qx - px) * t + nx * 0.02, z = pz + (qz - pz) * t + nz * 0.02;
      put('condenser', x, z, yaw, 0, 0, false, y0 + f * fh + (f ? 0.5 : 2.6));
    }
  }

  // ---- HDB estates: void-deck tables, linkways between neighbouring blocks, a playground + fitness corner per precinct
  // (the builder's own pieces: void-deck tables, bikes and benches; a hawker hall's fixed tables with their stool colour
  // and chope, its stalls, fans and tray returns, which have colliders of their own or hang overhead)
  for (const [x, z, yaw, kind, h, y] of ctx.colonnade) put(kind, x, z, yaw, h ?? hash(x, z), HALL_FITTINGS.has(kind) ? 0 : 1.0, kind !== 'kopitiam', y);
  // ---- hawker centres' forecourts: a beer-brand umbrella or two over tables out front, the regulars' bicycles on one
  // side, a drinks pushcart at an end (on paving, clear of the eaves)
  for (const [cx, cz, ux, uz, L, Wd] of ctx.hawkerHalls) {
    const vx = -uz, vz = ux, h0 = hash(cx, cz), out = Wd / 2 + 4.6;
    const spot = (a, b, r) => { const x = cx + ux * a + vx * b, z = cz + uz * a + vz * b; return paved(x, z) && offWalls(x, z, 2.2) && free(x, z, r) ? [x, z] : null; };
    for (const side of [-1, 1]) {
      let n = 0;
      for (let a = -L / 2 + 3; a < L / 2 - 3 && n < 3; a += 3.2) {
        const p = spot(a, side * out, 1.2); if (!p) continue;
        const yaw = Math.atan2(vx * side, vz * side), hk = hash(p[0], p[1]);
        if ((side > 0) === (h0 < 0.5)) { put('kopitiam', p[0], p[1], yaw + hk, hk, 1.0, false); if (n < 2) put('umbrella', p[0], p[1], hk * 6, (h0 * 4 + n) % 4 / 4 + 0.1, 0, false); }
        else put('cycles', p[0], p[1], yaw + Math.PI / 2, hk, 1.4, true);
        n++;
      }
    }
    const e = h0 < 0.5 ? 1 : -1, p = spot(e * (L / 2 + 4.2), 0, 1.1);
    if (p) put('cart', p[0], p[1], Math.atan2(ux, uz), h0 * 0.99, 1.0, true);
  }
  const B = ctx.hdbBlocks;
  // nothing built or planted in the way and no carriageway crossed (footways are fine: the linkway shelters one)
  const linkClear = (ax, az, bx, bz) => {
    const L = Math.hypot(bx - ax, bz - az), n = Math.ceil(L / 1.5);
    // (the grid lookups along all of it first: most ways that fail meet something there, before any road is measured)
    for (let k = 0; k <= n; k++) { const x = ax + (bx - ax) * k / n, z = az + (bz - az) * k / n; if (occAt(x, z) >= 110 || maskAt(x, z) < 200) return false; }
    for (let k = 0; k <= n; k++) { const x = ax + (bx - ax) * k / n, z = az + (bz - az) * k / n; if (!roadsClear(x, z, -3.5) || landmark(x, z, 0)) return false; }
    return true;
  };
  // closest pair of points between two outlines (vertex of one to edge of the other)
  const closest = (A, Bq) => {
    let best = null;
    for (const [P, Q, flip] of [[A, Bq, false], [Bq, A, true]]) for (const v of P) for (let i = 0; i < Q.length; i++) {
      const a = Q[i], b = Q[(i + 1) % Q.length], vx = b[0] - a[0], vz = b[1] - a[1], L2 = vx * vx + vz * vz || 1;
      const t = Math.max(0, Math.min(1, ((v[0] - a[0]) * vx + (v[1] - a[1]) * vz) / L2)), x = a[0] + vx * t, z = a[1] + vz * t, d = Math.hypot(v[0] - x, v[1] - z);
      if (!best || d < best.d) best = flip ? { d, ax: x, az: z, bx: v[0], bz: v[1] } : { d, ax: v[0], az: v[1], bx: x, bz: z };
    }
    return best;
  };
  const linked = new Set();
  for (let i = 0; i < B.length; i++) {
    let best = null, bj = -1;
    for (let j = 0; j < B.length; j++) {
      if (j === i || Math.hypot(B[i].cx - B[j].cx, B[i].cz - B[j].cz) > 90) continue;
      const c = closest(B[i].ring, B[j].ring); if (c.d < 6 || c.d > 42) continue;
      if (!best || c.d < best.d) { best = c; bj = j; }
    }
    if (!best || linked.has(Math.min(i, bj) * 100000 + Math.max(i, bj))) continue;
    // from the edge of one void deck to the other's
    const dx = best.bx - best.ax, dz = best.bz - best.az, L = Math.hypot(dx, dz), ux = dx / L, uz = dz / L;
    if (!linkClear(best.ax + ux * 3.5, best.az + uz * 3.5, best.bx - ux * 3.5, best.bz - uz * 3.5)) continue;
    linked.add(Math.min(i, bj) * 100000 + Math.max(i, bj));
    ctx.setTag('s.linkway');
    linkway(K.at(ctx.chunk(best.ax + dx / 2, best.az + dz / 2).structNear, best.ax - ux * 0.1, 0, best.az - uz * 0.1, Math.atan2(dx, dz)), L + 0.2, pick(C.linkRoof, hash(best.ax, best.az)));
    counts.linkway = (counts.linkway || 0) + 1;
  }
  // estates: blocks within 80 m of each other
  const est = B.map((_, i) => i), root = i => (est[i] === i ? i : (est[i] = root(est[i])));
  for (let i = 0; i < B.length; i++) for (let j = i + 1; j < B.length; j++) if (Math.hypot(B[i].cx - B[j].cx, B[i].cz - B[j].cz) < 80) est[root(i)] = root(j);
  const groups = new Map(); B.forEach((b, i) => { const r = root(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(b); });
  // a rectangle hx x hz turned to yaw, clear all over (ground, buildings, trees, roads, footways)
  const rectFree = (x, z, yaw, hx, hz) => {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    for (let a = -hx; a <= hx + 0.01; a += 2) for (let b = -hz; b <= hz + 0.01; b += 2) {
      const px = x + a * c + b * s, pz = z - a * s + b * c;
      if (occAt(px, pz) >= 110 || maskAt(px, pz) < 200 || maskAt(px, pz, 2) === 200 || landmark(px, pz, 0)) return false;
    }
    return roadsClear(x, z, Math.hypot(hx, hz) - 2.4);
  };
  const spot = (cx, cz, yaw, hx, hz) => {
    for (let r = 8; r < 130; r += 5) for (let k = 0, n = Math.ceil(r / 3); k < n; k++) {
      const a = (k / n + hash(cx, cz)) * Math.PI * 2, x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      if (rectFree(x, z, yaw, hx, hz)) return [x, z];
    }
    return null;
  };
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    let cx = 0, cz = 0; for (const b of g) { cx += b.cx / g.length; cz += b.cz / g.length; }
    const yaw = Math.atan2(g[0].ux, g[0].uz);
    // each precinct (the estate's blocks by 150 m cell, two or more; else the estate) its own playground and fitness
    // corner near its middle
    const cells = new Map();
    for (const b of g) { const k = Math.floor(b.cx / 150) * 100003 + Math.floor(b.cz / 150); if (!cells.has(k)) cells.set(k, []); cells.get(k).push(b); }
    const precincts = [...cells.values()].filter(p => p.length >= 2);
    let fc = null;
    for (const p of precincts.length ? precincts : [g]) {
      let px = 0, pz = 0; for (const b of p) { px += b.cx / p.length; pz += b.cz / p.length; }
      const pg = spot(px, pz, yaw, 7.2, 5.7);
      if (pg) {
        put('playground', pg[0], pg[1], yaw, hash(px, pz), 0, false); occMark(pg[0], pg[1], 7.5);
        obstacle(pg[0], pg[1], yaw, 0, 0, 1.7, true); obstacle(pg[0], pg[1], yaw, 2.4, 0, 1.0, false); obstacle(pg[0], pg[1], yaw, -3.6, 2.8, 1.6, false);
      }
      fc = spot(pg ? pg[0] : px, pg ? pg[1] : pz, yaw, 4.3, 2.8);
      if (fc) {
        put('fitness', fc[0], fc[1], yaw, hash(pz, px), 0, false); occMark(fc[0], fc[1], 4.5);
        obstacle(fc[0], fc[1], yaw, -2.3, -1.2, 0.9, false); obstacle(fc[0], fc[1], yaw, 0.1, 0.5, 1.0, false); obstacle(fc[0], fc[1], yaw, 2.4, -0.4, 1.0, false);
      }
    }
    // now and then a tent beside a block: a wake (most evenings somewhere in the heartland) or a void-deck wedding
    const ht = hash(cx * 0.7, cz * 1.3);
    const tt = ht < 0.4 ? spot(fc ? fc[0] : cx, fc ? fc[1] : cz, yaw, 4.8, 3.4) : null;
    if (tt) { put('tent', tt[0], tt[1], yaw, ht < 0.26 ? 0.25 : 0.75, 0, false); occMark(tt[0], tt[1], 5.5); obstacle(tt[0], tt[1], yaw, 0, 0, 3.4, false); }
  }

  // ---- big squares (~400 m² and more of plaza or forecourt paving, sidewalks apart), dressed the Singapore way: a tree
  // every 13 m (rain trees, angsana or tembusu, in grates or raised granite beds people sit on) at least 3.5 m in from
  // the paving's edge, paired benches back to back under some with a bin by them, planters between, a shelter in the
  // larger ones and a night market's rows of stalls in some of the largest (world/streetfurniture.js puts those out after
  // dark); bollards along the kerb in front of them (below). The squares are the paving pass's cells, flood-filled.
  const sq = new Uint8Array(NI * NJ);
  const paving = (x, z) => { const b = maskAt(x, z, 2); return (b >= 250 || (b >= 140 && b < 190)) && maskAt(x, z) >= 200; };
  {
    const cells = [], DI = [1, -1, 0, 0], DJ = [0, 0, 1, -1];
    const cx0 = i => M.xmin + (i + 0.5) * S, cz0 = j => M.zmin + (j + 0.5) * S;
    for (let j = 0; j < NJ; j++) for (let i = 0; i < NI; i++) {
      const x = cx0(i), z = cz0(j);
      // (1 forecourt, 5 plaza; | 2 once visited, | 8 part of a big square)
      if (paving(x, z) && occAt(x, z) < 110) sq[j * NI + i] = maskAt(x, z, 2) >= 250 ? 5 : 1;
    }
    const inSq = (i, j) => i >= 0 && j >= 0 && i < NI && j < NJ && sq[j * NI + i] > 0;
    // (r m in from the edge of the paving, nothing built there)
    const inside = (x, z, r) => { for (let k = 0; k < 8; k++) { const px = x + Math.cos(k * Math.PI / 4) * r, pz = z + Math.sin(k * Math.PI / 4) * r; if (!paving(px, pz) || occAt(px, pz) === 255) return false; } return true; };
    // a small square or a building's apron (~130-420 m²): a tree in a raised bed near its middle, and round its edge two
    // or three of a rack of shared bikes, the blue recycling bin, a delivery rider's parked bicycle, a bench
    const SMALL = ['bikes', 'recycle', 'delivery', 'bench', 'delivery'], SMALL_R = { bikes: 1.4, recycle: 0.6, delivery: 0.8, bench: 0.8 };
    const dressSmall = cells => {
      for (const c of cells) sq[c] |= 16;
      const i0 = cells[0] % NI, j0 = (cells[0] - i0) / NI, hs = cellHash(i0, j0, 21);
      let mx = 0, mz = 0;
      for (const c of cells) { mx += cx0(c % NI) / cells.length; mz += cz0((c - c % NI) / NI) / cells.length; }
      const byMiddle = cells.map(c => { const x = cx0(c % NI), z = cz0((c - c % NI) / NI); return [Math.hypot(x - mx, z - mz), x, z]; }).sort((a, b) => a[0] - b[0]);
      for (let k = 0; k < Math.min(4, byMiddle.length); k++) {
        const [, x, z] = byMiddle[k];
        if (!inside(x, z, 1.8) || !offWalls(x, z, 2.6) || !free(x, z, 1.6)) continue;
        ctx.plant(x, z, SQUARE_TREES[1 + Math.floor(hs * 2)], 0.42 + hs * 0.12, hs * 6.283);
        put('treeBed', x, z, Math.floor(hs * 8) * Math.PI / 2, hs, 1.45, true);
        break;
      }
      // (the rim: cells with a side out of the square, the farthest from the middle first)
      let placed = 0, want = 2 + Math.floor(hs * 2), next = Math.floor(hs * 97);
      for (let k = byMiddle.length - 1; k >= 0 && placed < want; k--) {
        const [, x, z] = byMiddle[k], i = Math.floor((x - M.xmin) / S), j = Math.floor((z - M.zmin) / S);
        if (inSq(i + 1, j) && inSq(i - 1, j) && inSq(i, j + 1) && inSq(i, j - 1)) continue;
        const kind = SMALL[next % SMALL.length], r = SMALL_R[kind], yaw = Math.round(cellHash(i, j, 23) * 4) * Math.PI / 2;
        if (!offWalls(x, z, 1.6) || !free(x, z, r + 0.3)) continue;
        put(kind, x, z, yaw, cellHash(i, j, 24), r, true);
        placed++; next++;
      }
    };
    for (let c0 = 0; c0 < sq.length; c0++) {
      if (!sq[c0] || sq[c0] & 2) continue;
      cells.length = 0; sq[c0] |= 2; cells.push(c0);
      for (let k = 0; k < cells.length; k++) {
        const i = cells[k] % NI, j = (cells[k] - i) / NI;
        for (let d = 0; d < 4; d++) { const ni = i + DI[d], nj = j + DJ[d], n = nj * NI + ni; if (ni >= 0 && nj >= 0 && ni < NI && nj < NJ && sq[n] && !(sq[n] & 2)) { sq[n] |= 2; cells.push(n); } }
      }
      if (cells.length < 10) { if (cells.length >= 3) dressSmall(cells); continue; }
      for (const c of cells) sq[c] |= 8;
      // one species, one kind of bed and one grid phase per square
      const i0 = cells[0] % NI, j0 = (cells[0] - i0) / NI, hs = cellHash(i0, j0, 7), oi = Math.floor(hs * 2), oj = Math.floor(hash(i0, j0) * 2);
      const type = SQUARE_TREES[Math.floor(hs * SQUARE_TREES.length)], bed = cellHash(i0, j0, 11) < 0.5;
      let mx = 0, mz = 0;
      for (const c of cells) { const i = c % NI; mx += cx0(i) / cells.length; mz += cz0((c - i) / NI) / cells.length; }
      // a night market down the square's long axis (every big square, most of the large ones), laid out before the trees
      // so its rows run unbroken: two rows of stalls shoulder to shoulder facing each other across a 3 m aisle (a
      // pushcart at each end); the strip is clear paving by day (world/streetfurniture.js puts the stalls out at dusk)
      if (cells.length >= 60 && !(cells.length < 90 && hash(mx, mz) > 0.6)) {
        let sxx = 0, szz = 0, sxz = 0;
        for (const c of cells) { const i = c % NI, j = (c - i) / NI, dx = cx0(i) - mx, dz = cz0(j) - mz; sxx += dx * dx; szz += dz * dz; sxz += dx * dz; }
        const th = 0.5 * Math.atan2(2 * sxz, sxx - szz), ax = Math.cos(th), az = Math.sin(th), yaw = Math.atan2(ax, az), off = PASAR.AISLE / 2 + 1.5;
        const spots = [];
        for (let k = -7; k <= 7; k++) for (const side of [-1, 1]) {
          const x = mx + ax * k * PASAR.PITCH - az * side * off, z = mz + az * k * PASAR.PITCH + ax * side * off, face = yaw + (side > 0 ? Math.PI / 2 : -Math.PI / 2);
          if (inside(x, z, 1.9) && rectFree(x, z, face, 1.5, 1.5)) spots.push(x, z, face, k);
        }
        if (spots.length >= 24) {
          // (the stalls go in once all are chosen: each one's clearance would keep its neighbour out)
          let kmin = 7, kmax = -7;
          for (let n = 0; n < spots.length; n += 4) {
            const x = spots[n], z = spots[n + 1], face = spots[n + 2];
            put('pasar', x, z, face, hash(x, z), 0, false); obstacle(x, z, face, 0, -0.2, 1.6, false); kmin = Math.min(kmin, spots[n + 3]); kmax = Math.max(kmax, spots[n + 3]);
          }
          for (let n = 0; n < spots.length; n += 4) occMark(spots[n], spots[n + 1], 2.2);
          for (let k = kmin; k <= kmax; k++) occMark(mx + ax * k * PASAR.PITCH, mz + az * k * PASAR.PITCH, 1.6); // (the aisle)
          for (const e of [-1, 1]) { const t = (e > 0 ? kmax + 1.4 : kmin - 1.4) * PASAR.PITCH, x = mx + ax * t, z = mz + az * t; if (inside(x, z, 2) && free(x, z, 1.1)) put('cart', x, z, yaw, hash(x, z) * 0.99, 1.0, true); }
        }
      }
      for (const c of cells) {
        const i = c % NI, j = (c - i) / NI, x = cx0(i), z = cz0(j), hc = cellHash(i, j, 9);
        if ((i + oi) % 2 === 0 && (j + oj) % 2 === 0) {
          if (!inside(x, z, 3.5) || !offWalls(x, z, 3) || !free(x, z, 1.8)) continue;
          // under some, benches back to back across the tree (facing out) and a bin at the end of one: their ground is
          // looked at before the tree claims what's round it
          const a = Math.floor(hc * 40) * Math.PI / 2, d = bed ? 2.0 : 1.9, ux = Math.sin(a), uz = Math.cos(a), bx = x + ux * d + uz * 1.3, bz = z + uz * d - ux * 1.3;
          const seats = hc < 0.3 && free(x + ux * d, z + uz * d, 0.9) && free(x - ux * d, z - uz * d, 0.9), bin = seats && hc < 0.2 && free(bx, bz, 0.5);
          ctx.plant(x, z, type, (type === 0 ? 0.5 : 0.62) + hc * 0.16, hc * 6.283);
          put(bed ? 'treeBed' : 'grate', x, z, Math.floor(hc * 8) * Math.PI / 2, hc, bed ? 1.45 : 0, bed);
          if (seats) { put('bench', x + ux * d, z + uz * d, a, 0, 0.8, true); put('bench', x - ux * d, z - uz * d, a + Math.PI, 0, 0.8, true); }
          if (bin) put('bin', bx, bz, a, hash(bx, bz), 0.35, true);
        } else if ((i + oi) % 2 === 1 && (j + oj) % 2 === 1 && hc < 0.3 && offWalls(x, z, 2.5) && free(x, z, 1.3)) put('planter', x, z, Math.round(hc * 13) * Math.PI / 2, hash(x + 5, z), 0.85, true);
      }
      // a rack of shared bikes at the square's edge (on its rim cells, the first that's free)
      if (cells.length >= 20) for (let k = 0, n = 0; k < cells.length && n < 1; k++) {
        const c = cells[(k * 7919) % cells.length], i = c % NI, j = (c - i) / NI, x = cx0(i), z = cz0(j);
        if (inSq(i + 1, j) && inSq(i - 1, j) && inSq(i, j + 1) && inSq(i, j - 1)) continue;
        const a = cellHash(i, j, 13) * Math.PI;
        if (offWalls(x, z, 2) && free(x, z, 1.6)) { put('bikes', x, z, a, cellHash(i, j, 14), 1.4, true); n++; }
      }
      if (cells.length < 36) continue;
      // a shelter near the middle of the square (the cells nearest it tried first)
      const near = cells.map(c => { const i = c % NI, j = (c - i) / NI; return [Math.hypot(cx0(i) - mx, cz0(j) - mz), cx0(i), cz0(j)]; }).sort((a, b) => a[0] - b[0]);
      for (let k = 0; k < Math.min(24, near.length); k++) {
        const [, x, z] = near[k];
        if (!rectFree(x, z, 0, 2.4, 1.8)) continue;
        put('shelter', x, z, 0, 0, 0, false); occMark(x, z, 3);
        for (const sx of [-1.9, 1.9]) for (const sz of [-1.3, 1.3]) obstacle(x, z, 0, sx, sz, 0.3, true);
        break;
      }
    }
  }
  // ---- bollards along the kerb where a big square comes up to the carriageway (every 2.4 m, clear of junctions,
  // crossings and footpaths)
  {
    const big = (x, z) => { const i = Math.floor((x - M.xmin) / S), j = Math.floor((z - M.zmin) / S); return i >= 0 && j >= 0 && i < NI && j < NJ && (sq[j * NI + i] & 24) > 0; };
    for (const r of city.roads) {
      if (r.c > 5 || r.b || r.y) continue;
      const hw = r.w / 2;
      for (let i = 0; i + 3 < r.p.length; i += 2) {
        const ax = r.p[i], az = r.p[i + 1], dx = r.p[i + 2] - ax, dz = r.p[i + 3] - az, L = Math.hypot(dx, dz);
        if (L < 6) continue;
        const ux = dx / L, uz = dz / L;
        for (const side of [-1, 1]) {
          const nx = -uz * side, nz = ux * side;
          for (let t = 3; t < L - 3; t += 2.4) {
            const x = ax + ux * t + nx * (hw + 0.5), z = az + uz * t + nz * (hw + 0.5);
            if (!big(x + nx * 4.5, z + nz * 4.5) || !big(x + nx * 7, z + nz * 7) || occAt(x, z) >= 110 || landmark(x, z, 1) || !kerbOnly(x, z, r)) continue;
            put('bollard', x, z, 0, 0, 0.15, true);
          }
        }
      }
    }
  }

  // ---- estates: a covered linkway from each block's void deck out to its bus stop, the road or the car park (the
  // HDB's sheltered way home), then mature trees on a jittered ~12 m grid over the greens between the blocks
  {
    const stops = city.pois.filter(p => p.k === 'bus_stop');
    // the nearest carriageway point within r of (x, z): { x, z, hw, d } (service roads too: they reach the car parks)
    const nearestRoad = (x, z, r) => {
      let best = null; const gx = Math.floor(x / RG), gz = Math.floor(z / RG), n = Math.ceil(r / RG);
      for (let dx = -n; dx <= n; dx++) for (let dz = -n; dz <= n; dz++) {
        const l = roadGrid.get((gx + dx) * 100003 + gz + dz); if (!l) continue;
        for (let k = 0; k < l.length; k += 2) {
          const rd = city.roads[l[k]], i = l[k + 1]; if (rd.c > 7 || rd.c === 6) continue;
          const ax = rd.p[i * 2], az = rd.p[i * 2 + 1], vx = rd.p[i * 2 + 2] - ax, vz = rd.p[i * 2 + 3] - az, L2 = vx * vx + vz * vz || 1;
          const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / L2)), px = ax + vx * t, pz = az + vz * t, d = Math.hypot(x - px, z - pz);
          if (d < r && (!best || d < best.d)) best = { x: px, z: pz, hw: rd.w / 2, d };
        }
      }
      return best;
    };
    for (const b of B) {
      // where to: the bus stop (behind its shelter), else the road (onto the pavement), else the car park's edge
      let tx = 0, tz = 0, back = 0, best = null;
      for (const st of stops) { const d = Math.hypot(st.x - b.cx, st.z - b.cz); if (d < 90 && (!best || d < best.d)) best = { x: st.x, z: st.z, d }; }
      if (best) { const rd = nearestRoad(best.x, best.z, 14); if (rd) { tx = rd.x; tz = rd.z; back = rd.hw + 4.2; } else best = null; }
      if (!best) { const rd = nearestRoad(b.cx, b.cz, 80); if (rd) { tx = rd.x; tz = rd.z; back = rd.hw + 1.2; best = rd; } }
      if (!best) continue;
      // straight out from the nearest face, or slid along the kerb until it passes between the roadside trees
      const c0 = closest(b.ring, [[tx, tz]]), px = -(tz - c0.az), pz = tx - c0.ax, pl = Math.hypot(px, pz) || 1;
      let c = null, L = 0, ux = 0, uz = 0;
      for (const slide of [0, 3, -3, 6, -6, 9, -9]) {
        const qx = tx + px / pl * slide, qz = tz + pz / pl * slide, cc = closest(b.ring, [[qx, qz]]), dx = qx - cc.ax, dz = qz - cc.az, D = Math.hypot(dx, dz);
        if (D - back < 8 || D - back > 70) continue;
        const vx = dx / D, vz = dz / D;
        if (linkClear(cc.ax + vx * 3.5, cc.az + vz * 3.5, cc.ax + vx * (D - back), cc.az + vz * (D - back))) { c = cc; L = D - back; ux = vx; uz = vz; break; }
      }
      if (!c) continue;
      const sx = c.ax - ux * 0.1, sz = c.az - uz * 0.1;
      ctx.setTag('s.linkway');
      linkway(K.at(ctx.chunk(sx + ux * L / 2, sz + uz * L / 2).structNear, sx, 0, sz, Math.atan2(ux, uz)), L + 0.1, pick(C.linkRoof, hash(b.cx, b.cz)));
      for (let t = 0; t <= L; t += 2.5) occMark(sx + ux * t, sz + uz * t, 1.6);
      counts.linkway = (counts.linkway || 0) + 1;
    }
    for (const g of groups.values()) {
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (const b of g) for (const [x, z] of b.ring) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
      const G = 12.5;
      for (let gz = Math.floor((z0 - 30) / G); gz <= Math.floor((z1 + 30) / G); gz++) for (let gx = Math.floor((x0 - 30) / G); gx <= Math.floor((x1 + 30) / G); gx++) {
        const h = cellHash(gx, gz, 21); if (h > 0.8) continue;
        const x = (gx + 0.5) * G + (cellHash(gx, gz, 22) - 0.5) * 5, z = (gz + 0.5) * G + (cellHash(gx, gz, 23) - 0.5) * 5;
        // on the green (land, not paved), clear of the blocks' walls and everything planted or put out, on the verges
        // of the roads and paths
        if (maskAt(x, z, 2) >= 140 || !offWalls(x, z, 5) || !free(x, z, 1.6, VERGE, 0)) continue;
        ctx.plant(x, z, ESTATE_TREES[Math.floor(h / 0.8 * ESTATE_TREES.length)], 0.85 + cellHash(gx, gz, 24) * 0.3, h * 7.9);
        counts.estateTree = (counts.estateTree || 0) + 1;
      }
    }
  }
  return { pieces: new Float32Array(pieces), obstacles: new Float32Array(out), counts };
}
