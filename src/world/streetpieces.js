// Street furniture pieces, written by a small geometry kit into anything with SIMPLE_LAYOUT writers (sv / tri / vc):
// the city builder's chunk geometry (linkways, world/worker/streetscape.js) and the instanced furniture's piece
// geometries on the main thread (world/streetfurniture.js). Plain vertex colours (linear), local +z is a piece's front,
// its origin on the ground; a piece's look varies with h (0..1), quantised to VARIANTS[kind] geometries.

export const lin = hex => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255].map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
export const hash = (x, z) => { const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453; return s - Math.floor(s); };
export const pick = (arr, h) => arr[Math.floor(h * arr.length) % arr.length];
/** a face lit at night by the piece's own lamps, n how strongly (the structure material reads 2n + albedo) */
const lit = (col, n) => col.map(v => v + 2 * n);

export const C = {
  stool: [0xc8202a, 0x1f56b8, 0x2b8f3e, 0xe0a020, 0xd8d4c8].map(lin),
  tableTop: [0xe9e6de, 0xd7d9d2, 0x3f6f5a, 0xb9b2a4].map(lin),
  steel: lin(0x8c9296), dark: lin(0x34383b), wood: lin(0x8a5d3b), concrete: lin(0xb3b0a8), terrazzo: lin(0x9c9a94),
  // umbrellas: brewery and soft-drink colours in alternating panels
  brolly: [[0xc8202a, 0xf2f0ea], [0x1e7a3c, 0xf2f0ea], [0x1f56b8, 0xf2d23a], [0xe86a1c, 0xf2f0ea]].map(p => p.map(lin)),
  shrub: [0x3d6e2e, 0x4c7d34, 0x2f5e2a].map(lin), bloom: [0xc2307a, 0xe26a2c, 0xe8c63a].map(lin),
  pot: [0xa65a38, 0x2f5d8a, 0x7d7a73].map(lin),
  bike: [0xf2c400, 0xff7a1a, 0x22a35a].map(lin),
  cart: [0xc0282d, 0x1f5fa8, 0x2f8a4f].map(lin), glass: lin(0xa9c7cf), canvas: lin(0xf0ece2),
  condenser: lin(0xd8d8d2), fan: lin(0x2c2e30),
  linkRoof: [0x3e6b4f, 0x7a2f2f, 0x2f4f7a, 0x5f6a70].map(lin),
  rubber: [0x3f8f55, 0xc4583a, 0x3c6fb4, 0x7b5aa6].map(lin),
  play: [0xe23b2e, 0xf2c230, 0x2f7fd6, 0x3fae49, 0xf07f1e].map(lin),
  produce: [0xc8281e, 0xf08a1c, 0x5aa02c, 0xf2cf2a, 0x7a2a5a, 0xe8e0c8].map(lin), crate: [0x9a6a3a, 0x2f6fb0, 0xc23a2a].map(lin),
  // riverside bars: dark timber or white marble tops, rattan and black bistro chairs, cream and bar-brand parasols
  barTop: [0x4a2f1f, 0xe8e4dc, 0x2b2b2b].map(lin), chair: [0x9a6a3c, 0x222426, 0x6b4a2e].map(lin),
  parasol: [[0xefe6d2, 0xd9ccb2], [0x1d3a5c, 0x16304c], [0x8c1f24, 0x761a1f], [0x2f5a3c, 0x284e33]].map(p => p.map(lin)),
  // hawker centre: fixed tables (one stool colour per centre), stainless counters, tiled stall walls
  hawkerStool: [0xc8202a, 0x1f56b8, 0x2b8f3e, 0xe8e4da].map(lin), hawkerTop: [0xeeebe3, 0xd9dcd8].map(lin),
  stainless: lin(0xc2c7ca), tile: lin(0xe9e7e0), tileDark: lin(0xb9b6ad), wok: lin(0x26282a), tissue: [0xf6f4ee, 0xf2a7c3, 0x8fc6ea].map(lin),
  foodTray: [0xd8a23a, 0xc8462a, 0x6aa040, 0xf2e2b0, 0x8a4a22].map(lin), jar: [0xd23b2a, 0xf0b02a, 0x3a8a3a, 0xe8e2d0, 0x2a5aa8].map(lin),
  fanBlade: lin(0xe8e6e0), trayCab: [0x1f6a3a, 0x2a5aa8].map(lin),
  // the roast and drinks stalls, the cleaners' trolleys
  roast: [0x9a4a1c, 0xb8662a].map(lin), charSiu: lin(0x8a1c14), fridge: lin(0xdcdcd8), fridgeGlow: lin(0xd8ecf0),
  can: [0xd8261e, 0x1f56b8, 0x2b8f3e, 0xf2c230, 0xe86a1c, 0xe8e4dc].map(lin), urn: [0xf2ecd8, 0x8a5a22, 0xc8d860].map(lin), cooler: lin(0x2f6fb0),
  trayStack: [0x2a5aa8, 0x2b8f3e].map(lin), bowl: lin(0xe8e4da), binBag: lin(0x1e1f22), soup: lin(0xd8c48a), bamboo: lin(0xc8a060),
  // Maxwell's stall fronts: the old market's green paint and cream trim
  mxGreen: lin(0x2f6a48), mxCream: lin(0xe8dcbc),
  bicycle: [0x222426, 0x2f6fd6, 0xc23a2a, 0xe8e8e0, 0x3a7a3a].map(lin),
  chessBoard: lin(0xd8b27a), chessLine: lin(0x5a3a1a), chessRed: lin(0xb82a22), chessBlack: lin(0x1e1e1e),
  tent: [[0x2f5fa8, 0xf2f2ee], [0xd84a7a, 0xf8f0e0]].map(p => p.map(lin)), cloth: lin(0xf4f2ec), tentChair: [0x1f56b8, 0xc8202a].map(lin),
  grate: lin(0x3a3c3e), shelterRoof: lin(0x5f7a70),
  // garden beds: fern and shrub greens, heliconia leaves and bracts, bromeliads, palm trunks and fronds
  fern: [0x4f8f3a, 0x3c7a30, 0x6aa244].map(lin), heliLeaf: [0x2f6e2a, 0x3f8a34].map(lin), bract: [0xd8261e, 0xf07818, 0xf2c21e].map(lin),
  bromeliad: [0xb8304a, 0x7a2e8a, 0xd85a2a].map(lin), palmTrunk: lin(0x8a7a66), frond: [0x3f7d34, 0x4d8e3a].map(lin), soil: lin(0x3e3226), cover: lin(0x2f5e26), edge: lin(0x2e4a22),
  leafy: [0x8fb83a, 0x2f5e2a, 0x5a8a2e, 0x6e9a3a].map(lin), accent: [0x8a2a3a, 0x5a2a5a, 0xd8a020].map(lin),
  bin: [0x2f6a3e, 0x6f7477].map(lin), bollard: lin(0x5c6166), band: lin(0xe8c22a), granite: lin(0xa8a49c), mulch: lin(0x4a3a2c),
  // the delivery platforms' insulated boxes (green, pink, teal); the blue recycling bin and its lid
  delivery: [0x1f9e4a, 0xd6246e, 0x18b8a8].map(lin), recycle: lin(0x1f5fb0), recycleLid: lin(0x163f80),
  // night market canopies: red, blue, yellow and green, striped with white; warm white bulbs
  pasar: [[0xc8202a, 0xf2f0ea], [0x1f56b8, 0xf2f0ea], [0xf2c230, 0xc8202a], [0x2b8f3e, 0xf2f0ea]].map(p => p.map(lin)),
  tee: [0x2f4f7a, 0xc8c2b4, 0x8a2a2a, 0x3a6a4a, 0x1e1f22, 0xe8e4dc, 0xd8a23a, 0x6a4a8a].map(lin),
  bulb: lin(0xffd9a0), hotplate: lin(0x5a2a14), foam: lin(0xf4f2ec), gas: [0xd8481e, 0x2f6fb0].map(lin), paper: lin(0xb8925a),
  // its wares: burger patties in their egg wraps and the buns, apam balik in its pans, takoyaki, Turkish ice cream and
  // its cones, the lok lok pot and skewers, the mala stall's baskets, the drinks in their dispensers, sugarcane
  iron: lin(0x2a2a2c), patty: lin(0x5a3218), bun: lin(0xd8a050), eggWrap: lin(0xf2d878), sauce: [0xc8201a, 0xe8c020].map(lin),
  apam: lin(0xe0b050), peanut: lin(0x9a6a32), tako: lin(0xb8742a), takoSauce: lin(0x3a1e0e),
  iceCream: [0xf2a8c0, 0xf4f0e6, 0x6a3a1e, 0xa8c878].map(lin), cone: lin(0xd8a050), broth: lin(0xc8481a), stick: lin(0xc9a46a),
  skewerFood: [0xf4f0e6, 0xc8281e, 0xe87a2a, 0xf2d24a, 0x5aa02c, 0x8a5a2a].map(lin), basket: [0xc8202a, 0x2b8f3e, 0x1f56b8].map(lin),
  drink: [0xe8689a, 0xf08a1c, 0x9ac848].map(lin), cane: lin(0x7a8a3a),
};

