// Builds one tile of the outer world (world/island.js) off the main thread: fetches public/data/island/t<i>_<j>.bin
// (world/islandFormat.js), and returns GPU-ready geometry in the city builder's own vertex layouts (so the city's
// facade, roof, road and ground programs draw it), the tile's facade records, its ground mask texture, and its
// colliders: a ground height field at the mask's 4 m and one mesh for its buildings. Also triangulates the far land.
import earcut from 'earcut';
import { STYLE, hash1, wallRuns, c3, srgbToLin, mixc, PAL, PAL_OLD, ROOF_DEFAULT, FLAT_CONCRETES, pick } from './buildingLook.js';
import { ISLAND_FORMAT, ISLAND_TILE, ISLAND_RES, BLD, PIECE, MASK } from '../islandFormat.js';
import { WATER_LEVEL } from '../../core/constants.js';

const T = ISLAND_TILE, RES = ISLAND_RES;
const LANE_W = 3.3;

/** a growable typed array */
class Buf {
  constructor(T = Float32Array, n = 4096) { this.a = new T(n); this.n = 0; }
  room(k) { if (this.n + k > this.a.length) { let s = this.a.length * 2; while (s < this.n + k) s *= 2; const b = new this.a.constructor(s); b.set(this.a.subarray(0, this.n)); this.a = b; } }
  p1(x) { this.room(1); this.a[this.n++] = x; }
  p2(x, y) { this.room(2); const a = this.a, n = this.n; a[n] = x; a[n + 1] = y; this.n = n + 2; }
  p3(x, y, z) { this.room(3); const a = this.a, n = this.n; a[n] = x; a[n + 1] = y; a[n + 2] = z; this.n = n + 3; }
  p4(x, y, z, w) { this.room(4); const a = this.a, n = this.n; a[n] = x; a[n + 1] = y; a[n + 2] = z; a[n + 3] = w; this.n = n + 4; }
  out() { return this.a.slice(0, this.n); }
}
const qc = x => Math.round(x <= 0 ? 0 : x >= 1 ? 65535 : x * 65535);
const qn = (x, M) => Math.round((x > 1 ? 1 : x < -1 ? -1 : x) * M);

/** geometry in one of the city builder's layouts (cityBuilder.worker.js Geo): position, packed normal (8-bit, or
 *  16-bit for facades) and colour (16-bit, roofs halved), plus the layout's own float attributes */
class Geo {
  constructor(extra, { fine = false, color = true, colorScale = 1 } = {}) {
    this.pos = new Buf(); this.nrm = new Buf(fine ? Int16Array : Int8Array); this.nM = fine ? 32767 : 127;
    this.col = color ? new Buf(Uint16Array) : null; this.cS = colorScale;
    this.extra = Object.fromEntries(Object.entries(extra).map(([k, n]) => [k, { n, b: new Buf() }]));
    this.idx = new Buf(Uint32Array); this.vc = 0;
  }
  v(x, y, z, nx, ny, nz, c) {
    this.pos.p3(x, y, z); this.nrm.p4(qn(nx, this.nM), qn(ny, this.nM), qn(nz, this.nM), 0);
    if (this.col) { const s = this.cS; this.col.p4(qc(c[0] * s), qc(c[1] * s), qc(c[2] * s), 65535); }
    return this.vc++;
  }
  tri(a, b, c) { this.idx.p3(a, b, c); }
  out(transfer) {
    if (!this.vc) return null;
    const attributes = { position: { array: this.pos.out(), itemSize: 3 }, normal: { array: this.nrm.out(), itemSize: 4, normalized: true } };
    if (this.col) attributes.color = { array: this.col.out(), itemSize: 4, normalized: true };
    for (const [k, { n, b }] of Object.entries(this.extra)) attributes[k] = { array: b.out(), itemSize: n };
    const index = this.idx.out();
    for (const a of Object.values(attributes)) transfer.push(a.array.buffer);
    transfer.push(index.buffer);
    return { attributes, index };
  }
}

