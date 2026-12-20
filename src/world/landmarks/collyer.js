// Collyer Quay's low waterfront under the Raffles Place towers: Clifford Pier (1933: a long hall under a vaulted roof
// on concrete arch ribs, open between its columns, now a restaurant lit warm at night), The Fullerton Bay Hotel (a
// five-storey box of fritted glass on the water, a lantern of a bar on its roof) and the Customs House's harbour
// control tower (a slim shaft carrying a round glazed lookout). OSM has them as plain blocks the city drew as slabs.
// And the bay's floating pontoons, at the waterline.
import {
  THREE, Bucket, materials, facadeMaterial, nightGlowMaterial, uplitMaterial, extrudeFootprint, ringOf, offsetRing,
  capGeometry, exclusionsForBuildings, footprintClearing, pca, paramSurface, tubeAlong, pointInRing,
} from './common.js';
import { WATER_LEVEL, PONTOON_DECK } from '../../core/constants.js';
import { bayPontoons } from '../pontoons.js';

const CLIFFORD_PIER = 5839, PIER_DECK = 7245, BAY_HOTEL = 5798, CUSTOMS_SHAFT = 5799, CUSTOMS_CABIN = 7244;
const DECK_Y = 0.45;

const trimesh = g => ({ type: 'trimesh', vertices: new Float32Array(g.attributes.position.array), indices: new Uint32Array([...Array(g.attributes.position.count).keys()]) });