// ---------------------------------------------------------------- geometry writer
/** writes faces into a SIMPLE_LAYOUT Geo (sv / tri) in a local frame: origin (x, y, z), local +z turned to yaw */
export class Kit {
  constructor() { this.g = null; this.x = 0; this.y = 0; this.z = 0; this.c = 1; this.s = 0; this.n = [0, 1, 0]; }
  at(g, x, y, z, yaw) { this.g = g; this.x = x; this.y = y; this.z = z; this.c = Math.cos(yaw); this.s = Math.sin(yaw); return this; }
  _v(lx, ly, lz, col) { return this.g.sv(this.x + lx * this.c + lz * this.s, this.y + ly, this.z - lx * this.s + lz * this.c, this.n, col); }
  /** a vertex with its own (local, unit) normal, for smooth-shaded surfaces: its index, for g.tri */
  vn(lx, ly, lz, nx, ny, nz, col) { const n = this.n; n[0] = nx * this.c + nz * this.s; n[1] = ny; n[2] = -nx * this.s + nz * this.c; return this._v(lx, ly, lz, col); }
  _normal(ux, uy, uz, vx, vy, vz) {
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l; const n = this.n; n[0] = nx * this.c + nz * this.s; n[1] = ny; n[2] = -nx * this.s + nz * this.c;
  }
  /** flat quad a-b-c-d, counter-clockwise seen from its front */
  quad(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, col) {
    this._normal(bx - ax, by - ay, bz - az, cx - ax, cy - ay, cz - az);
    const i0 = this._v(ax, ay, az, col), i1 = this._v(bx, by, bz, col), i2 = this._v(cx, cy, cz, col), i3 = this._v(dx, dy, dz, col);
    this.g.tri(i0, i1, i2); this.g.tri(i0, i2, i3);
  }
  tri(ax, ay, az, bx, by, bz, cx, cy, cz, col) {
    this._normal(bx - ax, by - ay, bz - az, cx - ax, cy - ay, cz - az);
    this.g.tri(this._v(ax, ay, az, col), this._v(bx, by, bz, col), this._v(cx, cy, cz, col));
  }
  /** box standing on y0 (no bottom face: nothing sees it) */
  box(cx, y0, cz, hx, h, hz, col) {
    const x0 = cx - hx, x1 = cx + hx, z0 = cz - hz, z1 = cz + hz, y1 = y0 + h;
    this.quad(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, col);
    this.quad(x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0, col);
    this.quad(x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1, col);
    this.quad(x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0, col);
    this.quad(x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0, col);
  }
  /** n-sided frustum about (cx, cz) from radius r0 at y0 to r1 at y1 (z squashed by kz), with an optional top cap */
  prism(cx, cz, y0, y1, r0, r1, n, col, top = true, kz = 1) {
    const da = Math.PI * 2 / n;
    for (let k = 0; k < n; k++) {
      const a0 = k * da, a1 = a0 + da, c0 = Math.cos(a0), s0 = Math.sin(a0) * kz, c1 = Math.cos(a1), s1 = Math.sin(a1) * kz;
      this.quad(cx + r0 * c1, y0, cz + r0 * s1, cx + r0 * c0, y0, cz + r0 * s0, cx + r1 * c0, y1, cz + r1 * s0, cx + r1 * c1, y1, cz + r1 * s1, col);
    }
    if (!top || r1 <= 0) return;
    this._normal(0, 0, 1, 1, 0, 0);
    const b = this.g.vc;
    for (let k = 0; k < n; k++) this._v(cx + r1 * Math.cos(k * da), y1, cz + r1 * Math.sin(k * da) * kz, col);
    for (let k = 1; k < n - 1; k++) this.g.tri(b, b + k + 1, b + k);
  }
  /** flat n-gon of radius r at height y, facing down (the underside of something hanging) */
  discDown(cx, cz, y, r, n, col) {
    this._normal(1, 0, 0, 0, 0, 1);
    const b = this.g.vc, da = Math.PI * 2 / n;
    for (let k = 0; k < n; k++) this._v(cx + r * Math.cos(k * da), y, cz + r * Math.sin(k * da), col);
    for (let k = 1; k < n - 1; k++) this.g.tri(b, b + k, b + k + 1);
  }
  /** cone (apex up), seen from outside; `under` adds the inside, seen from below */
  cone(cx, cz, y0, y1, r, n, colA, colB, under = null) {
    const da = Math.PI * 2 / n;
    for (let k = 0; k < n; k++) {
      const c0 = Math.cos(k * da), s0 = Math.sin(k * da), c1 = Math.cos(k * da + da), s1 = Math.sin(k * da + da), col = k % 2 ? colB : colA;
      this.tri(cx + r * c1, y0, cz + r * s1, cx + r * c0, y0, cz + r * s0, cx, y1, cz, col);
      if (under) this.tri(cx + r * c0, y0, cz + r * s0, cx + r * c1, y0, cz + r * s1, cx, y1 - 0.02, cz, k % 2 ? under[1] : under[0]);
    }
  }
  /** a ring in the local y-z plane about (cx, cy, cz): radii r0 (inside) to r1, hx either side of x = cx; 16 segments */
  ring(cx, cy, cz, r0, r1, hx, col) {
    const x0 = cx - hx, x1 = cx + hx, P = (r, a) => [cy + r * Math.sin(a), cz + r * Math.cos(a)];
    for (let k = 0; k < 16; k++) {
      const a0 = k * Math.PI / 8, a1 = a0 + Math.PI / 8, [o0y, o0z] = P(r1, a0), [o1y, o1z] = P(r1, a1), [i0y, i0z] = P(r0, a0), [i1y, i1z] = P(r0, a1);
      this.quad(x1, o0y, o0z, x1, o1y, o1z, x0, o1y, o1z, x0, o0y, o0z, col);
      this.quad(x0, i0y, i0z, x0, i1y, i1z, x1, i1y, i1z, x1, i0y, i0z, col);
      this.quad(x1, i0y, i0z, x1, i1y, i1z, x1, o1y, o1z, x1, o0y, o0z, col);
      this.quad(x0, i0y, i0z, x0, o0y, o0z, x0, o1y, o1z, x0, i1y, i1z, col);
    }
  }
  /** a bicycle wheel of radius r in the local y-z plane at x = cx: the tyre, the rim inside it, ten spokes, the hub */
  tyre(cx, cy, cz, r, col) {
    this.ring(cx, cy, cz, r - 0.035, r, 0.018, col);
    this.ring(cx, cy, cz, r - 0.055, r - 0.035, 0.011, C.steel);
    for (let k = 0; k < 10; k++) {
      const a = k * Math.PI / 5, uy = Math.sin(a), uz = Math.cos(a), w = 0.005, r0 = 0.03, r1 = r - 0.05;
      const A = [cy + uy * r0 - uz * w, cz + uz * r0 + uy * w], B = [cy + uy * r1 - uz * w, cz + uz * r1 + uy * w], Cc = [cy + uy * r1 + uz * w, cz + uz * r1 - uy * w], D = [cy + uy * r0 + uz * w, cz + uz * r0 - uy * w];
      this.quad(cx, ...A, cx, ...B, cx, ...Cc, cx, ...D, C.steel);
      this.quad(cx, ...D, cx, ...Cc, cx, ...B, cx, ...A, C.steel);
    }
    this.box(cx, cy - 0.03, cz, 0.03, 0.06, 0.03, C.steel);
  }
  /** flat polygon in the local y-z plane at x = cx, both sides (bicycle and cart wheels) */
  wheel(cx, cy, cz, r, col) {
    for (const side of [1, -1]) {
      this._normal(0, 0, side, 0, 1, 0);
      const b = this.g.vc;
      for (let k = 0; k < 8; k++) this._v(cx, cy + r * Math.sin(k * Math.PI / 4), cz + r * Math.cos(k * Math.PI / 4), col);
      for (let k = 1; k < 7; k++) if (side > 0) this.g.tri(b, b + k, b + k + 1); else this.g.tri(b, b + k + 1, b + k);
    }
  }
}

/** an upright leaf (or a bract) at (x, z) facing yaw, from y0 up to h, w wide, its tip leaning out by `lean`; both faces */
function leaf(K, x, z, yaw, w, h, lean, col, y0 = 0.1) {
  const c = Math.cos(yaw), s = Math.sin(yaw), tx = x + c * lean, tz = z + s * lean, wx = -s * w, wz = c * w;
  K.quad(x - wx, y0, z - wz, x + wx, y0, z + wz, tx + wx * 0.7, h, tz + wz * 0.7, tx - wx * 0.7, h, tz - wz * 0.7, col);
  K.quad(x + wx, y0, z + wz, x - wx, y0, z - wz, tx - wx * 0.7, h, tz - wz * 0.7, tx + wx * 0.7, h, tz + wz * 0.7, col);
}

/** a rounded mound of foliage r across and t tall, its crown (if given) another colour: a shrub, or one in flower.
 *  A smooth-shaded lumpy dome (each vertex lit by the dome's own normal there, its outline jittered): stacked flat
 *  frusta read as faceted green and magenta crystals */
function mound(K, x, z, r, t, col, top = col.map(v => v * 1.15)) {
  const N = 9, rows = [[0.1, 1, 0.85], [t * 0.42, 0.97, 1], [t * 0.75, 0.74, 1.05], [t * 0.94, 0.36, 1.1]], base = K.g.vc;
  const shade = (f, k) => (k < 1 ? col : top).map(v => v * f), seed = x * 7.1 + z * 3.3;
  for (let j = 0; j < rows.length; j++) {
    const [y, rr, f] = rows[j];
    for (let i = 0; i < N; i++) {
      const a = i * Math.PI * 2 / N, w = rr * r * (0.86 + 0.28 * (Math.sin(seed + i * 2.39 + j * 1.7) * 0.5 + 0.5)), c = Math.cos(a), s = Math.sin(a);
      const ny = (y / t) * r / t, l = Math.hypot(rr, ny) || 1;
      K.vn(x + c * w, y, z + s * w, c * rr / l, ny / l, s * rr / l, shade(f, j));
    }
  }
  const apex = K.vn(x, t, z, 0, 1, 0, shade(1.12, 3)), at = (j, i) => base + j * N + i % N;
  // (wound as Kit.prism's sides and Kit.cone: front faces out)
  for (let j = 0; j + 1 < rows.length; j++) for (let i = 0; i < N; i++) { K.g.tri(at(j, i + 1), at(j, i), at(j + 1, i)); K.g.tri(at(j, i + 1), at(j + 1, i), at(j + 1, i + 1)); }
  for (let i = 0; i < N; i++) K.g.tri(at(3, i + 1), at(3, i), apex);
}
/** a rosette of n strap leaves arching out from (x, z) to `reach`, `ht` tall (bromeliads, cordylines) */
function rosette(K, x, z, n, reach, ht, w, col, a0) {
  for (let k = 0; k < n; k++) leaf(K, x, z, a0 + k * Math.PI * 2 / n, w, ht * (0.8 + 0.2 * (k % 2)), reach, col, 0.12);
}
// what a garden bed's patch is planted with: a drift is one kind across neighbouring patches (landmarks/gardens.js
// picks it from where the patch lies, low ones along the paths), each kind in BED_KINDS variants (k: a flower colour, a
// height); r how far a patch reaches (the low ones' small enough to sit by a path, BED_PATH m off it), R(i) the
// variant's own random numbers
export const BED_KINDS = 3, BED_PATH = 2.1, BED_R = 2.7;
const BED_DRIFTS = [
  // flowering shrubs massed low along a path, all of a drift one colour (magenta, orange or yellow), a few still green
  { name: 'flowers', r: BED_PATH, plant(K, k, R) {
    for (let i = 0; i < 7; i++) {
      const a = i * 0.898 + R(i) * 0.5, d = 0.35 + 1.15 * R(i + 5), b = 0.75 + 0.25 * R(i + 10), green = pick(C.fern, R(i + 25));
      mound(K, Math.cos(a) * d, Math.sin(a) * d, 0.38 + 0.2 * R(i + 15), 0.35 + 0.2 * R(i + 20), green, R(i + 30) < 0.3 ? green : C.bloom[k].map(c => c * b));
    }
  } },
  // bromeliad rosettes among ferns, a drift of one colour family
  { name: 'bromeliads', r: BED_PATH, plant(K, k, R) {
    mound(K, 0.3 - 0.6 * R(1), 0.3 - 0.6 * R(2), 0.7, 0.5, pick(C.fern, R(3)));
    for (let i = 0; i < 7; i++) {
      const a = i * 0.898 + R(i + 30), d = 0.6 + 1.0 * R(i + 35), b = 0.8 + 0.35 * R(i + 40);
      rosette(K, Math.cos(a) * d, Math.sin(a) * d, 6, 0.28 + 0.1 * R(i + 45), 0.32 + 0.14 * R(i + 50), 0.065, C.bromeliad[k].map(c => c * b), R(i + 55) * 3);
    }
  } },
  // mounds of shrubs and ferns in mixed greens, a red or golden cordyline standing out of them; taller by variant
  { name: 'foliage', r: BED_R, plant(K, k, R) {
    const tall = 0.75 + 0.25 * k;
    for (let i = 0; i < 4; i++) {
      const a = i * 1.571 + R(i + 60) * 0.8, d = 0.7 + 1.2 * R(i + 65);
      mound(K, Math.cos(a) * d, Math.sin(a) * d, 0.6 + 0.4 * R(i + 70), (0.6 + 0.5 * R(i + 75)) * tall, pick(C.leafy, R(i + 80)));
    }
    rosette(K, 0.4 * R(85) - 0.2, 0.4 * R(86) - 0.2, 5, 0.32, 1.0 + 0.4 * tall, 0.06, pick(C.accent, R(87)), R(88) * 3);
  } },
  // heliconia and ginger: three clumps of tall paddle leaves with red, orange or yellow bracts over a fern skirt;
  // 1.6, 2.1 or 2.6 m tall by variant
  { name: 'tall', r: BED_R, plant(K, k, R) {
    const H = 1.6 + 0.5 * k;
    for (let i = 0; i < 2; i++) mound(K, (i ? 1 : -1) * (0.9 + 0.4 * R(i + 90)), 0.5 - R(i + 92), 0.65, 0.45, pick(C.fern, R(i + 94)));
    for (let i = 0; i < 3; i++) {
      const a = i * 2.094 + R(i + 100), x = Math.cos(a) * 0.95, z = Math.sin(a) * 0.95, ht = H * (0.85 + 0.2 * R(i + 105));
      for (let j = 0; j < 5; j++) leaf(K, x, z, a + j * 1.257, 0.21, ht * (0.75 + 0.06 * j), 0.45, pick(C.heliLeaf, R(i + j + 110)));
      for (let j = 0; j < 2; j++) leaf(K, x + (j ? 0.07 : -0.07), z, a + j * 1.6, 0.07, ht * 0.7 + j * 0.15, 0.12, pick(C.bract, R(i + 120)), ht * 0.5 + j * 0.15);
    }
  } },
];
/** the bed variant (its h) planted with the drift named, variant k (0..BED_KINDS - 1) */
export const bedVariant = (name, k) => (BED_DRIFTS.findIndex(d => d.name === name) * BED_KINDS + k + 0.5) / (BED_DRIFTS.length * BED_KINDS);