async function fetchBytes(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  // (a server that sent it with Content-Encoding: gzip has inflated it already)
  if (buf[0] !== 0x1f || buf[1] !== 0x8b) return buf;
  return new Uint8Array(await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}

const al4 = n => Math.ceil(n / 4) * 4;
function parseTile(raw) {
  const H = new Uint32Array(raw.buffer, raw.byteOffset, ISLAND_FORMAT.headWords);
  if (H[0] !== ISLAND_FORMAT.magic || H[1] !== ISLAND_FORMAT.version) throw new Error('island tile: unknown format');
  const [, , nB, nBV, nP, nPV, nS, nSV, size] = H, B = raw.buffer, dv = new DataView(B, raw.byteOffset);
  let o = ISLAND_FORMAT.headWords * 4;
  const t = { nB, nP, nS, size, dv };
  t.bRec = o; o += nB * BLD.bytes;
  t.bV = new Int16Array(B, raw.byteOffset + o, nBV * 2); o += nBV * 4;
  t.pRec = o; o += nP * PIECE.bytes;
  t.pV = new Int16Array(B, raw.byteOffset + o, nPV * 2); o += nPV * 4;
  t.pJ = new Uint8Array(B, raw.byteOffset + o, nPV); o += al4(nPV);
  t.sRec = o; o += nS * 8;
  t.sV = new Int16Array(B, raw.byteOffset + o, nSV * 2); o += nSV * 4;
  t.cls = size ? new Uint8Array(B, raw.byteOffset + o, size * size) : null;
  return t;
}

const PALETTE = { [STYLE.glass]: PAL.glass, [STYLE.office]: PAL.office, [STYLE.resi]: PAL.resi, [STYLE.hdb]: PAL.hdb, [STYLE.shophouse]: PAL.shophouse, [STYLE.civic]: PAL.civic, [STYLE.industrial]: PAL.industrial, [STYLE.parking]: PAL.parking, [STYLE.station]: PAL.station, [STYLE.canopy]: PAL.canopy };
const FLOOR_H = { [STYLE.shophouse]: 3.9, [STYLE.glass]: 4.1, [STYLE.office]: 3.9, [STYLE.parking]: 3.0, [STYLE.hdb]: 2.85, [STYLE.civic]: 5.0 };

/** walls (facade records per wall run), flat roofs and their collider triangles: the city builder's plain block, its
 *  colours dealt as the builder deals them by the OSM id */
function buildBuildings(t, ox, oz, transfer, phys) {
  const walls = new Geo({ aWall: 2, aRec: 1 }, { fine: true }), roofs = new Geo({ aRoof: 4 }, { colorScale: 0.5 });
  const recs = new Buf(Float32Array, 8 * 1024);
  let rec = -1, lastKey = '';
  const record = (f1, f2) => {
    const k = `${f1[0]},${f1[1]},${f1[2]},${f1[3]},${f2[0]},${f2[1]},${f2[3]}`;
    if (k !== lastKey) { lastKey = k; rec = recs.n / 8; recs.p4(f1[0], f1[1], f1[2], f1[3]); recs.p4(f2[0], f2[1], f2[2], f2[3]); }
    return rec;
  };
  const { dv, bV } = t;
  let vo = 0;
  const ring = [];
  for (let b = 0; b < t.nB; b++) {
    const o = t.bRec + b * BLD.bytes, n = dv.getUint16(o, true);
    const top = dv.getUint16(o + 2, true) / 10, base = dv.getUint16(o + 4, true) / 10, style = dv.getUint8(o + 6), id = dv.getUint32(o + 8, true);
    const wallC = dv.getUint32(o + 12, true), roofC = dv.getUint32(o + 16, true);
    ring.length = 0;
    for (let k = 0; k < n; k++) ring.push([ox + bV[(vo + k) * 2] / 10, oz + bV[(vo + k) * 2 + 1] / 10]);
    vo += n;
    const seed = hash1(id + 0.5), floorH = FLOOR_H[style] || 3.25, palette = PALETTE[style] || PAL.lowrise;
    let wallHex = wallC !== 0xffffffff ? wallC : pick((style === STYLE.office || style === STYLE.lowrise) && hash1(id * 4.3) < 0.35 ? PAL_OLD : palette, seed);
    let wallCol = srgbToLin(c3(wallHex));
    if (style === STYLE.glass && wallC !== 0xffffffff) wallCol = mixc(wallCol, srgbToLin(c3(pick(PAL.glass, seed))), 0.5);
    const accent = Math.floor(hash1(id * 3.1) * 8);
    const f1 = [style, seed, floorH, base], yA = base > 0.01 ? base : -0.4;
    const run = wallRuns(ring, null);
    for (let i = 0; i < n; i++) {
      const p = ring[i], q = ring[(i + 1) % n], ex = q[0] - p[0], ez = q[1] - p[1], len = Math.hypot(ex, ez);
      if (len < 0.05) continue;
      const nx = ez / len, nz = -ex / len, u0 = run.u0[i];
      const r = record(f1, [run.len[i], top, 0, accent]);
      const W = walls, ex2 = W.extra;
      const a = W.v(p[0], yA, p[1], nx, 0, nz, wallCol); ex2.aWall.b.p2(u0, yA); ex2.aRec.b.p1(r);
      const bb = W.v(q[0], yA, q[1], nx, 0, nz, wallCol); ex2.aWall.b.p2(u0 + len, yA); ex2.aRec.b.p1(r);
      const c = W.v(q[0], top, q[1], nx, 0, nz, wallCol); ex2.aWall.b.p2(u0 + len, top); ex2.aRec.b.p1(r);
      const d = W.v(p[0], top, p[1], nx, 0, nz, wallCol); ex2.aWall.b.p2(u0, top); ex2.aRec.b.p1(r);
      W.tri(a, c, bb); W.tri(a, d, c);
      if (top - yA > 1.5) phys.quad(p[0], Math.max(yA, -0.5), p[1], q[0], top, q[1]);
    }
    // flat roof
    const roofHex = roofC !== 0xffffffff ? roofC : ROOF_DEFAULT.flat[Math.floor(hash1(id * 5.3) * (style === STYLE.hdb ? FLAT_CONCRETES : ROOF_DEFAULT.flat.length))];
    const rv = 0.85 + hash1(id * 7.7) * 0.3, roofCol = srgbToLin(c3(roofHex)).map(v => v * rv);
    const flat = []; for (const p of ring) flat.push(p[0], p[1]);
    const tris = earcut(flat), b0 = roofs.vc;
    for (let i = 0; i < flat.length; i += 2) { roofs.v(flat[i], top, flat[i + 1], 0, 1, 0, roofCol); roofs.extra.aRoof.b.p4(style, seed, 0, 0); }
    for (let k = 0; k < tris.length; k += 3) {
      const ia = tris[k], ib = tris[k + 1], ic = tris[k + 2];
      const a2 = (flat[ib * 2] - flat[ia * 2]) * (flat[ic * 2 + 1] - flat[ia * 2 + 1]) - (flat[ic * 2] - flat[ia * 2]) * (flat[ib * 2 + 1] - flat[ia * 2 + 1]);
      // (up-facing triangles have negative signed area in x, z)
      if (a2 > 0) roofs.tri(b0 + ia, b0 + ic, b0 + ib); else roofs.tri(b0 + ia, b0 + ib, b0 + ic);
      phys.tri(flat[ia * 2], top, flat[ia * 2 + 1], flat[ib * 2], top, flat[ib * 2 + 1], flat[ic * 2], top, flat[ic * 2 + 1]);
    }
  }
  const r = recs.out(); transfer.push(r.buffer);
  return { walls: walls.out(transfer), roofs: roofs.out(transfer), records: r };
}

/** road ribbons as the city builder lays them (aRoad: across, along, width, kind; aLanes: forward, backward, class,
 *  one-way; aJunc: distance to the junction behind and ahead, their radii) and a disc at each junction */
function buildRoads(t, ox, oz, transfer, strokes) {
  const g = new Geo({ aRoad: 4, aLanes: 4, aJunc: 4 }, { color: false });
  const { dv, pV, pJ } = t, done = new Set();
  const dvx = (x, y, z, r0, r1, r2, r3, l0, l1, l2, l3, j0, j1, j2, j3) => { const i = g.v(x, y, z, 0, 1, 0, null); g.extra.aRoad.b.p4(r0, r1, r2, r3); g.extra.aLanes.b.p4(l0, l1, l2, l3); g.extra.aJunc.b.p4(j0, j1, j2, j3); return i; };
  let vo = 0;
  for (let k = 0; k < t.nP; k++) {
    const o = t.pRec + k * PIECE.bytes, n = dv.getUint16(o, true), c = dv.getUint8(o + 2), lanes = dv.getUint8(o + 3), flags = dv.getUint8(o + 4);
    const rb = dv.getUint8(o + 5) / 4, ra = dv.getUint8(o + 6) / 4, s0 = dv.getFloat32(o + 8, true), jb = dv.getFloat32(o + 12, true), ja = dv.getFloat32(o + 16, true);
    const lf = lanes & 15, lb = lanes >> 4, oneway = flags & 1, w = (lf + lb) * LANE_W + 0.6, hw = w / 2;
    const P = [], J = [];
    for (let i = 0; i < n; i++) { P.push([ox + pV[(vo + i) * 2] / 10, oz + pV[(vo + i) * 2 + 1] / 10]); J.push(pJ[vo + i] / 4); }
    vo += n;
    const S = [s0]; for (let i = 1; i < n; i++) S.push(S[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
    strokes.push({ P, S, J, r: hw, c, bridge: !!(flags & 2) });
    const dB = new Array(n), dA = new Array(n), rB = new Array(n), rA = new Array(n);
    for (let i = 0, last = -1; i < n; i++) {
      if (J[i] > 0) last = i;
      if (last >= 0) { dB[i] = S[i] - S[last]; rB[i] = J[last]; } else if (jb < 1e4) { dB[i] = jb + S[i] - S[0]; rB[i] = rb; } else { dB[i] = 1e4; rB[i] = 0; }
    }
    for (let i = n - 1, last = -1; i >= 0; i--) {
      if (J[i] > 0) last = i;
      if (last >= 0) { dA[i] = S[last] - S[i]; rA[i] = J[last]; } else if (ja < 1e4) { dA[i] = ja + S[n - 1] - S[i]; rA[i] = ra; } else { dA[i] = 1e4; rA[i] = 0; }
    }
    const y = 0.05 + (7 - Math.min(7, c)) * 0.004, base0 = g.vc;
    for (let i = 0; i < n; i++) {
      let dx0 = 0, dz0 = 0, dx1 = 0, dz1 = 0;
      if (i > 0) { dx0 = P[i][0] - P[i - 1][0]; dz0 = P[i][1] - P[i - 1][1]; const l = Math.hypot(dx0, dz0) || 1; dx0 /= l; dz0 /= l; }
      if (i < n - 1) { dx1 = P[i + 1][0] - P[i][0]; dz1 = P[i + 1][1] - P[i][1]; const l = Math.hypot(dx1, dz1) || 1; dx1 /= l; dz1 /= l; }
      if (i === 0) { dx0 = dx1; dz0 = dz1; } if (i === n - 1) { dx1 = dx0; dz1 = dz0; }
      let tx = dx0 + dx1, tz = dz0 + dz1; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      const rx = -tz, rz = tx, m = 1 / Math.max(0.35, rx * -dz1 + rz * dx1);
      const ox2 = rx * hw * m, oz2 = rz * hw * m;
      dvx(P[i][0] - ox2, y, P[i][1] - oz2, -hw, S[i], w, 0, lf, lb, c, oneway, dB[i], dA[i], rB[i], rA[i]);
      dvx(P[i][0] + ox2, y, P[i][1] + oz2, hw, S[i], w, 0, lf, lb, c, oneway, dB[i], dA[i], rB[i], rA[i]);
    }
    for (let i = 0; i < n - 1; i++) { const a = base0 + i * 2; g.tri(a, a + 1, a + 2); g.tri(a + 1, a + 3, a + 2); }
    for (let i = 0; i < n; i++) {
      if (!(J[i] > 0)) continue;
      const kk = `${Math.round(P[i][0] * 10)},${Math.round(P[i][1] * 10)}`; if (done.has(kk)) continue; done.add(kk);
      const rad = Math.max(3, J[i] - 1.2) * 1.05, x = P[i][0], z = P[i][1], SEG = 16;
      const c0 = dvx(x, 0.048, z, 0, 0, rad * 2, 4, 0, 0, 5, 0, 0, 0, 99, 99);
      for (let s = 0; s < SEG; s++) { const a = s / SEG * Math.PI * 2; dvx(x + Math.cos(a) * rad, 0.048, z + Math.sin(a) * rad, 0, 0, rad * 2, 4, 0, 0, 5, 0, 0, 0, 99, 99); }
      for (let s = 0; s < SEG; s++) g.tri(c0, c0 + 1 + ((s + 1) % SEG), c0 + 1 + s);
    }
  }
  return g.out(transfer);
}

// ground classes (tools/ground-sdf.mjs classOf; the ground shader's groundClass)
const classOf = (r, g, b) => r < 160 ? 0 : g >= 140 ? 1 : b >= 112 ? (b >= 243 ? 2 : b >= 212 ? 3 : b >= 191 ? 4 : 5) : g >= 50 ? 6 : 7;
const R_OF = [0, 128, 255], G_OF = [0, 100, 180, 255];
const SDF_EDGE = Math.round(127.5 + (RES / 2) / 3 * 127.5); // a texel next to another class: its edge half a texel away

/** the tile's ground mask in ground.png's code (R land/pond/water, G vegetation, B paving: sidewalks along the roads,
 *  aprons round the buildings, the airport's runways; A the distance to the class edge), and its cells: all-land
 *  ones, ones touching water (the discarding variant), none over open water or inside the core */
function buildGround(t, ox, oz, strokes, core, transfer) {
  const N = t.size, px = new Uint8Array(N * N * 4);
  for (let k = 0; k < N * N; k++) { const c = t.cls[k]; px[k * 4] = R_OF[c & 3]; px[k * 4 + 1] = G_OF[(c >> 2) & 3]; }
  const stroke = (P, r, fn) => {
    for (let s = 0; s + 1 < P.length; s++) {
      const [ax, az] = P[s], [bx, bz] = P[s + 1], dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1e-9;
      const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - r - ox) / RES)), i1 = Math.min(N - 1, Math.ceil((Math.max(ax, bx) + r - ox) / RES));
      const j0 = Math.max(0, Math.floor((Math.min(az, bz) - r - oz) / RES)), j1 = Math.min(N - 1, Math.ceil((Math.max(az, bz) + r - oz) / RES));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const x = ox + (i + 0.5) * RES, z = oz + (j + 0.5) * RES, u = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
        if ((x - ax - dx * u) ** 2 + (z - az - dz * u) ** 2 <= r * r) fn(j * N + i);
      }
    }
  };
  // building aprons: footprints, then 8 m of paving round them (build-city.mjs dilates by 3 texels of 2 m), 16 m of car
  // park round sheds and car park blocks: outside the core the data has no car parks, service roads or footpaths, and
  // without these the ground between buildings was all lawn
  const foot = new Uint8Array(N * N);
  {
    const { dv, bV } = t; let vo = 0;
    for (let b = 0; b < t.nB; b++) {
      const n = dv.getUint16(t.bRec + b * BLD.bytes, true), st = dv.getUint8(t.bRec + b * BLD.bytes + 6), mark = st === STYLE.industrial || st === STYLE.parking ? 2 : 1, ring = [];
      for (let k = 0; k < n; k++) ring.push([ox + bV[(vo + k) * 2] / 10, oz + bV[(vo + k) * 2 + 1] / 10]);
      vo += n;
      let z0 = Infinity, z1 = -Infinity; for (const p of ring) { z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
      for (let j = Math.max(0, Math.floor((z0 - oz) / RES)); j <= Math.min(N - 1, Math.ceil((z1 - oz) / RES)); j++) {
        const z = oz + (j + 0.5) * RES, xs = [];
        for (let a = 0, m = ring.length; a < m; a++) { const p = ring[a], q = ring[(a + 1) % m]; if ((p[1] > z) !== (q[1] > z)) xs.push(p[0] + (z - p[1]) * (q[0] - p[0]) / (q[1] - p[1])); }
        xs.sort((a, b) => a - b);
        for (let k = 0; k + 1 < xs.length; k += 2) for (let i = Math.max(0, Math.ceil((xs[k] - ox) / RES - 0.5)); i <= Math.min(N - 1, Math.floor((xs[k + 1] - ox) / RES - 0.5)); i++) foot[j * N + i] = Math.max(foot[j * N + i], mark);
      }
    }
  }
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = (j * N + i) * 4; if (px[k] <= 200 || px[k + 1] >= 150) continue;
    let v = 0;
    for (let dj = -4; dj <= 4 && v < 2; dj++) for (let di = -4; di <= 4; di++) {
      const a = i + di, b = j + dj, d2 = di * di + dj * dj; if (a < 0 || b < 0 || a >= N || b >= N || d2 > 16) continue;
      const f = foot[b * N + a]; if (f === 2) { v = 2; break; } if (f && d2 <= 4) v = 1;
    }
    if (v) px[k + 2] = v === 2 ? 200 : 150;
  }
  for (const s of strokes) if (!s.bridge) stroke(s.P, s.r + 3.2, k => { if (px[k * 4] > 200) px[k * 4 + 2] = Math.max(px[k * 4 + 2], 220); });
  {
    const { dv, sV } = t; let vo = 0;
    for (let s = 0; s < t.nS; s++) {
      const o = t.sRec + s * 8, n = dv.getUint16(o, true), b = dv.getUint8(o + 2), area = dv.getUint8(o + 3), r = dv.getFloat32(o + 4, true), P = [];
      for (let k = 0; k < n; k++) P.push([ox + sV[(vo + k) * 2] / 10, oz + sV[(vo + k) * 2 + 1] / 10]);
      vo += n;
      if (!area) { stroke(P, r, k => { if (px[k * 4] > 200) px[k * 4 + 2] = Math.max(px[k * 4 + 2], b); }); continue; }
      for (let j = 0; j < N; j++) {
        const z = oz + (j + 0.5) * RES, xs = [];
        for (let a = 0; a + 1 < P.length; a++) { const p = P[a], q = P[a + 1]; if ((p[1] > z) !== (q[1] > z)) xs.push(p[0] + (z - p[1]) * (q[0] - p[0]) / (q[1] - p[1])); }
        xs.sort((a, c) => a - c);
        for (let k = 0; k + 1 < xs.length; k += 2) for (let i = Math.max(0, Math.ceil((xs[k] - ox) / RES - 0.5)); i <= Math.min(N - 1, Math.floor((xs[k + 1] - ox) / RES - 0.5)); i++) { const q = (j * N + i) * 4; if (px[q] > 200) px[q + 2] = Math.max(px[q + 2], b); }
      }
    }
  }
  // A: interior texels 255; a texel with a neighbour of another class has its edge half a texel out
  const cl = new Uint8Array(N * N);
  for (let k = 0; k < N * N; k++) cl[k] = classOf(px[k * 4], px[k * 4 + 1], px[k * 4 + 2]);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i, c = cl[k];
    const edge = (i > 0 && cl[k - 1] !== c) || (i < N - 1 && cl[k + 1] !== c) || (j > 0 && cl[k - N] !== c) || (j < N - 1 && cl[k + N] !== c);
    px[k * 4 + 3] = edge ? SDF_EDGE : 255;
  }
  // cells: 40 m squares, less the core's rectangle (its own ground runs to its edge)
  const C = 40, quads = { land: [], shore: [] };
  const waterAt = (x, z) => { const i = Math.min(N - 1, Math.max(0, Math.round((x - ox) / RES - 0.5))), j = Math.min(N - 1, Math.max(0, Math.round((z - oz) / RES - 0.5))); return px[(j * N + i) * 4] < 160; };
  for (let cz = 0; cz < T; cz += C) for (let cx = 0; cx < T; cx += C) {
    const ax = ox + cx, az = oz + cz, bx = ax + C, bz = az + C;
    let land = 0, water = 0;
    for (let x = ax; x <= bx + 0.01; x += RES) for (let z = az; z <= bz + 0.01; z += RES) { if (waterAt(x, z)) water++; else land++; if (land && water) break; }
    if (!land) continue;
    for (const q of rectMinus(ax, az, bx, bz, core)) quads[water ? 'shore' : 'land'].push(...q);
  }
  transfer.push(px.buffer);
  return { mask: px, foot, size: N, land: quadGeo(quads.land, transfer), shore: quadGeo(quads.shore, transfer) };
}

