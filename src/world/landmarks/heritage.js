// Heritage & Chinatown landmarks: Lau Pa Sat (octagonal Victorian market + clock tower), Raffles Hotel (white colonial,
// red roofs), Cavenagh & Anderson bridges, Buddha Tooth Relic Temple, Sri Mariamman Temple gopuram, Masjid Jamae
// (Chulia), Thian Hock Keng and the Old Customs House.
import {
  THREE, Bucket, materials, facadeMaterial, nightGlowMaterial, extrudeFootprint, ringOf, areaCentroid, signedArea, centroidOf,
  exclusionsForBuildings, rng, strut, tubeAlong, canvasTexture, pointInRing, capGeometry, offsetRing, pca, paramSurface,
  rectPoly, footprintClearing,
} from './common.js';

const LAUPASAT = [[128, 700.1], [135.6, 727.4], [163.1, 742.6], [187.7, 733], [200.7, 711.6], [198.7, 697.4], [196.9, 685], [184.3, 677.5], [171.9, 670], [154.6, 673.7], [142, 676.4], [134.6, 689]];
const BUDDHA = [[-498.5, 609.3], [-557.1, 577.4], [-564.2, 590.3], [-572.3, 605], [-514.1, 636.6], [-512.8, 634.3], [-502.3, 639.9], [-495.7, 627.3], [-489.3, 616.2], [-499.3, 610.7]];
const CAVENAGH = { a: [357.4, 20.4], b: [388.1, 74.3], h: 2.2 };
const ANDERSON = { a: [420.2, -55.2], b: [474.9, -11.5], offsets: [-6.6, 4.6, 15.8], h: 2.2 };
// OSM ids: Masjid Jamae (Chulia) and its one mapped minaret, Thian Hock Keng and a hall mapped as a part, the Old
// Customs House
const JAMAE = 8595, JAMAE_MINARET = 6885, THK = 8591, THK_HALL = 6953, OLD_CUSTOMS = 8594;

function edgesOf(ring) {
  const r = signedArea(ring) < 0 ? ring.slice().reverse() : ring;
  const out = [];
  for (let i = 0; i < r.length; i++) {
    const p = r[i], q = r[(i + 1) % r.length]; const dx = q[0] - p[0], dz = q[1] - p[1]; const l = Math.hypot(dx, dz);
    out.push({ p, q, l, d: [dx / l, dz / l], n: [dz / l, -dx / l] });
  }
  return out;
}
function insetRing(ring, k) { const c = areaCentroid(ring); return ring.map(([x, z]) => [c[0] + (x - c[0]) * k, c[1] + (z - c[1]) * k]); }
/** Hipped roof approximation: shrink the ring towards its centroid while rising. */
function hipRoof(ring, y0, rise, shrink = 0.35, overhang = 1.04) {
  const c = areaCentroid(ring);
  const base = ring.map(([x, z]) => [c[0] + (x - c[0]) * overhang, c[1] + (z - c[1]) * overhang]);
  const top = ring.map(([x, z]) => [c[0] + (x - c[0]) * shrink, c[1] + (z - c[1]) * shrink]);
  const pos = [];
  for (let i = 0; i < base.length; i++) {
    const j = (i + 1) % base.length;
    const a = [base[i][0], y0, base[i][1]], b = [base[j][0], y0, base[j][1]], cc = [top[j][0], y0 + rise, top[j][1]], d = [top[i][0], y0 + rise, top[i][1]];
    pos.push(...a, ...b, ...cc, ...a, ...cc, ...d);
  }
  const tris = THREE.ShapeUtils.triangulateShape(top.map(p => new THREE.Vector2(p[0], p[1])), []);
  for (const t of tris) for (const k of t) pos.push(top[k][0], y0 + rise, top[k][1]);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
  // make normals point up
  const nn = g.attributes.normal.array, pp = g.attributes.position.array;
  for (let t = 0; t < pp.length / 9; t++) {
    if (nn[t * 9 + 1] < 0) { for (let q = 0; q < 3; q++) { const A = t * 9 + 3 + q, Bq = t * 9 + 6 + q; [pp[A], pp[Bq]] = [pp[Bq], pp[A]]; } }
  }
  g.computeVertexNormals();
  return g;
}

