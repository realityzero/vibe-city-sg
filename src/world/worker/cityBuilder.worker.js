// Builds all static city geometry off the main thread:
// building walls/roofs (chunked), road ribbons + junctions + bridges, footways, seawalls, tree placements, physics meshes.
// Output buffers are transferred back to the main thread.
import earcut from 'earcut';
import { buildStreetscape } from './streetscape.js';
import { Kit, lin, STALL, TRAY, stallVariant, stallPiece } from '../streetpieces.js';
import { hallLayout } from './hawkerhall.js';
import { FOOD_FIRST, FOOD_COUNT, TIAN_TIAN, SIGN_POOLS, DISTRICT_POOL, signCode, blockCode } from '../../gfx/signAtlas.js';
import { districtAt } from '../../ui/districts.js';
import { loadGroundMask, groundEdgeDistance, GROUND_SMAX } from '../groundmask.js';
import { TOWER_MAX_H } from '../../core/constants.js';
import { otherDeckAt } from '../deckoverlap.js';

const STYLE = { glass: 0, office: 1, resi: 2, hdb: 3, shophouse: 4, lowrise: 5, civic: 6, parking: 7, canopy: 8, industrial: 9, station: 10, plain: 11 };
// what may get a street frontage of shops (towers, condos, low-rise and civic blocks; unknown, retail, health, resi,
// office and hotel use: not schools, government, places of worship, industry or car parks)
const FRONT_STYLES = new Set([STYLE.glass, STYLE.office, STYLE.resi, STYLE.lowrise, STYLE.civic]), FRONT_USES = new Set([0, 1, 2, 6, 7, 8]);
const LANE_W = 3.3;

// triangle counts per geometry category (build stats; TAG is set around each generator)
let TAG = 'misc'; const TC = {};
let rngState = 12345;
const rand = () => { rngState = (rngState * 1664525 + 1013904223) >>> 0; return rngState / 4294967296; };
const hash1 = n => { let x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

self.onmessage = async e => {
  if (e.data.type === 'build') {
    F32_NORMALS = !!e.data.f32normals;
    try { await build(e.data); }
    catch (err) { self.postMessage({ type: 'error', message: err.message, stack: err.stack }); }
  }
};

// ---------- growable buffers ----------
// They start small: every chunk owns ~40 of them (7 geometry kinds x their attributes), most nearly empty. At 64 KB
// apiece they once held ~1 GB of zeros at the end of the build — part of a 3.5 GB peak that, being a thread of the
// tab, iOS charged to Safari's tab (killing it). They grow by half (not double): at the end of the build, its memory
// peak, they hold ~25 MB less room they never fill.
// The hot paths write through p1..p4 / pa (fixed arity, no rest/spread arrays): the build emits ~2M vertices, and a
// spread or literal per vertex was a good part of the 1.7 GB of garbage it once churned through in two seconds —
// garbage JavaScriptCore lets pile up long enough to matter on a phone.
class Buf {
  constructor(n = 256, T = Float32Array) { this.T = T; this.a = new T(n); this.n = 0; }
  push(...v) { this.pa(v); }
  pa(v) { const k = v.length; if (this.n + k > this.a.length) this.grow(this.n + k); const a = this.a; let n = this.n; for (let i = 0; i < k; i++) a[n++] = v[i]; this.n = n; }
  p1(x) { if (this.n + 1 > this.a.length) this.grow(this.n + 1); this.a[this.n++] = x; }
  p2(x, y) { if (this.n + 2 > this.a.length) this.grow(this.n + 2); const a = this.a, n = this.n; a[n] = x; a[n + 1] = y; this.n = n + 2; }
  p3(x, y, z) { if (this.n + 3 > this.a.length) this.grow(this.n + 3); const a = this.a, n = this.n; a[n] = x; a[n + 1] = y; a[n + 2] = z; this.n = n + 3; }
  p4(x, y, z, w) { if (this.n + 4 > this.a.length) this.grow(this.n + 4); const a = this.a, n = this.n; a[n] = x; a[n + 1] = y; a[n + 2] = z; a[n + 3] = w; this.n = n + 4; }
  // ArrayBuffer.transfer reallocates and detaches the old buffer at once: its memory is released now, not whenever
  // the garbage collector gets round to it (JavaScriptCore, busy in a tight build loop, gets round to it late)
  grow(min) { let s = Math.ceil(this.a.length * 1.5); while (s < min) s = Math.ceil(s * 1.5); if (XFER) { this.a = new this.T(this.a.buffer.transfer(s * this.a.BYTES_PER_ELEMENT)); return; } const b = new this.T(s); b.set(this.a.subarray(0, this.n)); this.a = b; }
  /** the contents, exactly sized; the Buf is spent afterwards */
  out() { if (XFER) { const r = new this.T(this.a.buffer.transfer(this.n * this.a.BYTES_PER_ELEMENT)); this.a = null; return r; } return this.a.slice(0, this.n); }
  free() { if (XFER && this.a) this.a.buffer.transfer(0); this.a = null; }
}
const XFER = typeof ArrayBuffer.prototype.transfer === 'function';
class IBuf extends Buf { constructor(n = 256) { super(n, Uint32Array); } }
// unit normals leave as signed normalized xyz + pad — 8-bit (4 bytes a vertex instead of 12, at most 0.3° off: a
// diffuse lighting change below one 8-bit level) or 16-bit for facades (8 bytes). Four components: Metal wants
// 4-byte-aligned vertex strides — ANGLE would keep a converted copy of a 3-component byte layout. Shaders read a vec3.
let F32_NORMALS = false; // ?f32normals: A/B against full-precision normals
// The facade shader seeds each wall's weathering from its orientation, floor(atan(N.z, N.x) * 2): a wall whose angle
// sits within a rounding step of a bin edge keeps its bin (the nearest neighbouring 8-bit value on the right side),
// so packing re-rolls no wall's streaks or mould.
const wallBin = (x, z) => Math.floor(Math.atan2(z, x) * 2 + 10);
// Facades (glass panes mirror the sky; a 0.4° tilt visibly moves a sharp reflection across a whole pane) take 16 bits;
// their near detail (five-foot-way piers and floors, cornices, stall boards: no glass) 8.
// Packed as each vertex is written (from its float32 value, as when the floats were kept and packed at the end): the
// float normals were 12 bytes a vertex of the build's peak for nothing.
const qn = (x, M) => Math.round((x > 1 ? 1 : x < -1 ? -1 : x) * M);
function packNormal(o, x, y, z, M) {
  x = Math.fround(x); y = Math.fround(y); z = Math.fround(z);
  let qx = qn(x, M), qz = qn(z, M);
  if (Math.abs(y) <= 0.7 && (qx || qz)) {
    const bin = wallBin(x, z);
    if (wallBin(qx, qz) !== bin) {
      const ang = Math.atan2(z, x); let bx = 0, bz = 0, be = Infinity;
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
        const cx = qx + dx, cz = qz + dz; if (Math.abs(cx) > M || Math.abs(cz) > M || wallBin(cx, cz) !== bin) continue;
        const e = Math.abs(Math.atan2(cz, cx) - ang); if (e < be) { be = e; bx = cx; bz = cz; }
      }
      if (be < Infinity) { qx = bx; qz = bz; }
    }
  }
  o.p4(qx, qn(y, M), qz, 0);
}
// Colours (linear) leave as normalized 16-bit RGBA, alpha 1: 8 bytes a vertex instead of 12, in steps of 1/65535 —
// far finer than an 8-bit output level, even in the darkest shade. Roof colours reach 1.15 (pale roofs' per-cut shades),
// so roofs leave theirs halved and the roof materials' colour is 2 (City). Main-thread geometry drawn with the city's
// materials packs its colours the same way (City cityColors), or those programs would compile twice.
const qc = x => Math.round(x <= 0 ? 0 : x >= 1 ? 65535 : x * 65535);
class Geo {
  constructor(layout, fine = layout === WALL_LAYOUT) {
    this.layout = layout; this.b = {}; for (const k in layout) this.b[k] = new Buf(); this.idx = new IBuf(); this.vc = 0;
    this.nM = F32_NORMALS ? 0 : fine ? 32767 : 127; // normals' packing scale (0: floats)
    if (this.nM) this.b.normal = new Buf(256, this.nM > 127 ? Int16Array : Int8Array);
    if (layout.color) { this.b.color = new Buf(256, Uint16Array); this.cS = layout === ROOF_LAYOUT ? 0.5 : 1; }
    this.kLit = layout === SIMPLE_LAYOUT; // (structures: a colour of 2k + albedo is self-lit k, as City cityColors packs it)
  }
  nrm(x, y, z) { if (this.nM) packNormal(this.b.normal, x, y, z, this.nM); else this.b.normal.p3(x, y, z); }
  col(c) {
    const s = this.cS;
    if (this.kLit && c[0] >= 2) { const k = Math.floor(c[0] * 0.5); this.b.color.p4(qc(c[0] - 2 * k), qc(c[1] - 2 * k), qc(c[2] - 2 * k), Math.round(65535 * (1 - Math.min(k, 15) / 16))); return; }
    this.b.color.p4(qc(c[0] * s), qc(c[1] * s), qc(c[2] * s), 65535);
  }
  // v: object of arrays per attribute name (the general form; the hot paths use the positional writers below)
  vert(v) { for (const k in this.layout) { if (k === 'aRec') this.b.aRec.p1(recIndex(v.aF1, v.aF2)); else if (k === 'normal') this.nrm(v.normal[0], v.normal[1], v.normal[2]); else if (k === 'color') this.col(v.color); else this.b[k].pa(v[k]); } return this.vc++; }
  /** WALL_LAYOUT vertex: position, normal n[3], colour col[3], aWall (u, v), facade record (f1, f2) */
  wv(x, y, z, n, col, u, v, f1, f2) { const B = this.b; B.position.p3(x, y, z); this.nrm(n[0], n[1], n[2]); this.col(col); B.aWall.p2(u, v); B.aRec.p1(recIndex(f1, f2)); return this.vc++; }
  /** SIMPLE_LAYOUT vertex */
  sv(x, y, z, n, col) { const B = this.b; B.position.p3(x, y, z); this.nrm(n[0], n[1], n[2]); this.col(col); return this.vc++; }
  /** ROOF_LAYOUT vertex: normal as scalars, aRoof r[4] */
  rv(x, y, z, nx, ny, nz, col, r) { const B = this.b; B.position.p3(x, y, z); this.nrm(nx, ny, nz); this.col(col); B.aRoof.p4(r[0], r[1], r[2], r[3]); return this.vc++; }
  /** ROAD_LAYOUT vertex: aRoad (r0..r3), aLanes (l0..l3), aJunc (j0..j3) */
  dv(x, y, z, nx, ny, nz, r0, r1, r2, r3, l0, l1, l2, l3, j0, j1, j2, j3) { const B = this.b; B.position.p3(x, y, z); this.nrm(nx, ny, nz); B.aRoad.p4(r0, r1, r2, r3); B.aLanes.p4(l0, l1, l2, l3); B.aJunc.p4(j0, j1, j2, j3); return this.vc++; }
  tri(a, b, c) { this.idx.p3(a, b, c); TC[TAG] = (TC[TAG] || 0) + 1; }
  empty() { return this.vc === 0; }
  out() {
    const o = { attributes: {}, index: this.idx.out(), count: this.vc };
    for (const k in this.layout) {
      const b = this.b[k];
      if ((k === 'normal' && this.nM) || k === 'color') o.attributes[k] = { array: b.out(), itemSize: 4, normalized: true };
      else o.attributes[k] = { array: b.out(), itemSize: this.layout[k] };
    }
    return o;
  }
}
// facade parameters (aF1, aF2: 8 floats, constant over each quad) live in a shared record table that the facade
// shader reads with texelFetch; a wall vertex carries just the record index (aRec). 28 bytes less per vertex, same
// floats in the shader.
const WALL_LAYOUT = { position: 3, normal: 3, color: 3, aWall: 2, aRec: 1 };
// Records are deduplicated on their exact float64 values (as the string keys they replaced did: 0 and -0 alike, NaN
// equal to NaN) in an open-addressed table — a string per new key was 140 MB of garbage.
const REC = { data: new Buf(1 << 16), f64: new Buf(1 << 16, Float64Array), n: 0, last: -1, lv: new Float64Array(8), tab: new Int32Array(1 << 16).fill(-1) };
const _hf = new Float64Array(1), _hu = new Uint32Array(_hf.buffer);
const recHash = v => { let h = 0x811c9dc5; for (let i = 0; i < 8; i++) { const x = v[i]; _hf[0] = x === 0 ? 0 : x !== x ? NaN : x; h = Math.imul(h ^ _hu[0], 0x01000193); h = Math.imul(h ^ _hu[1], 0x01000193); } return (h ^ (h >>> 15)) >>> 0; };
const recSame = (j, v) => { const F = REC.f64.a, o = j * 8; for (let i = 0; i < 8; i++) { const a = F[o + i], b = v[i]; if (a !== b && (a === a || b === b)) return false; } return true; };
function recPut(j) { const T = REC.tab, m = T.length - 1; let s = recHash(REC.f64.a.subarray(j * 8, j * 8 + 8)) & m; while (T[s] >= 0) s = (s + 1) & m; T[s] = j; }
function recIndex(f1, f2) {
  const L = REC.lv;
  if (REC.last >= 0 && L[0] === f1[0] && L[1] === f1[1] && L[2] === f1[2] && L[3] === f1[3] && L[4] === f2[0] && L[5] === f2[1] && L[6] === f2[2] && L[7] === f2[3]) return REC.last;
  L[0] = f1[0]; L[1] = f1[1]; L[2] = f1[2]; L[3] = f1[3]; L[4] = f2[0]; L[5] = f2[1]; L[6] = f2[2]; L[7] = f2[3];
  const T = REC.tab, m = T.length - 1;
  let s = recHash(L) & m, i;
  while ((i = T[s]) >= 0 && !recSame(i, L)) s = (s + 1) & m;
  if (i < 0) {
    i = REC.n++;
    REC.data.p4(L[0], L[1], L[2], L[3]); REC.data.p4(L[4], L[5], L[6], L[7]);
    REC.f64.p4(L[0], L[1], L[2], L[3]); REC.f64.p4(L[4], L[5], L[6], L[7]);
    if (REC.n * 2 > T.length) { REC.tab = new Int32Array(T.length * 2).fill(-1); for (let j = 0; j < REC.n; j++) recPut(j); }
    else T[s] = i;
  }
  return (REC.last = i);
}
const ROOF_LAYOUT = { position: 3, normal: 3, color: 3, aRoof: 4 };
const CANOPY = new Kit(), CANOPY_COL = { top: lin(0x6c737a), soffit: lin(0xd6d6d0) }; // office towers' lobby canopies
// Maxwell's roof trusses, open to the hall below (Kit frame: the hall's centre, local z along it, x across): a green
// steel truss every bay, its tie beam at the columns' heads, rafters up under the roof to the clerestory, posts from the
// tie to the clerestory's head and rafters on to the ridge, verticals and diagonals between tie and rafters; beams
// along the hall over the fan rows for the fans to hang from, and tube lights slung under the ties (self-lit, n 3)
const TRUSS = new Kit(), TRUSS_COL = lin(0x33503f), TUBE = lin(0xd8ecf0).map(v => v + 6);
function marketTrusses(K, o, H1, R, fans) {
  const { e, We, Wi, y2, y3, Wu, pitch } = R, hw = o.Wd / 2 - 0.3, n = Math.max(2, Math.round(o.L / 6)), hz = 0.04;
  const roofAt = x => e + (We - Math.abs(x)) * pitch - 0.2, upAt = x => y2 + (Wu - Math.abs(x)) * (y3 - y2) / Wu - 0.18;
  // a member in the truss's plane from (x0, y0) to (x1, y1), t either side of its line, all four faces
  const beam = (x0, y0, x1, y1, z, t) => {
    const l = Math.hypot(x1 - x0, y1 - y0) || 1, nx = -(y1 - y0) / l * t, ny = (x1 - x0) / l * t;
    const A = [x0 - nx, y0 - ny], B = [x1 - nx, y1 - ny], C2 = [x1 + nx, y1 + ny], D = [x0 + nx, y0 + ny];
    K.quad(A[0], A[1], z + hz, B[0], B[1], z + hz, C2[0], C2[1], z + hz, D[0], D[1], z + hz, TRUSS_COL);
    K.quad(D[0], D[1], z - hz, C2[0], C2[1], z - hz, B[0], B[1], z - hz, A[0], A[1], z - hz, TRUSS_COL);
    K.quad(D[0], D[1], z + hz, C2[0], C2[1], z + hz, C2[0], C2[1], z - hz, D[0], D[1], z - hz, TRUSS_COL);
    K.quad(A[0], A[1], z - hz, B[0], B[1], z - hz, B[0], B[1], z + hz, A[0], A[1], z + hz, TRUSS_COL);
  };
  // a box seen from below too
  const slab = (x, y, z, hx, h, hzs, col) => { K.box(x, y, z, hx, h, hzs, col); K.quad(x - hx, y, z - hzs, x + hx, y, z - hzs, x + hx, y, z + hzs, x - hx, y, z + hzs, col); };
  for (let k = 1; k < n; k++) {
    const z = -o.L / 2 + o.L * k / n;
    beam(-hw, H1 - 0.11, hw, H1 - 0.11, z, 0.11);
    for (const s of [-1, 1]) {
      beam(s * hw, roofAt(hw), s * Wi, roofAt(Wi), z, 0.1);
      K.box(s * Wi, H1, z, 0.06, y2 - H1, hz, TRUSS_COL);
      beam(s * Wi, upAt(Wi), 0, upAt(0), z, 0.08);
      for (let m = 1; m <= 2; m++) {
        const x = s * (hw - (hw - Wi) * m / 3), xp = s * (hw - (hw - Wi) * (m - 1) / 3);
        K.box(x, H1, z, 0.035, roofAt(x) - H1, 0.035, TRUSS_COL);
        beam(xp, H1, x, roofAt(x), z, 0.04);
      }
      const xt = s * hw * 0.55;
      K.box(xt, H1 - 0.5, z, 0.006, 0.3, 0.006, TRUSS_COL); slab(xt, H1 - 0.55, z, 0.6, 0.05, 0.03, TUBE);
    }
  }
  const rows = new Set();
  for (let i = 0; i < fans.length; i += 2) rows.add(Math.round(((fans[i] - o.cx) * -o.uz + (fans[i + 1] - o.cz) * o.ux) * 10) / 10);
  for (const b of rows) slab(-b, H1 - 0.12, 0, 0.05, 0.12, o.L / 2 - 0.4, TRUSS_COL);
}
const N_UP = [0, 1, 0], N_DOWN = [0, -1, 0];
// a shophouse cornice's soffit, returns and top: the trim's plaster, one facade record for all (plain wall: no window grid)
const CORNICE_LIN = lin(0xe2ddd0), CORNICE_F1 = [STYLE.plain, 0.5, 3, 0], CORNICE_F2 = [1, 0, 0, 0];
const ROAD_LAYOUT = { position: 3, normal: 3, aRoad: 4, aLanes: 4, aJunc: 4 };
const SIMPLE_LAYOUT = { position: 3, normal: 3, color: 3 };