/** street lamps and trees as the core's builders place them (world/props.js: lamps along carriageways every 34 m,
 *  sides alternating; cityBuilder.worker.js: street trees every 15-18 m both sides, palms by the water, then the trees
 *  of parks and woods, sparser here), and the tile's street-light map (props.js LightMap at the mask's 4 m). Placed by
 *  each road's arc length and hashes of position, so a road keeps its rhythm across tiles. thin: the share of park and
 *  woods trees kept (phones: fewer) */
function buildStreet(t, ox, oz, strokes, mask, foot, thin, transfer) {
  const N = t.size, O = 2, NO = T / O, occ = new Uint8Array(NO * NO); // 2 m: 1 carriageway, 2 junction, 3 lamp or tree
  const fill = (P, r, v) => {
    for (let s = 0; s < P.length; s++) {
      const [ax, az] = P[s], [bx, bz] = P[Math.min(s + 1, P.length - 1)], dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1e-9;
      const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - r - ox) / O)), i1 = Math.min(NO - 1, Math.ceil((Math.max(ax, bx) + r - ox) / O));
      const j0 = Math.max(0, Math.floor((Math.min(az, bz) - r - oz) / O)), j1 = Math.min(NO - 1, Math.ceil((Math.max(az, bz) + r - oz) / O));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const x = ox + (i + 0.5) * O, z = oz + (j + 0.5) * O, u = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
        if ((x - ax - dx * u) ** 2 + (z - az - dz * u) ** 2 <= r * r) occ[j * NO + i] = Math.max(occ[j * NO + i], v);
      }
    }
  };
  const occAt = (x, z) => { const i = Math.floor((x - ox) / O), j = Math.floor((z - oz) / O); return i < 0 || j < 0 || i >= NO || j >= NO ? 255 : occ[j * NO + i]; };
  const texel = (x, z) => { const i = Math.floor((x - ox) / RES), j = Math.floor((z - oz) / RES); return i < 0 || j < 0 || i >= N || j >= N ? -1 : j * N + i; };
  const water = (x, z) => { const k = texel(x, z); return k >= 0 && mask[k * 4] < 160; };
  /** -1 off the tile, water or a building; else the green class (0 none, 1 pitch, 2 woods, 3 park) */
  const ground = (x, z) => { const k = texel(x, z); return k < 0 || foot[k] || mask[k * 4] <= 200 ? -1 : mask[k * 4 + 1] >> 6; };
  const hash = (x, z, s) => { const h = Math.sin(x * 12.9898 + z * 78.233 + s * 37.719) * 43758.5453; return h - Math.floor(h); };
  for (const s of strokes) fill(s.P, s.r + 0.5, 1); // (a street tree 2.2 m past the kerb is never in a carriageway's texel)
  for (const s of strokes) for (let i = 0; i < s.P.length; i++) if (s.J[i] > 0) fill([s.P[i]], s.J[i] + 6, 2);
  const lamps = [], trees = [], light = new Float32Array(N * N);
  const lightAdd = (x, z, ht, k) => {
    const R = ht * 2.6, ci = (x - ox) / RES, cj = (z - oz) / RES, rp = Math.ceil(R / RES), ih = 1 / (ht * ht);
    for (let j = Math.max(0, Math.floor(cj - rp)); j <= Math.min(N - 1, Math.ceil(cj + rp)); j++) for (let i = Math.max(0, Math.floor(ci - rp)); i <= Math.min(N - 1, Math.ceil(ci + rp)); i++) {
      const dx = (i + 0.5 - ci) * RES, dz = (j + 0.5 - cj) * RES, q = 1 + (dx * dx + dz * dz) * ih;
      light[j * N + i] += k / (q * q);
    }
  };
  /** points every `step` m of arc length (from `first`) along a stroke, with the unit normal to its right */
  const along = (s, first, step, fn) => {
    const { P, S } = s;
    for (let i = 0; i + 1 < P.length; i++) {
      const l = S[i + 1] - S[i]; if (l < 0.5) continue;
      const dx = (P[i + 1][0] - P[i][0]) / l, dz = (P[i + 1][1] - P[i][1]) / l;
      for (let k = Math.ceil((S[i] - first) / step); first + k * step < S[i + 1]; k++) { const a = first + k * step - S[i]; fn(P[i][0] + dx * a, P[i][1] + dz * a, -dz, dx, k); }
    }
  };
  for (const s of strokes) {
    if (s.c > 5 || s.bridge) continue;
    along(s, 12, 34, (x, z, rx, rz, k) => {
      const side = k & 1 ? 1 : -1, lx = x + rx * (s.r + 0.7) * side, lz = z + rz * (s.r + 0.7) * side;
      if (ground(lx, lz) < 0 || occAt(lx, lz) === 2) return;
      lamps.push(lx, lz, Math.atan2(rx * side, rz * side));
      lightAdd(lx - rx * side * 2.1, lz - rz * side * 2.1, 9, 1);
      fill([[lx, lz]], 3, 3);
    });
  }
  for (const s of strokes) for (let i = 0; i < s.P.length; i++) if (s.J[i] >= 5) lightAdd(s.P[i][0], s.P[i][1], 12, 0.3);
  // types: 0 rain tree, 1 angsana / tembusu, 2 palm, 3 shrub, 4 slim flowering (cityBuilder.worker.js)
  const plant = (x, z, type, scale, gap) => {
    if (ground(x, z) < 0 || occAt(x, z)) return;
    trees.push(x, z, type, scale, hash(x, z, 4) * Math.PI * 2);
    fill([[x, z]], gap, 3);
  };
  for (const s of strokes) {
    if (s.c > 5 || s.bridge) continue;
    const step = s.c <= 2 ? 15 : 18;
    along(s, 7, step, (x, z, rx, rz) => {
      for (const side of [-1, 1]) {
        const off = s.r + 2.2 + hash(x, z, side) * 0.6, tx = x + rx * off * side, tz = z + rz * off * side, h = hash(tx, tz, 1);
        const type = water(tx + rx * side * 25, tz + rz * side * 25) && h < 0.7 ? 2 : s.c <= 3 ? (h < 0.7 ? 0 : 1) : (h < 0.5 ? 1 : h < 0.75 ? 0 : 4);
        plant(tx, tz, type, 0.75 + hash(tz, tx, 2) * 0.45, 4);
      }
    });
  }
  // parks and woods: a jittered 14 m grid (the core's is 7 m: the outer world is seen from further and in larger
  // stretches; its ground's woods texture fills in under them)
  for (let z = oz + 7; z < oz + T; z += 14) for (let x = ox + 7; x < ox + T; x += 14) {
    const jx = x + (hash(x, z, 5) - 0.5) * 10, jz = z + (hash(z, x, 6) - 0.5) * 10, g = ground(jx, jz), h = hash(jx, jz, 7);
    if (g === 3 && h < 0.35 * thin) plant(jx, jz, h < 0.15 ? 0 : h < 0.27 ? 1 : 3, 0.7 + hash(jz, jx, 8) * 0.6, 3);
    else if (g === 2 && h < 0.7 * thin) plant(jx, jz, h < 0.35 ? 1 : h < 0.55 ? 0 : 3, 0.7 + hash(jz, jx, 8) * 0.6, 2);
  }
  const px = new Uint8Array(N * N);
  for (let k = 0; k < N * N; k++) px[k] = Math.round(Math.sqrt(Math.min(1, light[k] / 4)) * 255);
  const out = { trees: new Float32Array(trees), lamps: new Float32Array(lamps), light: px };
  transfer.push(out.trees.buffer, out.lamps.buffer, px.buffer);
  return out;
}
/** [ax, az, bx, bz] less the rectangle r: up to four rectangles */
function rectMinus(ax, az, bx, bz, r) {
  if (bx <= r.xmin || ax >= r.xmax || bz <= r.zmin || az >= r.zmax) return [[ax, az, bx, bz]];
  const out = [];
  if (az < r.zmin) out.push([ax, az, bx, r.zmin]);
  if (bz > r.zmax) out.push([ax, r.zmax, bx, bz]);
  const z0 = Math.max(az, r.zmin), z1 = Math.min(bz, r.zmax);
  if (ax < r.xmin) out.push([ax, z0, r.xmin, z1]);
  if (bx > r.xmax) out.push([r.xmax, z0, bx, z1]);
  return out;
}
function quadGeo(q, transfer) {
  const n = q.length / 4; if (!n) return null;
  const pos = new Float32Array(n * 12), nor = new Int8Array(n * 16), idx = new Uint32Array(n * 6);
  for (let i = 0; i < n; i++) {
    const ax = q[i * 4], az = q[i * 4 + 1], bx = q[i * 4 + 2], bz = q[i * 4 + 3], o = i * 12, b = i * 4, j = i * 6;
    pos[o] = ax; pos[o + 2] = az; pos[o + 3] = ax; pos[o + 5] = bz; pos[o + 6] = bx; pos[o + 8] = bz; pos[o + 9] = bx; pos[o + 11] = az;
    for (let k = 0; k < 4; k++) nor[i * 16 + k * 4 + 1] = 127;
    idx[j] = b; idx[j + 1] = b + 1; idx[j + 2] = b + 2; idx[j + 3] = b; idx[j + 4] = b + 2; idx[j + 5] = b + 3;
  }
  transfer.push(pos.buffer, nor.buffer, idx.buffer);
  return { attributes: { position: { array: pos, itemSize: 3 }, normal: { array: nor, itemSize: 4, normalized: true } }, index: idx };
}