function lauPaSat(B) {
  const M = materials();
  const c = areaCentroid(LAUPASAT);
  const ring = [];
  const R0 = 35;
  for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2 + Math.PI / 8 + 0.12; ring.push([c[0] + Math.cos(a) * R0, c[1] + Math.sin(a) * R0]); }
  const wallMat = facadeMaterial({ wall: 0xf1e9d2, glass: 0x2f3a33, cell: [3.4, 6.2], frame: [0.18, 0.08, 0.12], lit: 0.9, seed: 41, warm: 0xffd08a, litIntensity: 1.6, wallRough: 0.7, glassMetal: 0.2, glassRough: 0.6 });
  B.add(wallMat, extrudeFootprint(ring, 0, 6.2));
  B.add(M.roofGrey, hipRoof(ring, 6.2, 4.8, 0.52, 1.06));
  const inner = insetRing(ring, 0.5);
  B.add(wallMat, extrudeFootprint(inner, 10.8, 13.6, { top: false }));
  B.add(M.roofGrey, hipRoof(inner, 13.6, 3.2, 0.32, 1.08));
  // clock tower
  const sh = new THREE.CylinderGeometry(3.4, 3.6, 14, 8); sh.translate(c[0], 21, c[1]); B.add(M.white, sh);
  const belt = new THREE.CylinderGeometry(4.1, 4.1, 0.8, 8); belt.translate(c[0], 25, c[1]); B.add(M.stone, belt);
  const spire = new THREE.ConeGeometry(3.9, 9, 8); spire.translate(c[0], 32.5, c[1]); B.add(M.roofGrey, spire);
  const fin = new THREE.CylinderGeometry(0.08, 0.08, 3, 4); fin.translate(c[0], 38.5, c[1]); B.add(M.darkSteel, fin);
  const face = nightGlowMaterial(0xfff4d8, 2.0, { base: 0xf5f3ea, rough: 0.5, day: 0 });
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2 + 0.12 + Math.PI / 8;
    const d = new THREE.CircleGeometry(1.5, 20); d.rotateY(-a + Math.PI / 2); d.translate(c[0] + Math.cos(a) * 3.65, 23, c[1] + Math.sin(a) * 3.65);
    B.add(face, d);
  }
  // cast-iron arcade posts around the perimeter
  for (const e of edgesOf(ring)) {
    for (let i = 1; i < 6; i++) {
      const t = i / 6; const g = new THREE.CylinderGeometry(0.22, 0.22, 6.2, 6); g.translate(e.p[0] + e.d[0] * e.l * t + e.n[0] * 0.5, 3.1, e.p[1] + e.d[1] * e.l * t + e.n[1] * 0.5);
      B.add(M.darkSteel, g);
    }
  }
  return c;
}

function raffles(B, city, { wall, roof }) {
  const zone = [[545, -810], [690, -810], [690, -930], [545, -930]];
  const list = city.buildings.filter(b => { const c = centroidOf(ringOf(b)); return pointInRing(c[0], c[1], zone) && b.h <= 22; });
  for (const b of list) {
    const r = ringOf(b);
    const h = Math.max(9, Math.min(b.h, 14));
    B.add(wall, extrudeFootprint(r, 0, h));
    const area = Math.abs(signedArea(r));
    B.add(roof, hipRoof(r, h, Math.min(5, Math.sqrt(area) * 0.18), 0.55, 1.05));
  }
  return list;
}

function bridges(B, M) {
  const white = new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.45, metalness: 0.4 });
  // Cavenagh (1869): white suspension chains between cast-iron pylons
  {
    const { a, b, h } = CAVENAGH; const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz); const d = [dx / L, dz / L], n = [-d[1], d[0]];
    const deck = t => h * Math.sin(Math.PI * t);
    for (const s of [-1, 1]) {
      const off = s * 3.4;
      const pts = [];
      for (let i = 0; i <= 24; i++) { const t = i / 24; const y = deck(t) + 1.2 + 5.2 * Math.pow(2 * t - 1, 2); pts.push(new THREE.Vector3(a[0] + d[0] * L * t + n[0] * off, y, a[1] + d[1] * L * t + n[1] * off)); }
      B.add(white, tubeAlong(pts, 0.22, 6));
      for (let i = 2; i < 23; i += 2) { const t = i / 24; const p = pts[i]; B.add(white, strut(new THREE.Vector3(p.x, deck(t) + 0.2, p.z), p, 0.05, 4)); }
      for (const t of [0, 1]) {
        const x = a[0] + d[0] * L * t + n[0] * off, z = a[1] + d[1] * L * t + n[1] * off;
        const py = new THREE.BoxGeometry(0.9, 7.2, 0.9); py.translate(x, 3.6, z); B.add(white, py);
        const lamp = new THREE.SphereGeometry(0.4, 10, 8); lamp.translate(x, 7.6, z); B.add(M.warmLight, lamp);
      }
    }
  }
  // Anderson (1910): three steel bowstring arches
  {
    const { a, b, offsets, h } = ANDERSON; const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz); const d = [dx / L, dz / L], n = [-d[1], d[0]];
    const deck = t => h * Math.sin(Math.PI * t);
    const steel = new THREE.MeshStandardMaterial({ color: 0xc9ccc8, roughness: 0.5, metalness: 0.6 });
    for (const off of offsets) {
      const P = (t, y) => new THREE.Vector3(a[0] + d[0] * L * t + n[0] * off, y, a[1] + d[1] * L * t + n[1] * off);
      const top = [], bot = [];
      for (let i = 0; i <= 20; i++) { const t = i / 20; top.push(P(t, deck(t) + 0.6 + 9.5 * (1 - Math.pow(2 * t - 1, 2)))); bot.push(P(t, deck(t) + 0.4)); }
      B.add(steel, tubeAlong(top, 0.35, 6)); B.add(steel, tubeAlong(bot, 0.3, 6));
      for (let i = 1; i < 20; i++) { B.add(steel, strut(bot[i], top[i], 0.12, 4)); if (i < 19) B.add(steel, strut(bot[i], top[i + 1], 0.09, 4)); }
    }
  }
}