// ---------------------------------------------------------------- pieces (local +z is the front; origin on the ground)
export const PIECE = {
  // round marble-top table and four plastic stools
  kopitiam(K, h) {
    const top = pick(C.tableTop, h), st = pick(C.stool, hash(h, 3.1));
    K.prism(0, 0, 0.71, 0.75, 0.42, 0.42, 8, top);
    K.box(0, 0, 0, 0.04, 0.71, 0.04, C.steel);
    // (the round plastic stool, slightly flared towards the floor)
    for (let k = 0; k < 4; k++) { const a = Math.PI / 4 + k * Math.PI / 2; K.prism(Math.cos(a) * 0.64, Math.sin(a) * 0.64, 0, 0.44, 0.16, 0.13, 6, st); }
  },
  umbrella(K, h) {
    const [a, b] = pick(C.brolly, h);
    K.box(0, 0, 0, 0.025, 2.45, 0.025, C.steel);
    K.cone(0, 0, 2.05, 2.5, 1.35, 8, a, b, [a.map(v => v * 0.55), b.map(v => v * 0.55)]);
  },
  planter(K, h) {
    if (h < 0.5) {
      K.box(0, 0, 0, 0.8, 0.55, 0.4, C.concrete);
      K.prism(0, 0, 0.55, 1.0, 0.78, 0.5, 6, pick(C.shrub, h * 3), true, 0.5);
    } else {
      K.prism(0, 0, 0, 0.6, 0.55, 0.6, 8, C.concrete);
      K.prism(0, 0, 0.6, 1.25, 0.55, 0.25, 6, h > 0.8 ? pick(C.bloom, h * 7) : pick(C.shrub, h * 5));
    }
  },
  bench(K) {
    K.box(0, 0.42, 0, 0.8, 0.05, 0.22, C.wood);
    K.box(0, 0.5, -0.21, 0.8, 0.38, 0.025, C.wood);
    for (const x of [-0.68, 0.68]) K.box(x, 0, 0, 0.035, 0.42, 0.2, C.dark);
  },
  // a short rack with two or three dockless share bikes
  bikes(K, h) {
    K.box(0, 0.32, 0, 1.25, 0.04, 0.02, C.steel);
    for (const x of [-1.2, 1.2]) K.box(x, 0, 0, 0.025, 0.36, 0.025, C.steel);
    const n = 2 + (h > 0.5 ? 1 : 0), col = pick(C.bike, h * 5);
    for (let i = 0; i < n; i++) {
      const x = -0.8 + i * 0.8;
      K.tyre(x, 0.33, 0.52, 0.33, C.dark); K.tyre(x, 0.33, -0.52, 0.33, C.dark);
      K.box(x, 0.62, 0, 0.025, 0.05, 0.5, col);           // top tube
      K.box(x, 0.3, -0.12, 0.025, 0.32, 0.03, col);       // seat tube
      K.box(x, 0.86, -0.12, 0.06, 0.03, 0.12, C.dark);    // saddle
      K.box(x, 0.98, 0.5, 0.26, 0.025, 0.025, C.dark);    // handlebar
      K.box(x, 0.33, 0.5, 0.02, 0.65, 0.02, col);         // fork
    }
  },
  // hawker's pushcart: steel body, glass display, canvas awning
  cart(K, h) {
    const col = pick(C.cart, h);
    K.box(0, 0.28, 0, 0.85, 0.62, 0.42, col);
    K.box(0, 0.9, 0.12, 0.8, 0.32, 0.26, C.glass);
    for (const x of [-0.8, 0.8]) K.box(x, 0.9, -0.38, 0.025, 0.95, 0.025, C.steel);
    K.box(0, 1.85, 0, 1.0, 0.05, 0.62, C.canvas);
    K.wheel(-0.88, 0.28, 0, 0.28, C.dark); K.wheel(0.88, 0.28, 0, 0.28, C.dark);
  },
  // a glazed pot by a shop's door, a leafy plant in it: a rosette of long arching leaves round a few upright ones
  pot(K, h) {
    const col = pick(C.shrub, h * 3), H = 1.0 + h * 0.4;
    K.prism(0, 0, 0, 0.5, 0.2, 0.27, 6, pick(C.pot, h), false);
    K.prism(0, 0, 0.42, 0.47, 0.25, 0.25, 6, C.soil);
    for (let k = 0; k < 8; k++) leaf(K, 0, 0, k * Math.PI / 4 + h * 5, 0.07, H * (0.62 + 0.12 * hash(h, k)), 0.42, k % 2 ? col : col.map(v => v * 1.15), 0.45);
    for (let k = 0; k < 4; k++) leaf(K, 0, 0, k * Math.PI / 2 + h * 5 + 0.4, 0.06, H, 0.16, col.map(v => v * 0.85), 0.45);
  },
  // a shop's wares set out on the five-foot-way: a trestle of produce crates, stacked boxes, a sack
  goods(K, h) {
    const P = k => C.produce[Math.floor(h * 7 + k * 2.3) % C.produce.length], cr = pick(C.crate, h * 3);
    K.box(0, 0, 0, 0.75, 0.5, 0.32, C.wood);
    for (let k = 0; k < 3; k++) { const x = -0.5 + k * 0.5; K.box(x, 0.5, 0, 0.22, 0.16, 0.26, cr); K.box(x, 0.66, 0, 0.19, 0.05, 0.22, P(k)); }
    K.box(1.05, 0, -0.05, 0.22, 0.32, 0.2, cr); K.box(1.05, 0.32, -0.05, 0.2, 0.26, 0.18, P(3));
    K.prism(-1.05, 0, 0, 0.5, 0.2, 0.15, 6, C.canvas);
  },
  // stone table and four round stools of the void deck; on half of them a xiangqi board (the uncles' chess table)
  stoneTable(K, h) {
    K.prism(0, 0, 0.7, 0.76, 0.45, 0.45, 8, C.terrazzo);
    K.prism(0, 0, 0, 0.7, 0.2, 0.14, 6, C.terrazzo, false);
    for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2; K.prism(Math.cos(a) * 0.78, Math.sin(a) * 0.78, 0, 0.42, 0.17, 0.17, 6, C.terrazzo); }
    if (h < 0.5) return;
    const y = 0.766, e = 0.24;
    K.quad(-e, y, e, e, y, e, e, y, -e, -e, y, -e, C.chessBoard);
    for (let k = 0; k < 5; k++) { const t = -e * 0.8 + k * e * 0.4; K.quad(t - 0.004, y + 0.002, e * 0.85, t + 0.004, y + 0.002, e * 0.85, t + 0.004, y + 0.002, -e * 0.85, t - 0.004, y + 0.002, -e * 0.85, C.chessLine); K.quad(-e * 0.85, y + 0.002, t + 0.004, e * 0.85, y + 0.002, t + 0.004, e * 0.85, y + 0.002, t - 0.004, -e * 0.85, y + 0.002, t - 0.004, C.chessLine); }
    for (let k = 0; k < 10; k++) K.prism(-0.18 + (k % 5) * 0.09, k < 5 ? -0.17 : 0.17 - (k % 2) * 0.09, y, y + 0.018, 0.026, 0.026, 6, k < 5 ? C.chessRed : C.chessBlack);
  },
  // a hawker centre's fixed round table: four stools on arms off one steel frame; some seats are choped with a packet
  // of tissues (h: stool colour x chope pattern, SEATS / CHOPE below)
  hawkerTable(K, h) {
    const v = Math.min(11, Math.floor(h * 12)), st = C.hawkerStool[v % 4], top = C.hawkerTop[v % 2]; // v = colour + 4 x chope
    K.prism(0, 0, 0.72, 0.76, 0.45, 0.45, 10, top);
    K.box(0, 0, 0, 0.05, 0.72, 0.05, C.steel);
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + k * Math.PI / 2, c = Math.cos(a), sn = Math.sin(a);
      K.quad(c * 0.62 - sn * 0.02, 0.07, sn * 0.62 + c * 0.02, c * 0.62 + sn * 0.02, 0.07, sn * 0.62 - c * 0.02, sn * 0.02, 0.07, -c * 0.02, -sn * 0.02, 0.07, c * 0.02, C.steel);
      K.box(c * 0.66, 0, sn * 0.66, 0.025, 0.42, 0.025, C.steel);
      K.prism(c * 0.66, sn * 0.66, 0.42, 0.46, 0.17, 0.17, 8, st);
    }
    for (const k of CHOPE[Math.floor(v / 4)]) {
      const a = Math.PI / 4 + k * Math.PI / 2, x = Math.cos(a) * 0.66, z = Math.sin(a) * 0.66, col = C.tissue[(v + k) % 3];
      K.box(x, 0.46, z, 0.07, 0.03, 0.045, C.tissue[0]); K.box(x, 0.49, z, 0.05, 0.004, 0.03, col);
    }
  },
  // a few residents' bicycles on a rack under the block
  cycles(K, h) {
    K.box(0, 0.3, -0.35, 1.3, 0.04, 0.02, C.steel);
    for (const x of [-1.25, 1.25]) K.box(x, 0, -0.35, 0.025, 0.34, 0.025, C.steel);
    const n = 2 + (h > 0.4 ? 1 : 0);
    for (let i = 0; i < n; i++) {
      const x = -0.75 + i * 0.75, col = C.bicycle[(Math.floor(h * 7) + i * 2) % C.bicycle.length];
      K.tyre(x, 0.34, 0.5, 0.34, C.dark); K.tyre(x, 0.34, -0.5, 0.34, C.dark);
      K.box(x, 0.64, 0, 0.022, 0.04, 0.48, col); K.box(x, 0.3, -0.1, 0.022, 0.34, 0.03, col);
      K.box(x, 0.88, -0.12, 0.06, 0.03, 0.12, C.dark); K.box(x, 0.98, 0.48, 0.26, 0.025, 0.025, C.dark);
      K.box(x, 0.34, 0.48, 0.02, 0.64, 0.02, col);
      if (i === 1) K.box(x, 0.7, 0.62, 0.14, 0.18, 0.1, C.steel); // a basket
    }
  },
  // a delivery rider's bicycle parked by the shops, the insulated box strapped on its rack: the platform's colour, a
  // white logo panel each side, a darker lid
  delivery(K, h) {
    const col = C.bicycle[Math.floor(h * 13) % C.bicycle.length], box = pick(C.delivery, h);
    K.tyre(0, 0.34, 0.5, 0.34, C.dark); K.tyre(0, 0.34, -0.5, 0.34, C.dark);
    K.box(0, 0.64, 0, 0.022, 0.04, 0.48, col); K.box(0, 0.3, -0.1, 0.022, 0.34, 0.03, col);
    K.box(0, 0.88, -0.12, 0.06, 0.03, 0.12, C.dark); K.box(0, 0.98, 0.48, 0.26, 0.025, 0.025, C.dark);
    K.box(0, 0.34, 0.48, 0.02, 0.64, 0.02, col);
    K.box(0, 0.68, -0.44, 0.15, 0.03, 0.17, C.steel);
    K.box(0, 0.71, -0.44, 0.18, 0.34, 0.18, box); K.box(0, 1.05, -0.44, 0.185, 0.04, 0.185, C.dark);
    for (const s of [1, -1]) K.quad(s * 0.182, 0.8, -0.44 + s * 0.11, s * 0.182, 0.8, -0.44 - s * 0.11, s * 0.182, 0.98, -0.44 - s * 0.11, s * 0.182, 0.98, -0.44 + s * 0.11, C.canvas);
  },
  // the blue recycling bin: a wheelie bin with its darker lid, the white band of its label all round, its wheels
  recycle(K) {
    K.box(0, 0.06, 0, 0.42, 0.96, 0.36, C.recycle);
    K.box(0, 0.62, 0, 0.425, 0.2, 0.365, C.canvas);
    K.box(0, 1.02, -0.02, 0.45, 0.06, 0.4, C.recycleLid);
    for (const x of [-0.44, 0.44]) K.wheel(x, 0.08, -0.28, 0.08, C.dark);
  },
  // 9 x 6 m tent beside a block: a wake (blue and white, rows of plastic chairs, a table of offerings) or a wedding
  // (pink and cream, round tables in white cloth, red chairs)
  tent(K, h) {
    const wed = h >= 0.5, [a, b] = C.tent[wed ? 1 : 0], X = 4.5, Z = 3, y0 = 2.6, y1 = 3.4;
    for (const x of [-X, 0, X]) for (const z of [-Z, Z]) K.box(x, 0, z, 0.04, y0, 0.04, C.steel);
    // striped pitched canopy (and its underside)
    for (let k = 0; k < 6; k++) {
      const xa = -X + k * 1.5, xb = xa + 1.5, col = k % 2 ? a : b, dim = col.map(v => v * 0.6);
      for (const s of [1, -1]) {
        K.quad(xa, y0, s * Z, xb, y0, s * Z, xb, y1, 0, xa, y1, 0, col);
        K.quad(xb, y0 - 0.01, s * Z, xa, y0 - 0.01, s * Z, xa, y1 - 0.01, 0, xb, y1 - 0.01, 0, dim);
      }
    }
    for (const s of [1, -1]) { K.tri(s * X, y0, -Z, s * X, y0, Z, s * X, y1, 0, b); K.tri(s * X, y0, Z, s * X, y0, -Z, s * X, y1, 0, b); }
    if (wed) for (const [x, z] of TENT_TABLES) {
      K.prism(x, z, 0, 0.76, 0.62, 0.62, 10, C.cloth);
      for (let k = 0; k < 6; k++) { const t = k * Math.PI / 3; K.box(x + Math.cos(t) * 0.95, 0, z + Math.sin(t) * 0.95, 0.2, 0.46, 0.2, C.tentChair[1]); }
    } else {
      K.box(0, 0, -Z + 0.6, 1.2, 0.8, 0.4, C.cloth);
      for (const [x, z] of TENT_CHAIRS) K.box(x, 0, z, 0.21, 0.46, 0.21, C.tentChair[0]);
    }
  },
  // cast-iron tree grate round a plaza tree's trunk
  grate(K) {
    for (let k = 0; k < 4; k++) { const x = -0.6 + k * 0.4; K.quad(x - 0.03, 0.03, 0.7, x + 0.03, 0.03, 0.7, x + 0.03, 0.03, -0.7, x - 0.03, 0.03, -0.7, C.grate); }
    for (const z of [-0.7, 0.7]) K.box(0, 0, z, 0.7, 0.035, 0.03, C.grate);
    for (const x of [-0.7, 0.7]) K.box(x, 0, 0, 0.03, 0.035, 0.7, C.grate);
  },
  // a hawker centre's stalls, ceiling fans and tray-return stations (below)
  stall: (K, h) => hawkerStall(K, h), fan: (K, h) => ceilingFan(K, h), trays: (K, h) => trayReturn(K, h), cleanCart: K => cleanCart(K),
  // a small pavilion on a plaza: a slab roof on four posts over two benches
  shelter(K) {
    K.box(0, 2.6, 0, 2.2, 0.16, 1.6, C.shelterRoof);
    K.quad(-2.2, 2.59, -1.6, 2.2, 2.59, -1.6, 2.2, 2.59, 1.6, -2.2, 2.59, 1.6, C.concrete);
    for (const x of [-1.9, 1.9]) for (const z of [-1.3, 1.3]) K.box(x, 0, z, 0.07, 2.6, 0.07, C.dark);
    for (const z of [-0.7, 0.7]) { K.box(0, 0.42, z, 1.5, 0.05, 0.22, C.wood); for (const x of [-1.3, 1.3]) K.box(x, 0, z, 0.035, 0.42, 0.2, C.dark); }
  },
  // wall-mounted aircon condenser (local +z out of the wall)
  condenser(K) {
    K.box(0, -0.3, 0.17, 0.42, 0.6, 0.17, C.condenser);
    K._normal(1, 0, 0, 0, 1, 0);
    const b = K.g.vc;
    for (let k = 0; k < 6; k++) K._v(-0.1 + 0.19 * Math.cos(k * Math.PI / 3), 0.19 * Math.sin(k * Math.PI / 3), 0.345, C.fan);
    for (let k = 1; k < 5; k++) K.g.tri(b, b + k, b + k + 1);
  },
  // 12 x 9 m rubber mat: a roofed tower with a slide and a climbing wall, swings, spring riders, benches
  playground(K, h) {
    const mat = pick(C.rubber, h), P = k => C.play[(Math.floor(h * 97) + k) % C.play.length];
    K.quad(-6, 0.04, 4.5, 6, 0.04, 4.5, 6, 0.04, -4.5, -6, 0.04, -4.5, mat);
    for (const [x, z] of [[-0.9, -0.9], [0.9, -0.9], [0.9, 0.9], [-0.9, 0.9]]) K.box(x, 0, z, 0.07, 2.7, 0.07, P(0));
    K.box(0, 1.25, 0, 1.0, 0.1, 1.0, P(1));
    K.box(0, 1.35, -0.97, 0.95, 0.65, 0.03, P(2)); K.box(0, 1.35, 0.97, 0.95, 0.65, 0.03, P(3));
    // pyramid roof
    const r = 1.2, y0 = 2.7, y1 = 3.5;
    K.tri(-r, y0, r, r, y0, r, 0, y1, 0, P(4)); K.tri(r, y0, r, r, y0, -r, 0, y1, 0, P(0));
    K.tri(r, y0, -r, -r, y0, -r, 0, y1, 0, P(4)); K.tri(-r, y0, -r, -r, y0, r, 0, y1, 0, P(0));
    // slide down to +x: chute and two side rails
    const sx0 = 1.0, sx1 = 3.6, sy0 = 1.35, sy1 = 0.3, w = 0.32;
    K.quad(sx0, sy0, w, sx1, sy1, w, sx1, sy1, -w, sx0, sy0, -w, P(1));
    K.quad(sx1, sy1 - 0.1, -w, sx0, sy0 - 0.1, -w, sx0, sy0 + 0.18, -w, sx1, sy1 + 0.18, -w, P(1));
    K.quad(sx0, sy0 - 0.1, w, sx1, sy1 - 0.1, w, sx1, sy1 + 0.18, w, sx0, sy0 + 0.18, w, P(1));
    K.box(sx1 - 0.15, 0, 0, 0.05, sy1, w, P(1));
    // climbing wall up the -x side
    K.quad(-2.2, 0, 0.6, -1.0, 1.25, 0.6, -1.0, 1.25, -0.6, -2.2, 0, -0.6, P(3));
    K.quad(-2.2, 0, -0.6, -1.0, 1.25, -0.6, -1.0, 1.25, 0.6, -2.2, 0, 0.6, P(3));
    for (let k = 0; k < 3; k++) K.box(-1.95 + k * 0.38, 0.25 + k * 0.38, 0.1 * (k - 1), 0.07, 0.08, 0.07, P(k + 1));
    // swings
    const wx = -3.6, wz = 2.8;
    for (const x of [-1.4, 1.4]) K.box(wx + x, 0, wz, 0.06, 2.3, 0.06, P(2));
    K.box(wx, 2.25, wz, 1.45, 0.06, 0.06, P(2));
    for (const x of [-0.6, 0.6]) {
      K.box(wx + x, 0.45, wz, 0.22, 0.04, 0.12, C.dark);
      for (const dz of [-0.1, 0.1]) K.box(wx + x, 0.49, wz + dz, 0.012, 1.76, 0.012, C.steel);
    }
    // spring riders
    for (const [x, z, k] of [[3.4, -2.8, 3], [2.0, -3.3, 4]]) { K.box(x, 0, z, 0.06, 0.45, 0.06, C.steel); K.box(x, 0.45, z, 0.18, 0.32, 0.38, P(k)); }
  },
  // a bar's outdoor table on a pedestal: two chairs facing across local z (h < 0.5) or one on every side, seats 0.45 m
  // up (Clarke Quay's terraces, whose diners sit on them)
  barTable(K, h) {
    const top = pick(C.barTop, h * 2.7), ch = pick(C.chair, h * 4.3);
    K.box(0, 0.71, 0, 0.36, 0.04, 0.36, top);
    K.box(0, 0.02, 0, 0.035, 0.69, 0.035, C.dark);
    K.box(0, 0, 0, 0.2, 0.02, 0.2, C.dark);
    const chair = (x, z, bx, bz) => {
      K.box(x, 0.41, z, 0.2, 0.04, 0.2, ch);
      for (const [lx, lz] of [[-0.16, -0.16], [0.16, -0.16], [-0.16, 0.16], [0.16, 0.16]]) K.box(x + lx, 0, z + lz, 0.015, 0.41, 0.015, C.dark);
      K.box(x + bx * 0.19, 0.45, z + bz * 0.19, bz ? 0.2 : 0.02, 0.42, bx ? 0.2 : 0.02, ch); // back, away from the table
    };
    chair(0, 0.62, 0, 1); chair(0, -0.62, 0, -1);
    if (h >= 0.5) { chair(0.62, 0, 1, 0); chair(-0.62, 0, -1, 0); }
  },
  // a square market parasol over a table: four canvas panels on a pole, darker underneath
  parasol(K, h) {
    const [a, b] = pick(C.parasol, h), s = 1.35, y0 = 2.2, y1 = 2.62;
    K.box(0, 0.75, 0, 0.022, y1 - 0.75, 0.022, C.steel);
    const corners = [[s, s], [-s, s], [-s, -s], [s, -s]];
    for (let k = 0; k < 4; k++) {
      const [px, pz] = corners[k], [qx, qz] = corners[(k + 1) % 4], col = k % 2 ? b : a;
      K.tri(qx, y0, qz, px, y0, pz, 0, y1, 0, col);
      K.tri(px, y0 - 0.01, pz, qx, y0 - 0.01, qz, 0, y1 - 0.02, 0, col.map(v => v * 0.55));
      K.quad(qx, y0 - 0.16, qz, px, y0 - 0.16, pz, px, y0, pz, qx, y0, qz, col); // the valance
    }
  },
  // a 4-5 m patch of a planted garden bed (Gardens by the Bay): low ground cover thinning out at its ragged edge (no rim
  // of bare mulch: patches overlap into one bed, and it fades into the darker ground round them) and on it one drift's
  // planting (BED_DRIFTS)
  bed(K, h) {
    const v = Math.floor(h * VARIANTS.bed), drift = BED_DRIFTS[Math.floor(v / BED_KINDS)], R = k => hash(v * 13.1 + k * 3.7, k * 1.3 + 0.5), rim = k => drift.r * (0.88 + 0.12 * R(k % 9 + 50));
    for (let k = 0; k < 9; k++) { const a = k * Math.PI * 2 / 9, b = a + Math.PI * 2 / 9; K.tri(0, 0.04, 0, Math.cos(b) * rim(k + 1), 0.04, Math.sin(b) * rim(k + 1), Math.cos(a) * rim(k), 0.04, Math.sin(a) * rim(k), C.edge); }
    K.prism(0, 0, 0.04, 0.1, drift.r * 0.87, drift.r * 0.81, 9, C.cover);
    drift.plant(K, v % BED_KINDS, R);
  },
  // a small garden palm (3-5 m): a slim ringed trunk and a crown of arching fronds, tapering to their tips
  gardenPalm(K, h) {
    const H = 3.2 + 2 * h, col = pick(C.frond, h * 3);
    K.prism(0, 0, 0, H, 0.17, 0.12, 6, C.palmTrunk, false);
    const P = [[0, H, 0.05], [0.7, H + 0.32, 0.24], [1.4, H + 0.08, 0.2], [1.95, H - 0.55, 0.02]]; // [out, up, half width]
    for (let k = 0; k < 9; k++) {
      const a = k / 9 * Math.PI * 2 + h, c = Math.cos(a), s = Math.sin(a), droop = 0.85 + 0.3 * hash(h, k);
      for (let j = 0; j < 3; j++) {
        const [r0, y0, w0] = P[j], [r1, y1, w1] = P[j + 1], Y0 = H + (y0 - H) * droop, Y1 = H + (y1 - H) * droop;
        const ax = c * r0, az = s * r0, bx = c * r1, bz = s * r1, px = -s, pz = c;
        K.quad(ax - px * w0, Y0, az - pz * w0, bx - px * w1, Y1, bz - pz * w1, bx + px * w1, Y1, bz + pz * w1, ax + px * w0, Y0, az + pz * w0, col);
        K.quad(ax + px * w0, Y0, az + pz * w0, bx + px * w1, Y1, bz + pz * w1, bx - px * w1, Y1, bz - pz * w1, ax - px * w0, Y0, az - pz * w0, col.map(v => v * 0.8));
      }
    }
  },
  // a litter bin: green (or grey) drum with a domed lid and a steel ash-top
  bin(K, h) {
    const col = pick(C.bin, h);
    K.prism(0, 0, 0, 0.8, 0.25, 0.27, 8, col, false);
    K.prism(0, 0, 0.8, 0.94, 0.28, 0.17, 8, col);
    K.prism(0, 0, 0.94, 0.98, 0.13, 0.13, 6, C.steel);
  },
  // a steel bollard with a reflective band, between a plaza and the kerb
  bollard(K) {
    K.prism(0, 0, 0, 0.82, 0.085, 0.08, 6, C.bollard, false);
    K.prism(0, 0, 0.62, 0.7, 0.087, 0.087, 6, C.band, false);
    K.prism(0, 0, 0.82, 0.88, 0.08, 0.04, 6, C.bollard);
  },
  // the raised bed round a plaza tree: a 2.6 m granite kerb people sit on, mulch and ground cover inside
  treeBed(K, h) {
    const s = 1.3, t = 0.16, y = 0.45;
    K.box(0, 0, s - t, s, y, t, C.granite); K.box(0, 0, -s + t, s, y, t, C.granite);
    K.box(s - t, 0, 0, t, y, s - 2 * t, C.granite); K.box(-s + t, 0, 0, t, y, s - 2 * t, C.granite);
    const e = s - 2 * t;
    K.quad(-e, y - 0.06, e, e, y - 0.06, e, e, y - 0.06, -e, -e, y - 0.06, -e, C.mulch);
    for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2 + h * 3, r = e * 0.62; K.prism(Math.cos(a) * r, Math.sin(a) * r, y - 0.06, y + 0.3, 0.32, 0.12, 5, pick(C.shrub, h * 3 + k)); }
  },
  // a night-market stall, 3 x 3 m (local +z its front, onto the aisle): a striped canopy on four poles, its valance and
  // the header board's backing (the banner itself is a sign-atlas card: streetfurniture.js), bulbs under the valance and
  // half a string of them out over the aisle to meet the stall opposite's (PASAR.AISLE); at night they light the
  // canopy's underside and the wares (and a warm pool on the paving: world/nightglow.js). A trestle counter skirted in
  // the canopy's colour under a steel top, on its left a crate the stall's durian can sit on (world/durians.js), and on
  // it what the stall sells, read from the aisle: PASAR_WARES[v]
  pasar(K, h) {
    const v = Math.floor(h * PASAR.VARIANTS), [a, b] = C.pasar[v % 4], s = 1.5, y0 = PASAR.Y0, y1 = y0 + 0.55;
    for (const [x, z] of [[s, s], [-s, s], [-s, -s], [s, -s]]) K.box(x * 0.97, 0, z * 0.97, 0.03, y0, 0.03, C.steel);
    const corners = [[s, s], [-s, s], [-s, -s], [s, -s]];
    for (let k = 0; k < 4; k++) {
      const [px, pz] = corners[k], [qx, qz] = corners[(k + 1) % 4], col = k % 2 ? b : a;
      K.tri(qx, y0, qz, px, y0, pz, 0, y1, 0, col);
      K.tri(px, y0 - 0.01, pz, qx, y0 - 0.01, qz, 0, y1 - 0.02, 0, lit(col.map(c => c * 0.55), 4));
      K.quad(qx, y0 - 0.22, qz, px, y0 - 0.22, pz, px, y0, pz, qx, y0, qz, col);
    }
    K.box(0, y0 - 0.06, s + 0.005, PASAR.BOARD_W / 2 + 0.05, PASAR.BOARD_H + 0.1, 0.012, C.dark);   // the banner's backing
    for (const x of [-0.9, 0, 0.9]) {
      const bulb = lit(C.bulb, 7), z = s - 0.04, yb = y0 - 0.37;
      K.prism(x, z, yb + 0.11, y0 - 0.22, 0.022, 0.022, 6, C.dark, false); // (the holder, under the valance's edge)
      K.prism(x, z, yb, yb + 0.045, 0.035, 0.055, 6, bulb, false); K.prism(x, z, yb + 0.045, yb + 0.11, 0.055, 0.03, 6, bulb);
      K.discDown(x, z, yb, 0.035, 6, bulb);
    }
    // the string over the aisle: from the canopy's front edge, sagging to the middle, two bulbs on it
    const half = PASAR.AISLE / 2, wy = y0 + 0.08, sag = 0.14;
    for (let k = 0; k < 2; k++) {
      const za = s + half * k / 2, zb = s + half * (k + 1) / 2, ya = wy - sag * (k / 2) * (2 - k / 2), yb = wy - sag * ((k + 1) / 2) * (2 - (k + 1) / 2);
      K.quad(0.75, ya, za, 0.75, ya + 0.012, za, 0.75, yb + 0.012, zb, 0.75, yb, zb, C.dark); K.quad(0.75, yb, zb, 0.75, yb + 0.012, zb, 0.75, ya + 0.012, za, 0.75, ya, za, C.dark);
    }
    for (const t of [0.4, 0.88]) { const z = s + half * t, y = wy - sag * t * (2 - t) - 0.06; K.prism(0.75, z, y, y + 0.06, 0.03, 0.045, 5, lit(C.bulb, 7)); K.discDown(0.75, z, y, 0.03, 5, lit(C.bulb, 7)); }
    K.box(0, 0, 0.75, 1.3, 0.74, 0.45, a);
    K.box(0, 0.74, 0.75, 1.32, 0.025, 0.47, lit(C.steel, 1));
    K.box(-0.32, PASAR.TOP, 0.75, 0.24, 0.115, 0.3, pick(C.crate, h)); K.box(-0.32, PASAR.TOP + 0.115, 0.75, 0.21, 0.05, 0.27, C.paper);
    PASAR_WARES[v](K, v);
    K.prism(0.4, -0.7, 0, 0.44, 0.16, 0.13, 6, pick(C.stool, h * 5));
  },
  // 7 x 4 m: pull-up bars, parallel bars, a sit-up bench and a waist-twister
  fitness(K, h) {
    const post = pick([C.play[2], C.play[1], C.play[3]], h);
    K.quad(-3.5, 0.04, 2, 3.5, 0.04, 2, 3.5, 0.04, -2, -3.5, 0.04, -2, pick(C.rubber, h * 7));
    for (const x of [-3.0, -1.6]) K.box(x, 0, -1.2, 0.06, 2.3, 0.06, post);
    K.box(-2.3, 2.15, -1.2, 0.72, 0.03, 0.03, C.steel);
    for (const [x, z] of [[-0.6, 0.2], [0.8, 0.2], [-0.6, 0.8], [0.8, 0.8]]) K.box(x, 0, z, 0.05, 1.0, 0.05, post);
    for (const z of [0.2, 0.8]) K.box(0.1, 1.0, z, 0.75, 0.03, 0.03, C.steel);
    K.quad(1.8, 0.35, -1.05, 3.0, 0.75, -1.05, 3.0, 0.75, -1.6, 1.8, 0.35, -1.6, post);
    K.box(2.4, 0, -1.33, 0.05, 0.5, 0.05, C.steel);
    K.box(2.4, 0, 1.2, 0.05, 1.1, 0.05, post); K.prism(2.4, 1.2, 0.12, 0.17, 0.3, 0.3, 8, C.steel);
  },
};