/** collider triangles of the tile's buildings */
class PhysMesh {
  constructor() { this.v = new Buf(); this.i = new Buf(Uint32Array); this.n = 0; }
  tri(ax, ay, az, bx, by, bz, cx, cy, cz) { this.v.p3(ax, ay, az); this.v.p3(bx, by, bz); this.v.p3(cx, cy, cz); this.i.p3(this.n, this.n + 1, this.n + 2); this.n += 3; }
  quad(ax, y0, az, bx, y1, bz) { const n = this.n; this.v.p3(ax, y0, az); this.v.p3(bx, y0, bz); this.v.p3(bx, y1, bz); this.v.p3(ax, y1, az); this.i.p3(n, n + 2, n + 1); this.i.p3(n, n + 3, n + 2); this.n += 4; }
  out(transfer) { if (!this.n) return null; const vertices = this.v.out(), indices = this.i.out(); transfer.push(vertices.buffer, indices.buffer); return { vertices, indices }; }
}
/** the tile's collider triangles in quarters: the main thread adds one a frame (a dense tile's whole tree took up to
 *  46 ms to build in one frame) */
class PhysQuarters {
  constructor(ox, oz) { this.cx = ox + T / 2; this.cz = oz + T / 2; this.q = [new PhysMesh(), new PhysMesh(), new PhysMesh(), new PhysMesh()]; }
  at(x, z) { return this.q[(x < this.cx ? 0 : 1) + (z < this.cz ? 0 : 2)]; }
  tri(ax, ay, az, bx, by, bz, cx, cy, cz) { this.at(ax, az).tri(ax, ay, az, bx, by, bz, cx, cy, cz); }
  quad(ax, y0, az, bx, y1, bz) { this.at(ax, az).quad(ax, y0, az, bx, y1, bz); }
  out(transfer) { return this.q.map(p => p.out(transfer)).filter(Boolean); }
}