// ---------- geometry helpers ----------
function area2(r) { let a = 0; for (let i = 0, n = r.length; i < n; i++) { const p = r[i], q = r[(i + 1) % n]; a += p[0] * q[1] - q[0] * p[1]; } return a; }
function pip(x, z, r) { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const xi = r[i][0], zi = r[i][1], xj = r[j][0], zj = r[j][1]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; }
function ringOf(flat) { const r = []; for (let i = 0; i < flat.length; i += 2) r.push([flat[i], flat[i + 1]]); return r; }
function centroidOf(r) { let a = 0, cx = 0, cz = 0; for (let i = 0, n = r.length; i < n; i++) { const p = r[i], q = r[(i + 1) % n]; const f = p[0] * q[1] - q[0] * p[1]; a += f; cx += (p[0] + q[0]) * f; cz += (p[1] + q[1]) * f; } if (Math.abs(a) < 1e-6) { let x = 0, z = 0; for (const p of r) { x += p[0]; z += p[1]; } return [x / r.length, z / r.length]; } return [cx / (3 * a), cz / (3 * a)]; }
// minimum-area oriented bounding box: {cx, cz, ux, uz (long axis unit), L (long), Wd (short)}
function obb(r) {
  let best = null;
  for (let i = 0; i < r.length; i++) {
    const p = r[i], q = r[(i + 1) % r.length];
    let ux = q[0] - p[0], uz = q[1] - p[1]; const l = Math.hypot(ux, uz); if (l < 0.5) continue; ux /= l; uz /= l;
    let mina = Infinity, maxa = -Infinity, minb = Infinity, maxb = -Infinity;
    for (const s of r) { const a = s[0] * ux + s[1] * uz, b = -s[0] * uz + s[1] * ux; mina = Math.min(mina, a); maxa = Math.max(maxa, a); minb = Math.min(minb, b); maxb = Math.max(maxb, b); }
    const ar = (maxa - mina) * (maxb - minb);
    if (!best || ar < best.area) {
      const ca = (mina + maxa) / 2, cb = (minb + maxb) / 2;
      best = { area: ar, cx: ca * ux - cb * uz, cz: ca * uz + cb * ux, ux, uz, A: maxa - mina, B: maxb - minb };
    }
  }
  if (!best) return null;
  if (best.B > best.A) { // make u the long axis
    const { ux, uz } = best; best.ux = -uz; best.uz = ux; [best.A, best.B] = [best.B, best.A];
  }
  return { cx: best.cx, cz: best.cz, ux: best.ux, uz: best.uz, L: best.A, Wd: best.B, area: best.area };
}
// inward offset of a CCW ring with a per-edge distance D[i] (edge i = r[i]→r[i+1]); null if it degenerates
function recessRing(r, D) {
  const n = r.length, out = [], dmax = Math.max(...D);
  const dir = i => { const p = r[i], q = r[(i + 1) % n]; const ex = q[0] - p[0], ez = q[1] - p[1], l = Math.hypot(ex, ez) || 1; return [ex / l, ez / l]; };
  for (let i = 0; i < n; i++) {
    const ip = (i - 1 + n) % n, dp = dir(ip), dn = dir(i);
    const a = [r[i][0] - dp[1] * D[ip], r[i][1] + dp[0] * D[ip]], b = [r[i][0] - dn[1] * D[i], r[i][1] + dn[0] * D[i]];
    const cr = dp[0] * dn[1] - dp[1] * dn[0];
    let v;
    if (Math.abs(cr) < 0.2) v = D[i] >= D[ip] ? b : a;
    else { const t = ((b[0] - a[0]) * dn[1] - (b[1] - a[1]) * dn[0]) / cr; v = [a[0] + dp[0] * t, a[1] + dp[1] * t]; }
    if (Math.hypot(v[0] - r[i][0], v[1] - r[i][1]) > dmax * 3.2) return null;
    out.push(v);
  }
  const A0 = area2(r), A1 = area2(out);
  return A1 > 0.35 * A0 ? out : null;
}
// A curved or finely faceted wall (edges turning by under 25°, same facade flag) is one run for the facade shader: the
// window grid, trims and signs run on round the facets — u counts from the run's start, wallLen is the run's length —
// instead of restarting on every facet with a seam and columns of another width. Per edge: {u0, len (of its run)}.
const RUN_COS = Math.cos(25 * Math.PI / 180);
// (scratch arrays shared by every call, grown as needed: a few typed arrays per ring for ~25k rings was garbage the
// phone's JavaScriptCore let pile up)
const RUN = { n: 0, dx: null, dz: null, len: null, u0: null, runLen: null, id: null, runs: [] };
function wallRuns(ring, flags) {
  const n = ring.length;
  if (RUN.n < n) { const m = Math.max(64, n * 2); RUN.n = m; RUN.dx = new Float64Array(m); RUN.dz = new Float64Array(m); RUN.len = new Float64Array(m); RUN.u0 = new Float64Array(m); RUN.runLen = new Float64Array(m); RUN.id = new Int32Array(m); }
  const { dx, dz, len, u0, runLen, id, runs } = RUN;
  for (let i = 0; i < n; i++) { const p = ring[i], q = ring[(i + 1) % n], l = Math.hypot(q[0] - p[0], q[1] - p[1]); len[i] = l; dx[i] = l > 0.05 ? (q[0] - p[0]) / l : 0; dz[i] = l > 0.05 ? (q[1] - p[1]) / l : 0; }
  const flag = i => (flags ? flags[i] : 0);
  // a new run starts at edge i when the wall turns a corner or changes its facade flag (degenerate edges carry on)
  const starts = i => {
    if (len[i] <= 0.05) return false;
    let j = (i - 1 + n) % n; while (j !== i && len[j] <= 0.05) j = (j - 1 + n) % n;
    return j === i || flag(j) !== flag(i) || dx[i] * dx[j] + dz[i] * dz[j] < RUN_COS;
  };
  let s0 = 0; while (s0 < n && !starts(s0)) s0++;
  if (s0 === n) s0 = 0; // a round building: one run all the way round
  runs.length = 0;
  let acc = 0;
  for (let k = 0; k < n; k++) {
    const i = (s0 + k) % n;
    if (k > 0 && starts(i)) { runs.push(acc); acc = 0; }
    u0[i] = acc; id[i] = runs.length; acc += len[i];
  }
  runs.push(acc);
  for (let i = 0; i < n; i++) runLen[i] = runs[id[i]];
  return { u0, len: runLen };
}
const c3 = hex => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
const srgbToLin = c => c.map(v => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// ---------- palettes ----------
const PAL = {
  // (greys and grey-greens, bronzes, a teal and a blue-green, one faint blue: all-blue mirror glass drowned the
  // skyline's icons)
  glass: [0x6e7d7c, 0x3f4b4a, 0x8e9692, 0x6a5f52, 0x4f6e64, 0x30383a, 0x7b8a8c, 0x55625f, 0x9ea7a3, 0x46717a, 0x5a8480, 0x7d6a4e],
  office: [0xd9d4c7, 0xc9c6bd, 0xb8b4aa, 0xe6e1d3, 0xa9a59b, 0xcfc4b0, 0x9c9a94],
  resi: [0xf1ede4, 0xe9e2d0, 0xdcd6cb, 0xf3e7d3, 0xe0e6e8, 0xd8cfc0],
  hdb: [0xf2efe6, 0xefe9da, 0xe8e4dc, 0xe9eef0, 0xf1e6d6, 0xe4ece0, 0xf3e3df, 0xe6e3ee, 0xf4ecd2],
  hdbAccent: [0xd9534f, 0x3f88c5, 0x5cb85c, 0xf0ad4e, 0x8e6bb5, 0x2bb3a6, 0xe27a3f, 0xc94c7c],
  shophouse: [0xa8d8b9, 0xf4b6c2, 0xf6e3a1, 0xa9d6e5, 0xf7c59f, 0xc9b6e4, 0xf3efe0, 0xe8a87c, 0xb5e0d3, 0xf9d5a7, 0xd4e09b, 0x9ec5e8, 0xefb1a1],
  lowrise: [0xe5dfd2, 0xd6cfc1, 0xcfc9bd, 0xe9e4da, 0xc4bfb4, 0xddd2bd],
  civic: [0xf4f1ea, 0xefe9dc, 0xf7f3e8],
  industrial: [0xb7b9b5, 0xa3a7a6, 0xc6c2b8],
  parking: [0xd6d3cb, 0xcfccc4],
  station: [0x8f9aa0],
  canopy: [0xc2c4c2, 0x9fa3a4],
};
// the older commercial blocks (1960s-80s slab offices and walk-ups in mosaic tile or painted render: cream, buff,
// salmon, terracotta, the odd celadon): a third of the offices and low-rise blocks without an OSM colour
const PAL_OLD = [0xe6d3ae, 0xd8bf96, 0xdcae92, 0xc08a6a, 0xb7917a, 0xe3c7b5, 0xcdb79a, 0xafbdb5];
// flat roofs without an OSM colour: mostly bare concrete screed in its shades of weathering, some coated in green or
// red-oxide waterproofing, a blue-grey membrane, the odd bitumen-dark one (HDB blocks: the concretes only)
const ROOF_DEFAULT = { dark: 0x5b5d60, flat: [0x9b9891, 0x8f8c86, 0xa7a49d, 0x858079, 0x9e9a92, 0x7c7a75, 0x6f8b72, 0x86a08a, 0x98624e, 0x8a98a0, 0x66686a] };
const FLAT_CONCRETES = 6;
const ROOF_CLAY = [0x9c5b36, 0x8f5a3a, 0xa86a42, 0x7f523a, 0x936147, 0x8a5a40, 0xa07050, 0x6f5548, 0xb06a40, 0x80604e, 0x94603c, 0x7a4e34];
const pick = (arr, s) => arr[Math.floor(s * arr.length) % arr.length];
const ROOF_CLAY_LIN = ROOF_CLAY.map(h => srgbToLin(c3(h))), FIREWALL_LIN = srgbToLin(c3(0xd6d0c3)); // (terrace roofs)
// a tall tower's roof is a pale plant deck, ringed by pale aluminium plant screens (dark OSM roof colours, and the glass
// tint on the screens' inner faces, read as a black hole from the air)
const DECK = 0xc4c2bb, SCREEN_LIN = srgbToLin(c3(0xc9cdcf));
// (no spires: the skyline's towers are flat-topped under the airport's height limit, and a needle on one read as a
// building that isn't there; null keeps the plain hollow crown)
const CROWNS = ['tiers', 'tiers', 'garden', null, null];

async function build({ cityUrl, groundUrl, exclusions = [], clearings = [], paint = [], crowned = [], placed = [], chunkSize = 300, quality = 'high' }) {
  const painted = new Map(paint); // [building id, wall colour]: landmarks that know a building's real colours
  const t0 = performance.now();
  const progress = (p, label) => self.postMessage({ type: 'progress', p, label });
  progress(0.02, 'Downloading OpenStreetMap Singapore');
  const [city, mask] = await Promise.all([fetch(cityUrl).then(r => r.json()), loadGroundMask(groundUrl)]);
  const M = city.meta;
  const res = M.res;
  const maskAt = (x, z, ch = 0) => {
    const i = Math.round((x - M.xmin) / res - 0.5), j = Math.round((z - M.zmin) / res - 0.5);
    if (i < 0 || j < 0 || i >= mask.w || j >= mask.h) return ch === 0 ? 255 : 0;
    return mask.data[(j * mask.w + i) * 4 + ch];
  };
  const nCx = Math.ceil((M.xmax - M.xmin) / chunkSize), nCz = Math.ceil((M.zmax - M.zmin) / chunkSize);
  // chunk keys allow cells outside the map (procedural outskirts beyond the OSM bbox)
  const chunkKey = (x, z) => {
    const cx = Math.floor((x - M.xmin) / chunkSize), cz = Math.floor((z - M.zmin) / chunkSize);
    return (cz + 50) * 1000 + (cx + 50);
  };
  // outskirts use 3x coarser chunks (fewer draw calls for distant filler estates)
  const coarseKey = (x, z) => {
    const cs = chunkSize * 3, cx = Math.floor((x - M.xmin) / cs), cz = Math.floor((z - M.zmin) / cs);
    return 900000 + (cz + 50) * 1000 + (cx + 50);
  };
  const chunks = new Map();
  const chunk = k => {
    // wallsNear / structNear: street-level detail (colonnade pillars, five-foot-way floors, laundry poles, walkway posts)
    // that the main thread only draws for nearby chunks
    if (!chunks.has(k)) chunks.set(k, { walls: new Geo(WALL_LAYOUT), roofs: new Geo(ROOF_LAYOUT), roads: new Geo(ROAD_LAYOUT), foot: new Geo(ROAD_LAYOUT), struct: new Geo(SIMPLE_LAYOUT), wallsNear: new Geo(WALL_LAYOUT, false), structNear: new Geo(SIMPLE_LAYOUT), phys: { pos: new Buf(), idx: new IBuf(), vc: 0 }, occl: { pos: new Buf(), idx: new IBuf(), vc: 0 } });
    return chunks.get(k);
  };
  // physics triangle soup per chunk (buildings + bridge decks)
  const physQuad = (ch, a, b, c, d) => { const P = ch.phys, base = P.vc; P.pos.p3(a[0], a[1], a[2]); P.pos.p3(b[0], b[1], b[2]); P.pos.p3(c[0], c[1], c[2]); P.pos.p3(d[0], d[1], d[2]); P.vc += 4; P.idx.p3(base, base + 1, base + 2); P.idx.p3(base, base + 2, base + 3); };
  // vertical wall quad p→q from y0 to y1 (same vertices and order as physQuad with [p,y0], [q,y0], [q,y1], [p,y1])
  const physWall = (ch, px, pz, qx, qz, y0, y1) => { const P = ch.phys, base = P.vc; P.pos.p3(px, y0, pz); P.pos.p3(qx, y0, qz); P.pos.p3(qx, y1, qz); P.pos.p3(px, y1, pz); P.vc += 4; P.idx.p3(base, base + 1, base + 2); P.idx.p3(base, base + 2, base + 3); };
  const physTri = (ch, a, b, c) => { const P = ch.phys, base = P.vc; P.pos.p3(a[0], a[1], a[2]); P.pos.p3(b[0], b[1], b[2]); P.pos.p3(c[0], c[1], c[2]); P.vc += 3; P.idx.p3(base, base + 1, base + 2); };
  // sight blockers that nothing collides with (pitched roofs, gables, arcade / void-deck ceilings, covered walkways):
  // the cutscene line-of-sight rays test them (core/visibility.js), driving and walking never meet them
  const occlTri = (ch, a, b, c) => { const P = ch.occl, base = P.vc; P.pos.p3(a[0], a[1], a[2]); P.pos.p3(b[0], b[1], b[2]); P.pos.p3(c[0], c[1], c[2]); P.vc += 3; P.idx.p3(base, base + 1, base + 2); };
  const occlQuad = (ch, a, b, c, d) => { occlTri(ch, a, b, c); occlTri(ch, a, c, d); };

  // occupancy grid for tree placement (2 m)
  const occ = new Uint8Array(mask.w * mask.h);
  const occFillRing = (ring, val) => {
    let zmin = Infinity, zmax = -Infinity;
    for (const p of ring) { zmin = Math.min(zmin, p[1]); zmax = Math.max(zmax, p[1]); }
    const j0 = Math.max(0, Math.ceil((zmin - M.zmin) / res - 0.5)), j1 = Math.min(mask.h - 1, Math.floor((zmax - M.zmin) / res - 0.5));
    const xs = [];
    for (let j = j0; j <= j1; j++) {
      const z = M.zmin + (j + 0.5) * res; xs.length = 0;
      for (let i = 0, n = ring.length; i < n; i++) { const a = ring[i], b = ring[(i + 1) % n]; if ((a[1] > z) !== (b[1] > z)) xs.push(a[0] + (z - a[1]) * (b[0] - a[0]) / (b[1] - a[1])); }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const i0 = Math.max(0, Math.ceil((xs[k] - M.xmin) / res - 0.5)), i1 = Math.min(mask.w - 1, Math.floor((xs[k + 1] - M.xmin) / res - 0.5));
        for (let i = i0; i <= i1; i++) occ[j * mask.w + i] = val;
      }
    }
  };
  const occDisc = (x, z, rad, val) => {
    const ci = (x - M.xmin) / res - 0.5, cj = (z - M.zmin) / res - 0.5, rr = rad / res;
    for (let j = Math.max(0, Math.floor(cj - rr)); j <= Math.min(mask.h - 1, Math.ceil(cj + rr)); j++)
      for (let i = Math.max(0, Math.floor(ci - rr)); i <= Math.min(mask.w - 1, Math.ceil(ci + rr)); i++)
        if ((i - ci) ** 2 + (j - cj) ** 2 <= rr * rr) occ[j * mask.w + i] = Math.max(occ[j * mask.w + i], val);
  };
  const occStroke = (pts, rad, val) => {
    for (let s = 0; s + 1 < pts.length; s++) {
      const [ax, az] = pts[s], [bx, bz] = pts[s + 1];
      const len = Math.hypot(bx - ax, bz - az); const n = Math.max(1, Math.ceil(len / res));
      for (let k = 0; k <= n; k++) occDisc(ax + (bx - ax) * k / n, az + (bz - az) * k / n, rad, val);
    }
  };
  const occAt = (x, z) => { const i = Math.round((x - M.xmin) / res - 0.5), j = Math.round((z - M.zmin) / res - 0.5); if (i < 0 || j < 0 || i >= mask.w || j >= mask.h) return 255; return occ[j * mask.w + i]; };

  // ---- road proximity grid: which building edges face a street (shophouse five-foot-ways / shopfronts)
  const RG = 24, roadGrid = new Map();
  for (let ri = 0; ri < city.roads.length; ri++) {
    const r = city.roads[ri];
    if (r.y && r.y.some(v => v > 3)) continue; // flyovers/bridges don't front buildings
    for (let i = 0; i + 1 < r.p.length / 2; i++) {
      const ax = r.p[i * 2], az = r.p[i * 2 + 1], bx = r.p[i * 2 + 2], bz = r.p[i * 2 + 3];
      for (let gx = Math.floor(Math.min(ax, bx) / RG); gx <= Math.floor(Math.max(ax, bx) / RG); gx++)
        for (let gz = Math.floor(Math.min(az, bz) / RG); gz <= Math.floor(Math.max(az, bz) / RG); gz++) {
          const k = gx * 100003 + gz; let l = roadGrid.get(k); if (!l) roadGrid.set(k, l = []); l.push(ri, i);
        }
    }
  }
  // clearance (m) from a point to the nearest road kerb; back lanes (service) and sidewalks are penalised
  const roadScore = (x, z) => {
    let best = 1e9; const gx = Math.floor(x / RG), gz = Math.floor(z / RG);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const l = roadGrid.get((gx + dx) * 100003 + gz + dz); if (!l) continue;
      for (let k = 0; k < l.length; k += 2) {
        const r = city.roads[l[k]], i = l[k + 1];
        const ax = r.p[i * 2], az = r.p[i * 2 + 1], bx = r.p[i * 2 + 2], bz = r.p[i * 2 + 3];
        const vx = bx - ax, vz = bz - az, L2 = vx * vx + vz * vz || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / L2));
        const d = Math.hypot(x - ax - vx * t, z - az - vz * t) - r.w / 2 + (r.c === 7 ? 7 : r.c === 9 ? 2.5 : 0);
        if (d < best) best = d;
      }
    }
    return best;
  };

  // ---- keep buildings off the carriageway: OSM outlines often poke a corner a metre or two into the road, where cars
  // hit a wall that isn't there visually. Ground-touching footprint vertices inside a drivable road (not bridges,
  // flyovers or covered roads) are pushed out to its kerb line, perpendicular to the nearest segment, so the rendered
  // and the physics walls agree. Deep overlaps (a road genuinely running under a building) are left alone.
  let kerbPushed = 0;
  const clearOfRoads = ring => {
    for (let pass = 0; pass < 2; pass++) for (const v of ring) {
      const gx = Math.floor(v[0] / RG), gz = Math.floor(v[1] / RG);
      let best = 0, bfx = 0, bfz = 0, bd = 0, bhw = 0;
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
        const l = roadGrid.get((gx + dx) * 100003 + gz + dz); if (!l) continue;
        for (let k = 0; k < l.length; k += 2) {
          const r = city.roads[l[k]];
          if (r.c > 7 || r.b || r.cv) continue;
          const i = l[k + 1], ax = r.p[i * 2], az = r.p[i * 2 + 1], vx = r.p[i * 2 + 2] - ax, vz = r.p[i * 2 + 3] - az, L2 = vx * vx + vz * vz || 1;
          const t = Math.max(0, Math.min(1, ((v[0] - ax) * vx + (v[1] - az) * vz) / L2));
          const fx = ax + vx * t, fz = az + vz * t, d = Math.hypot(v[0] - fx, v[1] - fz), hw = r.w / 2;
          const pen = hw - 0.2 - d;
          if (pen > best && hw - d <= (r.c === 7 ? 1.5 : 4) && d > 1e-3) { best = pen; bfx = fx; bfz = fz; bd = d; bhw = hw; }
        }
      }
      if (best > 0) { const k = (bhw + 0.05) / bd; v[0] = bfx + (v[0] - bfx) * k; v[1] = bfz + (v[1] - bfz) * k; kerbPushed++; }
    }
  };

  // ---- shop signboards. Each shop wall is dealt a run through its district's sign pool (signAtlas.js): board k (on
  // the facade shader's ~5.5 m unit grid, counted left to right seen from the street) shows pool[(base + k * stride) %
  // n], so along a wall no board repeats within n units; base and stride are the ones whose boards clash least with
  // those already dealt nearby — the same sign within six units (33 m) on a wall facing the same way, or 15 m round a
  // corner or across a lane
  // (dealt boards live flat in 40 m cells: x, z, nx, nz, sign; a board's clashes in a scratch row per sign)
  const SG = 40, signGrid = new Map(), SIGN_STRIDES = [1, 5, 7, 11], MAXB = 64;
  const clash = new Float32Array(MAXB * SIGN_POOLS[0].length), bxz = new Float64Array(MAXB * 4);
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  // a street frontage's boards, 12 m apart, need no clash search: a run through the district's pool from the building's
  // hash
  const frontSigns = (pool, id) => {
    const n = SIGN_POOLS[pool].length, st = SIGN_STRIDES.find(s => s > 1 && gcd(s, n) === 1) || 1;
    return signCode(pool, Math.floor(hash1(id * 5.7) * n), st);
  };
  const dealSigns = (ring, flags, pool, id) => {
    const P = SIGN_POOLS[pool], n = P.length, nE = ring.length, codes = new Array(nE).fill(0), NS = SIGN_POOLS[0].length;
    const run = wallRuns(ring, flags), u0 = Array.from(run.u0.subarray(0, nE)), rl = Array.from(run.len.subarray(0, nE));
    const elen = i => Math.hypot(ring[(i + 1) % nE][0] - ring[i][0], ring[(i + 1) % nE][1] - ring[i][1]);
    for (let s0 = 0; s0 < nE; s0++) {
      if (u0[s0] !== 0 || rl[s0] < 0.05) continue;
      let last = s0; for (let k = 1, i = (s0 + 1) % nE; k < nE && !(u0[i] === 0 && rl[i] >= 0.05); k++, i = (i + 1) % nE) last = i;
      const L = rl[s0], nb = Math.min(MAXB, Math.max(1, Math.floor(L / 5.5 + 0.5))), bw = L / nb;
      clash.fill(0, 0, nb * NS);
      for (let k = 0; k < nb; k++) {
        // the board's centre: u along the run from its start (board 0 at the far end, as the shader counts)
        const u = L - (k + 0.5) * bw;
        let e = s0; while (e !== last && u >= u0[e] + elen(e)) e = (e + 1) % nE;
        const p = ring[e], q = ring[(e + 1) % nE], el = elen(e) || 1, t = Math.min(1, Math.max(0, (u - u0[e]) / el));
        const x = p[0] + (q[0] - p[0]) * t, z = p[1] + (q[1] - p[1]) * t, nx = (q[1] - p[1]) / el, nz = -(q[0] - p[0]) / el;
        bxz[k * 4] = x; bxz[k * 4 + 1] = z; bxz[k * 4 + 2] = nx; bxz[k * 4 + 3] = nz;
        for (let gx = Math.floor((x - 33) / SG); gx <= Math.floor((x + 33) / SG); gx++) for (let gz = Math.floor((z - 33) / SG); gz <= Math.floor((z + 33) / SG); gz++) {
          const l = signGrid.get(gx * 100003 + gz); if (!l) continue;
          for (let j = 0; j < l.length; j += 5) {
            const d = Math.hypot(l[j] - x, l[j + 1] - z), same = l[j + 2] * nx + l[j + 3] * nz > 0.3;
            const w = same && d < 33 ? 2 - d / 33 : d < 15 ? 0.5 : 0;
            if (w > 0) clash[k * NS + l[j + 4]] += w;
          }
        }
      }
      // the run (base, stride) with the fewest clashes, searched from a per-wall start so that free walls differ
      const strides = SIGN_STRIDES.filter(st => gcd(st, n) === 1), nCand = n * strides.length;
      const c0 = Math.floor(hash1(id * 3.7 + s0 * 1.3) * nCand);
      let best = c0, bestCost = Infinity;
      for (let c = 0; c < nCand && bestCost > 0; c++) {
        const ci = (c0 + c) % nCand, base = ci % n, st = strides[Math.floor(ci / n)];
        let cost = 0; for (let k = 0; k < nb; k++) cost += clash[k * NS + P[(base + k * st) % n]];
        if (cost < bestCost) { bestCost = cost; best = ci; }
      }
      const base = best % n, st = strides[Math.floor(best / n)], code = signCode(pool, base, st);
      for (let i = s0; ; i = (i + 1) % nE) { codes[i] = code; if (i === last) break; }
      for (let k = 0; k < nb; k++) {
        const key = Math.floor(bxz[k * 4] / SG) * 100003 + Math.floor(bxz[k * 4 + 1] / SG);
        let l = signGrid.get(key); if (!l) signGrid.set(key, l = []);
        l.push(bxz[k * 4], bxz[k * 4 + 1], bxz[k * 4 + 2], bxz[k * 4 + 3], P[(base + k * st) % n]);
      }
    }
    return codes;
  };
  // a shophouse with no colour in OSM is painted one its neighbours (centroids within 9 m: the units either side) don't
  // have: drawn independently, a row of separately mapped units came out with two or three alike side by side
  const shopCols = new Map();
  const shopColour = (x, z, seed) => {
    const near = [];
    for (let gx = Math.floor((x - 9) / SG); gx <= Math.floor((x + 9) / SG); gx++) for (let gz = Math.floor((z - 9) / SG); gz <= Math.floor((z + 9) / SG); gz++)
      for (const o of shopCols.get(gx * 100003 + gz) || []) if (Math.hypot(o[0] - x, o[1] - z) < 9) near.push(o[2]);
    const pal = PAL.shophouse, k0 = Math.floor(seed * pal.length);
    let hex = pal[k0];
    for (let t = 0; t < pal.length; t++) { const c = pal[(k0 + t * 5) % pal.length]; if (!near.includes(c)) { hex = c; break; } }
    const key = Math.floor(x / SG) * 100003 + Math.floor(z / SG);
    let l = shopCols.get(key); if (!l) shopCols.set(key, l = []);
    l.push([x, z, hex]);
    return hex;
  };

  // ================= BUILDINGS =================
  progress(0.1, 'Raising the skyline');
  const excl = exclusions.map(p => p.map(q => [q[0], q[1]]));
  const excluded = (x, z) => excl.some(p => pip(x, z, p));
  let nb = 0, wallTris = 0, roofTris = 0;
  const buildingInfo = []; // for main thread: footprint centroid/height (used by radar, missions, vegetation)
  // collected for the street furniture (streetscape.js): shopfront points, pier-side pot spots, wares in front of the
  // shops, shophouse back walls,
  // HDB blocks, and table spots in void decks and hawker colonnades
  // OSM buildings not drawn as their own block (taken over by a landmark, or rebuilt as an open hawker hall):
  // nothing else may hang on their outlines (the night neon would float in the air)
  const rebuilt = [];
  // per stall: front-centre x, z, yaw (to its aisle), 1 for the famous one, its seed (when it trades: world/scenes.js)
  const hawkerStalls = [], deckOutlets = [];
  const shopFronts = [], piers = [], shopGoods = [], shopBacks = [], hdbBlocks = [], colonnade = [], hawkerHalls = [];
  // hawker centres: low halls named as one, or holding one (OSM puts most as a POI inside a plain building)
  const HAWKER = /food cent(re|er)|hawker|cooked food/i, hawkerPois = city.pois.filter(p => HAWKER.test(p.n || ''));
  const isHawkerHall = (b, ring, area) => !b.noPhys && (b.m || 0) < 0.5 && b.h <= 21 && (b.l || 1) <= 3 && area > 600
    && (HAWKER.test(b.n || '') || hawkerPois.some(p => pip(p.x, p.z, ring)));
  // ---- procedural outskirts: HDB estates and condos beyond the OSM bbox so the skyline doesn't end
  const outskirts = [];
  {
    const W2 = mask.w, H2 = mask.h;
    const clampLand = (x, z) => {
      const i = Math.min(W2 - 1, Math.max(0, Math.round((x - M.xmin) / res))), j = Math.min(H2 - 1, Math.max(0, Math.round((z - M.zmin) / res)));
      return mask.data[(j * W2 + i) * 4] > 200;
    };
    let oid = 1e6; const R = 2400, step = 58;
    for (let z = M.zmin - R; z < M.zmax + R; z += step) for (let x = M.xmin - R; x < M.xmax + R; x += step) {
      const inside = x > M.xmin - 40 && x < M.xmax + 40 && z > M.zmin - 40 && z < M.zmax + 40;
      if (inside) continue;
      const jx = x + (rand() - 0.5) * 18, jz = z + (rand() - 0.5) * 18;
      if (!clampLand(jx, jz)) continue;
      // also require land a bit further out along the same direction (avoid sea strips)
      if (rand() < 0.3) continue;
      const estate = Math.floor(jx / 420) * 7 + Math.floor(jz / 420) * 13;
      const ang = (hash1(estate) < 0.5 ? 0 : Math.PI / 2) + (hash1(estate * 1.7) - 0.5) * 0.5 + (rand() < 0.2 ? Math.PI / 2 : 0);
      // each estate has its era: old towns of 10-13 storey slabs, new towns of 26-40 storey blocks, landed streets of
      // low houses, the rest mixed — the skyline beyond the city rises and falls by estate (an even field read as
      // any city). (Hash-picked: the builder's rand() sequence, and every tree planted after this, stays the same.)
      const era = hash1(estate * 3.3 + 0.7);
      let kind = rand();
      if (era > 0.8) kind = 0.94 + kind * 0.06;
      let L, Wd, h, style, levels;
      if (kind < 0.62) { L = 48 + rand() * 26; Wd = 12 + rand() * 3; levels = 12 + Math.floor(rand() * 14); h = levels * 2.85 + 3; style = STYLE.hdb; }
      else if (kind < 0.82) { L = 22 + rand() * 6; Wd = 22 + rand() * 6; levels = 16 + Math.floor(rand() * 24); h = levels * 2.85 + 3; style = STYLE.hdb; }
      else if (kind < 0.94) { L = 26 + rand() * 12; Wd = 26 + rand() * 10; levels = 24 + Math.floor(rand() * 20); h = levels * 3.2; style = STYLE.resi; }
      else { L = 30 + rand() * 30; Wd = 20 + rand() * 20; levels = 3; h = 10 + rand() * 6; style = STYLE.lowrise; }
      if (style === STYLE.hdb && era < 0.3) { levels = 10 + levels % 4; h = levels * 2.85 + 3; }
      else if (style === STYLE.hdb && era < 0.58) { levels = 26 + levels % 15; h = levels * 2.85 + 3; }
      else if (era > 0.8) { L *= 0.5; Wd *= 0.6; levels = hash1(oid * 0.37) < 0.5 ? 2 : 3; h = levels * 3.2 + 1.5; }
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const pts = [[-L / 2, -Wd / 2], [L / 2, -Wd / 2], [L / 2, Wd / 2], [-L / 2, Wd / 2]].map(([u, v]) => [jx + u * ca - v * sa, jz + u * sa + v * ca]);
      outskirts.push({ id: oid++, p: pts.flat(), h, s: style, l: levels, noPhys: true });
    }
  }
  // ---- crowns for the skyline's ~40 tallest towers: the flat-roofed glass and office ones, one per tower (OSM maps many
  // as building parts side by side; parts that are already a crown, a few floors over a lower part, keep theirs), each by
  // its seed: setback tiers, a tier over a sky garden, or just the hollow crown (not where a landmark already crowns
  // the tower)
  const crownOf = new Map(), landmarkCrowned = new Set(crowned);
  {
    const tall = city.buildings.filter(b => (b.s === STYLE.glass || b.s === STYLE.office) && !b.r && b.h > 120 && b.h - (b.m || 0) > 60 && !landmarkCrowned.has(b.id)).sort((a, c) => c.h - a.h);
    const at = [];
    for (const b of tall) {
      if (crownOf.size >= 40) break;
      const ring = ringOf(b.p), [cx, cz] = centroidOf(ring);
      if (Math.abs(area2(ring)) < 1000 || excluded(cx, cz) || at.some(p => Math.hypot(p[0] - cx, p[1] - cz) < 45)) continue;
      at.push([cx, cz]); crownOf.set(b.id, CROWNS[Math.floor(hash1(b.id * 9.7) * CROWNS.length)]);
    }
  }
  // shophouse cornices' ends: [x, z (on the wall line), nx, nz, yB, yT] by 1 m cell, and the caps (the box's open end)
  // each may need — not where the next unit's cornice runs on from it at least as deep (drawn after the buildings)
  const corniceEnds = new Map(), corniceCaps = [];
  for (const b of city.buildings.concat(outskirts)) {
    let outer = ringOf(b.p);
    if (outer.length < 3) continue;
    if (!b.noPhys && (b.m || 0) < 3) clearOfRoads(outer);
    const [cx, cz] = centroidOf(outer);
    if (excluded(cx, cz)) { rebuilt.push(b.id); continue; }
    if (area2(outer) < 0) outer.reverse();
    const holes = (b.ho || []).map(ringOf).filter(h => h.length >= 3).map(h => (area2(h) > 0 ? h.reverse() : h));
    const seed = hash1(b.id + 0.5);
    const style = b.s;
    const hawker = isHawkerHall(b, outer, Math.abs(area2(outer)) / 2);
    if (hawker) rebuilt.push(b.id);
    // (Maxwell is the old market hall of 1928: cream walls under a long, steep gabled roof of weathered metal, low eaves,
    // a raised clerestory along its ridge, its steel trusses open to the hall below)
    const maxwell = hawker && /maxwell/i.test(b.n || '');
    // (a single-storey hall's OSM height is its roof's; the stalls stand under a 4.6 m colonnade below it)
    const top = hawker ? Math.min(b.h, 4.5 * (b.l || 1) + 3) : Math.min(b.h, TOWER_MAX_H);
    const base = b.m || 0;
    const ch = chunk(b.noPhys ? coarseKey(cx, cz) : chunkKey(cx, cz));
    // colours
    let wallHex = painted.get(b.id) ?? b.c;
    let palette = style === STYLE.glass ? PAL.glass : style === STYLE.office ? PAL.office : style === STYLE.resi ? PAL.resi : style === STYLE.hdb ? PAL.hdb : style === STYLE.shophouse ? PAL.shophouse : style === STYLE.civic ? PAL.civic : style === STYLE.industrial ? PAL.industrial : style === STYLE.parking ? PAL.parking : style === STYLE.station ? PAL.station : style === STYLE.canopy ? PAL.canopy : PAL.lowrise;
    if ((wallHex == null || wallHex < 0) && style === STYLE.shophouse && !b.noPhys) wallHex = shopColour(cx, cz, seed);
    else if (wallHex == null || wallHex < 0) wallHex = pick((style === STYLE.office || style === STYLE.lowrise) && hash1(b.id * 4.3) < 0.35 ? PAL_OLD : palette, seed);
    let wallCol = srgbToLin(c3(maxwell ? 0xe8dcbc : wallHex));
    if (style === STYLE.glass && b.c != null) wallCol = mixc(wallCol, srgbToLin(c3(pick(PAL.glass, seed))), 0.5);
    // accent colour packed into aF2.w as hue index for HDB/shophouse shutters, + 128 * building use (tools/building-uses.mjs:
    // only retail/unknown buildings get shopfronts and signboards; hospitals, schools, offices, hotels... get lobbies)
    const accent = Math.floor(hash1(b.id * 3.1) * 8) + 128 * (hawker ? 1 : b.u || 0);
    // aF2.z: the block number from an OSM name like "Blk 5" (hospital entrance plaques), 0 when there is none
    // (an HDB block's own number, OSM addr:housenumber, for its gables: signAtlas.js blockCode)
    const blkM = b.n && /^(?:Blk|Block)\s*(\d{1,3})\b/i.exec(b.n), blockNo = style === STYLE.hdb ? blockCode(b.hn) : blkM ? +blkM[1] : 0;
    let roofShape = b.r || 0;
    let roofH = roofShape ? (b.rh || 2) : 0;
    if (hawker && !roofShape) { roofShape = 2; roofH = Math.min(3.5, Math.sqrt(Math.abs(area2(outer)) / 2) * 0.09); }
    if (style === STYLE.shophouse && !roofShape && top < 18 && seed < 0.85) { roofShape = 1; roofH = Math.min(3.2, 1.2 + seed * 2.5); }
    // shophouses: the OSM height usually includes the roof; keep the pitch modest and extend the walls so every floor shows
    let topAdj = top;
    if (style === STYLE.shophouse && roofShape) { roofH = Math.min(roofH, Math.max(1.4, (top - base) * 0.22)); topAdj = top + roofH * 0.6; }
    // (an open hall: 5.6 m to the ceiling of a single-storey one, under a fascia; 4.8 m under the floors of a block;
    // Maxwell 4.4 m to its trusses' ties, under a thin fascia and low eaves)
    const hallH = (b.l || 1) > 1 ? 4.8 : maxwell ? 4.4 : 5.6;
    if (hawker) topAdj = maxwell ? hallH + 0.35 + roofH : Math.max(top, hallH + 0.7 + roofH);
    const area = Math.abs(area2(outer)) / 2;
    let floorH = style === STYLE.shophouse ? 3.9 : style === STYLE.glass ? 4.1 : style === STYLE.office ? 3.9 : style === STYLE.parking ? 3.0 : style === STYLE.hdb ? 2.85 : style === STYLE.civic ? 5.0 : 3.25;
    // (distant procedural outskirts skip the parapet: its inner faces are sub-pixel there, ~90k triangles)
    const flatParapet = !roofShape && top - base > 7 && style !== STYLE.canopy && style !== STYLE.station && !b.noPhys;
    const wallTop = roofShape ? Math.max(base + 1, topAdj - roofH) : top;
    if (style === STYLE.shophouse) floorH = Math.max(2.9, (wallTop - Math.max(base, 0)) / Math.max(1, Math.round(b.l || 2)));
    // a procedural crown's setback tier is inset by 11% of the tower's width (20% over a sky garden)
    const crown = crownOf.get(b.id), crownO = crown && flatParapet && !holes.length ? obb(outer) : null;
    const tierD = crown === 'garden' ? 0.2 : 0.11, tierRing = crownO ? recessRing(outer, outer.map(() => Math.max(crown === 'garden' ? 4 : 2.5, crownO.Wd * tierD))) : null;
    const tiers = !!tierRing;
    // other tall towers get a hollow crown: the facade runs on past the roof slab (hides the plant, finishes the skyline)
    const crownH = flatParapet && !tiers && (style === STYLE.glass || style === STYLE.office) && top > 90 && !b.noPhys ? Math.min(12, 2.5 + seed * 7 + (top - 90) * 0.02) : 0;
    const roofY = flatParapet ? top - Math.max(0.9, crownH) : wallTop;
    const y0 = base > 0.01 ? base : -0.4;
    const f1 = [style, seed, floorH, base];
    const gBase = Math.max(base, 0);

    // ---- per-edge facade flags, packed into aF2.w as accent + 16*flag (+ 128*use):
    // 1 shophouse front above the five-foot-way (signboard), 2 recessed shopfront, 3 HDB void-deck back wall,
    // 4 HDB common-corridor side, 5 HDB end wall (painted block number), 6 hawker hall (columns, ceiling, floor)
    const nE = outer.length, eFlag = new Array(nE).fill(0);
    const edgeN = i => { const p = outer[i], q = outer[(i + 1) % nE]; const ex = q[0] - p[0], ez = q[1] - p[1], len = Math.hypot(ex, ez) || 1; return [ez / len, -ex / len, len]; };
    let recess = null, H1 = 0, cornice = null, hallFans = null;
    const isShop = style === STYLE.shophouse && !b.noPhys && base < 0.5 && wallTop - gBase > floorH * 1.7;
    const isHdb = style === STYLE.hdb;
    if (isShop) {
      // the edge facing the best street becomes the five-foot-way front
      let bi = -1, bs = 8.5;
      for (let i = 0; i < nE; i++) {
        const [nx, nz, len] = edgeN(i); if (len < 2.8 || len > 90) continue;
        const p = outer[i], q = outer[(i + 1) % nE];
        const sc = roadScore((p[0] + q[0]) / 2 + nx * 1.5, (p[1] + q[1]) / 2 + nz * 1.5);
        if (sc < bs) { bs = sc; bi = i; }
      }
      if (bi >= 0) {
        const D = new Array(nE).fill(0); D[bi] = 1.9 + seed * 0.5;
        const r2 = recessRing(outer, D);
        if (r2) { recess = { ring: r2, D, pw: 0.5, step: 5.5, first: true, flag: 2 }; eFlag[bi] = 1; }
        const p = outer[bi], q = outer[(bi + 1) % nE], len = Math.hypot(q[0] - p[0], q[1] - p[1]);
        for (let t = 2.5; t < len; t += 5) shopFronts.push(p[0] + (q[0] - p[0]) * t / len, p[1] + (q[1] - p[1]) * t / len);
        // back walls (facing away from the street) carry the aircon condensers
        const [fx, fz] = edgeN(bi);
        for (let i = 0; i < nE; i++) {
          const [nx, nz, len2] = edgeN(i); if (len2 < 3 || nx * fx + nz * fz > -0.7) continue;
          const a = outer[i], c = outer[(i + 1) % nE];
          shopBacks.push([a[0], a[1], c[0], c[1], nx, nz, gBase, floorH, Math.max(1, Math.round((wallTop - gBase) / floorH) - 1)]);
        }
        // the cornice under the eaves runs along the front, and on round a side facing a street (a corner unit's)
        cornice = eFlag.map((_, i) => {
          const [nx, nz, len2] = edgeN(i); if (i === bi) return true;
          if (len2 < 2.8 || nx * fx + nz * fz < -0.7) return false;
          const p = outer[i], q = outer[(i + 1) % nE];
          return roadScore((p[0] + q[0]) / 2 + nx * 1.5, (p[1] + q[1]) / 2 + nz * 1.5) < 8.5;
        });
      }
    }
    let hdbO = null, hdbSlab = false, deckCodes = null, deckShops = -1;
    if (isHdb) {
      hdbO = obb(outer);
      hdbSlab = !!hdbO && hdbO.L > hdbO.Wd * 1.8;
      const corr = hash1(b.id * 5.3) < 0.5 ? 1 : -1;
      // a point block has flats' windows on every face but one, its number painted up the narrowest broad face (half
      // its faces blank was a tower of 20-30 m blind walls, which no HDB tower is)
      let gi = -1, gLen = 1e9;
      for (let i = 0; i < nE; i++) {
        const [nx, nz, len] = edgeN(i);
        if (!hdbO) break;
        const du = nx * hdbO.ux + nz * hdbO.uz, dv = nx * -hdbO.uz + nz * hdbO.ux;
        if (hdbSlab) { if (Math.abs(du) > 0.8 && len > 6 && len < 26) eFlag[i] = 5; else if (dv * corr > 0.8 && len > 16) eFlag[i] = 4; }
        else if (len > 10 && len < 34 && len < gLen) { gi = i; gLen = len; }
      }
      if (gi >= 0) eFlag[gi] = 5;
      if (!b.noPhys && base < 0.5 && top > 14 && !holes.length) {
        const r2 = recessRing(outer, new Array(nE).fill(3.0));
        if (r2) recess = { ring: r2, D: new Array(nE).fill(3.0), pw: 0.75, step: 6.5, first: false, flag: 3 };
      }
      // void-deck shops: on about half the blocks with a void deck, its straight side best facing a street within 15 m
      // is a row of ~5.5 m shop units, one of them a Singapore Pools outlet (its queue: world/scenes.js). The facade
      // shader reads the row from its back wall's code, in place of the block number (vF2.z: 1 + the outlet's unit,
      // counted left to right seen from outside, + 16 x the row's turn through the trades; 0 on the other walls)
      if (recess) {
        deckCodes = new Array(nE).fill(0);
        const r = wallRuns(outer, eFlag), shops = hash1(b.id * 2.9) < 0.5;
        let bs = 15;
        for (let i = 0; shops && i < nE; i++) {
          const [nx, nz, len] = edgeN(i), p = outer[i], q = outer[(i + 1) % nE];
          if (len < 16 || r.u0[i] !== 0 || Math.abs(r.len[i] - len) > 0.05) continue;
          const sc = roadScore((p[0] + q[0]) / 2 + nx * 1.5, (p[1] + q[1]) / 2 + nz * 1.5);
          if (sc < bs) { bs = sc; deckShops = i; }
        }
        if (deckShops >= 0) {
          const [nx, nz, len] = edgeN(deckShops), p = outer[deckShops], q = outer[(deckShops + 1) % nE];
          const n = Math.max(1, Math.floor(len / 5.5 + 0.5)), pk = Math.min(n - 1, Math.floor(hash1(b.id * 4.1) * n));
          deckCodes[deckShops] = 1 + pk + 16 * Math.floor(hash1(b.id * 6.7) * 4);
          // the outlet's door, on the deck 0.7 m out from the shopfront, the way out of it, and the row: the outlet's unit,
          // how many, how wide (unit k's door is k - outlet unit widths from it along (nz, -nx))
          const t = 1 - (pk + 0.5) / n, D = recess.D[deckShops] - 0.7;
          deckOutlets.push(p[0] + (q[0] - p[0]) * t - nx * D, p[1] + (q[1] - p[1]) * t - nz * D, Math.atan2(nx, nz), hash1(b.id * 8.3), pk, n, len / n);
        }
      }
      if (!b.noPhys && base < 0.5 && hdbO) hdbBlocks.push({ ring: outer, cx, cz, ux: hdbO.ux, uz: hdbO.uz });
    }
    // shop walls (the facade shader's shopWall: shophouses and low-rise shops, shops at the foot of low offices) are
    // dealt their signboards
    const shopUse = (b.u || 0) < 1.5 || (style === STYLE.shophouse && b.u > 5.5 && b.u < 8.5);
    // street frontage (aF2.w + 4096): a run of wall 25 m or more facing a street within 12 m. Where it has nothing else
    // at its foot (no lobby, no shops) the facade shader gives it a shop unit every ~12 m with ad panels between, its
    // boards a run through the district's pool (frontSigns)
    const front = new Array(nE).fill(0);
    if (!b.noPhys && !hawker && gBase < 1 && FRONT_STYLES.has(style) && FRONT_USES.has(b.u || 0)) {
      const run = wallRuns(outer, eFlag);
      for (let i = 0; i < nE; i++) {
        const [nx, nz, len] = edgeN(i); if (eFlag[i] || len < 4 || run.len[i] < 25) continue;
        const p = outer[i], q = outer[(i + 1) % nE];
        if (roadScore((p[0] + q[0]) / 2 + nx * 1.5, (p[1] + q[1]) / 2 + nz * 1.5) < 12) front[i] = 1;
      }
    }
    const shopFronted = !b.noPhys && !hawker && gBase < 1 && shopUse && (style === STYLE.shophouse || style === STYLE.lowrise || (style === STYLE.office && top < 60));
    const signCodes = shopFronted ? dealSigns(outer, eFlag, DISTRICT_POOL[districtAt(cx, cz)] || 0, b.id)
      : !blockNo && front.includes(1) ? new Array(nE).fill(frontSigns(DISTRICT_POOL[districtAt(cx, cz)] || 0, b.id)) : null;
    if (recess) H1 = gBase + floorH;
    if (hawker) H1 = gBase + hallH;

    const OT = b.noPhys ? 'o.' : '';
    // (codes: per edge, the run of signboards dealt to it, in place of the block number)
    // (align: the outline a recessed ring was offset from: its walls are measured along the outline's, so a shopfront
    // behind the five-foot-way keeps the unit grid — colours, boards, piers — of the facade above it)
    // (fTop: the wall top the facade's floor grid counts down from, if not the building's)
    const addWalls = (ring, yA, yB, f1x, colour, inward = false, flags = null, tag = 'w.main', codes = null, align = null, fTop = wallTop) => {
      TAG = OT + tag;
      let au0 = null, alen = null;
      if (align) { const r = wallRuns(align, eFlag); au0 = Array.from(r.u0.subarray(0, ring.length)); alen = Array.from(r.len.subarray(0, ring.length)); }
      const run = wallRuns(ring, flags);
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i], q = ring[(i + 1) % ring.length];
        const ex = q[0] - p[0], ez = q[1] - p[1]; const len = Math.hypot(ex, ez); if (len < 0.05) continue;
        let nx = ez / len, nz = -ex / len;
        if (inward) { nx = -nx; nz = -nz; }
        const f2 = [align ? alen[i] : run.len[i], fTop, codes ? codes[i] : blockNo, accent + 16 * (flags ? flags[i] : 0) + (ring === outer ? 4096 * front[i] : 0)];
        const n = [nx, 0, nz], u0 = align ? au0[i] + (p[0] - align[i][0]) * ex / len + (p[1] - align[i][1]) * ez / len : run.u0[i];
        const W = ch.walls;
        const a = W.wv(p[0], yA, p[1], n, colour, u0, yA, f1x, f2);
        const bb = W.wv(q[0], yA, q[1], n, colour, u0 + len, yA, f1x, f2);
        const c = W.wv(q[0], yB, q[1], n, colour, u0 + len, yB, f1x, f2);
        const d = W.wv(p[0], yB, p[1], n, colour, u0, yB, f1x, f2);
        if (!inward) { ch.walls.tri(a, c, bb); ch.walls.tri(a, d, c); }
        else { ch.walls.tri(a, bb, c); ch.walls.tri(a, c, d); }
        wallTris += 2;
        if (!inward && yB - yA > 1.5 && !b.noPhys) physWall(ch, p[0], p[1], q[0], q[1], Math.max(yA, -0.5), yB);
      }
    };
    // generic wall-material quad (winding chosen from the normal), uv = aWall
    const wQuad = (A, B, C, Dq, n, col, uvA, uvB, uvC, uvD, f1x, f2, g = ch.walls) => {
      const i0 = g.wv(A[0], A[1], A[2], n, col, uvA[0], uvA[1], f1x, f2);
      const i1 = g.wv(B[0], B[1], B[2], n, col, uvB[0], uvB[1], f1x, f2);
      const i2 = g.wv(C[0], C[1], C[2], n, col, uvC[0], uvC[1], f1x, f2);
      const i3 = g.wv(Dq[0], Dq[1], Dq[2], n, col, uvD[0], uvD[1], f1x, f2);
      const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
      if ((uy * vz - uz * vy) * n[0] + (uz * vx - ux * vz) * n[1] + (ux * vy - uy * vx) * n[2] >= 0) { g.tri(i0, i1, i2); g.tri(i0, i2, i3); }
      else { g.tri(i0, i2, i1); g.tri(i0, i3, i2); }
      wallTris += 2;
    };
    // square column (4 faces, wall material style 13) + its collider
    const pillar = (pcx, pcz, ux, uz, w, yA, yB, f2, g = ch.wallsNear) => {
      const h = w / 2, vx = -uz, vz = ux, fP = [13, seed, floorH, base];
      const C = [[-h, -h], [h, -h], [h, h], [-h, h]].map(([a, q]) => [pcx + ux * a + vx * q, pcz + uz * a + vz * q]);
      for (let k = 0; k < 4; k++) {
        const P0 = C[k], Q0 = C[(k + 1) % 4];
        let nx = Q0[1] - P0[1], nz = -(Q0[0] - P0[0]); const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
        if (nx * ((P0[0] + Q0[0]) / 2 - pcx) + nz * ((P0[1] + Q0[1]) / 2 - pcz) < 0) { nx = -nx; nz = -nz; }
        wQuad([P0[0], yA, P0[1]], [Q0[0], yA, Q0[1]], [Q0[0], yB, Q0[1]], [P0[0], yB, P0[1]], [nx, 0, nz], wallCol, [k * w, yA], [k * w + w, yA], [k * w + w, yB], [k * w, yB], fP, f2, g);
        physQuad(ch, [P0[0], yA, P0[1]], [Q0[0], yA, Q0[1]], [Q0[0], yB, Q0[1]], [P0[0], yB, P0[1]]);
      }
    };

    if (hawker) {
      // ---- hawker centre: an open-sided hall. Columns round the outline carry the fascia (and any floors above) and a
      // ceiling of tube lights; inside, on a tiled floor, islands of stalls stand back to back with tables, fans and
      // tray-return stations round them (worker/hawkerhall.js lays it out)
      const FLOOR_Y = 0.12, fA = accent + 16 * 6, o = obb(outer), f2h = [1, wallTop, blockNo, fA], flCol = srgbToLin(c3(0xb4b2ac));
      addWalls(outer, H1, wallTop, (b.l || 1) > 1 ? [style, seed, floorH, H1] : [STYLE.plain, seed, floorH, base], wallCol, false, eFlag);
      // ceiling (drawn from afar with the fascia: the open sides show it; Maxwell has none, its roof's trusses show) and
      // floor over the outline, uv in the hall's frame (the ceiling's tubes run in rows along it)
      const flat = []; for (const p of outer) flat.push(p[0], p[1]);
      const tris = earcut(flat), ux0 = o ? o.ux : 1, uz0 = o ? o.uz : 0;
      const uA = i => flat[i * 2] * ux0 + flat[i * 2 + 1] * uz0, vA = i => -flat[i * 2] * uz0 + flat[i * 2 + 1] * ux0;
      const fC = [12, seed, floorH, base], fF = [14, seed, floorH, base];
      TAG = 'w.ffw';
      for (let t = 0; t < tris.length; t += 3) {
        let ia = tris[t], ib = tris[t + 1], ic = tris[t + 2];
        // (wound to face down for the ceiling, the other way for the floor)
        if ((flat[ib * 2] - flat[ia * 2]) * (flat[ic * 2 + 1] - flat[ia * 2 + 1]) - (flat[ic * 2] - flat[ia * 2]) * (flat[ib * 2 + 1] - flat[ia * 2 + 1]) < 0) { const k = ib; ib = ic; ic = k; }
        const ax = flat[ia * 2], az = flat[ia * 2 + 1], bx = flat[ib * 2], bz = flat[ib * 2 + 1], cx2 = flat[ic * 2], cz2 = flat[ic * 2 + 1];
        const G = ch.walls, N = ch.wallsNear;
        if (!maxwell) G.tri(G.wv(ax, H1, az, N_DOWN, wallCol, uA(ia), vA(ia), fC, f2h), G.wv(bx, H1, bz, N_DOWN, wallCol, uA(ib), vA(ib), fC, f2h), G.wv(cx2, H1, cz2, N_DOWN, wallCol, uA(ic), vA(ic), fC, f2h));
        N.tri(N.wv(ax, FLOOR_Y, az, N_UP, flCol, uA(ia), vA(ia), fF, f2h), N.wv(cx2, FLOOR_Y, cz2, N_UP, flCol, uA(ic), vA(ic), fF, f2h), N.wv(bx, FLOOR_Y, bz, N_UP, flCol, uA(ib), vA(ib), fF, f2h));
        occlTri(ch, [ax, H1, az], [bx, H1, bz], [cx2, H1, cz2]);
        physTri(ch, [ax, FLOOR_Y, az], [cx2, FLOOR_Y, cz2], [bx, FLOOR_Y, bz]);
        wallTris += 2;
      }
      // the floor's step round the edge, and the columns (drawn from afar too: without them the hall would float)
      TAG = 'w.pillar';
      for (let i = 0; i < nE; i++) {
        const p = outer[i], q = outer[(i + 1) % nE], len = Math.hypot(q[0] - p[0], q[1] - p[1]); if (len < 0.6) continue;
        const ux = (q[0] - p[0]) / len, uz = (q[1] - p[1]) / len, inx = -uz, inz = ux, f2 = [len, wallTop, blockNo, fA];
        wQuad([p[0], -0.3, p[1]], [q[0], -0.3, q[1]], [q[0], FLOOR_Y, q[1]], [p[0], FLOOR_Y, p[1]], [-inx, 0, -inz], flCol, [0, -0.3], [len, -0.3], [len, FLOOR_Y], [0, FLOOR_Y], [11, seed, floorH, base], f2, ch.wallsNear);
        physQuad(ch, [p[0], -0.3, p[1]], [q[0], -0.3, q[1]], [q[0], FLOOR_Y, q[1]], [p[0], FLOOR_Y, p[1]]);
        const pw = 0.6, nP = Math.max(2, Math.round(len / 6) + 1);
        for (let k = 1; k < nP; k++) {
          const t = pw / 2 + 0.02 + (len - pw - 0.04) * k / (nP - 1);
          pillar(p[0] + ux * t + inx * (pw / 2 + 0.03), p[1] + uz * t + inz * (pw / 2 + 0.03), ux, uz, pw, y0, H1, f2, ch.walls);
        }
      }
      // inside: stalls (each with its lightbox over its photo menus and the grade sticker on its counter), the rows'
      // colliders, tray returns with their boards, fans and tables (one stool colour a centre, ~15% of them choped);
      // stalls, fans, trays and tables are instanced street furniture, the boards near-detail facade quads
      if (o) {
        const lay = hallLayout(outer, o, k => hash1(b.id * 7.3 + k), pip), S = lay.stalls, nS = S.length / 4;
        hawkerHalls.push([o.cx, o.cz, o.ux, o.uz, o.L, o.Wd]);
        const first = Math.floor(hash1(b.id * 2.9) * FOOD_COUNT), famous = Math.floor(hash1(b.id * 5.1) * nS);
        // a facade quad facing the stall's aisle: local x lx0..lx1 (left to right seen from the front), height ly0..ly1
        const board = (x, z, yaw, lx0, lx1, ly0, ly1, lz, kind, cell, sd) => {
          const c = Math.cos(yaw), s = Math.sin(yaw), P = (lx, y) => [x + lx * c + lz * s, FLOOR_Y + y, z - lx * s + lz * c], w = lx1 - lx0, y0b = FLOOR_Y + ly0, y1b = FLOOR_Y + ly1;
          wQuad(P(lx0, ly0), P(lx1, ly0), P(lx1, ly1), P(lx0, ly1), [s, 0, c], [0.8, 0.8, 0.78], [0, y0b], [w, y0b], [w, y1b], [0, y1b], [15, sd, ly1 - ly0, y0b], [w, kind, cell, 0], ch.wallsNear);
        };
        TAG = 's.hawker';
        const [p0, p1] = STALL.PANEL, [sx, sy, ss] = STALL.STICKER;
        for (let i = 0; i < nS; i++) {
          const x = S[i * 4], z = S[i * 4 + 1], yaw = S[i * 4 + 2], k = S[i * 4 + 3], sd = hash1(b.id + k * 3.7);
          // the famous stall has the long queue (Maxwell's is Tian Tian's chicken rice), one or two more a short one
          const food = (first + k * 7) % FOOD_COUNT, star = i === famous, cell = star && maxwell ? TIAN_TIAN : FOOD_FIRST + food;
          const queue = star ? 2 : hash1(b.id * 3.9 + k * 1.7) < 2.5 / nS ? 1 : 0;
          colonnade.push([x, z, yaw, 'stall', stallPiece(stallVariant(star && maxwell ? 0 : food, sd), maxwell), FLOOR_Y]);
          board(x, z, yaw, -STALL.PANEL_W / 2, STALL.PANEL_W / 2, p0, p1, 0.005, 0, cell, sd);
          board(x, z, yaw, sx - ss / 2, sx + ss / 2, sy, sy + ss, 0.006, 1, FOOD_FIRST + FOOD_COUNT + 1, sd);
          hawkerStalls.push(x, z, yaw, queue, sd);
        }
        const I = lay.islands;
        for (let i = 0; i < I.length; i += 8) for (let k = 0; k < 4; k++) {
          const a = i + k * 2, c = i + ((k + 1) % 4) * 2;
          physWall(ch, I[a], I[a + 1], I[c], I[c + 1], FLOOR_Y, FLOOR_Y + 2.6);
        }
        const T = lay.trays;
        for (let i = 0; i < T.length; i += 3) {
          const x = T[i], z = T[i + 1], yaw = T[i + 2], sd = hash1(b.id * 3.3 + i), c = Math.cos(yaw) * 0.82, s = Math.sin(yaw) * 0.82;
          colonnade.push([x, z, yaw, 'trays', sd, FLOOR_Y]);
          board(x, z, yaw, -TRAY.BOARD_W / 2, TRAY.BOARD_W / 2, TRAY.BOARD[0], TRAY.BOARD[1], -0.235, 2, FOOD_FIRST + FOOD_COUNT, sd);
          physWall(ch, x - c, z + s, x + c, z - s, FLOOR_Y, FLOOR_Y + 1.5);
        }
        for (let i = 0; i < lay.fans.length; i += 2) colonnade.push([lay.fans[i], lay.fans[i + 1], 0, 'fan', hash1(b.id + i * 1.3), H1]);
        hallFans = lay.fans;
        for (let i = 0; i < lay.carts.length; i += 3) colonnade.push([lay.carts[i], lay.carts[i + 1], lay.carts[i + 2], 'cleanCart', 0.5, FLOOR_Y]);
        // one stool colour a centre; a quarter of the tables choped with a packet of tissues
        const stool = Math.floor(hash1(b.id * 4.1) * 4);
        for (let i = 0; i < lay.tables.length; i += 3) {
          const hc = hash1(b.id * 9.7 + i * 0.37), chope = hc < 0.15 ? 1 : hc < 0.25 ? 2 : 0;
          colonnade.push([lay.tables[i], lay.tables[i + 1], lay.tables[i + 2], 'hawkerTable', (stool + 4 * chope + 0.5) / 12, FLOOR_Y]);
        }
      }
    } else if (recess) {
      // upper floors stand on the original outline; the ground floor steps back behind a colonnade (its shopfronts
      // under the same shops' boards)
      addWalls(outer, H1, wallTop, f1, wallCol, false, eFlag, 'w.main', signCodes);
      addWalls(recess.ring, y0, H1, f1, wallCol, false, recess.D.map((d, i) => d > 0 ? recess.flag : eFlag[i]), 'w.recess', deckCodes || signCodes, outer);
      const FLOOR_Y = 0.12, col0 = colonnade.length;
      for (let i = 0; i < nE; i++) {
        if (!(recess.D[i] > 0)) continue;
        const j = (i + 1) % nE, p = outer[i], q = outer[j], p2 = recess.ring[i], q2 = recess.ring[j];
        const ex = q[0] - p[0], ez = q[1] - p[1], len = Math.hypot(ex, ez); if (len < 0.6) continue;
        const ux = ex / len, uz = ez / len, inx = -uz, inz = ux;
        const fl = recess.flag, f2 = [len, wallTop, blockNo, accent + 16 * fl];
        const uvOf = P => [(P[0] - p[0]) * ux + (P[1] - p[1]) * uz, (P[0] - p[0]) * inx + (P[1] - p[1]) * inz];
        // soffit (plaster ceiling with lamps), tiled floor raised one step, and the step's riser
        TAG = 'w.ffw';
        wQuad([p[0], H1, p[1]], [q[0], H1, q[1]], [q2[0], H1, q2[1]], [p2[0], H1, p2[1]], [0, -1, 0], wallCol, uvOf(p), uvOf(q), uvOf(q2), uvOf(p2), [12, seed, floorH, base], f2);
        if (!b.noPhys) occlQuad(ch, [p[0], H1, p[1]], [q[0], H1, q[1]], [q2[0], H1, q2[1]], [p2[0], H1, p2[1]]);
        if (gBase < 0.5) {
          const flCol = srgbToLin(c3(isShop ? 0xb9a58e : 0xb4b2ac));
          wQuad([p[0], FLOOR_Y, p[1]], [q[0], FLOOR_Y, q[1]], [q2[0], FLOOR_Y, q2[1]], [p2[0], FLOOR_Y, p2[1]], [0, 1, 0], flCol, uvOf(p), uvOf(q), uvOf(q2), uvOf(p2), [14, seed, floorH, base], f2, ch.wallsNear);
          wQuad([p[0], -0.3, p[1]], [q[0], -0.3, q[1]], [q[0], FLOOR_Y, q[1]], [p[0], FLOOR_Y, p[1]], [-inx, 0, -inz], flCol, [0, -0.3], [len, -0.3], [len, FLOOR_Y], [0, FLOOR_Y], [11, seed, floorH, base], f2, ch.wallsNear);
          physQuad(ch, [p[0], FLOOR_Y, p[1]], [q[0], FLOOR_Y, q[1]], [q2[0], FLOOR_Y, q2[1]], [p2[0], FLOOR_Y, p2[1]]);
          physQuad(ch, [p[0], -0.3, p[1]], [q[0], -0.3, q[1]], [q[0], FLOOR_Y, q[1]], [p[0], FLOOR_Y, p[1]]);
        }
        const pw = recess.pw, nP = Math.max(2, Math.round(len / recess.step) + 1); TAG = 'w.pillar';
        for (let k = recess.first ? 0 : 1; k < nP; k++) {
          const t = pw / 2 + 0.02 + (len - pw - 0.04) * k / (nP - 1);
          pillar(p[0] + ux * t + inx * (pw / 2 + 0.03), p[1] + uz * t + inz * (pw / 2 + 0.03), ux, uz, pw, y0, H1, f2);
          if (isShop && k < nP - 1) {
            piers.push([p[0] + ux * (t + pw / 2 + 0.34) + inx * 0.32, p[1] + uz * (t + pw / 2 + 0.34) + inz * 0.32]);
            // and the middle of the bay against the shopfront, where a shop sets out its wares (facing the street)
            const tm = t + (len - pw) / (nP - 1) / 2, dm = recess.D[i] - 0.45;
            shopGoods.push([p[0] + ux * tm + inx * dm, p[1] + uz * tm + inz * dm, Math.atan2(-inx, -inz)]);
          }
        }
        // furniture in the void deck's bays (bays meeting at a corner share it: one set there)
        const spot = (x, z, kind, yaw = Math.atan2(ux, uz)) => {
          for (let j = col0; j < colonnade.length; j++) if (Math.hypot(colonnade[j][0] - x, colonnade[j][1] - z) < 2.6) return;
          colonnade.push([x, z, yaw, kind, undefined, FLOOR_Y]); // (on the bay's raised floor)
        };
        // stone (chess) tables mid-bay; residents' bicycles and benches against the back wall, facing out
        if (!isShop && gBase < 0.5 && i !== deckShops) for (let k = 1; k < nP; k++) {
          const t = pw / 2 + (len - pw) * (k - 0.5) / (nP - 1), D = recess.D[i], hb = hash1(b.id * 1.9 + i * 7.3 + k * 3.1);
          if (len / (nP - 1) <= 4) continue;
          if (hb < 0.3) spot(p[0] + ux * t + inx * D / 2, p[1] + uz * t + inz * D / 2, 'stoneTable');
          else if (hb < 0.42) spot(p[0] + ux * t + inx * (D - 0.75), p[1] + uz * t + inz * (D - 0.75), 'cycles', Math.atan2(-inx, -inz));
          else if (hb < 0.52) spot(p[0] + ux * t + inx * (D - 0.4), p[1] + uz * t + inz * (D - 0.4), 'bench', Math.atan2(-inx, -inz));
        }
      }
    } else addWalls(outer, y0, wallTop, f1, wallCol, false, eFlag, 'w.main', signCodes);
    for (const h of holes) addWalls(h, y0, wallTop, f1, wallCol, false, null, 'w.hole');
    // a canopy over the street front of an office tower's glazed lobby: at street level the tower otherwise came down
    // to the pavement as one sheet of glass. The edge nearest a road, kept short of its kerb (near detail only).
    if (!b.noPhys && (style === STYLE.glass || style === STYLE.office) && top >= 80 && base < 0.5 && !recess) {
      let bi = -1, bs = 12;
      for (let i = 0; i < nE; i++) {
        const [nx, nz, len] = edgeN(i); if (len < 10) continue;
        const p = outer[i], q = outer[(i + 1) % nE], sc = roadScore((p[0] + q[0]) / 2 + nx * 0.5, (p[1] + q[1]) / 2 + nz * 0.5);
        if (sc < bs) { bs = sc; bi = i; }
      }
      const D = Math.min(3.2, bs - 0.8);
      if (bi >= 0 && D > 1.6) {
        TAG = 's.canopy';
        const [nx, nz, len] = edgeN(bi), p = outer[bi], q = outer[(bi + 1) % nE], hw = Math.min(len * 0.6, 26) / 2, y = floorH + 0.2;
        CANOPY.at(ch.structNear, (p[0] + q[0]) / 2 + nx * D / 2, y, (p[1] + q[1]) / 2 + nz * D / 2, Math.atan2(nx, nz));
        CANOPY.box(0, 0, 0, hw, 0.38, D / 2, CANOPY_COL.top);
        CANOPY.quad(-hw, 0, -D / 2, hw, 0, -D / 2, hw, 0, D / 2, -hw, 0, D / 2, CANOPY_COL.soffit);
      }
    }
    if (flatParapet) {
      const pf = [STYLE.plain, seed, floorH, base];
      addWalls(outer, roofY, top, pf, crownH > 0 ? SCREEN_LIN : wallCol, true, null, 'w.parapet');
    }
    TAG = OT + 'r.main';
    // roof colour
    let roofHex = crownH > 0 || tiers ? DECK : maxwell ? 0x86624a : b.rc; // (Maxwell: rust-weathered metal over cream)
    if (roofHex == null || roofHex < 0) {
      // weathered Marseille/clay tiles in many shades, the odd re-roofed grey one
      if (roofShape && (style === STYLE.shophouse || style === STYLE.civic || style === STYLE.lowrise)) roofHex = seed < 0.88 ? pick(ROOF_CLAY, hash1(b.id * 2.3)) : ROOF_DEFAULT.dark;
      else if (roofShape) roofHex = ROOF_DEFAULT.dark;
      else roofHex = ROOF_DEFAULT.flat[Math.floor(hash1(b.id * 5.3) * (isHdb ? FLAT_CONCRETES : ROOF_DEFAULT.flat.length))];
    }
    let roofCol = srgbToLin(c3(roofHex));
    // OSM roof:colour "red" etc. reads as plastic: pull pitched heritage roofs towards weathered clay
    if (roofShape && b.rc != null && b.rc >= 0) {
      const rc = c3(b.rc), sat = Math.max(...rc) - Math.min(...rc);
      if (style === STYLE.shophouse || style === STYLE.civic || style === STYLE.lowrise || sat > 0.45) roofCol = mixc(roofCol, srgbToLin(c3(pick(ROOF_CLAY, hash1(b.id * 2.3)))), 0.75);
    }
    const rv = 0.85 + hash1(b.id * 7.7) * 0.3; roofCol = roofCol.map(v => v * rv);
    const roofAttr = [style, seed, roofShape ? 1 : 0, 0];

    // flat roof / cap (also used under pitched roofs as base)
    const addFlat = (ringO, ringsH, y, down = false) => {
      const flat = [], holeIdx = [];
      for (const p of ringO) flat.push(p[0], p[1]);
      for (const h of ringsH) { holeIdx.push(flat.length / 2); for (const p of h) flat.push(p[0], p[1]); }
      const tris = earcut(flat, holeIdx.length ? holeIdx : undefined);
      const baseV = ch.roofs.vc;
      const ny = down ? -1 : 1;
      for (let i = 0; i < flat.length; i += 2) ch.roofs.rv(flat[i], y, flat[i + 1], 0, ny, 0, roofCol, roofAttr);
      for (let t = 0; t < tris.length; t += 3) {
        const ia = tris[t], ib = tris[t + 1], ic = tris[t + 2];
        const a2 = (flat[ib * 2] - flat[ia * 2]) * (flat[ic * 2 + 1] - flat[ia * 2 + 1]) - (flat[ic * 2] - flat[ia * 2]) * (flat[ib * 2 + 1] - flat[ia * 2 + 1]);
        // up-facing triangles need negative signed area in (x,z)
        const flip = down ? a2 < 0 : a2 > 0;
        if (flip) ch.roofs.tri(baseV + ia, baseV + ic, baseV + ib); else ch.roofs.tri(baseV + ia, baseV + ib, baseV + ic);
        if (!down && !b.noPhys) physTri(ch, [flat[ia * 2], y, flat[ia * 2 + 1]], [flat[ib * 2], y, flat[ib * 2 + 1]], [flat[ic * 2], y, flat[ic * 2 + 1]]);
        roofTris++;
      }
    };
    const roofTri = (a, bb, c, colour = roofCol, attr = roofAttr, sight = true, down = false) => {
      // computes face normal, ensures it points up/outward (down: the underside, seen from below)
      let ux = bb[0] - a[0], uy = bb[1] - a[1], uz = bb[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      let A = a, B = bb, C = c;
      if (down ? ny > 0 : ny < 0) { B = c; C = bb; nx = -nx; ny = -ny; nz = -nz; }
      const i0 = ch.roofs.rv(A[0], A[1], A[2], nx, ny, nz, colour, attr);
      const i1 = ch.roofs.rv(B[0], B[1], B[2], nx, ny, nz, colour, attr);
      const i2 = ch.roofs.rv(C[0], C[1], C[2], nx, ny, nz, colour, attr);
      ch.roofs.tri(i0, i1, i2); roofTris++;
      if (sight && !b.noPhys) occlTri(ch, A, B, C);
    };
    // a planar quad a-b-c-d of roof: its four vertices, not two triangles' six (pitched roofs are mostly quads)
    const roofQuad = (a, bb, c, d, colour = roofCol, attr = roofAttr, sight = true) => {
      const px = c[0] - a[0], py = c[1] - a[1], pz = c[2] - a[2], qx = d[0] - bb[0], qy = d[1] - bb[1], qz = d[2] - bb[2];
      let nx = py * qz - pz * qy, ny = pz * qx - px * qz, nz = px * qy - py * qx;
      const l = Math.hypot(nx, ny, nz) || 1, flip = ny < 0, s = flip ? -1 / l : 1 / l; nx *= s; ny *= s; nz *= s;
      const R = ch.roofs, i0 = R.rv(a[0], a[1], a[2], nx, ny, nz, colour, attr), i1 = R.rv(bb[0], bb[1], bb[2], nx, ny, nz, colour, attr);
      const i2 = R.rv(c[0], c[1], c[2], nx, ny, nz, colour, attr), i3 = R.rv(d[0], d[1], d[2], nx, ny, nz, colour, attr);
      if (flip) { R.tri(i0, i2, i1); R.tri(i0, i3, i2); } else { R.tri(i0, i1, i2); R.tri(i0, i2, i3); }
      roofTris += 2;
      if (sight && !b.noPhys) occlQuad(ch, a, bb, c, d);
    };
    const gableEnd = (a, bb, c) => {
      // vertical triangle in wall material (plain)
      const pt = TAG; TAG = 'w.gable';
      let nx = (bb[2] - a[2]), nz = -(bb[0] - a[0]); const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
      const f2 = [1, top, 1, accent], pf = [STYLE.plain, seed, floorH, base];
      const gn = [nx, 0, nz];
      const i0 = ch.walls.wv(a[0], a[1], a[2], gn, wallCol, 0, a[1], pf, f2);
      const i1 = ch.walls.wv(bb[0], bb[1], bb[2], gn, wallCol, 1, bb[1], pf, f2);
      const i2 = ch.walls.wv(c[0], c[1], c[2], gn, wallCol, 0.5, c[1], pf, f2);
      ch.walls.tri(i0, i2, i1); ch.walls.tri(i0, i1, i2); // double sided (cheap; orientation-agnostic)
      if (!b.noPhys) occlTri(ch, a, bb, c);
      TAG = pt;
    };

    let roofDone = false, eaveU = null; // (the eaves' run of a gable roof, [0, 0] for eaves all round)
    if (roofShape === 1 || roofShape === 2) {
      const o = obb(outer);
      // shophouse roofs pitch front-to-back: ridge parallel to the street front (across the narrow plot)
      if (o && style === STYLE.shophouse) {
        const fi = eFlag.indexOf(1);
        let alongShort = o.L > o.Wd * 1.4 && o.Wd < 10;
        if (fi >= 0) { const p = outer[fi], q = outer[(fi + 1) % nE]; const fx = q[0] - p[0], fz = q[1] - p[1], fl = Math.hypot(fx, fz) || 1; alongShort = Math.abs((fx * o.ux + fz * o.uz) / fl) < 0.5; }
        if (alongShort) { const ux0 = o.ux; o.ux = -o.uz; o.uz = ux0; [o.L, o.Wd] = [o.Wd, o.L]; }
      }
      // (only on near-rectangular plans: on an L or a wedge the box's roof hangs metres past the facades)
      if (o && o.area > 0 && area / o.area > 0.9 && o.Wd > 2) {
        // a shophouse is a unit of a terrace (OSM maps some terraces unit by unit, some as one outline): its gable roof
        // stops at the party walls, no overhang there, and a plastered firewall, a ridge of triangular section with its
        // crest hf above the tiles, stands up each one. Each unit adds the one at its end furthest along a fixed world
        // direction, so a row of separately mapped units gets one per party wall
        const shopGable = roofShape === 1 && style === STYLE.shophouse && !hawker; // (a hawker hall keeps its own roof)
        if (shopGable && (o.ux < 0 || (o.ux === 0 && o.uz < 0))) { o.ux = -o.ux; o.uz = -o.uz; }
        const ov = 0.35, ovU = shopGable ? 0 : ov; // eave overhang
        const L = o.L / 2 + ovU, Wh = o.Wd / 2 + ov;
        const ux = o.ux, uz = o.uz, vx = -uz, vz = ux;
        if (!hawker) eaveU = roofShape === 2 ? [0, 0] : [ux, uz];
        const P = (a, bq, y) => [o.cx + ux * a + vx * bq, y, o.cz + uz * a + vz * bq];
        const ridgeIn = roofShape === 2 ? Math.min(Wh, L * 0.9) : 0;
        const fi = shopGable ? eFlag.indexOf(1) : -1;
        // a shophouse's front roof (over the front house) rises ~5 m back from the eaves at 25-29° and the rest of the
        // plot falls back gently to the rear: from the street the clay tiles show over the cornice, and the ridges of a
        // row of units mapped one by one line up whatever their depths (a ridge down the middle of a deep plot was too
        // flat to see from anywhere near)
        const e = wallTop; let vR = 0, r = topAdj, sF = 0;
        if (fi >= 0) {
          const [fnx, fnz] = edgeN(fi); sF = fnx * vx + fnz * vz > 0 ? 1 : -1;
          vR = sF * Math.max(0, o.Wd / 2 - 5.2);
          r = e + (Wh - Math.abs(vR)) * (0.47 + 0.08 * hash1(b.id * 6.1));
        }
        const c1 = P(-L, -Wh, e), c2 = P(L, -Wh, e), c3 = P(L, Wh, e), c4 = P(-L, Wh, e);
        const r1 = P(-L + ridgeIn, 0, r), r2 = P(L - ridgeIn, 0, r);
        // and a terrace mapped as one outline is still a row of houses, not one long shed: a roof per unit on the
        // facade's ~5.5 m unit grid (materials.js SHOP_UNIT_SETUP, along the five-foot-way front), each re-tiled in its
        // own time
        const cuts = [];
        if (fi >= 0) {
          const p = outer[fi], q = outer[(fi + 1) % nE], fl = Math.hypot(q[0] - p[0], q[1] - p[1]);
          const unitN = fl > 8 ? Math.max(1, Math.floor(fl / 5.5 + 0.5)) : 1;
          for (let k = 1; k < unitN; k++) {
            const a = (p[0] + (q[0] - p[0]) * k / unitN - o.cx) * ux + (p[1] + (q[1] - p[1]) * k / unitN - o.cz) * uz;
            if (Math.abs(a) < L - 1.5) cuts.push(a);
          }
          cuts.sort((x, y) => x - y);
        }
        if (hawker) {
          // a hawker centre's roof: deep eaves over the columns (a plastered soffit under them, a fascia board along
          // the edge), a hipped lower roof up to a raised middle that breathes through a band of louvres (the
          // clerestory), and a hipped roof over that, overhanging it. Maxwell's is gabled, steeper, over low eaves: its
          // ends are tall cream gables, an oculus under the clerestory's roof, and from inside the roof is seen from
          // below, on its trusses
          const ovE = maxwell ? 1.2 : 1.5, We = o.Wd / 2 + ovE, Le = o.L / 2 + ovE, Wi = Math.max(2.2, o.Wd * 0.17), Lg = o.L / 2 - 0.05;
          const Li = maxwell ? Lg : Math.max(Wi, o.L / 2 - o.Wd / 2 + Wi), pitch = maxwell ? 0.42 : 0.26, pitchU = maxwell ? 0.62 : 0.42;
          const y1 = e + (We - Wi) * pitch, y2 = y1 + (maxwell ? 1.5 : 1.05), Wu = Wi + 0.7, Lu = Li + 0.7, y3 = y2 + Wu * pitchU;
          const box = (l, w, y) => [P(-l, -w, y), P(l, -w, y), P(l, w, y), P(-l, w, y)];
          const lo = box(Le, We, e), mid = box(maxwell ? Le : Li, Wi, y1), up = box(Lu, Wu, y2), ridgeL = maxwell ? Lu : Math.max(0, Lu - Wu);
          const ridge = [P(-ridgeL, 0, y3), P(ridgeL, 0, y3)], rOf = [0, 1, 1, 0], sides = maxwell ? [0, 2] : [0, 1, 2, 3];
          // (Maxwell's roof seen from inside: each face again, facing down a hand's breadth under it)
          const under = lin(0x8c8476), roofUnder = (A, B, C) => roofTri(...[A, B, C].map(q => [q[0], q[1] - 0.06, q[2]]), under, roofAttr, false, true);
          for (const k of sides) {
            const j = (k + 1) % 4, ra = ridge[rOf[k]], rb = ridge[rOf[j]];
            roofTri(lo[k], lo[j], mid[j]); roofTri(lo[k], mid[j], mid[k]);
            roofTri(up[k], up[j], rb); if (ra !== rb) roofTri(up[k], rb, ra);
            if (maxwell) { roofUnder(lo[k], lo[j], mid[j]); roofUnder(lo[k], mid[j], mid[k]); roofUnder(up[k], up[j], rb); roofUnder(up[k], rb, ra); }
          }
          if (maxwell) {
            // the gables, fanned from the middle of each end wall over the fascia (roof heights at the wall: the lower
            // roof's at its long walls, the clerestory's foot and head, the upper roof's at the clerestory and ridge),
            // each side facing its own way; a dark round vent, the oculus, under the clerestory's roof
            const w0 = o.Wd / 2, yw = e + ovE * pitch, yu = y2 + 0.7 * pitchU, yc = (y1 + y2) / 2, pf = [STYLE.plain, seed, floorH, base], f2g = [1, top, 1, accent];
            const ring = [[-w0, wallTop - 0.05], [w0, wallTop - 0.05], [w0, yw - 0.06], [Wi, y1 - 0.06], [Wi, yu - 0.06], [0, y3 - 0.08], [-Wi, yu - 0.06], [-Wi, y1 - 0.06], [-w0, yw - 0.06]];
            const oculus = Array.from({ length: 12 }, (_, k) => [0.55 * Math.cos(k / 12 * Math.PI * 2), yc + 0.55 * Math.sin(k / 12 * Math.PI * 2)]);
            // a fan round (b, y) points in the end wall's plane at a, centre first; CCW in (b, y) faces -u
            const fan = (a, pts, n, col, cw) => {
              const id = pts.map(([q, y]) => { const p = P(a, q, y); return ch.walls.wv(p[0], p[1], p[2], n, col, q + w0, y, pf, f2g); });
              for (let k = 1; k < pts.length; k++) { const k1 = k + 1 < pts.length ? k + 1 : 1; if (cw) ch.walls.tri(id[0], id[k1], id[k]); else ch.walls.tri(id[0], id[k], id[k1]); }
            };
            TAG = OT + 'w.gable';
            for (const sa of [-1, 1]) for (const side of [1, -1]) {
              const n = [o.ux * sa * side, 0, o.uz * sa * side], cw = sa * side > 0, a = sa * Lg;
              fan(a, [[0, (wallTop + y1) / 2], ...ring], n, wallCol, cw);
              if (!b.noPhys && side > 0) for (let k = 0; k < ring.length; k++) occlTri(ch, P(a, 0, (wallTop + y1) / 2), P(a, ...ring[k]), P(a, ...ring[(k + 1) % ring.length]));
              fan(a + sa * side * 0.04, [[0, yc], ...oculus], n, [0.03, 0.03, 0.03], cw);
            }
            TAG = OT + 'r.main';
            marketTrusses(TRUSS.at(ch.structNear, o.cx, 0, o.cz, Math.atan2(o.ux, o.uz)), o, H1, { e, We, Wi, y2, y3, Wu, pitch }, hallFans || []);
          }
          // the clerestory: a dark band behind three (Maxwell: four, along its long sides) tilted louvre slats a side
          TAG = OT + 'w.clerestory';
          const pf = [STYLE.plain, seed, floorH, base], f2c = [1, top, blockNo, accent], vent = [0.035, 0.036, 0.038], nSlat = maxwell ? 4 : 3, slatH = (y2 - y1) / nSlat;
          const band = maxwell ? box(Li, Wi, y1) : mid;
          for (const k of sides) {
            const A = band[k], B = band[(k + 1) % 4], ex = B[0] - A[0], ez = B[2] - A[2], l = Math.hypot(ex, ez) || 1, nx = ez / l, nz = -ex / l;
            wQuad(A, B, [B[0], y2, B[2]], [A[0], y2, A[2]], [nx, 0, nz], vent, [0, y1], [l, y1], [l, y2], [0, y2], pf, f2c);
            for (let t = 0; t < nSlat; t++) {
              const yt = y1 + (t + 1) * slatH - 0.02, yb = yt - slatH * 0.9, d = 0.16;
              roofQuad([A[0], yt, A[2]], [B[0], yt, B[2]], [B[0] + nx * d, yb, B[2] + nz * d], [A[0] + nx * d, yb, A[2] + nz * d], roofCol.map(v => v * 0.8));
            }
          }
          // the eaves: soffit (from just inside the walls, so no sliver of sky shows between an outline and its box)
          // and the fascia board round the edge
          const soff = box(o.L / 2 - 1, o.Wd / 2 - 1, e - 0.3), edge = box(Le, We, e - 0.3), sCol = lin(maxwell ? 0xefe7d2 : 0xe4e2dc);
          for (const k of sides) {
            const j = (k + 1) % 4, A = edge[k], B = edge[j], ex = B[0] - A[0], ez = B[2] - A[2], l = Math.hypot(ex, ez) || 1;
            wQuad(soff[k], soff[j], B, A, N_DOWN, sCol, [0, 0], [l, 0], [l, 1], [0, 1], pf, f2c, ch.walls);
            wQuad(A, B, [B[0], e + 0.06, B[2]], [A[0], e + 0.06, A[2]], [ez / l, 0, -ex / l], sCol, [0, e - 0.3], [l, e - 0.3], [l, e + 0.06], [0, e + 0.06], pf, f2c);
          }
          // the raised roof's overhang closed underneath, out from the top of the louvres (seen from below, its slopes
          // face away: the sky showed through, and the roof floated over a gap)
          const inU = box(Li, Wi, y2);
          for (let k = 0; k < 4; k++) {
            const j = (k + 1) % 4, A = up[k], B = up[j], l = Math.hypot(B[0] - A[0], B[2] - A[2]) || 1;
            wQuad(inU[k], inU[j], B, A, N_DOWN, sCol, [0, 0], [l, 0], [l, 1], [0, 1], pf, f2c, ch.walls);
          }
          TAG = OT + 'r.main';
        } else if (shopGable) {
          TAG = OT + 'r.terrace';
          const fwAttr = [style, seed, 2, 0], hb = 0.15, hf = 0.45;
          const at = [-L, ...cuts, L];
          for (let k = 0; k + 1 < at.length; k++) {
            const a0 = at[k], a1 = at[k + 1], hu = hash1(b.id * 13.7 + k * 3.1);
            const col = cuts.length ? (hu < 0.25 ? pick(ROOF_CLAY_LIN, hash1(b.id + k * 7.9)) : roofCol).map(v => v * (0.86 + 0.28 * hash1(hu * 91.3))) : roofCol;
            const u1 = P(a0, -Wh, e), u2 = P(a1, -Wh, e), u3 = P(a1, Wh, e), u4 = P(a0, Wh, e), s1 = P(a0, vR, r), s2 = P(a1, vR, r);
            roofQuad(u1, u2, s2, s1, col);
            roofQuad(u3, u4, s1, s2, col);
          }
          for (const a of [...cuts, L]) {
            for (const [v0, v1] of [[-Wh, vR], [vR, Wh]]) {
              const y0 = v0 === vR ? r : e, y1 = v1 === vR ? r : e;
              for (const sd of [-1, 1]) {
                const f0 = P(a + sd * hb, v0, y0), f1 = P(a + sd * hb, v1, y1), t0 = P(a, v0, y0 + hf), t1 = P(a, v1, y1 + hf);
                roofQuad(f0, f1, t1, t0, FIREWALL_LIN, fwAttr, false);
              }
            }
            // (its end over the street front closed: the street opposite sees it)
            if (sF) {
              const R = ch.roofs, A = P(a - sF * hb, sF * Wh, e), B = P(a + sF * hb, sF * Wh, e), C = P(a, sF * Wh, e + hf);
              R.tri(R.rv(A[0], A[1], A[2], sF * vx, 0, sF * vz, FIREWALL_LIN, fwAttr), R.rv(B[0], B[1], B[2], sF * vx, 0, sF * vz, FIREWALL_LIN, fwAttr), R.rv(C[0], C[1], C[2], sF * vx, 0, sF * vz, FIREWALL_LIN, fwAttr));
              roofTris++;
            }
          }
          TAG = OT + 'r.main';
        } else {
          roofQuad(c1, c2, r2, r1);
          roofQuad(c3, c4, r1, r2);
        }
        if (hawker) { /* (its own roof, above) */ } else if (roofShape === 2) { roofTri(c2, c3, r2); roofTri(c4, c1, r1); }
        else { gableEnd(P(L - ovU, -Wh + ov, e), P(L - ovU, Wh - ov, e), P(L - ovU, vR, r)); gableEnd(P(-L + ovU, Wh - ov, e), P(-L + ovU, -Wh + ov, e), P(-L + ovU, vR, r)); }
        addFlat(outer, holes, e - 0.01, false);
        roofDone = true;
      } else roofShape = outer.length <= 12 ? 3 : 0;
    }
    if (!roofDone && roofShape === 3 && !holes.length) {
      const apex = [cx, topAdj, cz];
      for (let i = 0; i < outer.length; i++) { const p = outer[i], q = outer[(i + 1) % outer.length]; roofTri([p[0], wallTop, p[1]], [q[0], wallTop, q[1]], apex); }
      roofDone = true;
    }
    if (!roofDone && (roofShape === 4 || roofShape === 5) && !holes.length) {
      const N = 7; let prev = outer.map(p => [p[0], wallTop, p[1]]);
      for (let k = 1; k <= N; k++) {
        const th = (k / N) * Math.PI / 2; const s = Math.cos(th), y = wallTop + roofH * Math.sin(th);
        const cur = outer.map(p => [cx + (p[0] - cx) * s, y, cz + (p[1] - cz) * s]);
        for (let i = 0; i < outer.length; i++) {
          const j = (i + 1) % outer.length;
          // smooth-ish normals: radial direction blended with up
          const quad = [prev[i], prev[j], cur[j], cur[i]];
          if (k < N) roofQuad(quad[0], quad[1], quad[2], quad[3]); else roofTri(quad[0], quad[1], quad[2]);
        }
        prev = cur;
      }
      roofDone = true;
    }
    TAG = OT + 'r.main';
    if (!roofDone) addFlat(outer, holes, roofY);
    if (base > 0.5) addFlat(outer, holes, base, true);
    // ---- a shophouse's cornice: a moulded band 0.3 m proud of the facade under the eaves, the height of the crown the
    // facade shader paints the unit (frieze, dentils, Peranakan tiles), which it paints on its face instead. Mitred
    // round a corner into the next run, capped where it stops; its top open only under a roof's eave. Near detail
    if (cornice) {
      TAG = 'w.cornice';
      const run = wallRuns(outer, eFlag), d = 0.3, yT = wallTop, yB = wallTop - 0.18 * floorH, G = ch.wallsNear;
      const joined = (i, k) => { if (!cornice[k]) return false; const [nx, nz] = edgeN(i), [mx, mz] = edgeN(k); return nx * mx + nz * mz > -0.3; };
      for (let i = 0; i < nE; i++) {
        if (!cornice[i]) continue;
        const ip = (i - 1 + nE) % nE, iq = (i + 1) % nE, p = outer[i], q = outer[iq];
        const [nx, nz, len] = edgeN(i), ux = (q[0] - p[0]) / len, uz = (q[1] - p[1]) / len;
        const corner = (P, k) => {
          if (!joined(i, k)) return [P[0] + nx * d, P[1] + nz * d];
          const [mx, mz] = edgeN(k), s = d / (1 + nx * mx + nz * mz);
          return [P[0] + (nx + mx) * s, P[1] + (nz + mz) * s];
        };
        const S = corner(p, ip), E = corner(q, iq);
        const ua = run.u0[i] + (S[0] - p[0]) * ux + (S[1] - p[1]) * uz, ub = run.u0[i] + len + (E[0] - q[0]) * ux + (E[1] - q[1]) * uz;
        const f2 = [run.len[i], wallTop, signCodes ? signCodes[i] : blockNo, accent + 16 * eFlag[i] + 4096 * front[i]];
        wQuad([S[0], yB, S[1]], [E[0], yB, E[1]], [E[0], yT, E[1]], [S[0], yT, S[1]], [nx, 0, nz], wallCol, [ua, yB], [ub, yB], [ub, yT], [ua, yT], f1, f2, G);
        wQuad([p[0], yB, p[1]], [q[0], yB, q[1]], [E[0], yB, E[1]], [S[0], yB, S[1]], N_DOWN, CORNICE_LIN, [0, yB], [len, yB], [len, yB], [0, yB], CORNICE_F1, CORNICE_F2, G);
        if (!eaveU || (eaveU[0] || eaveU[1]) && Math.abs(ux * eaveU[0] + uz * eaveU[1]) < 0.9)
          wQuad([S[0], yT, S[1]], [E[0], yT, E[1]], [q[0], yT, q[1]], [p[0], yT, p[1]], N_UP, CORNICE_LIN, [0, yT], [len, yT], [len, yT], [0, yT], CORNICE_F1, CORNICE_F2, G);
        for (const [W, O, k, s] of [[p, S, ip, -1], [q, E, iq, 1]]) {
          if (joined(i, k)) continue;
          const key = Math.round(W[0]) * 100003 + Math.round(W[1]);
          let l = corniceEnds.get(key); if (!l) corniceEnds.set(key, l = []);
          l.push(W[0], W[1], nx, nz, yB, yT, b.id);
          corniceCaps.push([G, W, O, s * ux, s * uz, yB, yT, b.id, nx, nz]);
        }
      }
    }

    // ---- rooftops: lift-motor room, plant (AC condensers, water tanks, cooling towers), antenna masts, and
    // flat "decal" quads in the roof material: 20 helipad, 21 pool, 22 roof garden, 23 solar array, 24 a cooling
    // tower's fan deck (uv in aRoof.zw)
    const flatTop = !roofShape && style !== STYLE.canopy && style !== STYLE.parking && style !== STYLE.station;
    const ro = flatTop && top > 9 && area > 120 ? obb(outer) : null;
    if (ro && pip(ro.cx, ro.cz, outer)) {
      const ux = ro.ux, uz = ro.uz, vx = -uz, vz = ux;
      const P = (a, q) => [ro.cx + ux * a + vx * q, ro.cz + uz * a + vz * q];
      const inside = (a, q, ha, hq) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([sa, sq]) => { const [x, z] = P(a + sa * ha, q + sq * hq); return pip(x, z, outer); });
      const lrand = (k) => hash1(b.id * 13.1 + k * 7.7);
      const S = ch.struct;
      // lift-motor room on mid/high-rise roofs (wall material so it gets the facade weathering)
      if (isHdb && top > 28 && area > 300 && !b.noPhys) {
        // HDB's crown: a motor room over each lift core (every ~35 m along a slab block, one over a point block's core)
        // in the block's paint under its accent band (facade flag 7), the water tank standing on the middle one (the
        // distant outskirts keep the plain lift room: their crowns were ~5 MB of vertices)
        TAG = OT + 'liftroom';
        const rc = srgbToLin(c3(0x8c8a85)), f2c = accent + 16 * 7;
        const crownBox = (a, ha, hq, y, h) => {
          const box = [P(a - ha, -hq), P(a + ha, -hq), P(a + ha, hq), P(a - ha, hq)];
          if (area2(box) < 0) box.reverse();
          for (let i = 0; i < 4; i++) {
            const p = box[i], q = box[(i + 1) % 4], len = Math.hypot(q[0] - p[0], q[1] - p[1]), n = [(q[1] - p[1]) / len, 0, -(q[0] - p[0]) / len];
            wQuad([p[0], y, p[1]], [q[0], y, q[1]], [q[0], y + h, q[1]], [p[0], y + h, p[1]], n, wallCol, [0, y], [len, y], [len, y + h], [0, y + h], [style, seed, h, y], [len, y + h, 0, f2c]);
          }
          const iv = box.map(c => ch.roofs.rv(c[0], y + h, c[1], 0, 1, 0, rc, roofAttr));
          ch.roofs.tri(iv[0], iv[2], iv[1]); ch.roofs.tri(iv[0], iv[3], iv[2]); roofTris += 2;
        };
        const nC = hdbSlab ? Math.max(1, Math.round(ro.L / 35)) : 1, ha = hdbSlab ? 3.4 : Math.min(ro.L * 0.2, 5.5), hq = Math.min(ro.Wd * 0.3, hdbSlab ? 3.6 : 5.5);
        for (let k = 0; k < nC; k++) {
          const a = hdbSlab ? ((k + 0.5) / nC - 0.5) * ro.L : 0;
          if (!inside(a, 0, ha, hq)) continue;
          crownBox(a, ha, hq, roofY, 3.6);
          if (k === nC >> 1) crownBox(a, ha * 0.8, hq * 0.75, roofY + 3.6, 2.4);
        }
      } else if (top > 28 && area > 300 && (!b.noPhys || seed < 0.4) && !tiers) {
        TAG = OT + 'liftroom';
        const L = Math.min(ro.L * (0.25 + seed * 0.2), 16) / 2, Wd = Math.min(ro.Wd * 0.3, 9) / 2, hh = 3 + seed * 2.5;
        let box = [P(-L, -Wd), P(L, -Wd), P(L, Wd), P(-L, Wd)];
        if (area2(box) < 0) box.reverse();
        const pf = [STYLE.plain, seed, 3, roofY];
        const col = isHdb ? wallCol : srgbToLin(c3(pick(PAL.lowrise, seed * 3.3)));
        for (let i = 0; i < 4; i++) {
          const p = box[i], q = box[(i + 1) % 4]; const ex = q[0] - p[0], ez = q[1] - p[1], len = Math.hypot(ex, ez); const n = [ez / len, 0, -ex / len];
          wQuad([p[0], roofY, p[1]], [q[0], roofY, q[1]], [q[0], roofY + hh, q[1]], [p[0], roofY + hh, p[1]], n, col, [0, roofY], [len, roofY], [len, roofY + hh], [0, roofY + hh], pf, [len, roofY + hh, 1, accent]);
        }
        const rc = srgbToLin(c3(0x8c8a85));
        const i0 = ch.roofs.rv(box[0][0], roofY + hh, box[0][1], 0, 1, 0, rc, roofAttr);
        const i1 = ch.roofs.rv(box[1][0], roofY + hh, box[1][1], 0, 1, 0, rc, roofAttr);
        const i2 = ch.roofs.rv(box[2][0], roofY + hh, box[2][1], 0, 1, 0, rc, roofAttr);
        const i3 = ch.roofs.rv(box[3][0], roofY + hh, box[3][1], 0, 1, 0, rc, roofAttr);
        ch.roofs.tri(i0, i2, i1); ch.roofs.tri(i0, i3, i2);
      }
      // decal quad helper (in the roof material, 6 cm above the slab, or at y)
      const decal = (kind, a, q, ha, hq, rot = 0, y = roofY + 0.06, col = roofCol) => {
        TAG = OT + 'r.decal';
        const cs = Math.cos(rot), sn = Math.sin(rot);
        const corner = (sa, sq) => { const la = sa * ha * cs - sq * hq * sn, lq = sa * ha * sn + sq * hq * cs; return P(a + la, q + lq); };
        const pts = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)], uvs = [[0, 0], [1, 0], [1, 1], [0, 1]];
        const ids = pts.map((pt, k) => ch.roofs.vert({ position: [pt[0], y, pt[1]], normal: [0, 1, 0], color: col, aRoof: [kind, seed, uvs[k][0], uvs[k][1]] }));
        // up-facing: pick winding from the signed area in (x,z)
        const a2 = (pts[1][0] - pts[0][0]) * (pts[2][1] - pts[0][1]) - (pts[2][0] - pts[0][0]) * (pts[1][1] - pts[0][1]);
        if (a2 > 0) { ch.roofs.tri(ids[0], ids[2], ids[1]); ch.roofs.tri(ids[0], ids[3], ids[2]); } else { ch.roofs.tri(ids[0], ids[1], ids[2]); ch.roofs.tri(ids[0], ids[2], ids[3]); }
        roofTris += 2;
      };
      const r0 = b.noPhys ? -1 : lrand(1); // no roof decals on the distant outskirts
      if (r0 < 0) { /* outskirts */ }
      else if (crown === 'garden') { // the sky garden round the crown's tier
        const k = [0.45, 0.4, 0.34].find(f => inside(0, 0, ro.L * f, ro.Wd * f));
        if (k) decal(22, 0, 0, ro.L * k, ro.Wd * k);
      } else if (tiers) { /* the crown fills the roof */ }
      else if ((style === STYLE.glass || style === STYLE.office) && top > 150 && ro.L > 26 && ro.Wd > 24 && inside(0, 0, 10, 10)) decal(20, 0, 0, 10, 10);
      else if (style === STYLE.resi && top > 30 && r0 < 0.45 && ro.L > 24 && ro.Wd > 14 && inside(0, 0, Math.min(14, ro.L * 0.3), Math.min(5, ro.Wd * 0.2))) decal(21, 0, 0, Math.min(14, ro.L * 0.3), Math.min(5, ro.Wd * 0.2));
      else if (isHdb && ro.L > 16 && ro.Wd > 9) { // SolarNova: PV arrays on HDB roofs
        const ha = ro.L * 0.42, hq = ro.Wd * 0.36;
        if (inside(0, 0, ha, hq)) decal(23, 0, 0, ha, hq); else if (inside(0, 0, ha * 0.6, hq * 0.6)) decal(23, 0, 0, ha * 0.6, hq * 0.6);
      } else if ((style === STYLE.office || style === STYLE.civic || style === STYLE.resi || style === STYLE.glass) && r0 > 0.82 && top < 140 && ro.L > 18 && ro.Wd > 14 && inside(0, 0, ro.L * 0.3, ro.Wd * 0.3)) decal(22, 0, 0, ro.L * 0.3, ro.Wd * 0.3);
      else if ((style === STYLE.industrial || style === STYLE.lowrise) && r0 < 0.3 && ro.L > 12 && ro.Wd > 8 && inside(0, 0, ro.L * 0.38, ro.Wd * 0.34)) decal(23, 0, 0, ro.L * 0.38, ro.Wd * 0.34);
      // plant: condensers / tanks / cooling towers scattered on the slab (struct boxes, merged per chunk)
      TAG = OT + 's.plant';
      if (!b.noPhys && !isHdb && top > 12 && !tiers) {
        const nBox = Math.min(7, Math.floor(area / 260) + (style === STYLE.office || style === STYLE.glass ? 2 : 0));
        for (let k = 0; k < nBox; k++) {
          const a = (lrand(k + 10) - 0.5) * ro.L * 0.8, q = (lrand(k + 20) - 0.5) * ro.Wd * 0.8;
          const big = lrand(k + 30) < 0.25;
          const ha = big ? 1.8 + lrand(k + 40) * 1.5 : 0.6 + lrand(k + 40) * 0.6, hq = big ? 1.4 + lrand(k + 50) : 0.5 + lrand(k + 50) * 0.4;
          if (!inside(a, q, ha + 0.6, hq + 0.6)) continue;
          const [x, z] = P(a, q);
          const kind = lrand(k + 60);
          const col = srgbToLin(c3(kind < 0.45 ? 0xd2d4d2 : kind < 0.7 ? 0x9da4a8 : kind < 0.85 ? 0x6f7a80 : 0x5a7d9a));
          boxGeo(S, x, roofY, z, ha, (big ? 2.2 : 0.9) + lrand(k + 70) * 0.8, hq, col);
        }
        // at one end of the roof, clear of the lift room and the decks in its middle: a tower's bank of cooling towers
        // (two to four cells across the roof, the fans' dark wells under their shrouds: from the air the fans are what
        // reads as plant), or on a lower block now and then a pressed-steel water tank
        const end = (lrand(80) < 0.5 ? -1 : 1), plantBox = (a, q, ha, hq, h, col) => {
          const c = [P(a - ha, q - hq), P(a + ha, q - hq), P(a + ha, q + hq), P(a - ha, q + hq)], [mx, mz] = P(a, q);
          for (let i = 0; i < 4; i++) {
            const p = c[i], r = c[(i + 1) % 4], len = Math.hypot(r[0] - p[0], r[1] - p[1]);
            let nx = (r[1] - p[1]) / len, nz = -(r[0] - p[0]) / len;
            if (nx * ((p[0] + r[0]) / 2 - mx) + nz * ((p[1] + r[1]) / 2 - mz) < 0) { nx = -nx; nz = -nz; }
            quadGeo(S, [p[0], roofY, p[1]], [r[0], roofY, r[1]], [r[0], roofY + h, r[1]], [p[0], roofY + h, p[1]], [nx, 0, nz], col);
          }
          return c;
        };
        // (stepped in from the end until it fits a chamfered or tapering plan, never into the middle: the lift room, a
        // pool or a roof garden take up to 30% of the roof's length either side of it, a helipad 10 m)
        const fit = (ha, hq, gap) => {
          const clear = Math.max(ro.L * 0.31, top > 150 ? 10.5 : 0);
          for (let a = ro.L * 0.5 - ha - gap; a - ha > clear; a -= 2.5) if (inside(end * a, 0, ha + 0.4, hq + 0.4)) return end * a;
          return null;
        };
        if ((style === STYLE.glass || style === STYLE.office || style === STYLE.resi || style === STYLE.civic) && top > 45 && ro.L > 26 && ro.Wd > 9) {
          TAG = 's.cooling';
          const h = 3 + lrand(82) * 1.2, col = srgbToLin(c3(pick([0xb4b8b6, 0x9fb0b6, 0xa9b5a6, 0xc4c6c2], lrand(83))));
          for (let n = Math.min(2 + Math.floor(lrand(81) * 3), Math.floor((ro.Wd - 3) / 3.6)); n >= 2; n--) {
            const a = fit(1.8, n * 1.8, 1.5);
            if (a === null) continue;
            plantBox(a, 0, 1.8, n * 1.8, h, col);
            for (let k = 0; k < n; k++) decal(24, a, (k + 0.5 - n / 2) * 3.6, 1.8, 1.8, 0, roofY + h, col);
            break;
          }
        } else if (top <= 45 && r0 >= 0.45 && r0 <= 0.82 && ro.L > 22 && ro.Wd > 8) {
          TAG = 's.tank';
          const ha = 1.6 + lrand(84) * 0.8, hq = 1.3 + lrand(85) * 0.7, a = fit(ha, hq, 1.2);
          if (a !== null) {
            const col = srgbToLin(c3(pick([0x9aa7ab, 0xb5bab8, 0x7f97a6], lrand(86))));
            const c = plantBox(a, 0, ha, hq, 2.4, col);
            quadGeo(S, [c[0][0], roofY + 2.4, c[0][1]], [c[1][0], roofY + 2.4, c[1][1]], [c[2][0], roofY + 2.4, c[2][1]], [c[3][0], roofY + 2.4, c[3][1]], [0, 1, 0], col);
          }
        }
      }
      // antenna masts / lightning spires on the tallest towers
      if (top > 160 && !b.noPhys && seed > 0.35 && !tiers && !landmarkCrowned.has(b.id)) {
        TAG = 's.mast';
        const h = 8 + seed * 14, [x, z] = P(ro.L * 0.15, 0);
        boxGeo(S, x, roofY, z, 0.25, h + (top - roofY), 0.25, srgbToLin(c3(0xb0b4b8)));
        boxGeo(S, x, roofY, z, 0.9, 1.2, 0.9, srgbToLin(c3(0x8a8f94)));
      }
    }
    // ---- a stepped crown: setback tiers over the roof deck, the tower's floors running on up them (one, set well back,
    // over a sky garden), and a mast on the top one
    if (tiers) {
      let ring = tierRing, y = roofY, fl = Math.ceil((top - base) / floorH - 0.01);
      for (let k = 0; k < (crown === 'garden' ? 1 : 2); k++) {
        if (k) { const o2 = obb(ring), r2 = o2 && recessRing(ring, ring.map(() => Math.max(2.5, o2.Wd * 0.14))); if (!r2) break; ring = r2; }
        fl += k ? 1 : 2;
        const yTop = base + fl * floorH;
        addWalls(ring, y, yTop, f1, wallCol, false, null, 'w.crown', null, null, yTop);
        TAG = 'r.crown'; addFlat(ring, [], yTop);
        y = yTop;
      }
      if (seed > 0.35) { const [mx, mz] = centroidOf(ring); TAG = 's.mast'; boxGeo(ch.struct, mx, y, mz, 0.25, 8 + seed * 14, 0.25, srgbToLin(c3(0xb0b4b8))); }
    }
    // ---- HDB laundry poles: 1.2-1.5 m out of the service-yard windows, thickest along the kitchen side of a slab block
    // (the long side away from the common corridor), most of them hung with washing: shirts on hangers facing the
    // street, towels and sarongs over the pole, now and then a bedsheet
    if (isHdb && !b.noPhys && hdbO && (b.l || 0) > 3) {
      TAG = 's.laundry';
      const S = ch.structNear, levels = Math.min(b.l, 25), wh = floorH;
      const CLOTH = [0xe23b3b, 0x2f6fd6, 0xf2f2ee, 0xf2c230, 0x3ca55c, 0xe87ab0, 0x222222, 0x8a5cc8, 0xff8a3d, 0x2bb3c0, 0xf4f0e0, 0xd8402a].map(h => srgbToLin(c3(h)));
      const poleCol = srgbToLin(c3(0xb8bcbf));
      for (let i = 0; i < nE; i++) {
        if (eFlag[i] === 4 || eFlag[i] === 5) continue;
        const [nx, nz, len] = edgeN(i); if (len < 10) continue;
        const kitchen = hdbSlab && len > 16 && Math.abs(nx * -hdbO.uz + nz * hdbO.ux) > 0.8, dens = kitchen ? 0.22 : 0.07;
        const p = outer[i], ux = (outer[(i + 1) % nE][0] - p[0]) / len, uz = (outer[(i + 1) % nE][1] - p[1]) / len;
        const nCols = Math.max(1, Math.floor(len / 3.0 + 0.5)), cw = len / nCols;
        for (let f = 1; f < levels; f++) for (let c = 0; c < nCols; c++) {
          const hr = hash1(b.id * 3.7 + f * 31.3 + c * 7.1 + i * 101.9) / dens;
          if (hr > 1) continue;
          const u = (c + 0.5) * cw, y = gBase + f * wh + wh * 0.72;
          const bx = p[0] + ux * u, bz = p[1] + uz * u;
          const L = 1.2 + hash1(hr * 13.1) * 0.3, ex = bx + nx * L, ez = bz + nz * L, t = 0.03;
          // (thin: a pole collapses onto its centre line, each garment to where it hangs, as they go under a pixel)
          thinQuadGeo(S, bx, y - t, bz, ex, y - t, ez, ex, y + t, ez, bx, y + t, bz, ux, 0, uz, NaN, 0, 0, poleCol, true);
          thinQuadGeo(S, bx - ux * t, y + t, bz - uz * t, ex - ux * t, y + t, ez - uz * t, ex + ux * t, y + t, ez + uz * t, bx + ux * t, y + t, bz + uz * t, 0, 1, 0, NaN, 0, 0, poleCol);
          if (hr > 0.8) continue; // (a bare pole)
          let s0 = 0.2;
          for (let g = 0; s0 < L - 0.25; g++) {
            const hg = hash1(hr * 97.3 + g * 5.1), col = CLOTH[Math.floor(hash1(hr * 333 + g * 9) * CLOTH.length)];
            if (hg < 0.55) {
              // a shirt on a hanger, square to the pole: seen from the street (one-sided: only the street sees it)
              const w = 0.24 + hg * 0.08, drop = 0.55 + hg * 0.25, cxs = bx + nx * (s0 + 0.12), czs = bz + nz * (s0 + 0.12);
              thinQuadGeo(S, cxs - ux * w, y - drop, czs - uz * w, cxs + ux * w, y - drop, czs + uz * w, cxs + ux * w * 0.8, y - 0.06, czs + uz * w * 0.8, cxs - ux * w * 0.8, y - 0.06, czs - uz * w * 0.8, nx, 0, nz, cxs, y - 0.06, czs, col);
              s0 += 0.3;
            } else {
              // a towel or sarong over the pole (now and then a bedsheet nearly to the floor below)
              const sheet = hg > 0.93, w = sheet ? 0.9 : 0.35 + (hg - 0.55) * 0.6, drop = sheet ? 1.5 : 0.5 + (hg - 0.55) * 1.2;
              const s1 = Math.min(L - 0.05, s0 + w), ax = bx + nx * s0, az = bz + nz * s0, cx2 = bx + nx * s1, cz2 = bz + nz * s1;
              thinQuadGeo(S, ax, y - drop, az, cx2, y - drop, cz2, cx2, y - t, cz2, ax, y - t, az, ux, 0, uz, (ax + cx2) / 2, y - t, (az + cz2) / 2, col, true);
              s0 = s1 + 0.08;
            }
          }
        }
      }
    }
    // (the outline too: a footprint narrower than the 2 m grid can slip between its cell centres, and a tree planted
    // in it pokes its crown through the roof)
    if (base < 3 && !b.noPhys) { occFillRing(outer, 255); occStroke(outer.concat([outer[0]]), 1.2, 255); }
    if (!b.noPhys) buildingInfo.push(b.id, cx, cz, top, style);
    nb++;
    if (nb % 1500 === 0) progress(0.1 + 0.35 * Math.min(1, nb / (city.buildings.length + outskirts.length)), 'Raising the skyline');
  }

  // the cornices' open ends, capped unless another building's cornice carries on from the same corner, facing the same
  // way, at least as deep (a terrace mapped unit by unit: its party walls)
  TAG = 'w.cornice';
  for (const [G, W, O, ux, uz, yB, yT, id, nx, nz] of corniceCaps) {
    let hidden = false;
    for (let gx = Math.round(W[0]) - 1; gx <= Math.round(W[0]) + 1 && !hidden; gx++) for (let gz = Math.round(W[1]) - 1; gz <= Math.round(W[1]) + 1 && !hidden; gz++) {
      const l = corniceEnds.get(gx * 100003 + gz); if (!l) continue;
      for (let k = 0; k < l.length; k += 7) if (l[k + 6] !== id && Math.hypot(l[k] - W[0], l[k + 1] - W[1]) < 0.4 && l[k + 2] * nx + l[k + 3] * nz > 0.9 && l[k + 4] <= yB + 0.05 && l[k + 5] >= yT - 0.05) { hidden = true; break; }
    }
    if (hidden) continue;
    const i0 = G.wv(W[0], yB, W[1], [ux, 0, uz], CORNICE_LIN, 0, yB, CORNICE_F1, CORNICE_F2), i1 = G.wv(O[0], yB, O[1], [ux, 0, uz], CORNICE_LIN, 0.3, yB, CORNICE_F1, CORNICE_F2);
    const i2 = G.wv(O[0], yT, O[1], [ux, 0, uz], CORNICE_LIN, 0.3, yT, CORNICE_F1, CORNICE_F2), i3 = G.wv(W[0], yT, W[1], [ux, 0, uz], CORNICE_LIN, 0, yT, CORNICE_F1, CORNICE_F2);
    // (wound to face along the run, out of the box's end)
    if ((O[0] - W[0]) * uz - (O[1] - W[1]) * ux > 0) { G.tri(i0, i1, i2); G.tri(i0, i2, i3); } else { G.tri(i0, i2, i1); G.tri(i0, i3, i2); }
    wallTris += 2;
  }
  corniceEnds.clear(); corniceCaps.length = 0;

  // ================= ROADS =================
  console.log(`[city] ${kerbPushed} building footprint vertices pushed out of carriageways to the kerb line`);
  progress(0.5, 'Paving the roads');
  TAG = 'roads';
  const kp = (x, z) => `${x.toFixed(1)},${z.toFixed(1)}`;
  const use = new Map(), halfW = new Map();
  const roads = city.roads;
  for (const r of roads) {
    if (r.c >= 8) continue;
    const n = r.p.length / 2;
    for (let i = 0; i < n; i++) {
      const k = kp(r.p[i * 2], r.p[i * 2 + 1]);
      use.set(k, (use.get(k) || 0) + ((i === 0 || i === n - 1) ? 1 : 2));
      halfW.set(k, Math.max(halfW.get(k) || 0, r.w / 2));
    }
  }
  const isJunction = k => (use.get(k) || 0) > 2;
  const juncR = k => (halfW.get(k) || 3) + 1.2;

  const ribbon = (r, geo, opts) => {
    const n = r.p.length / 2;
    const P = []; for (let i = 0; i < n; i++) P.push([r.p[i * 2], r.p[i * 2 + 1]]);
    const Y = r.y || null;
    const hw = r.w / 2;
    // cumulative length
    const S = [0]; for (let i = 1; i < n; i++) S.push(S[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
    // junction distances
    const jIdx = [];
    for (let i = 0; i < n; i++) { const k = kp(P[i][0], P[i][1]); if (opts.junctions && isJunction(k)) jIdx.push(i); }
    const distBehind = new Array(n).fill(1e4), distAhead = new Array(n).fill(1e4), rBehind = new Array(n).fill(0), rAhead = new Array(n).fill(0);
    let last = -1;
    for (let i = 0; i < n; i++) { if (jIdx.includes(i)) last = i; if (last >= 0) { distBehind[i] = S[i] - S[last]; rBehind[i] = juncR(kp(P[last][0], P[last][1])); } }
    last = -1;
    for (let i = n - 1; i >= 0; i--) { if (jIdx.includes(i)) last = i; if (last >= 0) { distAhead[i] = S[last] - S[i]; rAhead[i] = juncR(kp(P[last][0], P[last][1])); } }
    // per-vertex offset directions (miter)
    const base0 = geo.vc;
    for (let i = 0; i < n; i++) {
      let dx0 = 0, dz0 = 0, dx1 = 0, dz1 = 0;
      if (i > 0) { dx0 = P[i][0] - P[i - 1][0]; dz0 = P[i][1] - P[i - 1][1]; const l = Math.hypot(dx0, dz0) || 1; dx0 /= l; dz0 /= l; }
      if (i < n - 1) { dx1 = P[i + 1][0] - P[i][0]; dz1 = P[i + 1][1] - P[i][1]; const l = Math.hypot(dx1, dz1) || 1; dx1 /= l; dz1 /= l; }
      if (i === 0) { dx0 = dx1; dz0 = dz1; } if (i === n - 1) { dx1 = dx0; dz1 = dz0; }
      let tx = dx0 + dx1, tz = dz0 + dz1; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      // right vector = (-tz, tx)
      let rx = -tz, rz = tx;
      const cosHalf = Math.max(0.35, rx * (-dz1) + rz * dx1);
      const m = 1 / cosHalf;
      const y = (Y ? Y[i] : 0) + opts.y;
      // slope normal
      let ny = 1, nx = 0, nz = 0;
      if (Y) { const i0 = Math.max(0, i - 1), i1 = Math.min(n - 1, i + 1); const ds = S[i1] - S[i0]; if (ds > 0) { const g = (Y[i1] - Y[i0]) / ds; nx = -tx * g; nz = -tz * g; const l = Math.hypot(nx, 1, nz); nx /= l; ny = 1 / l; nz /= l; } }
      const l0 = r.lf || 0, l1 = r.lb || 0, l2 = r.c, l3 = r.o ? 1 : 0;
      const px = P[i][0], pz = P[i][1], ox = rx * hw * m, oz = rz * hw * m;
      geo.dv(px - ox, y, pz - oz, nx, ny, nz, -hw, S[i], r.w, opts.kind, l0, l1, l2, l3, distBehind[i], distAhead[i], rBehind[i], rAhead[i]);
      geo.dv(px + ox, y, pz + oz, nx, ny, nz, hw, S[i], r.w, opts.kind, l0, l1, l2, l3, distBehind[i], distAhead[i], rBehind[i], rAhead[i]);
    }
    for (let i = 0; i < n - 1; i++) {
      const a = base0 + i * 2, b = a + 1, c = a + 2, d = a + 3; // a=left_i b=right_i c=left_i+1 d=right_i+1
      // up-facing: (a, b, d) & (a, d, c)? verify orientation via signed area
      geo.tri(a, b, c); geo.tri(b, d, c);
    }
    return { P, S, Y, hw };
  };

  const elevatedParts = []; // for physics & structure
  for (const r of roads) {
    const n = r.p.length / 2; if (n < 2) continue;
    if (r.n && /^(The Helix|OCBC Skyway)$/i.test(r.n)) continue; // replaced by hand-built landmarks
    // chunk by midpoint
    const mi = Math.floor(n / 2);
    const ch = chunk(chunkKey(r.p[mi * 2], r.p[mi * 2 + 1]));
    const isDrive = r.c < 8;
    const geo = isDrive ? ch.roads : ch.foot;
    // render order heights: major roads on top
    const yOff = isDrive ? 0.05 + (7 - Math.min(7, r.c)) * 0.004 : (r.x ? 0.072 : 0.03);
    const kind = isDrive ? 0 : (r.x ? 2 : (r.st ? 3 : 1));
    const info = ribbon(r, geo, { y: yOff, junctions: isDrive, kind });
    if (isDrive && !r.b) occStroke(info.P, r.w / 2 + 0.8, 200);
    if (r.b && r.y) elevatedParts.push({ r, info, ch, isDrive });
    // covered walkway canopy
    TAG = 'roads';
    if (!isDrive && r.cv && !r.b && r.c === 9) {
      TAG = 's.walkway';
      const P = info.P; const hw = 1.6, yC = 3.0;
      const colR = srgbToLin(c3(0x7d8a8f)), colP = srgbToLin(c3(0x9aa3a6));
      for (let i = 0; i < P.length - 1; i++) {
        const [ax, az] = P[i], [bx, bz] = P[i + 1]; const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz); if (l < 0.5) continue;
        const rx = -dz / l * hw, rz = dx / l * hw;
        const s = ch.struct;
        const v0 = s.sv(ax - rx, yC, az - rz, N_UP, colR), v1 = s.sv(ax + rx, yC, az + rz, N_UP, colR);
        const v2 = s.sv(bx - rx, yC, bz - rz, N_UP, colR), v3 = s.sv(bx + rx, yC, bz + rz, N_UP, colR);
        s.tri(v0, v2, v1); s.tri(v1, v2, v3);
        occlQuad(ch, [ax - rx, yC, az - rz], [bx - rx, yC, bz - rz], [bx + rx, yC, bz + rz], [ax + rx, yC, az + rz]);
        const w0 = s.sv(ax - rx, yC, az - rz, N_DOWN, colR), w1 = s.sv(ax + rx, yC, az + rz, N_DOWN, colR);
        const w2 = s.sv(bx - rx, yC, bz - rz, N_DOWN, colR), w3 = s.sv(bx + rx, yC, bz + rz, N_DOWN, colR);
        s.tri(w0, w1, w2); s.tri(w1, w3, w2);
        // posts every ~6 m on one side
        const np = Math.floor(l / 6);
        for (let k = 0; k <= np; k++) {
          const f = np ? k / np : 0; const px = ax + dx * f + rx * 0.9, pz = az + dz * f + rz * 0.9;
          boxGeo(ch.structNear, px, 0, pz, 0.08, yC, 0.08, colP, false);
        }
      }
    }
  }
  // junction discs (a junction up on a deck — an interchange on a flyover — gets its disc, and a collider, on the deck,
  // kept inside the parapets)
  TAG = 'roads';
  const juncDone = new Set();
  for (const r of roads) {
    if (r.c >= 8) continue;
    const n = r.p.length / 2;
    for (let i = 0; i < n; i++) {
      const x = r.p[i * 2], z = r.p[i * 2 + 1]; const k = kp(x, z);
      if (!isJunction(k) || juncDone.has(k)) continue; juncDone.add(k);
      const y = r.y ? r.y[i] : 0, up = y > 0.3;
      const rad = (halfW.get(k) || 3) * (up ? 0.92 : 1.05); const ch = chunk(chunkKey(x, z)); const g = ch.roads;
      const SEG = 16; const c0 = g.dv(x, y + 0.048, z, 0, 1, 0, 0, 0, rad * 2, 4, 0, 0, 5, 0, 0, 0, 99, 99);
      for (let s = 0; s < SEG; s++) { const a = s / SEG * Math.PI * 2; g.dv(x + Math.cos(a) * rad, y + 0.048, z + Math.sin(a) * rad, 0, 1, 0, 0, 0, rad * 2, 4, 0, 0, 5, 0, 0, 0, 99, 99); }
      for (let s = 0; s < SEG; s++) g.tri(c0, c0 + 1 + ((s + 1) % SEG), c0 + 1 + s);
      if (up) for (let s = 0; s < SEG; s++) {
        const a0 = s / SEG * Math.PI * 2, a1 = (s + 1) / SEG * Math.PI * 2;
        physTri(ch, [x, y + 0.05, z], [x + Math.cos(a1) * rad, y + 0.05, z + Math.sin(a1) * rad], [x + Math.cos(a0) * rad, y + 0.05, z + Math.sin(a0) * rad]);
      }
    }
  }
  // bridge structure: deck sides, parapets, pillars + physics decks
  TAG = 's.bridge';
  const concrete = srgbToLin(c3(0xb9b6ae)), concreteDark = srgbToLin(c3(0x8d8a83));
  // a high deck's parapets at night: above the lamp field's reach (gfx/lampfield.js, gone by 12 m) they take their own
  // lamps' spill as a faint glow (self-lit k = 1: createStructMaterial), so a viaduct over the bay is traced by a pale
  // line under its row of lamps, the girder below it dark, instead of a black bar
  const concreteLit = concrete.map(v => v + 2);
  const onDeck = otherDeckAt(roads);
  // a drive deck's depth under its surface: a flyover's 1.1 m slab, deepening to a 2.4 m girder over the long spans of
  // a high viaduct (by the height where it stands, so it runs on unbroken from one OSM piece to the next)
  const deckDepth = (isDrive, y) => isDrive ? 1.1 + 1.3 * Math.min(1, Math.max(0, (y - 8) / 12)) : 0.5;
  for (const { r, info, ch, isDrive } of elevatedParts) {
    const { P, Y, hw } = info; const s = ch.struct;
    const maxY = Math.max(...Y);
    const parH = isDrive ? 0.95 : 1.1;
    // mitred offsets at each vertex (as the road ribbon): the side faces, parapets and deck collider follow the ribbon
    // round bends instead of leaving a wedge open on the outside of each one (wheels and lanes fell into them)
    const n = P.length, MX = new Float64Array(n), MZ = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const j0 = Math.max(0, i - 1), j1 = Math.min(n - 1, i + 1);
      let dx0 = P[i][0] - P[j0][0], dz0 = P[i][1] - P[j0][1], dx1 = P[j1][0] - P[i][0], dz1 = P[j1][1] - P[i][1];
      const l0 = Math.hypot(dx0, dz0), l1 = Math.hypot(dx1, dz1);
      if (l0 < 1e-6) { dx0 = dx1; dz0 = dz1; } else if (l1 < 1e-6) { dx1 = dx0; dz1 = dz0; }
      const a0 = Math.hypot(dx0, dz0) || 1, a1 = Math.hypot(dx1, dz1) || 1;
      let tx = dx0 / a0 + dx1 / a1, tz = dz0 / a0 + dz1 / a1; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      const m = 1 / Math.max(0.35, -tz * (-dz1 / a1) + tx * (dx1 / a1));
      MX[i] = -tz * m; MZ[i] = tx * m;
    }
    let lastPillar = -1e9, S = 0;
    for (let i = 0; i < n - 1; i++) {
      const [ax, az] = P[i], [bx, bz] = P[i + 1]; const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz); if (l < 0.05) continue;
      const rx = -dz / l, rz = dx / l; const ya = Y[i] + 0.05, yb = Y[i + 1] + 0.05;
      const thickA = deckDepth(isDrive, ya), thickB = deckDepth(isDrive, yb);
      const bottomA = Math.max(maxY > 2.5 ? ya - thickA : -1.6, -1.6), bottomB = Math.max(maxY > 2.5 ? yb - thickB : -1.6, -1.6);
      const A = d => [ax + MX[i] * d, az + MZ[i] * d], B = d => [bx + MX[i + 1] * d, bz + MZ[i + 1] * d];
      for (const side of [-1, 1]) {
        const [aox, aoz] = A(hw * side), [box, boz] = B(hw * side), [aix, aiz] = A((hw - 0.3) * side), [bix, biz] = B((hw - 0.3) * side);
        // the side in ~3 m pieces where it may run onto another deck (deckoverlap.js): walls only along the closed runs
        const pieces = isDrive ? Math.max(1, Math.ceil(l / 3)) : 1, open = t => isDrive && onDeck(aox + (box - aox) * t, aoz + (boz - aoz) * t, ya + (yb - ya) * t, r);
        for (let k0 = 0; k0 < pieces;) {
          if (open((k0 + 0.5) / pieces)) { k0++; continue; }
          let k1 = k0 + 1; while (k1 < pieces && !open((k1 + 0.5) / pieces)) k1++;
          const t0 = k0 / pieces, t1 = k1 / pieces, at = (p, q, t) => p + (q - p) * t; k0 = k1;
          const o0 = [at(aox, box, t0), at(aoz, boz, t0)], o1 = [at(aox, box, t1), at(aoz, boz, t1)], i0 = [at(aix, bix, t0), at(aiz, biz, t0)], i1 = [at(aix, bix, t1), at(aiz, biz, t1)];
          const y0 = at(ya, yb, t0), y1 = at(ya, yb, t1), u0 = at(bottomA, bottomB, t0), u1 = at(bottomA, bottomB, t1);
          // outer side face (on a high deck: the girder, then its parapet above the deck, lit)
          const lit = isDrive && Math.min(y0, y1) > 12, pc = lit ? concreteLit : concrete;
          if (lit) {
            quadGeo(s, [o0[0], u0, o0[1]], [o1[0], u1, o1[1]], [o1[0], y1, o1[1]], [o0[0], y0, o0[1]], [rx * side, 0, rz * side], concrete);
            quadGeo(s, [o0[0], y0, o0[1]], [o1[0], y1, o1[1]], [o1[0], y1 + parH, o1[1]], [o0[0], y0 + parH, o0[1]], [rx * side, 0, rz * side], pc);
          } else quadGeo(s, [o0[0], u0, o0[1]], [o1[0], u1, o1[1]], [o1[0], y1 + parH, o1[1]], [o0[0], y0 + parH, o0[1]], [rx * side, 0, rz * side], concrete);
          // inner parapet face
          quadGeo(s, [i1[0], y1, i1[1]], [i0[0], y0, i0[1]], [i0[0], y0 + parH, i0[1]], [i1[0], y1 + parH, i1[1]], [-rx * side, 0, -rz * side], pc);
          // parapet top
          quadGeo(s, [i0[0], y0 + parH, i0[1]], [i1[0], y1 + parH, i1[1]], [o1[0], y1 + parH, o1[1]], [o0[0], y0 + parH, o0[1]], [0, 1, 0], concrete);
          // physics: parapet walls
          physQuad(ch, [i0[0], y0, i0[1]], [i1[0], y1, i1[1]], [i1[0], y1 + parH + 0.4, i1[1]], [i0[0], y0 + parH + 0.4, i0[1]]);
        }
      }
      const [aLx, aLz] = A(-hw), [aRx, aRz] = A(hw), [bLx, bLz] = B(-hw), [bRx, bRz] = B(hw);
      // underside
      if (maxY > 2.5) quadGeo(s, [aRx, ya - thickA, aRz], [bRx, yb - thickB, bRz], [bLx, yb - thickB, bLz], [aLx, ya - thickA, aLz], [0, -1, 0], concreteDark);
      // physics: deck
      physQuad(ch, [aLx, ya, aLz], [aRx, ya, aRz], [bRx, yb, bRz], [bLx, yb, bLz]);
      // a footbridge's columns (a carriageway's piers: below, one row per viaduct)
      if (!isDrive) for (let d = 0; d < l; d += 2) {
        const sAt = S + d; const yy = ya + (yb - ya) * (d / l);
        if (yy > 3.5 && sAt - lastPillar > Math.max(32, yy * 1.6)) { lastPillar = sAt; boxGeo(s, ax + dx * d / l, -1.6, az + dz * d / l, 0.25, yy - thickA + 1.6, 0.25, concrete); }
      }
      S += l;
    }
  }
  viaductPiers(elevatedParts.filter(e => e.isDrive), deckDepth, concrete);

  // ================= SEAWALLS (marching squares on the drawn waterline) =================
  // The ground shader draws the water's edge where the water class's edge distance (the mask's alpha, see
  // groundmask.js), interpolated over each texel quad, crosses zero: walls follow the same contour, so they stand
  // exactly at the edge of the drawn land, along the quay lines of the map rather than the raster's 2 m steps.
  progress(0.7, 'Filling Marina Bay');
  const TH = 160;
  const waterField = (i, j) => { const o = (j * mask.w + i) * 4, s = groundEdgeDistance(mask.data[o + 3]); return mask.data[o] < TH ? s : -s; };
  const waterAt = (x, z) => { // the field, bilinear (> 0: water)
    const tx = Math.min(mask.w - 1.001, Math.max(0, (x - M.xmin) / res - 0.5)), tz = Math.min(mask.h - 1.001, Math.max(0, (z - M.zmin) / res - 0.5));
    const i = Math.floor(tx), j = Math.floor(tz), fx = tx - i, fz = tz - j, D = mask.data, o = (j * mask.w + i) * 4;
    if (D[o] >= TH && D[o + 4] >= TH && D[o + mask.w * 4] >= TH && D[o + mask.w * 4 + 4] >= TH) return -GROUND_SMAX;
    return (waterField(i, j) * (1 - fx) + waterField(i + 1, j) * fx) * (1 - fz) + (waterField(i, j + 1) * (1 - fx) + waterField(i + 1, j + 1) * fx) * fz;
  };
  const faceCol = srgbToLin(c3(0xaaa498)), copeCol = srgbToLin(c3(0xbfbaaf));
  const railBays = new Buf(4096); // quay railing: x, z, yaw, length per bay (drawn near the camera by StreetDetail)
  // A crossing is named by the texel edge it lies on (horizontal edge (i, j)-(i+1, j): 2k, vertical (i, j)-(i, j+1):
  // 2k + 1, k = j * w + i), the segments by their two crossings: neighbouring cells meet on the same names, and nothing
  // is allocated per cell (an array per point and a table per cell were ~70 MB of the build's garbage).
  const X = k => M.xmin + (k + 0.5) * res, Z = k => M.zmin + (k + 0.5) * res;
  const lerp = (a, b) => a / (a - b);
  const W = mask.w;
  const ptX = e => { const k = e >> 1, i = k % W, j = (k - i) / W; return e & 1 ? X(i) : X(i + lerp(waterField(i, j), waterField(i + 1, j))); };
  const ptZ = e => { const k = e >> 1, i = k % W, j = (k - i) / W; return e & 1 ? Z(j + lerp(waterField(i, j), waterField(i, j + 1))) : Z(j); };
  // marching-squares cases -> segments as pairs of the cell's sides (0 top, 1 right, 2 bottom, 3 left)
  const CASES = [[], [3, 0], [0, 1], [3, 1], [1, 2], [3, 0, 1, 2], [0, 2], [3, 2], [2, 3], [2, 0], [0, 1, 2, 3], [2, 1], [1, 3], [1, 0], [0, 3], []];
  const segs = new Buf(4096, Int32Array); // crossing names, two per segment
  for (let j = 0; j < mask.h - 1; j++) {
    for (let i = 0; i < mask.w - 1; i++) {
      // (the shader weighs the water class only where a water texel is one of the four: elsewhere a land texel's
      // negative distance, its class edge off the raster's, says nothing about water)
      const o00 = (j * mask.w + i) * 4, o10 = o00 + 4, o01 = o00 + mask.w * 4, o11 = o01 + 4, D = mask.data;
      if (D[o00] >= TH && D[o10] >= TH && D[o01] >= TH && D[o11] >= TH) continue;
      if (D[o00 + 3] === 255 && D[o10 + 3] === 255 && D[o01 + 3] === 255 && D[o11 + 3] === 255) continue; // one class all round
      const v00 = waterField(i, j), v10 = waterField(i + 1, j), v01 = waterField(i, j + 1), v11 = waterField(i + 1, j + 1);
      const c = (v00 < 0 ? 1 : 0) | (v10 < 0 ? 2 : 0) | (v11 < 0 ? 4 : 0) | (v01 < 0 ? 8 : 0);
      const L = CASES[c], k = j * W + i;
      for (let q = 0; q < L.length; q++) { const side = L[q]; segs.p1(side === 0 ? k * 2 : side === 1 ? (k + 1) * 2 + 1 : side === 2 ? (k + W) * 2 : k * 2 + 1); }
    }
  }
  TAG = 's.seawall';
  // chain the 2 m marching-squares segments into polylines and simplify them (Douglas-Peucker, 0.12 m): straight
  // quays become a few long quads instead of hundreds; faces towards the water only (the land side is buried)
  const S2 = segs.a, nSeg = segs.n / 2;
  // the segments at each crossing, in order: at most two (one per cell either side of its edge)
  const endA = new Map(), endB = new Map(), usedS = new Uint8Array(nSeg);
  for (let i = 0; i < nSeg; i++) for (let e = 0; e < 2; e++) { const k = S2[i * 2 + e]; if (!endA.has(k)) endA.set(k, i); else endB.set(k, i); }
  const nextSeg = (p, from) => {
    let i = endA.get(p); if (i !== undefined && !usedS[i] && i !== from) return i;
    i = endB.get(p); return i !== undefined && !usedS[i] && i !== from ? i : -1;
  };
  let px = new Float64Array(64), pz = new Float64Array(64), keep = new Uint8Array(64);
  const stack = [];
  // Douglas-Peucker over the line's points (px, pz)[0, n): marks the ones kept in keep[]
  const simplify = (n, tol) => {
    keep.fill(0, 0, n); keep[0] = keep[n - 1] = 1;
    if (n < 3) return;
    stack.length = 0; stack.push(0, n - 1);
    while (stack.length) {
      const i1 = stack.pop(), i0 = stack.pop(), ax = px[i0], az = pz[i0], bx = px[i1], bz = pz[i1]; const vx = bx - ax, vz = bz - az, L = Math.hypot(vx, vz) || 1e-9;
      let best = -1, bd = tol;
      for (let i = i0 + 1; i < i1; i++) { const d = Math.abs((px[i] - ax) * vz - (pz[i] - az) * vx) / L; if (d > bd) { bd = d; best = i; } }
      if (best > 0) { keep[best] = 1; stack.push(i0, best, best, i1); }
    }
  };
  const fwd = [], back = [];
  for (let s0 = 0; s0 < nSeg; s0++) {
    if (usedS[s0]) continue;
    usedS[s0] = 1;
    fwd.length = back.length = 0;
    // extend forwards from the tail, then backwards from the head
    for (let cur = s0, tail = S2[s0 * 2 + 1]; ;) { const n = nextSeg(tail, cur); if (n < 0) break; usedS[n] = 1; tail = S2[n * 2] === tail ? S2[n * 2 + 1] : S2[n * 2]; fwd.push(tail); cur = n; }
    for (let cur = s0, head = S2[s0 * 2]; ;) { const n = nextSeg(head, cur); if (n < 0) break; usedS[n] = 1; head = S2[n * 2] === head ? S2[n * 2 + 1] : S2[n * 2]; back.push(head); cur = n; }
    const np = back.length + 2 + fwd.length;
    if (np > px.length) { const m = np * 2; px = new Float64Array(m); pz = new Float64Array(m); keep = new Uint8Array(m); }
    for (let t = 0; t < np; t++) {
      const e = t < back.length ? back[back.length - 1 - t] : t === back.length ? S2[s0 * 2] : t === back.length + 1 ? S2[s0 * 2 + 1] : fwd[t - back.length - 2];
      px[t] = ptX(e); pz[t] = ptZ(e);
    }
    simplify(np, 0.12);
    for (let i = 0, j = 1; j < np; j++) {
      if (!keep[j]) continue;
      const a = [px[i], pz[i]], b = [px[j], pz[j]]; i = j;
      const ch = chunk(chunkKey((a[0] + b[0]) / 2, (a[1] + b[1]) / 2));
      const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz); if (l < 0.01) continue;
      let nx = dz / l, nz = -dx / l;
      const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
      if (waterAt(mx + nx * 0.6, mz + nz * 0.6) < 0) { nx = -nx; nz = -nz; }
      // the wall face, then the coping (the ground's pale granite band) lipping 5 cm over it, its top and front
      const o = 0.05, ax = a[0] + nx * o, az = a[1] + nz * o, bx = b[0] + nx * o, bz = b[1] + nz * o;
      quadGeo(ch.struct, [a[0], -4, a[1]], [b[0], -4, b[1]], [b[0], -0.24, b[1]], [a[0], -0.24, a[1]], [nx, 0, nz], faceCol);
      quadGeo(ch.struct, [ax, -0.26, az], [bx, -0.26, bz], [bx, 0.02, bz], [ax, 0.02, az], [nx, 0, nz], copeCol);
      quadGeo(ch.struct, [a[0], 0.02, a[1]], [b[0], 0.02, b[1]], [bx, 0.02, bz], [ax, 0.02, az], N_UP, copeCol);
      // a slim steel railing along the promenades of the bay, the river and the canals (not round park ponds, not
      // where a building stands on the quay): bays of ~2.4 m (posts, a handrail, a mid rail) set 0.3 m in on the coping
      if (l > 1.2 && maskAt(mx + nx * 1.2, mz + nz * 1.2) < 64 && occAt(mx - nx * 1.5, mz - nz * 1.5) < 255) {
        const n = Math.max(1, Math.round(l / 2.4)), yaw = Math.atan2(dx, dz), ox = -nx * 0.3, oz = -nz * 0.3;
        for (let k = 0; k < n; k++) railBays.p4(a[0] + dx * k / n + ox, a[1] + dz * k / n + oz, yaw, l / n);
      }
    }
  }

  // ================= TREES =================
  progress(0.8, 'Planting rain trees');
  for (const ring of excl) occFillRing(ring, 255); // (landmarks raise their own buildings there)
  // types: 0 rain tree (wide), 1 angsana/tembusu (medium), 2 palm, 3 shrub/bush, 4 slim tree (yellow flame)
  const trees = [];
  const place = (x, z, type, scale, minGap = 0) => {
    if (maskAt(x, z) < 200) return false;
    if (occAt(x, z) >= 200) return false;
    trees.push(x, z, type, scale, rand() * Math.PI * 2);
    occStroke([[x, z], [x, z]], minGap || 2.5, 120);
    return true;
  };
  for (let i = 0; i < city.trees.length; i += 2) place(city.trees[i], city.trees[i + 1], rand() < 0.6 ? 0 : 1, 0.8 + rand() * 0.5);
  // street trees along drivable roads
  for (const r of roads) {
    if (r.c > 5 || r.b) continue;
    const n = r.p.length / 2; const hw = r.w / 2;
    let acc = rand() * 10;
    const spacing = r.c <= 2 ? 15 : 18;
    for (let i = 0; i < n - 1; i++) {
      const ax = r.p[i * 2], az = r.p[i * 2 + 1], bx = r.p[i * 2 + 2], bz = r.p[i * 2 + 3];
      const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz); if (l < 1) continue;
      const rx = -dz / l, rz = dx / l;
      while (acc < l) {
        const f = acc / l; const x = ax + dx * f, z = az + dz * f;
        const nearJ = isJunction(kp(ax, az)) && acc < 14 || isJunction(kp(bx, bz)) && l - acc < 14;
        if (!nearJ) {
          for (const side of [-1, 1]) {
            const off = hw + 2.2 + rand() * 0.6;
            const tx = x + rx * off * side, tz = z + rz * off * side;
            const nearWater = maskAt(tx + rx * side * 25, tz + rz * side * 25) < 200;
            const type = nearWater && rand() < 0.7 ? 2 : (r.c <= 3 ? (rand() < 0.7 ? 0 : 1) : (rand() < 0.5 ? 1 : (rand() < 0.5 ? 0 : 4)));
            place(tx, tz, type, 0.75 + rand() * 0.45, 4);
          }
        }
        acc += spacing * (0.8 + rand() * 0.4);
      }
      acc -= l;
    }
  }
  // parks & woods
  for (let z = M.zmin + 5; z < M.zmax; z += 7) {
    for (let x = M.xmin + 5; x < M.xmax; x += 7) {
      const jx = x + (rand() - 0.5) * 6, jz = z + (rand() - 0.5) * 6;
      const g = maskAt(jx, jz, 1);
      if (g >= 240) { if (rand() < 0.42) place(jx, jz, rand() < 0.45 ? 0 : (rand() < 0.6 ? 1 : (rand() < 0.5 ? 3 : 2)), 0.7 + rand() * 0.6, 3); }
      else if (g >= 170) { if (rand() < 0.85) place(jx, jz, rand() < 0.5 ? 1 : (rand() < 0.5 ? 0 : 3), 0.7 + rand() * 0.6, 2); }
      else if (g < 50 && maskAt(jx, jz, 2) < 100 && maskAt(jx, jz) > 200 && rand() < 0.06) place(jx, jz, rand() < 0.5 ? 3 : 1, 0.6 + rand() * 0.4, 3);
    }
  }

  // ================= STREET FURNITURE ================= (after the trees: it keeps clear of them)
  const tFurn = performance.now();
  const furniture = buildStreetscape({
    city, M, maskAt, occAt, roadGrid, RG, pip, exclusions: excl, clearings, placed, shopFronts, piers, shopGoods, shopBacks, hdbBlocks, colonnade, hawkerHalls,
    chunk: (x, z) => chunk(chunkKey(x, z)), occMark: (x, z, r) => occDisc(x, z, r, 115), setTag: t => { TAG = t; },
    plant: (x, z, type, scale, rot) => { trees.push(x, z, type, scale, rot); occStroke([[x, z], [x, z]], 2.5, 120); },
  });
  furniture.counts.ms = Math.round(performance.now() - tFurn);

  // ================= OUTPUT =================
  progress(0.9, 'Uploading city to GPU');
  const transfer = [];
  const outChunks = [];
  const mem = { chunks: chunks.size, cap: 0, used: 0, recs: REC.n };
  for (const ch of chunks.values()) for (const g of [...['walls', 'roofs', 'roads', 'foot', 'struct', 'wallsNear', 'structNear'].map(n => ch[n]), { b: { p: ch.phys.pos }, idx: ch.phys.idx }]) { for (const b of [...Object.values(g.b), g.idx]) { mem.cap += b.a.byteLength; mem.used += b.n * b.a.BYTES_PER_ELEMENT; } }
  mem.cap = Math.round(mem.cap / 1048576); mem.used = Math.round(mem.used / 1048576);
  for (const [k, ch] of chunks) {
    const coarse = k >= 900000, kk = coarse ? k - 900000 : k, size = coarse ? chunkSize * 3 : chunkSize;
    const cx = (kk % 1000) - 50, cz = Math.floor(kk / 1000) - 50;
    const o = { key: k, cx, cz, x0: M.xmin + cx * size, z0: M.zmin + cz * size, size };
    for (const name of ['walls', 'roofs', 'roads', 'foot', 'struct', 'wallsNear', 'structNear']) {
      if (ch[name].empty()) continue;
      const g = ch[name].out();
      o[name] = g;
      for (const a of Object.values(g.attributes)) transfer.push(a.array.buffer);
      transfer.push(g.index.buffer);
    }
    if (ch.phys.vc) { o.phys = { vertices: ch.phys.pos.out(), indices: ch.phys.idx.out() }; transfer.push(o.phys.vertices.buffer, o.phys.indices.buffer); }
    if (ch.occl.vc) { o.occl = { vertices: ch.occl.pos.out(), indices: ch.occl.idx.out() }; transfer.push(o.occl.vertices.buffer, o.occl.indices.buffer); }
    outChunks.push(o);
    chunks.set(k, null); // its growable buffers (with their slack) can go as soon as the exact copies exist
  }
  const treeArr = new Float32Array(trees); transfer.push(treeArr.buffer);
  const binfo = new Float32Array(buildingInfo); transfer.push(binfo.buffer);
  const stallArr = new Float32Array(hawkerStalls), outletArr = new Float32Array(deckOutlets), railings = railBays.out();
  transfer.push(furniture.pieces.buffer, furniture.obstacles.buffer, stallArr.buffer, outletArr.buffer, railings.buffer);
  const recs = REC.data.out(); transfer.push(recs.buffer); REC.f64.free(); REC.tab = null;
  self.postMessage({ type: 'done', chunks: outChunks, trees: treeArr, buildingInfo: binfo, furniture: { pieces: furniture.pieces, obstacles: furniture.obstacles, stalls: stallArr, outlets: outletArr }, rebuilt, railings, facadeRecords: recs, stats: { mem, buildings: nb, wallTris, roofTris, kerbPushed, tc: TC, trees: trees.length / 5, furniture: furniture.counts, ms: Math.round(performance.now() - t0) }, nCx, nCz }, transfer);
}