// a night-market stall: canopy height, the aisle between the rows (stall fronts 1.5 m out from their centres), the
// header banner (centre height over the valance, size) and its dish cards, the counter's top; its variants: the first
// FOOD of them cook what the banners of the same index sell (gfx/signAtlas.js PASAR_FOOD; GRILLS of them over a flame),
// then the drinks stall, then the goods stall
export const PASAR = { Y0: 2.4, AISLE: 3.0, PITCH: 3.0, BOARD_Y: 2.6, BOARD_W: 2.7, BOARD_H: 0.42, TOP: 0.765, VARIANTS: 8, FOOD: 6, DRINKS: 6, GRILLS: [0, 1, 2, 4, 5] };
// What each variant has on its counter (right of the crate, x 0..1.25, and on the left, x < -0.6), lit by its bulbs
// (n 2) so it reads from the aisle at night
const T0 = PASAR.TOP;
const cooking = (K, v) => {
  K.prism(-0.9, -0.9, 0, 0.62, 0.15, 0.15, 10, C.gas[v % 2]); K.prism(-0.9, -0.9, 0.62, 0.7, 0.15, 0.06, 10, C.gas[v % 2]);
  K.box(0.8, 0, -0.85, 0.35, 0.42, 0.25, C.cooler);
};
/** a skewer lying across the counter toward the aisle at (x, z0..z0 + 0.3), y up: the stick and three pieces on it */
const skewer = (K, x, y, z0, k) => {
  K.box(x, y, z0 + 0.15, 0.005, 0.01, 0.15, C.stick);
  for (let m = 0; m < 3; m++) K.box(x, y, z0 + 0.09 + m * 0.07, 0.022, 0.035, 0.028, lit(C.skewerFood[(k * 2 + m * 3) % C.skewerFood.length], 2));
};
export const PASAR_WARES = [
  // Ramly burger: the griddle, patties frying and three already wrapped in egg, the opened buns, the sauce bottles
  (K, v) => {
    K.box(0.62, T0, 0.72, 0.5, 0.05, 0.3, C.iron); K.box(0.62, T0 + 0.05, 0.72, 0.47, 0.004, 0.27, lit(C.hotplate, 1));
    for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) {
      const x = 0.32 + i * 0.3, z = 0.6 + j * 0.25;
      if (j) K.box(x, T0 + 0.054, z, 0.11, 0.03, 0.08, lit(C.eggWrap, 2)); else K.prism(x, z, T0 + 0.054, T0 + 0.075, 0.075, 0.075, 8, lit(C.patty, 2));
    }
    K.box(-0.95, T0, 0.6, 0.26, 0.015, 0.2, C.stainless);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) K.prism(-1.11 + i * 0.16, 0.5 + j * 0.2, T0 + 0.015, T0 + 0.045, 0.06, 0.05, 8, lit(C.bun, 2));
    for (let k = 0; k < 2; k++) K.prism(-0.72 + k * 0.08, 0.42, T0, T0 + 0.17, 0.028, 0.022, 6, C.sauce[k]);
    cooking(K, v);
  },
  // apam balik: two round pans on the boil, a pancake in each under its peanuts, folded wedges stacked on a plate
  (K, v) => {
    for (const x of [0.38, 0.92]) {
      K.prism(x, 0.72, T0, T0 + 0.06, 0.2, 0.22, 10, C.iron); K.prism(x, 0.72, T0 + 0.06, T0 + 0.064, 0.185, 0.185, 10, lit(C.apam, 2));
      for (let k = 0; k < 7; k++) { const a = k * 2.4 + x, r = 0.04 + (k % 3) * 0.045; K.box(x + Math.cos(a) * r, T0 + 0.064, 0.72 + Math.sin(a) * r, 0.012, 0.006, 0.012, C.peanut); }
    }
    K.prism(-0.95, 0.62, T0, T0 + 0.012, 0.22, 0.22, 10, C.foam);
    for (let k = 0; k < 4; k++) K.box(-1.02 + (k % 2) * 0.14, T0 + 0.012 + Math.floor(k / 2) * 0.05, 0.56 + (k % 2) * 0.1, 0.1, 0.05, 0.06, lit(k % 2 ? C.apam : C.bun, 2));
    cooking(K, v);
  },
  // takoyaki: the cast-iron pan of balls turning in their wells, boats of six on the left with their sauce
  (K, v) => {
    K.box(0.62, T0, 0.72, 0.44, 0.06, 0.27, C.iron);
    for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) K.prism(0.27 + i * 0.14, 0.56 + j * 0.16, T0 + 0.06, T0 + 0.1, 0.05, 0.035, 6, lit(C.tako, 2));
    for (let k = 0; k < 3; k++) {
      const x = -1.08 + k * 0.17, z = 0.5 + (k % 2) * 0.12;
      K.box(x, T0, z, 0.065, 0.03, 0.1, C.foam);
      for (let m = 0; m < 3; m++) K.prism(x, z - 0.06 + m * 0.06, T0 + 0.03, T0 + 0.07, 0.03, 0.022, 6, lit(C.tako, 2));
      K.box(x, T0 + 0.068, z, 0.012, 0.004, 0.09, C.takoSauce);
    }
    cooking(K, v);
  },
  // Turkish ice cream: the freezer's four wells heaped in pink, vanilla, chocolate and pistachio, a stack of cones, the
  // long steel paddle stood up behind
  (K, v) => {
    K.box(0.65, T0, 0.7, 0.6, 0.16, 0.34, C.stainless);
    for (let k = 0; k < 4; k++) { const x = 0.25 + k * 0.27; K.prism(x, 0.7, T0 + 0.16, T0 + 0.22, 0.12, 0.08, 8, lit(C.iceCream[k], 2)); K.prism(x, 0.7, T0 + 0.22, T0 + 0.25, 0.08, 0.03, 8, lit(C.iceCream[k], 2)); }
    for (const [x, z] of [[-1.0, 0.5], [-0.86, 0.6], [-1.02, 0.66]]) for (let m = 0; m < 5; m++) K.prism(x, z, T0 + m * 0.05, T0 + m * 0.05 + 0.11, 0.008, 0.042, 6, lit(C.cone, 2), false);
    K.box(1.1, T0 + 0.16, 0.42, 0.012, 1.05, 0.012, C.steel);
    K.box(0.8, 0, -0.85, 0.35, 0.42, 0.25, C.cooler);
  },
  // lok lok: the pot of red broth on its ring, trays of skewers laid out for the picking (fishballs, sausages, crab
  // sticks, tofu, greens), more of them in a second tier behind
  (K, v) => {
    K.prism(0.98, 0.68, T0, T0 + 0.28, 0.22, 0.22, 10, C.stainless); K.prism(0.98, 0.68, T0 + 0.268, T0 + 0.272, 0.205, 0.205, 10, lit(C.broth, 2));
    K.box(0.38, T0, 0.78, 0.34, 0.015, 0.34, C.stainless); K.box(0.38, T0, 0.42, 0.34, 0.12, 0.08, C.stainless);
    for (let k = 0; k < 9; k++) { skewer(K, 0.08 + k * 0.075, T0 + 0.015, 0.5 + (k % 2) * 0.04, k); skewer(K, 0.08 + k * 0.075, T0 + 0.12, 0.28, k + 5); }
    K.box(-0.95, T0, 0.62, 0.26, 0.015, 0.3, C.stainless);
    for (let k = 0; k < 6; k++) skewer(K, -1.15 + k * 0.08, T0 + 0.015, 0.4, k + 2);
    cooking(K, v);
  },
  // mala xiang guo: baskets of the day's vegetables, mushrooms, tofu, meats and fish balls to pick from, the wok of red
  // chilli oil
  (K, v) => {
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
      const x = 0.13 + i * 0.29, z = 0.45 + j * 0.27, k = i * 3 + j;
      K.box(x, T0, z, 0.13, 0.08, 0.12, C.basket[k % 3]); K.box(x, T0 + 0.08, z, 0.115, 0.025, 0.105, lit(C.skewerFood[(k * 5 + 1) % C.skewerFood.length], 2));
    }
    K.prism(-0.95, 0.58, T0, T0 + 0.13, 0.1, 0.27, 10, C.wok, false); K.prism(-0.95, 0.58, T0 + 0.1, T0 + 0.104, 0.23, 0.23, 10, lit(C.broth, 2));
    cooking(K, v);
  },
  // drinks: dispensers of bandung, orange and lime on the counter, a tub of cans on ice, sugarcane stood up behind
  (K, v) => {
    for (let k = 0; k < 3; k++) {
      const x = 0.28 + k * 0.36;
      K.prism(x, 0.6, T0, T0 + 0.42, 0.14, 0.14, 10, lit(C.drink[k], 2)); K.prism(x, 0.6, T0 + 0.42, T0 + 0.47, 0.145, 0.12, 10, C.steel);
      K.box(x, T0 + 0.06, 0.76, 0.02, 0.04, 0.02, C.steel);
    }
    K.box(-0.95, T0, 0.62, 0.27, 0.2, 0.24, C.cooler); K.box(-0.95, T0 + 0.2, 0.62, 0.25, 0.004, 0.22, lit(C.foam, 2));
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) K.prism(-1.1 + i * 0.15, 0.48 + j * 0.14, T0 + 0.14, T0 + 0.24, 0.034, 0.034, 6, lit(C.can[(i * 3 + j) % C.can.length], 2));
    for (let k = 0; k < 7; k++) K.box(-0.9 + k * 0.06, 0, -0.5 - (k % 2) * 0.05, 0.018, 1.7 + (k % 3) * 0.1, 0.018, C.cane);
    K.box(0.8, 0, -0.85, 0.35, 0.42, 0.25, C.cooler);
  },
  // goods: piles of folded T-shirts on the counter, a rail of them hung up behind
  (K, v) => {
    const T = k => C.tee[(v * 5 + k * 3) % C.tee.length];
    for (let k = 0; k < 3; k++) for (let n = 0; n < 5; n++) K.box(0.25 + k * 0.38, T0 + n * 0.035, 0.72 + (n % 2) * 0.02, 0.16, 0.032, 0.2, T(k * 5 + n));
    for (const x of [-1.25, 1.25]) K.box(x, 0, -1.2, 0.015, 1.8, 0.015, C.steel);
    K.box(0, 1.78, -1.2, 1.25, 0.02, 0.015, C.steel);
    for (let k = 0; k < 7; k++) {
      const x = -1.02 + k * 0.34, col = lit(T(k + 1), 1);
      K.box(x, 1.12, -1.2, 0.15, 0.56, 0.008, col); K.box(x, 1.52, -1.2, 0.17, 0.16, 0.01, col);
    }
  },
];
// colour variants per kind (h = (v + 0.5) / n); the order is the kind's index in the placement records
export const VARIANTS = { kopitiam: 10, umbrella: 4, planter: 6, bench: 1, bikes: 3, cart: 3, pot: 6, stoneTable: 2, condenser: 1, playground: 4, fitness: 3, goods: 6,
  barTable: 6, parasol: 4, hawkerTable: 12, cycles: 3, tent: 2, grate: 1, shelter: 1, stall: 12, fan: 3, trays: 2, bed: BED_DRIFTS.length * BED_KINDS, gardenPalm: 3,
  bin: 2, bollard: 1, treeBed: 3, pasar: 8, delivery: 3, recycle: 1, cleanCart: 1 };