function buddhaTooth(B) {
  const red = new THREE.MeshStandardMaterial({ color: 0x9e2a22, roughness: 0.6 });
  const tile = new THREE.MeshStandardMaterial({ color: 0x3b3430, roughness: 0.55, metalness: 0.2 });
  const gold = materials().gold;
  const wallMat = facadeMaterial({ wall: 0xa8332a, glass: 0x2c1f1a, cell: [3.2, 3.6], frame: [0.25, 0.2, 0.15], lit: 0.8, seed: 61, warm: 0xffb060, litIntensity: 2.2, wallRough: 0.6, glassMetal: 0.1, glassRough: 0.6 });
  const levels = [[0, 7.5, 1.0], [7.5, 6.0, 0.94], [13.5, 5.5, 0.86], [19, 5.0, 0.76]];
  levels.forEach(([y0, hgt, k], i) => {
    const r = insetRing(BUDDHA, k);
    B.add(wallMat, extrudeFootprint(r, y0, y0 + hgt - 1.4));
    // flared eave: wide shallow roof with upturned rim
    B.add(tile, hipRoof(r, y0 + hgt - 1.4, i === levels.length - 1 ? 5.5 : 1.6, i === levels.length - 1 ? 0.25 : 0.86, 1.16));
    const rim = extrudeFootprint(insetRing(BUDDHA, k * 1.17), y0 + hgt - 1.55, y0 + hgt - 1.25, { top: false });
    B.add(gold, rim);
  });
  const c = areaCentroid(BUDDHA);
  const finial = new THREE.ConeGeometry(0.6, 3.2, 8); finial.translate(c[0], 31.2, c[1]); B.add(gold, finial);
  void red;
}

function gopuram(B, base) {
  // Sri Mariamman Temple: six-tier tapering tower with colourful sculpture bands and a barrel-vault crown
  const tex = canvasTexture(256, 128, (ctx, w, h) => {
    const R = rng(8);
    const cols = ['#e04b3c', '#f2b632', '#3aa1d8', '#59b55a', '#e7e1d0', '#c23ba0', '#f07f2e', '#2f6fb0'];
    ctx.fillStyle = '#e8dcc4'; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 70; i++) {
      const x = (i % 14) * (w / 14) + 2, y = (i / 14 | 0) * (h / 5) + 4;
      ctx.fillStyle = cols[(R() * cols.length) | 0];
      ctx.beginPath(); ctx.ellipse(x + 7, y + 6, 4, 4, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillRect(x + 3, y + 10, 8, 12);
    }
    ctx.fillStyle = 'rgba(120,60,30,0.6)'; for (let j = 0; j < 5; j++) ctx.fillRect(0, j * h / 5, w, 2);
  });
  tex.repeat.set(2, 1);
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7 });
  const c = base.c, ang = base.ang, w0 = 11, d0 = 5.5;
  let y = 0;
  for (let i = 0; i < 6; i++) {
    const k = 1 - i * 0.12, hgt = i === 0 ? 4.5 : 2.2;
    const g = new THREE.BoxGeometry(w0 * k, hgt, d0 * Math.max(0.55, k)); g.translate(0, y + hgt / 2, 0);
    // map uv over the faces
    const uv = g.attributes.uv.array; for (let q = 0; q < uv.length; q += 2) { uv[q] *= 1; uv[q + 1] = uv[q + 1] * 0.2 + (i % 5) * 0.2; }
    g.rotateY(ang); g.translate(c[0], 0, c[1]);
    B.add(mat, g);
    y += hgt;
  }
  const crown = new THREE.CylinderGeometry(1.8, 1.8, w0 * 0.42, 16, 1, false, 0, Math.PI); crown.rotateZ(Math.PI / 2); crown.rotateY(ang); crown.translate(c[0], y, c[1]);
  B.add(mat, crown);
  for (let i = -2; i <= 2; i++) { const k = new THREE.ConeGeometry(0.28, 1.2, 8); k.translate(i * 0.9, y + 2.2, 0); k.rotateY(ang); k.translate(c[0], 0, c[1]); B.add(materials().gold, k); }
}

/** the point of a named road nearest (x, z), with the road's direction there: [x, z, ux, uz] (null if none) */
function roadNear(city, name, x, z) {
  let best = null, bd = Infinity;
  for (const r of city.roads) {
    if (r.n !== name) continue;
    for (let i = 0; i + 3 < r.p.length; i += 2) {
      const ax = r.p[i], az = r.p[i + 1], vx = r.p[i + 2] - ax, vz = r.p[i + 3] - az, L = Math.hypot(vx, vz) || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / (L * L))), px = ax + vx * t, pz = az + vz * t, d = Math.hypot(x - px, z - pz);
      if (d < bd) { bd = d; best = [px, pz, vx / L, vz / L]; }
    }
  }
  return best;
}
/** the triangles of g, wound the other way (an underside) */
function flipped(g) {
  const n = (g.index ? g.toNonIndexed() : g.clone()), p = n.attributes.position.array;
  for (let i = 0; i < p.length; i += 9) for (let k = 0; k < 3; k++) { const t = p[i + 3 + k]; p[i + 3 + k] = p[i + 6 + k]; p[i + 6 + k] = t; }
  n.deleteAttribute('normal'); n.computeVertexNormals();
  return n;
}
/** an arched opening (a door or window) laid on a wall: w wide, from y0 up to y1 where its round head begins, centred
 * at (x, z) and facing n, `off` proud of the wall */
