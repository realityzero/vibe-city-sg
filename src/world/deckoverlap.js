// Raised carriageways that overlap: a slip road runs beside the road it joins or leaves for the length of the taper,
// OSM's two centrelines a few metres apart, and the two decks are one there (tools/bridge-decks.mjs gives them one
// height). A parapet (and its collider, and the planters hung on it) along a deck edge that lies on the other deck
// would stand across that carriageway: the city builder and StreetDetail ask here and leave that stretch open.

const C = 40; // grid cell (m)

/** (x, z, y, road) => true where (x, z) lies on a raised carriageway other than `road` (city data roads: p, y, w, c),
 * its deck within 0.8 m of y */
export function otherDeckAt(roads) {
  const grid = new Map(), cell = (i, j) => i * 100003 + j;
  for (const r of roads) {
    if (!r.b || !r.y || r.c >= 8) continue;
    const hw = r.w / 2;
    for (let k = 0; k + 3 < r.p.length; k += 2) {
      const s = [r.p[k], r.p[k + 1], r.p[k + 2], r.p[k + 3], r.y[k / 2], r.y[k / 2 + 1], hw, r];
      for (let i = Math.floor((Math.min(s[0], s[2]) - hw) / C); i <= Math.floor((Math.max(s[0], s[2]) + hw) / C); i++)
        for (let j = Math.floor((Math.min(s[1], s[3]) - hw) / C); j <= Math.floor((Math.max(s[1], s[3]) + hw) / C); j++) {
          const key = cell(i, j); let l = grid.get(key); if (!l) grid.set(key, l = []); l.push(s);
        }
    }
  }
  return (x, z, y, self) => {
    const l = grid.get(cell(Math.floor(x / C), Math.floor(z / C))); if (!l) return false;
    for (const [ax, az, bx, bz, ya, yb, hw, r] of l) {
      if (r === self) continue;
      const vx = bx - ax, vz = bz - az, L2 = vx * vx + vz * vz, t = L2 ? Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / L2)) : 0;
      if (Math.hypot(ax + vx * t - x, az + vz * t - z) < hw - 0.2 && Math.abs(ya + (yb - ya) * t - y) < 0.8) return true;
    }
    return false;
  };
}