export function buildCollyer(city, quality, renderer, env = {}) {
  const byId = new Map(city.buildings.map(b => [b.id, b]));
  const M = materials(), B = new Bucket(), colliders = [], ex = [], clear = [];
  const stucco = new THREE.MeshStandardMaterial({ color: 0xf0ebe0, roughness: 0.7 });
  const vaultRoof = new THREE.MeshStandardMaterial({ color: 0xd2cbbd, roughness: 0.75 });
  // the vault's soffit and the hall's ceiling washed warm from the restaurant below at night
  const soffit = uplitMaterial(0xffd9a8, 0.55, { y0: 6, y1: 12, floor: 0.45, base: 0xf3eee4, rough: 0.7 });
  const granite = new THREE.MeshStandardMaterial({ color: 0xb9b2a6, roughness: 0.85 });

  // ---- Clifford Pier: the landing deck round it, then the hall
  const deck = byId.get(PIER_DECK), pier = byId.get(CLIFFORD_PIER);
  if (deck) {
    const r = ringOf(deck);
    B.add(granite, extrudeFootprint(r, 0, DECK_Y));
    colliders.push(trimesh(extrudeFootprint(r, 0, DECK_Y)));
    ex.push(deck);
  }
  if (pier) {
    const r = ringOf(pier), P = pca(r), [ux, uz] = P.dir, vx = -uz, vz = ux, L = P.len / 2, W = P.wid / 2;
    const at = (u, v, y) => new THREE.Vector3(P.c[0] + ux * u + vx * v, y, P.c[1] + uz * u + vz * v);
    const EAVE = 6.4, RISE = 5.2, OV = 0.5, BAY = 5.5;
    // the vault: an elliptical barrel over the hall (as parametrised, wound to face out), its soffit a skin under it
    const vault = off => paramSurface((a, b, out) => {
      const u = (a * 2 - 1) * (L + OV), s = b * 2 - 1, c = Math.sqrt(Math.max(0, 1 - s * s));
      out.copy(at(u, s * (W + OV - off * 0.3), DECK_Y + EAVE + RISE * c - off));
    }, 24, 16);
    B.add(vaultRoof, vault(0));
    B.add(soffit, flipGeo(vault(0.28).toNonIndexed()));
    // ribs: concrete arches over the vault at every bay, carried down the columns
    const nb = Math.max(2, Math.round(2 * L / BAY));
    for (let k = 0; k <= nb; k++) {
      const u = -L + 2 * L * k / nb, pts = [];
      for (let j = 0; j <= 12; j++) { const s = j / 6 - 1, c = Math.sqrt(Math.max(0, 1 - s * s)); pts.push(at(u, s * (W + OV + 0.1), DECK_Y + EAVE + RISE * c + 0.12)); }
      B.add(stucco, tubeAlong(pts, 0.22, 5));
      for (const sg of [-1, 1]) {
        const c = at(u, sg * (W - 0.3), 0);
        B.add(stucco, new THREE.BoxGeometry(0.7, EAVE, 0.7).rotateY(Math.atan2(-uz, ux)).translate(c.x, DECK_Y + EAVE / 2, c.z));
        colliders.push({ type: 'box', center: [c.x, DECK_Y + EAVE / 2, c.z], half: [0.35, EAVE / 2, 0.35], yaw: Math.atan2(-uz, ux) });
      }
    }
    // the eave beams along both sides, and the gable ends: a glazed lunette over a white frame
    for (const sg of [-1, 1]) {
      const a = at(-L - OV, sg * (W + OV * 0.6), 0), b = at(L + OV, sg * (W + OV * 0.6), 0);
      B.add(stucco, extrudeFootprint([[a.x - vx * 0.3, a.z - vz * 0.3], [b.x - vx * 0.3, b.z - vz * 0.3], [b.x + vx * 0.3, b.z + vz * 0.3], [a.x + vx * 0.3, a.z + vz * 0.3]], DECK_Y + EAVE - 1.1, DECK_Y + EAVE + 0.05, { bottom: true }));
      const pos = [], u = sg * (L + 0.05);
      for (let j = 0; j < 12; j++) {
        const s0 = j / 6 - 1, s1 = (j + 1) / 6 - 1, y0 = DECK_Y + EAVE, c0 = Math.sqrt(Math.max(0, 1 - s0 * s0)), c1 = Math.sqrt(Math.max(0, 1 - s1 * s1));
        const A = at(u, s0 * W, y0), Bp = at(u, s1 * W, y0), C = at(u, s1 * W, y0 + RISE * c1 - 0.4), D = at(u, s0 * W, y0 + RISE * c0 - 0.4);
        pos.push(...A.toArray(), ...Bp.toArray(), ...C.toArray(), ...A.toArray(), ...C.toArray(), ...D.toArray());
      }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
      B.add(pierGlass(), g); B.add(pierGlass(), flipGeo(g));
    }
    // floor (the dining hall's tiles)
    B.add(granite, capGeometry(offsetRing(r, -0.1), DECK_Y + 0.02));
    ex.push(pier); clear.push(footprintClearing(r, 4));
  }

  // ---- The Fullerton Bay Hotel: fritted glass on a white frame, warm rooms at night, the rooftop lantern
  const hotel = byId.get(BAY_HOTEL);
  if (hotel) {
    const r = ringOf(hotel), H = 21.5;
    const fritted = facadeMaterial({ wall: 0xeef0ef, glass: 0x9bb6bb, cell: [1.7, 4.1], frame: [0.07, 0.1, 0.05], lit: 0.7, vary: 0.6, curtains: 0.4, seed: 91, warm: 0xffd6a0, cool: 0xfff0d8, litIntensity: 1.0, glassRough: 0.18, glassMetal: 0.35, wallGlow: 0.05, homes: true });
    B.add(fritted, extrudeFootprint(r, 0, H, { top: false }));
    B.add(stucco, extrudeFootprint(offsetRing(r, 0.6), H, H + 1.1, { top: false, bottom: true }));
    B.add(M.deck, capGeometry(offsetRing(r, 0.6), H + 1.1));
    const P = pca(r), lan = offsetRing(r, -Math.min(P.wid, P.len) * 0.4);
    B.add(nightGlowMaterial(0xffd7a0, 1.2, { base: 0xe9e4d8, rough: 0.4, day: 0.08 }), extrudeFootprint(lan, H + 1.1, H + 4.6));
    colliders.push(trimesh(extrudeFootprint(r, 0, H)));
    ex.push(hotel); clear.push(footprintClearing(r, 3));
  }

  // ---- Customs House's harbour control tower: a slim shaft and a round lookout cabin glazed all round
  const shaft = byId.get(CUSTOMS_SHAFT), cabin = byId.get(CUSTOMS_CABIN);
  if (shaft && cabin) {
    const [cx, cz] = pca(ringOf(cabin)).c, rc = pca(ringOf(cabin)).len / 2;
    B.add(stucco, new THREE.CylinderGeometry(1.7, 1.9, 16, 16).translate(cx, 8, cz));
    B.add(stucco, new THREE.CylinderGeometry(rc + 0.4, rc * 0.7, 1.2, 24).translate(cx, 16.2, cz));
    B.add(nightGlowMaterial(0xdff0ff, 0.7, { base: 0x40545e, rough: 0.1, metal: 0.6 }), new THREE.CylinderGeometry(rc + 0.1, rc + 0.1, 2.6, 24, 1, true).translate(cx, 18.1, cz));
    B.add(stucco, new THREE.CylinderGeometry(rc + 0.6, rc + 0.3, 0.6, 24).translate(cx, 19.7, cz));
    B.add(M.steel, new THREE.CylinderGeometry(0.06, 0.08, 4, 5).translate(cx, 22, cz));
    colliders.push({ type: 'cylinder', center: [cx, 10, cz], radius: rc, halfHeight: 10 });
    ex.push(shaft, cabin);
  }

  // the bay's floating pontoons (river-taxi jetties, the light show's platforms; world/pontoons.js): pale concrete floats
  // riding half a metre out of the water, a deck of weathered timber on top and a black rubber fender along the edge
  // just under it, each reached down a gangway from the quay or over a link span from its neighbour (StreetDetail rails
  // them round). Bare, a deck out on the bay read as a raft adrift: they are fitted out as the jetties they are, a
  // safety-yellow edge round the deck, lamp posts, a lifebuoy and, on a deck with room, a waiting shelter
  // (pontoonFittings). All in the landmarks' palette draw.
  const float = new THREE.MeshStandardMaterial({ color: 0xcfcac0, roughness: 0.8 }), timber = new THREE.MeshStandardMaterial({ color: 0x9a8268, roughness: 0.75 });
  const fender = new THREE.MeshStandardMaterial({ color: 0x232427, roughness: 0.9 }), rail = new THREE.MeshStandardMaterial({ color: 0x7d8587, roughness: 0.5, metalness: 0.6 });
  const trim = new THREE.MeshStandardMaterial({ color: 0xd8ac2e, roughness: 0.7 });
  const fit = {
    post: rail, seat: timber, lantern: nightGlowMaterial(0xffd7a0, 3, { base: 0xe9e4d6, rough: 0.4 }),
    buoy: new THREE.MeshStandardMaterial({ color: 0xe2461c, roughness: 0.6 }), roof: new THREE.MeshStandardMaterial({ color: 0x5d7a74, roughness: 0.55, metalness: 0.3 }),
  };
  const pontoons = bayPontoons(city.pontoons || [], env.isWater || (() => true));
  const landings = pontoons.flatMap(({ gangway: g }) => g ? [[g.from[0], g.from[2]], g.edge] : []);
  for (const { ring: r, gangway: g } of pontoons) {
    B.add(float, extrudeFootprint(r, WATER_LEVEL - 0.4, PONTOON_DECK));
    B.add(timber, capGeometry(offsetRing(r, -0.25), PONTOON_DECK + 0.01)); // (inside the float's concrete rim)
    B.add(trim, capGeometry(offsetRing(r, -0.03), PONTOON_DECK + 0.012, false, [offsetRing(r, -0.2)]));
    B.add(fender, extrudeFootprint(offsetRing(r, 0.09), PONTOON_DECK - 0.32, PONTOON_DECK - 0.08, { top: false, bottom: true }));
    if (g) for (const [geo, mat] of gangwayParts(g)) B.add(mat === 'deck' ? timber : rail, geo);
    for (const [geo, kind] of pontoonFittings(r, landings)) B.add(fit[kind], geo);
  }

  const meshes = B.build({ name: 'collyer' });
  const group = new THREE.Group(); group.name = 'CollyerQuay';
  for (const m of meshes) group.add(m);
  return {
    group, colliders, reflective: meshes, exclusions: exclusionsForBuildings(ex), clearings: clear,
    pois: [
      { id: 'cliffordpier', name: 'Clifford Pier', x: 503, y: 0, z: 340 },
      { id: 'fullertonbay', name: 'The Fullerton Bay Hotel', x: 507, y: 0, z: 421 },
      { id: 'customshouse', name: 'Customs House', x: 510, y: 0, z: 500 },
    ],
  };
}