function arch(x, z, n, w, y0, y1, off = 0.03) {
  const ux = -n[1], uz = n[0], hw = w / 2, pos = [], cx = x + n[0] * off, cz = z + n[1] * off;
  const P = (u, y) => [cx + ux * u, y, cz + uz * u];
  pos.push(...P(-hw, y0), ...P(hw, y0), ...P(hw, y1), ...P(-hw, y0), ...P(hw, y1), ...P(-hw, y1));
  for (let k = 0; k < 6; k++) { const a0 = Math.PI * k / 6, a1 = Math.PI * (k + 1) / 6; pos.push(...P(0, y1), ...P(hw * Math.cos(a0), y1 + hw * Math.sin(a0)), ...P(hw * Math.cos(a1), y1 + hw * Math.sin(a1))); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  // (wound to face n)
  g.computeVertexNormals(); const nn = g.attributes.normal.array;
  if (nn[0] * n[0] + nn[2] * n[1] < 0) return flipped(g);
  return g;
}
/** the moulded surround of an arched opening (see arch): jambs fw wide either side of it and a ring round its head, as
 * one band d deep standing proud of the wall */
function archSurround(x, z, n, w, y0, y1, fw, d) {
  const hw = w / 2, s = new THREE.Shape();
  s.moveTo(-hw - fw, y0); s.lineTo(-hw - fw, y1); s.absarc(0, y1, hw + fw, Math.PI, 0, true); s.lineTo(hw + fw, y0);
  s.lineTo(hw, y0); s.lineTo(hw, y1); s.absarc(0, y1, hw, 0, Math.PI, false); s.lineTo(-hw, y0); s.closePath();
  return new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false, curveSegments: 4 }).applyMatrix4(onWall(x, 0, z, n));
}
/** Louvred shutters filling an opening w wide from y0 up to y1, in a wall's frame (onWall): slats `pitch` apart,
 * each sloping down and out from `zb` to `zf` over its upper `slat` share with its underside back in under the next
 * (one closed zigzag: no gaps to see through), two leaves meeting at a stile, a rail across their middle. */
function louvres(w, y0, y1, zb = 0.03, zf = 0.1, pitch = 0.15, slat = 0.72) {
  const hw = w / 2, pos = [], quad = (ya, za, yb, zb2) => pos.push(-hw, ya, za, -hw, yb, zb2, hw, yb, zb2, -hw, ya, za, hw, yb, zb2, hw, ya, za);
  const n = Math.round((y1 - y0) / pitch), p = (y1 - y0) / n;
  for (let i = 0; i < n; i++) { const yt = y1 - i * p, yb = yt - p * slat; quad(yt, zb, yb, zf); quad(yb, zf, yt - p, zb); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return [g, new THREE.BoxGeometry(0.07, y1 - y0, 0.05).translate(0, (y0 + y1) / 2, zf + 0.01),
    new THREE.BoxGeometry(w, 0.08, 0.05).translate(0, y0 + (y1 - y0) * 0.45, zf + 0.01)];
}
/** a wall's frame at (x, y, z), `off` out from a wall facing n: x across the wall, y up, z out along n */
const onWall = (x, y, z, n, off = 0) => new THREE.Matrix4().makeBasis(new THREE.Vector3(n[1], 0, -n[0]), new THREE.Vector3(0, 1, 0), new THREE.Vector3(n[0], 0, n[1])).setPosition(x + n[0] * off, y, z + n[1] * off);
/** The largest rectangle, its sides along `dir` and across it, that fits inside `ring` at least `margin` from its walls
 * (on a grid of `cell` m): a roof for a hall that OSM maps together with its wings and gate. */
function inscribedRect(ring, dir, margin, cell = 1) {
  const [ux, uz] = dir, L = ring.map(([x, z]) => [x * ux + z * uz, z * ux - x * uz]);
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const [u, v] of L) { u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
  const nu = Math.ceil((u1 - u0) / cell), nv = Math.ceil((v1 - v0) / cell);
  const clear = (u, v) => {
    if (!pointInRing(u, v, L)) return false;
    for (let i = 0; i < L.length; i++) {
      const a = L[i], b = L[(i + 1) % L.length], dx = b[0] - a[0], dz = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((u - a[0]) * dx + (v - a[1]) * dz) / (dx * dx + dz * dz)));
      if (Math.hypot(u - a[0] - dx * t, v - a[1] - dz * t) < margin + cell * 0.71) return false;
    }
    return true;
  };
  // row by row, the run of clear cells above each column; the largest rectangle under that histogram (a stack of
  // [first column, run])
  const run = new Array(nu).fill(0), stack = [];
  let best = { area: 0, i0: 0, i1: 0, j0: 0, j1: 0 };
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) run[i] = clear(u0 + (i + 0.5) * cell, v0 + (j + 0.5) * cell) ? run[i] + 1 : 0;
    stack.length = 0;
    for (let i = 0; i <= nu; i++) {
      const h = i < nu ? run[i] : 0;
      let start = i;
      while (stack.length && stack[stack.length - 1][1] >= h) {
        const [si, sh] = stack.pop();
        if (sh * (i - si) > best.area) best = { area: sh * (i - si), i0: si, i1: i, j0: j + 1 - sh, j1: j + 1 };
        start = si;
      }
      stack.push([start, h]);
    }
  }
  const us = [u0 + best.i0 * cell, u0 + best.i1 * cell], vs = [v0 + best.j0 * cell, v0 + best.j1 * cell];
  return [[us[0], vs[0]], [us[1], vs[0]], [us[1], vs[1]], [us[0], vs[1]]].map(([u, v]) => [u * ux - v * uz, u * uz + v * ux]);
}