/** ground height field at the mask's resolution, as the core's (physics.js addGround): land 0 where all four texels
 *  round a vertex are land, ponds -0.6, water deep; land under every carriageway, bridges too (the outer roads lie
 *  flat: a bridge over water is driven at y 0); nothing of the outer world inside the core's rectangle (the core's
 *  field holds it) */
function buildHeights(t, ox, oz, mask, strokes, core, transfer) {
  const N = t.size, n = N + 1, h = new Float32Array(n * n), deep = WATER_LEVEL - 5;
  const R = (i, j) => mask[(Math.min(N - 1, Math.max(0, j)) * N + Math.min(N - 1, Math.max(0, i))) * 4];
  for (let c = 0; c <= N; c++) for (let r = 0; r <= N; r++) {
    const x = ox + c * RES, z = oz + r * RES;
    if (x > core.xmin + RES && x < core.xmax - RES && z > core.zmin + RES && z < core.zmax - RES) { h[c * n + r] = deep; continue; }
    const mn = Math.min(R(c - 1, r - 1), R(c, r - 1), R(c - 1, r), R(c, r));
    h[c * n + r] = mn > 200 ? 0 : mn > 100 ? -0.6 : deep;
  }
  for (const s of strokes) {
    const P = s.P, half = s.r + 2;
    for (let i = 0; i + 1 < P.length; i++) {
      const [ax, az] = P[i], [bx, bz] = P[i + 1], dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
      const c0 = Math.max(0, Math.floor((Math.min(ax, bx) - half - ox) / RES)), c1 = Math.min(N, Math.ceil((Math.max(ax, bx) + half - ox) / RES));
      const r0 = Math.max(0, Math.floor((Math.min(az, bz) - half - oz) / RES)), r1 = Math.min(N, Math.ceil((Math.max(az, bz) + half - oz) / RES));
      for (let c = c0; c <= c1; c++) for (let r = r0; r <= r1; r++) {
        const k = c * n + r; if (h[k] === 0) continue;
        const x = ox + c * RES, z = oz + r * RES;
        if (x > core.xmin + RES && x < core.xmax - RES && z > core.zmin + RES && z < core.zmax - RES) continue;
        const u = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
        if (Math.hypot(x - ax - dx * u, z - az - dz * u) <= half) h[k] = 0;
      }
    }
  }
  transfer.push(h.buffer);
  return { heights: h, n: N };
}