/** a gangway from `from` to `to` ([x, y, z], their walking surface): a 1.4 m deck of planks on two steel stringers,
 * a handrail and a mid rail each side on posts every ~1.5 m ([geometry, 'deck' | 'rail'] pairs) */
function gangwayParts({ from, to }) {
  const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to), L = a.distanceTo(b), out = [];
  // local frame: x across, y up off the slope, z back from b to a (the walkway runs from z = 0 at a to z = -L at b)
  const m = new THREE.Matrix4().lookAt(a, b, new THREE.Vector3(0, 1, 0)).setPosition(a.x, a.y + 0.02, a.z);
  const box = (w, h, d, x, y, z, kind) => out.push([new THREE.BoxGeometry(w, h, d).translate(x, y, z).applyMatrix4(m), kind]);
  box(1.4, 0.08, L, 0, -0.04, -L / 2, 'deck');
  const posts = Math.max(1, Math.round(L / 1.5));
  for (const s of [-1, 1]) {
    box(0.1, 0.32, L, s * 0.72, -0.16, -L / 2, 'rail');
    box(0.05, 0.05, L, s * 0.7, 1.02, -L / 2, 'rail');
    box(0.03, 0.03, L, s * 0.7, 0.5, -L / 2, 'rail');
    for (let k = 0; k <= posts; k++) box(0.05, 1.04, 0.05, s * 0.7, 0.52, -L * k / posts, 'rail');
  }
  return out;
}