const trimesh = g => { const n = g.index ? g.toNonIndexed() : g; return { type: 'trimesh', vertices: new Float32Array(n.attributes.position.array), indices: new Uint32Array([...Array(n.attributes.position.count).keys()]) }; };

// Masjid Jamae (Chulia), 1826-35: a white prayer hall under a green-tiled roof, tall arched windows in green, and on
// South Bridge Road its gate building flanked by two slender octagonal minarets in white tiers banded in green, little
// green domes on top (South Indian: the Chulia merchants' mosque). OSM maps the hall's outline and one minaret.
function masjidJamae(B, city, P, out) {
  const body = city.buildings.find(b => b.id === JAMAE); if (!body) return;
  const r = ringOf(body), H = 7.2;
  B.add(P.white, extrudeFootprint(r, 0, H + 0.8));
  // the base course and the cornice (its shadow line under it): bands round the walls, open on top (a cap at their
  // height would show as a floor from a camera pressed through a wall)
  B.add(P.plinth, extrudeFootprint(offsetRing(r, 0.12), 0, 0.7, { top: false }));
  B.add(P.white, extrudeFootprint(offsetRing(r, 0.24), H - 0.1, H + 0.3, { top: false }));
  B.add(P.green, extrudeFootprint(offsetRing(r, 0.06), H + 0.45, H + 0.8, { top: false })); // (the coping)
  // the walls in bays of tall arched windows between pilasters: each window's green louvred shutters under a dark
  // fanlight, in a moulded surround standing proud of the wall over a projecting sill; pilasters, capped, between bays
  const shutter = louvres(1.3, 1.1, 4.4);
  for (const e of edgesOf(r)) {
    const n = Math.floor(e.l / 3.6), at = t => [e.p[0] + e.d[0] * t, e.p[1] + e.d[1] * t];
    if (!n) continue;
    for (let k = 0; k <= n; k++) {
      const [x, z] = at(k * e.l / n), yaw = Math.atan2(e.n[0], e.n[1]);
      for (const [w, y0, y1, d] of [[0.55, 0.7, H - 0.1, 0.14], [0.75, H - 0.45, H - 0.1, 0.22]]) {
        B.add(P.white, new THREE.BoxGeometry(w, y1 - y0, d * 2).rotateY(yaw).translate(x, (y0 + y1) / 2, z));
      }
    }
    for (let k = 0; k < n; k++) {
      const [x, z] = at((k + 0.5) * e.l / n), yaw = Math.atan2(e.n[0], e.n[1]);
      const wall = onWall(x, 0, z, e.n);
      for (const g of shutter) B.add(P.green, g, wall);
      B.add(P.fanlight, new THREE.CircleGeometry(0.65, 8, 0, Math.PI).applyMatrix4(onWall(x, 4.4, z, e.n, 0.04)));
      B.add(P.white, new THREE.BoxGeometry(1.3, 0.1, 0.1).rotateY(yaw).translate(x + e.n[0] * 0.05, 4.4, z + e.n[1] * 0.05)); // (the transom)
      B.add(P.white, archSurround(x, z, e.n, 1.3, 1.1, 4.4, 0.22, 0.16));
      B.add(P.white, new THREE.BoxGeometry(1.9, 0.14, 0.44).rotateY(yaw).translate(x + e.n[0] * 0.1, 1.03, z + e.n[1] * 0.1)); // (the sill)
    }
  }
  // the prayer hall's roof: the outline also takes in the gate, the wings and a sliver along the street, so the roof is
  // the biggest rectangle that stays a metre inside the parapet
  B.add(P.greenTile, hipRoof(inscribedRect(r, pca(r).dir, 1), H + 0.8, 3.2, 0.3, 1.0));
  // the gate on South Bridge Road, between its minarets: OSM's one (else the outline's corner nearest the road) and
  // its twin 12.5 m along the road, on whichever side no other building stands
  const part = city.buildings.find(b => b.id === JAMAE_MINARET);
  let ax = 0, az = 0, gd = Infinity, road = null;
  if (part) { [ax, az] = areaCentroid(ringOf(part)); road = roadNear(city, 'South Bridge Road', ax, az); gd = road ? Math.hypot(road[0] - ax, road[1] - az) : Infinity; }
  else for (const [x, z] of r) { const q = roadNear(city, 'South Bridge Road', x, z); if (q && Math.hypot(q[0] - x, q[1] - z) < gd) { gd = Math.hypot(q[0] - x, q[1] - z); ax = x; az = z; road = q; } }
  if (!road) return;
  const nx = (road[0] - ax) / gd, nz = (road[1] - az) / gd, tx = road[2], tz = road[3];
  const built = (x, z) => city.buildings.some(b => b.id !== JAMAE && b.id !== JAMAE_MINARET && !b.pt && Math.abs(b.p[0] - x) < 80 && Math.abs(b.p[1] - z) < 80 && pointInRing(x, z, ringOf(b)));
  const side = built(ax + tx * 12.5, az + tz * 12.5) && !built(ax - tx * 12.5, az - tz * 12.5) ? -1 : 1;
  const cx = ax + tx * side * 6.25 - nx * 1.5, cz = az + tz * side * 6.25 - nz * 1.5, yaw = Math.atan2(tx, tz);
  const box = (w, h, d, y, col, ox = 0, oz = 0) => { const g = new THREE.BoxGeometry(d, h, w); g.rotateY(yaw); g.translate(cx + tx * ox + nx * oz, y, cz + tz * ox + nz * oz); B.add(col, g); return g; };
  out.colliders.push(trimesh(box(12, 9.6, 5, 4.8, P.white)));
  box(12.2, 0.45, 5.2, 7.6, P.green);
  for (let k = -5; k <= 5; k++) for (const s of [-1, 1]) box(0.55, 0.7, 0.5, 9.95, P.white, k * 1.1, s * 2.25); // (merlons)
  B.add(P.green, arch(cx + nx * 2.5, cz + nz * 2.5, [nx, nz], 2.6, 0, 3.6));
  for (const s of [-1, 1]) B.add(P.green, arch(cx + nx * 2.5 + tx * s * 3.4, cz + nz * 2.5 + tz * s * 3.4, [nx, nz], 1.0, 5.0, 6.6));
  for (const s of [-1, 1]) {
    const mx = cx + tx * s * 6.25 + nx * 1.5, mz = cz + tz * s * 6.25 + nz * 1.5;
    const tiers = [[0, 10.5, 2.15, 2.25], [10.9, 15.4, 1.8, 1.9], [15.75, 19.2, 1.45, 1.55]];
    let top = 0;
    for (const [y0, y1, rt, rb] of tiers) {
      B.add(P.white, new THREE.CylinderGeometry(rt, rb, y1 - y0, 8).translate(mx, (y0 + y1) / 2, mz));
      B.add(P.green, new THREE.CylinderGeometry(rt + 0.25, rt + 0.25, 0.4, 8).translate(mx, y1 + 0.2, mz));
      // a ring of slender niches round the upper tiers
      if (y0 > 0) for (let k = 0; k < 8; k++) { const a = (k + 0.5) * Math.PI / 4, ux = Math.cos(a), uz = Math.sin(a), d = rt * Math.cos(Math.PI / 8); B.add(P.green, arch(mx + ux * d, mz + uz * d, [ux, uz], 0.42, y0 + 0.7, y1 - 1.0, 0.02)); }
      top = y1 + 0.4;
    }
    B.add(P.green, new THREE.SphereGeometry(1.5, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 1.35, 1).translate(mx, top, mz));
    B.add(P.gold, new THREE.ConeGeometry(0.12, 1.4, 6).translate(mx, top + 2.7, mz));
    out.colliders.push({ type: 'cylinder', center: [mx, 10, mz], radius: 2.1, halfHeight: 10 });
  }
  out.colliders.push(trimesh(extrudeFootprint(r, 0, H)));
  out.ex.push(body, part); out.clear.push(footprintClearing(r, 1));
  out.pois.push({ id: 'masjidjamae', name: 'Masjid Jamae (Chulia)', x: cx, y: 0, z: cz });
}