async function buildTile({ url, i, j, core, thin }) {
  const t = parseTile(await fetchBytes(url));
  const ox = i * T, oz = j * T, transfer = [], phys = new PhysQuarters(ox, oz), strokes = [];
  const bld = buildBuildings(t, ox, oz, transfer, phys);
  const roads = buildRoads(t, ox, oz, transfer, strokes);
  const ground = t.cls ? buildGround(t, ox, oz, strokes, core, transfer) : null;
  const heights = ground ? buildHeights(t, ox, oz, ground.mask, strokes, core, transfer) : null;
  const street = ground ? buildStreet(t, ox, oz, strokes, ground.mask, ground.foot, thin, transfer) : null;
  if (ground) delete ground.foot;
  return { msg: { walls: bld.walls, roofs: bld.roofs, records: bld.records, roads, ground, heights, street, solid: phys.out(transfer), counts: { buildings: t.nB, roads: t.nP } }, transfer };
}

// far land: each tile's 50 m corner codes, marching squares into triangles at y = 0, coloured from urban ground to
// lawn by the green share, less the core's rectangle (its own ground is there); one geometry per tile (the island's
// BatchedMesh hides the tiles drawn in full)
const URBAN = [0.40, 0.39, 0.35], GREEN = [0.22, 0.30, 0.15];
/** convex polygon [[x, z]...] clipped to the half-plane s * (p[ax] - v) >= 0 (Sutherland-Hodgman) */
function clipHalf(P, ax, v, s) {
  const out = [];
  for (let k = 0; k < P.length; k++) {
    const a = P[k], b = P[(k + 1) % P.length], da = s * (a[ax] - v), db = s * (b[ax] - v);
    if (da >= 0) out.push(a);
    if ((da >= 0) !== (db >= 0)) { const t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}
/** convex polygon less the rectangle r: the pieces above, below, left and right of it */
function polyMinusRect(P, r) {
  const out = [], up = clipHalf(P, 1, r.zmin, -1), down = clipHalf(P, 1, r.zmax, 1);
  const mid = clipHalf(clipHalf(P, 1, r.zmin, 1), 1, r.zmax, -1);
  for (const q of [up, down, clipHalf(mid, 0, r.xmin, -1), clipHalf(mid, 0, r.xmax, 1)]) if (q.length >= 3) out.push(q);
  return out;
}
async function buildFar({ url, core }) {
  const raw = await fetchBytes(url), dv = new DataView(raw.buffer, raw.byteOffset), count = dv.getUint32(0, true);
  const F = MASK.farCells, C = T / F, per = Math.ceil((4 + (F + 1) * (F + 1)) / 4) * 4, tiles = [], transfer = [];
  for (let k = 0; k < count; k++) {
    const o = 4 + k * per, i = dv.getInt16(o, true), j = dv.getInt16(o + 2, true), code = raw.subarray(o + 4, o + 4 + (F + 1) * (F + 1));
    const g = new Geo({}), ox = i * T, oz = j * T, vtx = new Map();
    const at = (gx, gz) => code[gz * (F + 1) + gx];
    const col = v => { const s = Math.max(0, v - 1) / 14; return srgbToLin(mixc(URBAN, GREEN, Math.min(1, s * 1.4))); };
    // a vertex at a cell corner (cx, cz in half cells), its colour from the nearest land corner
    const vert = (hx, hz) => {
      const kk = hx * 4096 + hz; let v = vtx.get(kk); if (v !== undefined) return v;
      const cx = Math.round(hx / 2), cz = Math.round(hz / 2); let c = at(Math.min(F, cx), Math.min(F, cz));
      if (!c) for (const [a, b] of [[Math.floor(hx / 2), Math.floor(hz / 2)], [Math.ceil(hx / 2), Math.ceil(hz / 2)], [Math.floor(hx / 2), Math.ceil(hz / 2)], [Math.ceil(hx / 2), Math.floor(hz / 2)]]) { c = at(Math.min(F, a), Math.min(F, b)); if (c) break; }
      v = g.v(ox + hx * C / 2, 0, oz + hz * C / 2, 0, 1, 0, col(c || 1)); vtx.set(kk, v); return v;
    };
    // the core's rectangle in this tile's half cells
    const H = C / 2, hole = { xmin: (core.xmin - ox) / H, xmax: (core.xmax - ox) / H, zmin: (core.zmin - oz) / H, zmax: (core.zmax - oz) / H };
    const cut = hole.xmax > 0 && hole.xmin < F * 2 && hole.zmax > 0 && hole.zmin < F * 2;
    const fan = pts => { const ids = pts.map(([a, b]) => vert(a, b)); for (let q = 1; q + 1 < ids.length; q++) g.tri(ids[0], ids[q + 1], ids[q]); };
    const poly = pts => { if (cut) for (const q of polyMinusRect(pts, hole)) fan(q); else fan(pts); };
    for (let cz = 0; cz < F; cz++) {
      // full-land runs along the row as one quad
      let run = -1;
      for (let cx = 0; cx <= F; cx++) {
        const full = cx < F && at(cx, cz) && at(cx + 1, cz) && at(cx, cz + 1) && at(cx + 1, cz + 1);
        if (full && run < 0) run = cx;
        if (!full && run >= 0) { poly([[run * 2, cz * 2], [cx * 2, cz * 2], [cx * 2, cz * 2 + 2], [run * 2, cz * 2 + 2]]); run = -1; }
        if (full || cx === F) continue;
        // a coast cell: marching squares on its corners (half-cell midpoints on the edges between land and sea)
        const a = at(cx, cz) ? 1 : 0, b = at(cx + 1, cz) ? 1 : 0, c = at(cx + 1, cz + 1) ? 1 : 0, d = at(cx, cz + 1) ? 1 : 0;
        if (!(a | b | c | d)) continue;
        const X = cx * 2, Z = cz * 2, ring = [];
        const corners = [[X, Z, a], [X + 2, Z, b], [X + 2, Z + 2, c], [X, Z + 2, d]];
        for (let e = 0; e < 4; e++) {
          const p = corners[e], q = corners[(e + 1) % 4];
          if (p[2]) ring.push([p[0], p[1]]);
          if (p[2] !== q[2]) ring.push([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]);
        }
        if (ring.length >= 3) poly(ring);
      }
    }
    const geo = g.out(transfer); if (geo) tiles.push({ i, j, geo });
  }
  return { msg: { tiles }, transfer };
}

self.onmessage = async e => {
  const m = e.data;
  try {
    const { msg, transfer } = m.type === 'far' ? await buildFar(m) : await buildTile(m);
    self.postMessage({ type: m.type, id: m.id, ...msg }, transfer);
  } catch (err) { self.postMessage({ type: 'error', id: m.id, message: err.message, stack: err.stack }); }
};