export const KINDS = Object.keys(VARIANTS);

// who sits where (world/scenes.js seats people there): per kind, [x, z] of each seat in the piece's frame (they face
// the middle of their table). Hawker tables: seats CHOPE[pattern] hold a packet of tissues and stay empty.
const ring4 = (r, a0) => [0, 1, 2, 3].map(k => [Math.cos(a0 + k * Math.PI / 2) * r, Math.sin(a0 + k * Math.PI / 2) * r]);
export const CHOPE = [[], [1], [0, 2]];
const TENT_TABLES = [[-2.6, -1.2], [0, -1.2], [2.6, -1.2], [-1.3, 1.4], [1.3, 1.4]];
const TENT_CHAIRS = [];
for (let r = 0; r < 4; r++) for (let c = 0; c < 6; c++) TENT_CHAIRS.push([-2.6 + c * 1.05, -1.0 + r * 0.95]);
export const SEATS = {
  kopitiam: ring4(0.64, Math.PI / 4), hawkerTable: ring4(0.66, Math.PI / 4), stoneTable: ring4(0.78, 0),
  // per variant, [x, z, and the point they face]: a wake's chairs face the front of the tent, a wedding's tables seat six
  tent: [TENT_CHAIRS.map(([x, z]) => [x, z, x, -9]), TENT_TABLES.flatMap(([x, z]) => [0, 1, 2, 3, 4, 5].map(k => [x + Math.cos(k * Math.PI / 3) * 0.95, z + Math.sin(k * Math.PI / 3) * 0.95, x, z]))],
  // [x, z, and the point they face]: a bench seats two, facing out from its backrest
  bench: [[-0.4, 0.05, -0.4, 2], [0.4, 0.05, 0.4, 2]],
};
// where children play on a playground: [x, z, height of what they stand or sit on, the way they face (x, z), pose]:
// on the tower's deck, at the top of the slide and at its foot, on the swings and the spring riders, about the mat
export const PLAY_SPOTS = [
  [0.4, -0.35, 1.3, 1, 0, 'cheer'], [-0.35, 0.4, 1.3, 0, 1, 'wave'], [1.3, 0, 1.35, 1, 0, 'sit'], [4.2, 0.3, 0.04, -1, 0.3, 'cheer'],
  [-4.2, 2.8, 0.49, 0, -1, 'sit'], [-3.0, 2.8, 0.49, 0, -1, 'sit'], [3.4, -2.8, 0.62, -1, 0, 'sit'], [2.0, -3.3, 0.62, -1, 0, 'sit'],
  [-1.6, -2.5, 0.04, 0.6, 1, 'wave'], [1.9, 2.4, 0.04, -0.7, -1, 'clap'], [-2.6, 0.9, 0.04, 1, -0.2, 'cheer'],
];

