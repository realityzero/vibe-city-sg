// What a building looks like, shared by the city builder (cityBuilder.worker.js) and the outer world's tile builder
// (islandTile.worker.js), so a block across the core's edge is drawn as one inside it: the facade shader's style ids,
// the palettes walls and roofs are dealt from, the hash that deals them, and the wall runs the facade grid follows.
export const STYLE = { glass: 0, office: 1, resi: 2, hdb: 3, shophouse: 4, lowrise: 5, civic: 6, parking: 7, canopy: 8, industrial: 9, station: 10, plain: 11 };
export const hash1 = n => { let x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

// A curved or finely faceted wall (edges turning by under 25°, same facade flag) is one run for the facade shader: the
// window grid, trims and signs run on round the facets — u counts from the run's start, wallLen is the run's length —
// instead of restarting on every facet with a seam and columns of another width. Per edge: {u0, len (of its run)}.
const RUN_COS = Math.cos(25 * Math.PI / 180);
// (scratch arrays shared by every call, grown as needed: a few typed arrays per ring for ~25k rings was garbage the
// phone's JavaScriptCore let pile up)
const RUN = { n: 0, dx: null, dz: null, len: null, u0: null, runLen: null, id: null, runs: [] };
export function wallRuns(ring, flags) {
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

export const c3 = hex => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
export const srgbToLin = c => c.map(v => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
export const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// ---------- palettes ----------
export const PAL = {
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
export const PAL_OLD = [0xe6d3ae, 0xd8bf96, 0xdcae92, 0xc08a6a, 0xb7917a, 0xe3c7b5, 0xcdb79a, 0xafbdb5];
// flat roofs without an OSM colour: mostly bare concrete screed in its shades of weathering, some coated in green or
// red-oxide waterproofing, a blue-grey membrane, the odd bitumen-dark one (HDB blocks: the concretes only)
export const ROOF_DEFAULT = { dark: 0x5b5d60, flat: [0x9b9891, 0x8f8c86, 0xa7a49d, 0x858079, 0x9e9a92, 0x7c7a75, 0x6f8b72, 0x86a08a, 0x98624e, 0x8a98a0, 0x66686a] };
export const FLAT_CONCRETES = 6;
export const ROOF_CLAY = [0x9c5b36, 0x8f5a3a, 0xa86a42, 0x7f523a, 0x936147, 0x8a5a40, 0xa07050, 0x6f5548, 0xb06a40, 0x80604e, 0x94603c, 0x7a4e34];
export const pick = (arr, s) => arr[Math.floor(s * arr.length) % arr.length];
