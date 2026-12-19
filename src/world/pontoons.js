// The bay's floating pontoons as the game keeps them. OSM maps every float (city.pontoons, rings of x, z): the river-taxi
// jetties and the light show's platforms, and also the mooring buoys and fender stages round them, a few metres across,
// which out on the water read as floating debris; those are dropped. Each one kept is tied to the shore the way real
// pontoons are: a gangway down from the quay to its deck or, out in the bay, a link span from the pontoon beside it.
// landmarks/collyer.js draws them, world/streetdetail.js rails them round and leaves the railings open where a gangway
// lands.
import { PONTOON_DECK } from '../core/constants.js';

const MIN_AREA = 60;  // m²: smaller ones are buoys and fender stages nobody stands on
const REACH = 25;     // the longest gangway or link span (m)
const RAMP = 4.5;     // the least horizontal run of a gangway down from the quay (~1:5 over the 0.9 m drop)

const area = r => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
function inside(x, z, r) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > z) !== (r[j][1] > z) && x < (r[j][0] - r[i][0]) * (z - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
  return c;
}

/**
 * @param {number[][]} flat OSM rings, [x, z, x, z, ...] each
 * @param {(x: number, z: number) => boolean} isWater
 * @returns {{ ring: number[][], gangway: { from: number[], to: number[], edge: number[] } | null }[]} the pontoons kept;
 * a gangway runs from `from` ([x, y, z]: on the quay, or on the deck of the pontoon it links to) to `to` (on this
 * deck), crossing this pontoon's edge at `edge` ([x, z])
 */
export function bayPontoons(flat, isWater) {
  const kept = [];
  for (const p of flat) {
    const ring = []; for (let i = 0; i < p.length; i += 2) ring.push([p[i], p[i + 1]]);
    const a = area(ring);
    if (Math.abs(a) >= MIN_AREA) kept.push({ ring, ccw: a > 0, gangway: null });
  }
  for (const P of kept) {
    // the shortest way across the water, straight out from its edge (every metre round it), to the quay, else (out in
    // the bay) to another pontoon's deck that doesn't already link to this one
    const quay = [], deck = [], r = P.ring, n = r.length, s = P.ccw ? 1 : -1;
    for (let i = 0; i < n; i++) {
      const [ax, az] = r[i], [bx, bz] = r[(i + 1) % n], L = Math.hypot(bx - ax, bz - az); if (L < 1) continue;
      const nx = s * (bz - az) / L, nz = -s * (bx - ax) / L; // (outward)
      for (let k = 0.5; k < L - 0.4; k += 1) {
        const ex = ax + (bx - ax) * k / L, ez = az + (bz - az) * k / L;
        for (let t = 0.25; t <= REACH; t += 0.25) {
          const x = ex + nx * t, z = ez + nz * t;
          if (!isWater(x, z)) { quay.push({ t, ex, ez, nx, nz }); break; }
          const o = kept.find(o => o !== P && inside(x, z, o.ring));
          if (o) { if (o.gangway?.link !== P) deck.push({ t, ex, ez, nx, nz, link: o }); break; }
        }
      }
    }
    const best = [quay, deck].map(c => c.sort((a, b) => a.t - b.t)[0]).find(Boolean);
    if (!best) continue;
    // down from the quay's edge over at least RAMP to the deck (kept on it); a link span level, 0.8 m onto each deck
    const { t, ex, ez, nx, nz, link } = best, over = link ? 0.8 : 0.4;
    let run = link ? 0.8 : Math.max(RAMP - t, 1.2);
    while (run > 0.5 && !inside(ex - nx * run, ez - nz * run, r)) run -= 0.25;
    P.gangway = {
      from: [ex + nx * (t + over), link ? PONTOON_DECK : 0, ez + nz * (t + over)],
      to: [ex - nx * run, PONTOON_DECK, ez - nz * run],
      edge: [ex, ez], link,
    };
  }
  return kept.map(({ ring, gangway }) => ({ ring, gangway: gangway && { from: gangway.from, to: gangway.to, edge: gangway.edge } }));
}