// covered linkway along local +z from 0 to L: a slab roof on two rows of posts (under the void-deck soffit, 2.85 m up,
// where it meets the blocks)
export function linkway(K, L, roof) {
  const y = 2.45;
  K.box(0, y, L / 2, 1.35, 0.18, L / 2, roof);
  K.quad(-1.35, y, 0, 1.35, y, 0, 1.35, y, L, -1.35, y, L, roof.map(v => v * 0.7)); // soffit
  const n = Math.max(1, Math.round(L / 4.5));
  for (let k = 0; k <= n; k++) for (const x of [-1.2, 1.2]) K.box(x, 0, 0.6 + (L - 1.2) * k / n, 0.06, y, 0.06, C.steel);
}

// ---------------------------------------------------------------- hawker centre fittings
// a stall seen from its aisle (local +z), its front on z = 0, its back at -D: tiled side walls, a stainless counter, its
// own low ceiling with a tube light under it; the lightbox and photo menus over the front (PANEL: y range, width) and
// the NEA sticker on the counter (STICKER: x, y, size) are facade quads the city builder writes (they light up). The
// tube lights the back wall's tiles and the posters on the side walls. What it sells picks the fittings (STALL_TYPES,
// by the food on its board): a cook's glass display of the day's dishes on the counter beside the pot, wok or steamer
// they're cooked in (STALL_COOKS: steam rises off it, world/streetfurniture.js), a wok range and shelves of jars behind;
// the roast stall's chickens and ducks hung in a glass case over the chopping block; the drinks stall's glass-door
// fridges and its urns of soya bean milk, barley and sugarcane. Maxwell's stalls (the second STALL_TYPES variants) have
// the old market's green-and-cream fronts.
export const STALL = { W: 3.0, D: 2.6, PANEL: [1.72, 2.85], PANEL_W: 2.6, STICKER: [0.95, 0.6, 0.2] };
export const STALL_TYPES = 6, STALL_ROAST = 4, STALL_DRINKS = 5;
/** stall type for the food on its board (signAtlas.js FOOD order) and a 0..1 seed: chicken and duck rice roast, the
 * drinks and sugarcane stalls pour, the rest cook */