// Thian Hock Keng, 1839-42: a Hokkien temple of three halls one behind the other, from Telok Ayer Street back to Amoy
// Street, behind a granite wall; each hall under a sweeping roof of red tiles whose ridge curls up into swallowtails at
// its ends, a gilded pearl on the front hall's ridge, red timber columns along the porch.
function thianHockKeng(B, city, P, out) {
  const body = city.buildings.find(b => b.id === THK); if (!body) return;
  const r = ringOf(body), [cx, cz] = areaCentroid(r);
  const front = roadNear(city, 'Telok Ayer Street', cx, cz); if (!front) return;
  // the depth axis runs away from the street, the halls' ridges along it
  let dx = cx - front[0], dz = cz - front[1]; const dl = Math.hypot(dx, dz); dx /= dl; dz /= dl;
  const tx = -dz, tz = dx;
  let d0 = Infinity, d1 = -Infinity; for (const [x, z] of r) { const d = (x - cx) * dx + (z - cz) * dz; d0 = Math.min(d0, d); d1 = Math.max(d1, d); }
  // the outline's extent across, at depth d (its edges cut by the line)
  const across = d => { let a = Infinity, b = -Infinity; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length], dp = (p[0] - cx) * dx + (p[1] - cz) * dz, dq = (q[0] - cx) * dx + (q[1] - cz) * dz; if ((dp - d) * (dq - d) > 0 || dp === dq) continue; const t = (d - dp) / (dq - dp), x = p[0] + (q[0] - p[0]) * t, z = p[1] + (q[1] - p[1]) * t, u = (x - cx) * tx + (z - cz) * tz; a = Math.min(a, u); b = Math.max(b, u); } return a < b ? [a, b] : null; };
  // the compound wall round open courtyards: its face, its inner face, its tiled coping
  const inner = offsetRing(r, -0.5);
  B.add(P.granite, extrudeFootprint(r, 0, 3.4, { top: false }));
  B.add(P.granite, flipped(extrudeFootprint(inner, 0, 3.4, { top: false })));
  B.add(P.roofTile, capGeometry(offsetRing(r, 0.08), 3.4, false, [inner]));
  const D = d1 - d0;
  // the halls, each at most 26 m across and on the middle of the site there
  const halls = [[d0 + 5.5, 9, 6.0, true], [d0 + D * 0.48, 12, 7.2, false], [d1 - 6.5, 9, 6.0, false]];
  for (const [dc, depth, eave, first] of halls) {
    const span = [across(dc - depth / 2 + 0.5), across(dc), across(dc + depth / 2 - 0.5)].filter(Boolean); if (!span.length) continue;
    const u0 = Math.max(...span.map(s => s[0])) + 0.6, u1 = Math.min(...span.map(s => s[1])) - 0.6; if (u1 - u0 < 6) continue;
    const uc = (u0 + u1) / 2, w = Math.min(26, u1 - u0), hx = cx + dx * dc + tx * uc, hz = cz + dz * dc + tz * uc;
    const hall = rectPoly(hx, hz, depth / 2, w / 2, Math.atan2(-dz, dx));
    B.add(P.granite, extrudeFootprint(hall, 0, eave - 0.3));
    // the doors on the street side: three timber leaves, red, the middle one the widest
    for (const [u, dw] of [[0, 3.2], [-w * 0.3, 2], [w * 0.3, 2]]) {
      const fx = hx - dx * (depth / 2 + 0.03) + tx * u, fz = hz - dz * (depth / 2 + 0.03) + tz * u;
      B.add(P.red, new THREE.PlaneGeometry(dw, eave - 2.2).rotateY(Math.atan2(-dx, -dz)).translate(fx, (eave - 2.2) / 2 + 0.3, fz));
    }
    templeRoof(B, P, hx, hz, tx, tz, dx, dz, w / 2 + 1.4, depth / 2 + 1.7, eave, depth * 0.32, first);
    if (first) for (let k = 0; k <= Math.floor(w / 2.6); k++) { // the porch columns, on the street side
      const u = -w / 2 + 0.4 + k * (w - 0.8) / Math.floor(w / 2.6), px = hx - dx * (depth / 2 + 0.9) + tx * u, pz = hz - dz * (depth / 2 + 0.9) + tz * u;
      B.add(P.red, new THREE.CylinderGeometry(0.2, 0.22, eave - 0.3, 8).translate(px, (eave - 0.3) / 2, pz));
    }
    out.colliders.push(trimesh(extrudeFootprint(hall, 0, eave)));
  }
  out.colliders.push(trimesh(extrudeFootprint(r, 0, 3.6)));
  out.ex.push(body, city.buildings.find(b => b.id === THK_HALL)); out.clear.push(footprintClearing(r, 1));
  out.pois.push({ id: 'thianhockkeng', name: 'Thian Hock Keng', x: cx, y: 0, z: cz });
}
/** a Hokkien hall roof: centred at (x, z), its ridge along (tx, tz) hw to each end, sloping down hd either way along
 * (dx, dz) from the ridge to eaves at y0; concave slopes, the eaves and the ridge sweeping up towards the ends */