function quadGeo(g, a, b, c, d, n, col, doubleSided = false) {
  const i0 = g.sv(a[0], a[1], a[2], n, col), i1 = g.sv(b[0], b[1], b[2], n, col), i2 = g.sv(c[0], c[1], c[2], n, col), i3 = g.sv(d[0], d[1], d[2], n, col);
  // pick winding so that face normal matches n
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
  if (fx * n[0] + fy * n[1] + fz * n[2] >= 0 || doubleSided) { g.tri(i0, i1, i2); g.tri(i0, i2, i3); }
  if (fx * n[0] + fy * n[1] + fz * n[2] < 0 || doubleSided) {
    if (doubleSided) {
      const nn = [-n[0], -n[1], -n[2]];
      const j0 = g.sv(a[0], a[1], a[2], nn, col), j1 = g.sv(b[0], b[1], b[2], nn, col), j2 = g.sv(c[0], c[1], c[2], nn, col), j3 = g.sv(d[0], d[1], d[2], nn, col);
      g.tri(j0, j2, j1); g.tri(j0, j3, j2);
    } else { g.tri(i0, i2, i1); g.tri(i0, i3, i2); }
  }
}
/** a quad a-b-c-d of thin near detail (laundry), facing n: each vertex's normal holds the way to the point it collapses
 * to as the piece goes under a pixel, halved (the structure material shades it by its face; gfx/materials.js) — the
 * hook h, or for a strip (hx NaN) the middle of its end (a and d, b and c). Scalars throughout: no garbage per quad */
