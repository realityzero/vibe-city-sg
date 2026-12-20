// Raised carriageways that overlap: a slip road runs beside the road it joins or leaves for the length of the taper,
// OSM's two centrelines a few metres apart, and the two decks are one there (tools/bridge-decks.mjs gives them one
// height). A parapet (and its collider, and the planters hung on it) along a deck edge that lies on the other deck
// would stand across that carriageway: the city builder and StreetDetail ask here and leave that stretch open. Only
// decks that meet count: two carriageways of one viaduct drawn overlapping keep the median wall between them.
// And decks over the ground: a street lamp beside a road that runs under a viaduct would put its pole up through the
// deck (props.js leaves it out).

const C = 40; // grid cell (m)
const cell = (x, z) => Math.floor(x / C) * 100003 + Math.floor(z / C);

/** the decks' segments [ax, az, bx, bz, ya, yb, hw, road] in a C m grid, each in every cell its ribbon reaches */
function segmentGrid(decks) {
  const grid = new Map();
  for (const r of decks) {
    const hw = r.w / 2;
    for (let k = 0; k + 3 < r.p.length; k += 2) {
      const s = [r.p[k], r.p[k + 1], r.p[k + 2], r.p[k + 3], r.y[k / 2], r.y[k / 2 + 1], hw, r];
      for (let i = Math.floor((Math.min(s[0], s[2]) - hw) / C); i <= Math.floor((Math.max(s[0], s[2]) + hw) / C); i++)
        for (let j = Math.floor((Math.min(s[1], s[3]) - hw) / C); j <= Math.floor((Math.max(s[1], s[3]) + hw) / C); j++) {
          const key = i * 100003 + j; let l = grid.get(key); if (!l) grid.set(key, l = []); l.push(s);
        }
    }
  }
  return grid;
}

/** (x, z, y, road) => true where (x, z) lies on a raised carriageway that meets `road` (city data roads: p, y, w, c),
 * its deck within 0.8 m of y */
export function otherDeckAt(roads) {
  const decks = roads.filter(r => r.b && r.y && r.c < 8), grid = segmentGrid(decks);
  const at = new Map(), meets = new Map(decks.map(r => [r, new Set()]));
  for (const r of decks) for (let k = 0; k < r.p.length; k += 2) { const key = `${r.p[k]},${r.p[k + 1]}`; let l = at.get(key); if (!l) at.set(key, l = []); for (const o of l) { meets.get(o).add(r); meets.get(r).add(o); } l.push(r); }
  return (x, z, y, self) => {
    const l = grid.get(cell(x, z)); if (!l) return false;
    for (const [ax, az, bx, bz, ya, yb, hw, r] of l) {
      if (!meets.get(self)?.has(r)) continue;
      // (on the deck's own stretch, not round the end of it: a span meeting a wider one keeps its parapet to the joint)
      const vx = bx - ax, vz = bz - az, L2 = vx * vx + vz * vz, t = L2 ? ((x - ax) * vx + (z - az) * vz) / L2 : -1;
      if (t > 0 && t < 1 && Math.hypot(ax + vx * t - x, az + vz * t - z) < hw - 0.2 && Math.abs(ya + (yb - ya) * t - y) < 0.8) return true;
    }
    return false;
  };
}

/** (x, z) => height of the lowest raised deck (footbridges too) over (x, z); Infinity where there is none */
export function deckOver(roads) {
  const grid = segmentGrid(roads.filter(r => r.b && r.y));
  return (x, z) => {
    let low = Infinity;
    for (const [ax, az, bx, bz, ya, yb, hw] of grid.get(cell(x, z)) || []) {
      const vx = bx - ax, vz = bz - az, L2 = vx * vx + vz * vz, t = L2 ? Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / L2)) : 0;
      if (Math.hypot(ax + vx * t - x, az + vz * t - z) < hw) low = Math.min(low, ya + (yb - ya) * t);
    }
    return low;
  };
}