function templeRoof(B, P, x, z, tx, tz, dx, dz, hw, hd, y0, rise, pearl) {
  const at = (s, q, lift = 0) => {
    const end = Math.pow(Math.abs(s), 6);
    return new THREE.Vector3(x + tx * s * hw + dx * q * hd, y0 + rise * Math.pow(1 - Math.abs(q), 1.7) + (0.6 + 0.6 * (1 - Math.abs(q))) * end * 1.5 + lift, z + tz * s * hw + dz * q * hd);
  };
  const roof = paramSurface((u, v, out) => out.copy(at(u * 2 - 1, v * 2 - 1)), 16, 8), idx = roof.index.array;
  const flip = () => { for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; } roof.computeVertexNormals(); };
  if (roof.attributes.normal.array[1] < 0) flip();
  B.add(P.roofTile, roof);
  flip(); B.add(P.soffit, roof.clone().translate(0, -0.12, 0)); // (the eaves' underside, seen from the street)
  const ridge = []; for (let k = 0; k <= 12; k++) ridge.push(at(k / 6 - 1, 0, 0.3));
  B.add(P.glaze, tubeAlong(ridge, 0.32, 6));
  for (const s of [-1, 1]) { // swallowtails: the ridge's ends split and curl up
    const e = at(s, 0, 0.3);
    for (const q of [-1, 1]) B.add(P.gold, strut(e, new THREE.Vector3(e.x + tx * s * 0.9 + dx * q * 0.35, e.y + 1.1, e.z + tz * s * 0.9 + dz * q * 0.35), 0.09, 5));
  }
  if (pearl) { // the flaming pearl the ridge's dragons play with
    const c = at(0, 0, 0.9); B.add(P.gold, new THREE.SphereGeometry(0.45, 10, 8).translate(c.x, c.y, c.z));
    for (const s of [-1, 1]) { const a = at(s * 0.12, 0, 0.5), b = at(s * 0.45, 0, 0.4); B.add(P.gold, tubeAlong([a, new THREE.Vector3((a.x + b.x) / 2, a.y + 0.7, (a.z + b.z) / 2), b], 0.16, 5)); }
  }
}