function thinQuadGeo(g, ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, nx, ny, nz, hx, hy, hz, col, doubleSided = false) {
  const strip = hx !== hx;
  const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
  const front = (uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz >= 0;
  for (let side = 0; side < (doubleSided ? 2 : 1); side++) {
    const base = g.vc;
    thinVert(g, ax, ay, az, strip ? (ax + dx) / 2 : hx, strip ? (ay + dy) / 2 : hy, strip ? (az + dz) / 2 : hz, col);
    thinVert(g, bx, by, bz, strip ? (bx + cx) / 2 : hx, strip ? (by + cy) / 2 : hy, strip ? (bz + cz) / 2 : hz, col);
    thinVert(g, cx, cy, cz, strip ? (bx + cx) / 2 : hx, strip ? (by + cy) / 2 : hy, strip ? (bz + cz) / 2 : hz, col);
    thinVert(g, dx, dy, dz, strip ? (ax + dx) / 2 : hx, strip ? (ay + dy) / 2 : hy, strip ? (az + dz) / 2 : hz, col);
    if (front !== (side === 1)) { g.tri(base, base + 1, base + 2); g.tri(base, base + 2, base + 3); }
    else { g.tri(base, base + 2, base + 1); g.tri(base, base + 3, base + 2); }
  }
}
const _tn = [0, 0, 0];
function thinVert(g, x, y, z, qx, qy, qz, col) { _tn[0] = (qx - x) / 2; _tn[1] = (qy - y) / 2; _tn[2] = (qz - z) / 2; g.sv(x, y, z, _tn, col); }
/** a four-sided prism standing on (x, z) from y0 to y1, its sides along (ux, uz) and across it: half sizes a (along)
 * and b (across) at its foot (a0, b0) and at its head (a1, b1); capped on top and, for a beam seen from below, under */
function prismGeo(g, x, z, ux, uz, y0, y1, a0, b0, a1, b1, col, under = false) {
  const P = (a, b, y) => [x + ux * a - uz * b, y, z + uz * a + ux * b];
  const lo = [P(-a0, -b0, y0), P(a0, -b0, y0), P(a0, b0, y0), P(-a0, b0, y0)], hi = [P(-a1, -b1, y1), P(a1, -b1, y1), P(a1, b1, y1), P(-a1, b1, y1)];
  for (let k = 0; k < 4; k++) {
    const j = (k + 1) & 3, mx = (lo[k][0] + lo[j][0]) / 2 - x, mz = (lo[k][2] + lo[j][2]) / 2 - z, ml = Math.hypot(mx, mz) || 1;
    quadGeo(g, lo[k], lo[j], hi[j], hi[k], [mx / ml, 0, mz / ml], col);
  }
  quadGeo(g, hi[0], hi[1], hi[2], hi[3], N_UP, col);
  if (under) quadGeo(g, lo[0], lo[1], lo[2], lo[3], N_DOWN, col);
}
/** Piers for the raised carriageways (parts: the city builder's elevated drive decks, { r, info: { P, Y, hw }, ch }):
 * one row under each viaduct, not one per carriageway or per OSM piece. Every span along the structure (a 27 m deck:
 * ~65 m; the Benjamin Sheares Bridge crosses 1.75 km in 23) a trestle stands square to it under every carriageway
 * that runs alongside there (the twin decks of an expressway, a slip road in its taper), its legs tapering up to one
 * cross-head under their soffits, tied halfway up on a tall one (Sheares' "H" trestles). The pieces are walked end to
 * end, the widest first; a point of a deck already carried by a trestle less than a span away gets none of its own. */
function viaductPiers(parts, depth, col) {
  const C = 40, cellOf = (x, z) => Math.floor(x / C) * 100003 + Math.floor(z / C);
  const segs = new Map(), sups = new Map();
  const put = (m, x0, z0, x1, z1, v) => {
    for (let i = Math.floor(x0 / C); i <= Math.floor(x1 / C); i++) for (let j = Math.floor(z0 / C); j <= Math.floor(z1 / C); j++) {
      const k = i * 100003 + j; let l = m.get(k); if (!l) m.set(k, l = []); l.push(v);
    }
  };
  for (const e of parts) {
    const { P, Y, hw } = e.info;
    for (let i = 0; i + 1 < P.length; i++) {
      const [ax, az] = P[i], [bx, bz] = P[i + 1];
      const r = hw + 30; // (found from a trestle's cross-section anywhere up to its 50 m)
      put(segs, Math.min(ax, bx) - r, Math.min(az, bz) - r, Math.max(ax, bx) + r, Math.max(az, bz) + r, [ax, az, bx, bz, Y[i], Y[i + 1], hw, e]);
    }
  }
  // the pieces end to end (a chain follows the piece that starts where the last one ended), widest carriageways first
  const key = p => `${Math.round(p[0] * 10)},${Math.round(p[1] * 10)}`;
  const starts = new Map(), ends = new Set(parts.map(e => key(e.info.P[e.info.P.length - 1])));
  for (const e of parts) { const k = key(e.info.P[0]); let l = starts.get(k); if (!l) starts.set(k, l = []); l.push(e); }
  const byWidth = parts.slice().sort((a, b) => b.info.hw - a.info.hw), done = new Set(), order = [];
  for (const pass of [0, 1]) for (const head of byWidth) {
    if (done.has(head) || (pass === 0 && ends.has(key(head.info.P[0])))) continue;
    for (let e = head; e && !done.has(e);) {
      done.add(e); order.push(e);
      const next = starts.get(key(e.info.P[e.info.P.length - 1])) || [];
      e = next.find(o => !done.has(o) && o.r.c === e.r.c) || next.find(o => !done.has(o));
    }
  }
  const carried = (x, z, y, tx, tz, hw, span) => {
    for (let i = Math.floor((x - span) / C); i <= Math.floor((x + span) / C); i++) for (let j = Math.floor((z - span) / C); j <= Math.floor((z + span) / C); j++)
      for (const [sx, sz, sy] of sups.get(i * 100003 + j) || []) {
        const ox = sx - x, oz = sz - z;
        if (ox * ox + oz * oz < span * span && Math.abs(-ox * tz + oz * tx) < hw && Math.abs(sy - y) < 4) return true;
      }
    return false;
  };
  for (const e of order) {
    const { P, Y, hw } = e.info, s = e.ch.struct;
    for (let i = 0; i + 1 < P.length; i++) {
      const [ax, az] = P[i], [bx, bz] = P[i + 1], dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz); if (l < 0.05) continue;
      const tx = dx / l, tz = dz / l, nx = -tz, nz = tx;
      for (let d = 0; d < l; d += 2) {
        const x = ax + dx * d / l, z = az + dz * d / l, y = Y[i] + (Y[i + 1] - Y[i]) * d / l + 0.05, span = Math.max(32, y * 2.4);
        if (y < 3.5 || carried(x, z, y, tx, tz, hw, span)) continue;
        // the carriageways alongside: parallel, level with this one, their centrelines up to 10 m clear of its edge
        const near = new Map([[e, { o: 0, hw, y, x, z }]]);
        for (const [qx0, qz0, qx1, qz1, qy0, qy1, qhw, o] of segs.get(cellOf(x, z)) || []) {
          if (o === e) continue;
          const vx = qx1 - qx0, vz = qz1 - qz0, L2 = vx * vx + vz * vz; if (L2 < 1e-4) continue;
          const L = Math.sqrt(L2); if (Math.abs((vx * tx + vz * tz) / L) < 0.9) continue;
          // where the cross-section through (x, z) cuts that centreline
          const den = vx * nz - vz * nx; if (Math.abs(den) < 1e-6) continue;
          const u = ((x - qx0) * nz - (z - qz0) * nx) / den; if (u < 0 || u > 1) continue;
          const qx = qx0 + vx * u, qz = qz0 + vz * u, off = (qx - x) * nx + (qz - z) * nz, qy = qy0 + (qy1 - qy0) * u + 0.05;
          if (Math.abs(off) < 2.5 || Math.abs(off) > hw + qhw + 10 || Math.abs(qy - y) > 2.5) continue;
          const prev = near.get(o); if (!prev || Math.abs(off) < Math.abs(prev.o)) near.set(o, { o: off, hw: qhw, y: qy, x: qx, z: qz });
        }
        // (no wider than 50 m: the farthest carriageways stand on their own)
        const m = [...near.values()].sort((p, q) => Math.abs(p.o) - Math.abs(q.o));
        let lo = 0, hi = 0, top = Infinity, k = 0;
        for (; k < m.length; k++) {
          const nlo = Math.min(lo, m[k].o - m[k].hw), nhi = Math.max(hi, m[k].o + m[k].hw);
          if (k && nhi - nlo > 50) break;
          lo = nlo; hi = nhi; top = Math.min(top, m[k].y - depth(true, m[k].y));
        }
        m.length = k;
        for (const q of m) put(sups, q.x, q.z, q.x, q.z, [q.x, q.z, q.y]);
        const W = hi - lo, legs = W < 16 ? 1 : W < 40 ? 2 : 3, capH = 1.0 + 0.04 * y, foot = -1.6, legTop = top - capH;
        const cx = (o) => x + nx * o, cz = (o) => z + nz * o;
        const a0 = 0.7 + y * 0.012, b0 = Math.max(0.5 + y * 0.02, legs === 1 ? W * 0.07 : 0);
        for (let g = 0; g < legs; g++) { const o = lo + W * (g + 0.5) / legs; prismGeo(s, cx(o), cz(o), tx, tz, foot, legTop, a0, b0, a0 * 0.8, b0 * 0.7, col); }
        prismGeo(s, cx((lo + hi) / 2), cz((lo + hi) / 2), tx, tz, legTop, top, 1.1, W / 2 - 0.3, 1.1, W / 2 - 0.3, col, true);
        if (legs > 1 && legTop - foot > 14) {
          const o0 = lo + W / (2 * legs), o1 = hi - W / (2 * legs), ty = foot + (legTop - foot) * 0.45;
          prismGeo(s, cx((o0 + o1) / 2), cz((o0 + o1) / 2), tx, tz, ty - 0.7, ty + 0.7, 0.6, (o1 - o0) / 2, 0.6, (o1 - o0) / 2, col, true);
        }
      }
    }
  }
}
function boxGeo(g, x, y, z, hx, h, hz, col, top = true) {
  const x0 = x - hx, x1 = x + hx, z0 = z - hz, z1 = z + hz, y0 = y, y1 = y + h;
  quadGeo(g, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], col);
  quadGeo(g, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], col);
  quadGeo(g, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], col);
  quadGeo(g, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], col);
  if (top) quadGeo(g, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], col);
}