/** a pontoon's fittings, inside its railing ([geometry, kind of fit] pairs): a lamp post at each corner of the deck
 * and every ~16 m between, a lifebuoy on a post facing the water 3 m along from the boarding gap in the middle of the
 * longest side (StreetDetail's railing leaves it open there), all clear of where a gangway lands, and on a deck with
 * room for it a waiting shelter (a sea-green roof on four posts over a bench), as the river-taxi stops have */
function pontoonFittings(ring, landings) {
  const r = offsetRing(ring, -0.55), n = r.length, out = [], y = PONTOON_DECK;
  const clear = (x, z, d) => landings.every(([lx, lz]) => Math.hypot(x - lx, z - lz) > d);
  const len = i => Math.hypot(r[(i + 1) % n][0] - r[i][0], r[(i + 1) % n][1] - r[i][1]);
  let longest = 0; for (let i = 1; i < n; i++) if (len(i) > len(longest)) longest = i;
  for (let i = 0; i < n; i++) {
    const [ax, az] = r[i], [bx, bz] = r[(i + 1) % n], L = len(i), k = Math.max(1, Math.round(L / 16));
    for (let j = 0; j < k; j++) {
      const x = ax + (bx - ax) * j / k, z = az + (bz - az) * j / k;
      if ((i === longest && Math.abs(j / k - 0.5) * L < 2.5) || !clear(x, z, 2)) continue;
      out.push([new THREE.CylinderGeometry(0.08, 0.1, 3.2, 6).translate(x, y + 1.6, z), 'post']);
      out.push([new THREE.BoxGeometry(0.26, 0.38, 0.26).translate(x, y + 3.39, z), 'lantern']);
      out.push([new THREE.ConeGeometry(0.25, 0.16, 4).rotateY(Math.PI / 4).translate(x, y + 3.66, z), 'post']);
    }
  }
  const [ax, az] = r[longest], [bx, bz] = r[(longest + 1) % n], L = len(longest), ux = (bx - ax) / L, uz = (bz - az) / L;
  const t = L / 2 + Math.min(3, L / 2 - 0.5), x = ax + ux * t, z = az + uz * t, nx = uz, nz = -ux; // (n: out over the water)
  if (clear(x, z, 1.5)) {
    out.push([new THREE.CylinderGeometry(0.04, 0.04, 1.4, 6).translate(x, y + 0.7, z), 'post']);
    out.push([new THREE.TorusGeometry(0.3, 0.075, 6, 14).rotateY(Math.atan2(nx, nz)).translate(x + nx * 0.1, y + 1.0, z + nz * 0.1), 'buoy']);
  }
  const P = pca(ring), hl = Math.min(P.len / 2 - 2, 4), hw = Math.min(P.wid / 2 - 2, 2), [dx, dz] = P.dir, [cx, cz] = P.c;
  const at = (u, v) => [cx + dx * u - dz * v, cz + dz * u + dx * v];
  const corners = [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]].map(([u, v]) => at(u, v));
  if (hl >= 2.5 && hw >= 1.5 && corners.every(([px, pz]) => pointInRing(px, pz, r) && clear(px, pz, 2.5))) {
    const frame = new THREE.Matrix4().makeRotationY(Math.atan2(-dz, dx)).setPosition(cx, y, cz);
    const part = (geo, kind) => out.push([geo.applyMatrix4(frame), kind]);
    for (const [u, v] of [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]]) part(new THREE.CylinderGeometry(0.12, 0.12, 2.7, 6).translate(u, 1.35, v), 'post');
    part(new THREE.BoxGeometry(2 * hl + 0.8, 0.16, 2 * hw + 0.8).translate(0, 2.78, 0), 'roof');
    part(new THREE.BoxGeometry(2 * hl - 1.2, 0.08, 0.42).translate(0, 0.45, 0), 'seat');
    part(new THREE.BoxGeometry(2 * hl - 1.4, 0.4, 0.3).translate(0, 0.2, 0), 'post');
  }
  return out;
}

let _glass = null;
/** the pier's gable lunettes: the warm hall seen through them at night */
function pierGlass() { return _glass || (_glass = nightGlowMaterial(0xffc98a, 0.6, { base: 0x55606a, rough: 0.15, metal: 0.5 })); }

/** the same triangles wound the other way */
function flipGeo(g) {
  const n = g.clone(), p = n.attributes.position.array;
  for (let i = 0; i < p.length; i += 9) for (let k = 0; k < 3; k++) { const t = p[i + 3 + k]; p[i + 3 + k] = p[i + 6 + k]; p[i + 6 + k] = t; }
  n.computeVertexNormals();
  return n;
}