// the Old Customs House: two white colonial storeys with their windows under a red hipped roof (as Raffles Hotel's)
function oldCustoms(B, city, R, out) {
  const b = city.buildings.find(o => o.id === OLD_CUSTOMS); if (!b) return;
  const r = ringOf(b), h = Math.max(1, Math.round(b.h / 4.2)) * 4.2 + 0.6; // (whole storeys of the wall's window grid, a frieze over)
  B.add(R.wall, extrudeFootprint(r, 0, h));
  B.add(R.roof, hipRoof(r, h, Math.min(4, Math.sqrt(Math.abs(signedArea(r))) * 0.14), 0.55, 1.05));
  out.colliders.push(trimesh(extrudeFootprint(r, 0, h)));
  out.ex.push(b); out.clear.push(footprintClearing(r, 1));
}

export function buildHeritage(city) {
  const M = materials();
  const B = new Bucket();
  const lps = lauPaSat(B);
  // white colonial walls and red roofs (Raffles Hotel, the Old Customs House)
  const colonial = {
    wall: facadeMaterial({ wall: 0xf6f3ea, glass: 0x34433b, cell: [3.6, 4.2], frame: [0.26, 0.18, 0.14], lit: 0.75, seed: 51, warm: 0xffe0a8, litIntensity: 1.9, wallRough: 0.6, glassRough: 0.5, glassMetal: 0.1 }),
    roof: new THREE.MeshStandardMaterial({ color: 0xb4502f, roughness: 0.65 }),
  };
  const rafflesList = raffles(B, city, colonial);
  // plain colours of the temple and the mosque (folded into the landmark palette: no draw of their own)
  const P = {
    white: M.white, gold: M.gold, green: new THREE.MeshStandardMaterial({ color: 0x2f7a55, roughness: 0.55 }),
    plinth: new THREE.MeshStandardMaterial({ color: 0xd8d3c8, roughness: 0.75 }), fanlight: new THREE.MeshStandardMaterial({ color: 0x1d2a26, roughness: 0.3, metalness: 0.2 }),
    greenTile: new THREE.MeshStandardMaterial({ color: 0x3d6b56, roughness: 0.5, metalness: 0.1 }),
    granite: new THREE.MeshStandardMaterial({ color: 0x9d968a, roughness: 0.8 }), red: new THREE.MeshStandardMaterial({ color: 0x9c2a20, roughness: 0.55 }),
    glaze: new THREE.MeshStandardMaterial({ color: 0x2f6b4c, roughness: 0.35, metalness: 0.1 }),
    roofTile: new THREE.MeshStandardMaterial({ color: 0xb4462e, roughness: 0.6 }), soffit: new THREE.MeshStandardMaterial({ color: 0x6e2a1e, roughness: 0.7 }),
  };
  const restored = { ex: [], colliders: [], clear: [], pois: [] };
  masjidJamae(B, city, P, restored);
  thianHockKeng(B, city, P, restored);
  oldCustoms(B, city, colonial, restored);
  bridges(B, M);
  buddhaTooth(B);
  const gop = city.buildings.find(b => b.id === 6879);
  let gopBase = { c: [-401.2, 484.2], ang: 0 };
  if (gop) { const r = ringOf(gop); const c = centroidOf(r); const dx = r[1][0] - r[0][0], dz = r[1][1] - r[0][1]; gopBase = { c, ang: Math.atan2(-dz, dx) }; }
  gopuram(B, gopBase);
  const meshes = B.build({ name: 'heritage' });
  const group = new THREE.Group(); group.name = 'Heritage';
  meshes.forEach(m => group.add(m));

  // exclusions: Lau Pa Sat parts, Raffles wings, Buddha Tooth, gopuram base
  const byIds = ids => city.buildings.filter(b => ids.includes(b.id));
  const nearC = (x, z, r, filt = () => true) => city.buildings.filter(b => { const c = centroidOf(ringOf(b)); return Math.hypot(c[0] - x, c[1] - z) < r && filt(b); });
  const exList = [
    ...byIds([5932, 5933, 5934, 5935, 5936, 5937, 6879]),
    ...nearC(lps[0], lps[1], 36, b => b.h < 15),
    ...rafflesList,
    ...city.buildings.filter(b => /Buddha Tooth/.test(b.n || '')),
    ...restored.ex.filter(Boolean),
  ];
  const exclusions = [LAUPASAT, BUDDHA, ...exclusionsForBuildings(exList)];
  const colliders = [...restored.colliders];
  for (const ring of [LAUPASAT, BUDDHA]) { const c = areaCentroid(ring); const r = Math.sqrt(Math.abs(signedArea(ring)) / Math.PI) * 0.9; colliders.push({ type: 'cylinder', center: [c[0], 10, c[1]], radius: r, halfHeight: 10 }); }
  return {
    group, exclusions, colliders, reflective: meshes, clearings: restored.clear,
    pois: [
      ...restored.pois,
      { id: 'laupasat', name: 'Lau Pa Sat', x: lps[0], y: 0, z: lps[1] },
      { id: 'raffles', name: 'Raffles Hotel', x: 640, y: 0, z: -835 },
      { id: 'cavenagh', name: 'Cavenagh Bridge', x: 372.7, y: 2, z: 47.4 },
      { id: 'anderson', name: 'Anderson Bridge', x: 447, y: 2, z: -33 },
      { id: 'buddhatooth', name: 'Buddha Tooth Relic Temple', x: -530, y: 0, z: 608 },
      { id: 'mariamman', name: 'Sri Mariamman Temple', x: gopBase.c[0], y: 0, z: gopBase.c[1] },
    ],
  };
}