export const stallVariant = (food, seed) => food === 0 || food === 15 ? STALL_ROAST : food === 9 || food === 10 ? STALL_DRINKS : Math.floor(seed * 4);
/** the stall piece's h for its type, in Maxwell's market or any other centre */
export const stallPiece = (type, maxwell) => (type + (maxwell ? STALL_TYPES : 0) + 0.5) / (2 * STALL_TYPES);
/** where each cook's pot steams (stall-local x, y, z), by type: the stockpot, the wok, the rice pot, the steamers */
export const STALL_COOKS = [[0.78, 1.45, -0.32], [0.86, 1.2, -0.32], [0.86, 1.4, -0.34], [0.8, 1.32, -0.32]];
export function hawkerStall(K, h) {
  const { W, D } = STALL, hw = W / 2, [p0, p1] = STALL.PANEL, t = Math.floor(h * 2 * STALL_TYPES), mx = t >= STALL_TYPES, v = t % STALL_TYPES;
  const J = k => C.jar[(v * 3 + k) % C.jar.length], front = mx ? C.mxGreen : C.stainless, trim = mx ? C.mxCream : C.tileDark;
  for (const x of [-hw + 0.03, hw - 0.03]) K.box(x, 0, -D / 2, 0.03, 2.55, D / 2, C.tile);
  K.box(0, 0, -D + 0.03, hw, 2.55, 0.03, C.tile);
  K.quad(-hw + 0.06, 0, -D + 0.065, hw - 0.06, 0, -D + 0.065, hw - 0.06, 2.5, -D + 0.065, -hw + 0.06, 2.5, -D + 0.065, lit(C.tile, 1));
  K.box(0, 2.5, -D / 2, hw, 0.05, D / 2, C.tileDark);                                // the stall's own ceiling
  K.box(0, 2.43, -0.55, 0.62, 0.035, 0.03, lit(C.fridgeGlow, 3));                    // its tube light
  K.box(0, p0 - 0.05, -0.07, hw, p1 - p0 + 0.08, 0.07, trim);                       // lightbox housing over the front
  if (mx) for (const x of [-hw + 0.03, hw - 0.03]) K.box(x, 0, -0.04, 0.045, p0 - 0.05, 0.045, C.mxCream);
  // posters on the side walls by the front: the menu, a newspaper cutting, the price list
  for (const sx of [-1, 1]) for (let k = 0; k < 2; k++) {
    const x = sx * (hw - 0.065), z0 = -0.18 - k * 0.42, z1 = z0 - 0.32, y0 = 1.15 + k * 0.12, y1 = y0 + 0.42, col = lit(J(k + (sx > 0 ? 2 : 0)).map(c => 0.35 + 0.65 * c), 1);
    if (sx < 0) K.quad(x, y0, z1, x, y0, z0, x, y1, z0, x, y1, z1, col); else K.quad(x, y0, z0, x, y0, z1, x, y1, z1, x, y1, z0, col);
  }
  K.box(0, 0, -0.32, hw - 0.08, 0.95, 0.32, front);                                 // counter and its kick plate
  if (mx) K.box(0, 0.93, -0.32, hw - 0.06, 0.03, 0.33, C.stainless);
  K.box(0, 0, -0.01, hw - 0.1, 0.12, 0.012, C.wok);
  if (v === STALL_DRINKS) {
    // two glass-door fridges at the back, lit inside: shelves of cans and bottles in front of the glowing back panel
    for (const fx of [-0.78, 0.0]) {
      const z0 = -D + 0.06, z1 = -D + 0.7;
      for (const sx of [-1, 1]) K.box(fx + sx * 0.35, 0, (z0 + z1) / 2, 0.025, 1.9, (z1 - z0) / 2, C.fridge);
      K.box(fx, 1.72, (z0 + z1) / 2, 0.37, 0.18, (z1 - z0) / 2, C.fridge); K.box(fx, 0, (z0 + z1) / 2, 0.37, 0.12, (z1 - z0) / 2, C.fridge);
      K.quad(fx - 0.33, 0.12, z0 + 0.02, fx + 0.33, 0.12, z0 + 0.02, fx + 0.33, 1.72, z0 + 0.02, fx - 0.33, 1.72, z0 + 0.02, lit(C.fridgeGlow, 2));
      for (let r = 0; r < 5; r++) {
        K.box(fx, 0.18 + r * 0.31, z0 + 0.3, 0.33, 0.015, 0.26, C.steel);
        for (let k = 0; k < 4; k++) K.box(fx - 0.24 + k * 0.16, 0.195 + r * 0.31, z0 + 0.38, 0.05, 0.18, 0.05, lit(C.can[(r * 4 + k + v) % C.can.length], 1));
      }
    }
    // urns on the counter (soya bean, barley, sugarcane), cups stacked, a cooler box
    C.urn.forEach((col, k) => { const x = -1.0 + k * 0.42; K.prism(x, -0.3, 0.95, 1.36, 0.14, 0.14, 8, col); K.prism(x, -0.3, 1.36, 1.42, 0.15, 0.1, 8, C.steel); });
    K.prism(0.55, -0.25, 0.95, 1.25, 0.06, 0.07, 8, C.canvas);
    K.box(1.05, 0.95, -0.3, 0.3, 0.32, 0.2, C.cooler);
    K.box(0.95, 0, -D + 0.32, 0.4, 0.9, 0.28, C.stainless);
    return;
  }
  if (v === STALL_ROAST) {
    // the glass case on the counter, lit inside, a rail across its top: whole chickens and roast ducks hung glazed and
    // shining, strips of char siu, the chopping block and cleaver
    K.box(-0.2, 0.95, -0.3, 1.1, 0.04, 0.24, C.wood);
    K.box(-0.2, 0.99, -0.53, 1.1, 0.78, 0.01, C.tileDark); K.quad(-1.28, 0.99, -0.515, 0.88, 0.99, -0.515, 0.88, 1.77, -0.515, -1.28, 1.77, -0.515, lit(C.tile, 1));
    for (const x of [-1.28, 0.88]) K.box(x, 0.99, -0.3, 0.02, 0.78, 0.22, C.steel);
    K.box(-0.2, 1.75, -0.3, 1.1, 0.02, 0.24, C.glass);
    K.box(-0.2, 1.7, -0.36, 1.06, 0.012, 0.012, C.steel);
    for (let k = 0; k < 6; k++) {
      const x = -1.12 + k * 0.36, col = lit(C.roast[k % 2], 1);
      K.box(x, 1.58, -0.36, 0.005, 0.12, 0.005, C.steel);
      K.prism(x, -0.36, 1.2, 1.5, 0.05, 0.13, 7, col); K.prism(x, -0.36, 1.5, 1.6, 0.13, 0.05, 7, col);
    }
    for (let k = 0; k < 3; k++) K.box(-0.75 + k * 0.32, 1.04, -0.2, 0.12, 0.04, 0.05, lit(C.charSiu, 1));
    K.prism(1.0, -0.3, 0.95, 1.07, 0.22, 0.22, 10, C.wood);                           // the chopping block
    K.box(1.02, 1.07, -0.28, 0.12, 0.012, 0.05, C.steel);
  } else {
    // the glass display on the counter: the day's dishes in steel trays under a glass shelf on steel posts, each heaped
    // in pieces (a bed of it, lumps on top, a sprig of garnish)
    for (const x of [-1.32, 0.36]) for (const z of [-0.58, -0.06]) K.box(x, 0.95, z, 0.012, 0.45, 0.012, C.steel);
    K.box(-0.48, 1.38, -0.32, 0.86, 0.018, 0.27, C.glass);
    const rows = v === 2 ? 2 : 1;
    for (let k = 0; k < 4; k++) for (let r = 0; r < rows; r++) {
      const x = -1.1 + k * 0.415, z = rows > 1 ? -0.45 + r * 0.26 : -0.32, hz = rows > 1 ? 0.11 : 0.19, f = C.foodTray[(v * 3 + k * 2 + r) % C.foodTray.length];
      K.box(x, 0.95, z, 0.19, 0.035, hz, C.stainless);
      K.quad(x - 0.165, 1.005, z + hz - 0.025, x + 0.165, 1.005, z + hz - 0.025, x + 0.165, 1.005, z - hz + 0.025, x - 0.165, 1.005, z - hz + 0.025, lit(f.map(c => c * 0.7), 1));
      for (let m = 0; m < 3; m++) K.prism(x - 0.1 + m * 0.1, z + (m % 2 ? 0.3 : -0.3) * (hz - 0.04), 1.01, 1.045 + 0.012 * (m % 2), 0.055, 0.03, 5, lit(f, 1));
      K.quad(x + 0.1, 1.047, z - 0.02, x + 0.14, 1.047, z - 0.02, x + 0.14, 1.047, z - 0.06, x + 0.1, 1.047, z - 0.06, lit(C.foodTray[2], 1));
    }
    // a basket of spoons and chopsticks, sauce bottles, a stack of bowls
    K.box(0.48, 0.95, -0.12, 0.07, 0.09, 0.08, C.basket[2]);
    for (let k = 0; k < 3; k++) K.box(0.45 + k * 0.03, 1.04, -0.12 + (k % 2) * 0.03, 0.004, 0.09, 0.004, k % 2 ? C.wood : C.steel);
    for (let k = 0; k < 2; k++) K.prism(0.47 + k * 0.07, -0.42, 0.95, 1.12, 0.025, 0.02, 6, C.sauce[k]);
    for (let k = 0; k < 3; k++) K.prism(1.22, -0.13, 0.95 + k * 0.045, 0.99 + k * 0.045, 0.055, 0.08, 6, C.bowl, k === 2);
    // what it's cooked in, by the counter where the queue can see
    if (v === 0) {
      K.prism(0.78, -0.32, 0.95, 1.38, 0.21, 0.21, 8, C.steel); K.prism(0.78, -0.32, 1.37, 1.375, 0.195, 0.195, 8, lit(C.soup, 1));
      K.prism(1.16, -0.45, 0.95, 1.18, 0.12, 0.12, 8, C.steel); K.box(1.16, 1.18, -0.45, 0.008, 0.2, 0.008, C.steel);
    } else if (v === 1) {
      K.box(0.86, 0.95, -0.32, 0.24, 0.07, 0.24, C.wok);
      K.prism(0.86, -0.32, 1.02, 1.15, 0.08, 0.27, 8, C.wok, false); K.prism(0.86, -0.32, 1.09, 1.095, 0.2, 0.2, 8, lit(C.foodTray[4], 1));
      K.box(1.08, 1.14, -0.2, 0.012, 0.012, 0.2, C.steel); K.prism(1.08, -0.02, 1.1, 1.15, 0.05, 0.05, 6, C.steel);
    } else if (v === 2) {
      K.prism(0.86, -0.34, 0.95, 1.3, 0.2, 0.2, 8, C.stainless); K.prism(0.86, -0.34, 1.3, 1.36, 0.2, 0.07, 8, C.stainless);
    } else {
      K.prism(0.8, -0.32, 0.95, 1.05, 0.2, 0.2, 8, C.steel);
      for (let k = 0; k < 3; k++) K.prism(0.8, -0.32, 1.05 + k * 0.08, 1.12 + k * 0.08, 0.19, 0.19, 8, C.bamboo, false);
      K.prism(0.8, -0.32, 1.29, 1.33, 0.19, 0.1, 8, C.bamboo);
    }
  }
  // the back: wok range and its hood, shelves of jars and sauce bottles, a stockpot
  K.box(-0.55, 0, -D + 0.4, 0.8, 0.85, 0.32, C.stainless);
  K.prism(-0.85, -D + 0.4, 0.85, 0.95, 0.28, 0.34, 8, C.wok, false);
  K.prism(-0.15, -D + 0.42, 0.85, 1.3, 0.22, 0.22, 8, C.steel);
  K.box(-0.55, 1.95, -D + 0.38, 0.85, 0.3, 0.36, C.stainless);
  for (const [y, o] of [[1.25, 0], [1.65, 2]]) {
    K.box(0.85, y, -D + 0.14, 0.55, 0.03, 0.12, C.steel);
    for (let k = 0; k < 4; k++) K.box(0.45 + k * 0.27, y + 0.03, -D + 0.14, 0.06, 0.18 + (k % 2) * 0.06, 0.05, J(k + o));
  }
}
// a cleaner's tray trolley, parked in a cross aisle (local +z its handle end): a stainless frame on castors, racks of
// used trays and bowls, a bin bag hung at one end
export function cleanCart(K) {
  for (const [x, z] of [[-0.28, -0.42], [0.28, -0.42], [-0.28, 0.42], [0.28, 0.42]]) { K.box(x, 0.05, z, 0.02, 0.95, 0.02, C.stainless); K.box(x, 0, z, 0.04, 0.05, 0.04, C.dark); }
  for (const y of [0.25, 0.6, 0.98]) K.box(0, y, 0, 0.3, 0.025, 0.45, C.stainless);
  for (const [y, k] of [[0.275, 0], [0.625, 1], [1.005, 2]]) { K.box(0, y, -0.12, 0.25, 0.08 + k * 0.03, 0.26, C.trayStack[k % 2]); K.prism(0.1, 0.25, y, y + 0.09, 0.09, 0.11, 8, C.bowl); }
  K.box(0, 0.95, 0.5, 0.3, 0.025, 0.02, C.dark);                                     // the handle
  K.prism(0, -0.55, 0.3, 0.95, 0.2, 0.24, 8, C.binBag, true, 0.8);
}
// ceiling fan hanging from the hall's ceiling (origin there): drop rod, motor and three blades turned by h
export function ceilingFan(K, h) {
  K.box(0, -0.75, 0, 0.02, 0.75, 0.02, C.steel);
  K.prism(0, 0, -0.85, -0.72, 0.13, 0.11, 8, C.fanBlade, false); K.discDown(0, 0, -0.85, 0.13, 8, C.fanBlade);
  for (let k = 0; k < 3; k++) {
    const a = h * 6.283 + k * 2.094, c = Math.cos(a), s = Math.sin(a), r0 = 0.12, r1 = 0.72, w = 0.065, y = -0.79;
    const P = (r, o) => [c * r - s * o, s * r + c * o];
    const [ax, az] = P(r0, -w), [bx, bz] = P(r1, -w), [cx, cz] = P(r1, w), [dx, dz] = P(r0, w);
    K.quad(ax, y, az, dx, y, dz, cx, y, cz, bx, y, bz, C.fanBlade);
    K.quad(ax, y, az, bx, y, bz, cx, y, cz, dx, y, dz, C.fanBlade.map(v => v * 0.8));
  }
}
// tray-return station at the end of a row of stalls: an open-fronted rack cabinet, its board above (BOARD: y range,
// width; a facade quad the builder writes)
export const TRAY = { BOARD: [1.62, 2.02], BOARD_W: 1.6 };
export function trayReturn(K, h) {
  const col = C.trayCab[h < 0.5 ? 0 : 1];
  K.box(0, 0, -0.3, 0.82, 1.5, 0.3, col);
  for (const y of [0.3, 0.65, 1.0]) K.box(0, y, -0.02, 0.74, 0.25, 0.02, C.dark);   // the rack's slots
  K.box(0, 1.5, -0.3, 0.82, 0.55, 0.06, col);                                      // the board's backing
}
