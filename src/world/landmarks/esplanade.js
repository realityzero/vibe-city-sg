// Esplanade – Theatres on the Bay: the two "durian" shells clad in some 7,000 small triangular aluminium sunshades.
import { THREE, Bucket, materials, ringOf, exclusionsForBuildings, areaCentroid, nightGlowMaterial, pointInRing, resampleRing, signedArea, pca, lerp, smooth, facadeMaterial, extrudeFootprint, capGeometry, offsetRing } from './common.js';

// the Outdoor Theatre on the waterfront: a stage with the bay behind it, terraced seating rising toward the podium,
// under the wave canopy the city draws (OSM 329, 15-16 m) on slim columns
const STAGE = { x: 780, z: -200, rx: 13, rz: 6, h: 1.1 };
const VIEW_DIR = [-0.55, 0.83], VIEW_CLEAR = 45; // the domes' hero side (toward the Merlion), kept clear of trees this far out

/** distance from (x, z) to a ring's outline (0 inside it) */
function ringDist(x, z, r) {
  if (pointInRing(x, z, r)) return 0;
  let d = Infinity;
  for (let i = 0; i < r.length; i++) {
    const [ax, az] = r[i], [bx, bz] = r[(i + 1) % r.length], ex = bx - ax, ez = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1)));
    d = Math.min(d, Math.hypot(x - ax - ex * t, z - az - ez * t));
  }
  return d;
}

/** A dome's plan: the footprint's convex hull drawn most of the way to its best-fit ellipse, resampled and smoothed
 *  (scaled back to its area). OSM's outline has a long straight side meeting the curve at a corner: the dome over it
 *  was flat there, its shades all facing one way, a seam down the dome's shoulder where they met the curved part. */
function domePlan(ring, n = 140, passes = 3, round = 0.65) {
  const p = ring.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]), cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = list => { const h = []; for (const q of list) { while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop(); h.push(q); } h.pop(); return h; };
  const hull = [...half(p), ...half(p.slice().reverse())], area = q => Math.abs(signedArea(q)), a0 = area(hull);
  const P = pca(hull), [ux, uz] = P.dir, ea = P.len / 2, eb = P.wid / 2;
  let r = resampleRing(hull, n).map(([x, z]) => {
    const u = (x - P.c[0]) * ux + (z - P.c[1]) * uz, v = -(x - P.c[0]) * uz + (z - P.c[1]) * ux, d = Math.hypot(u, v) || 1;
    const re = 1 / Math.hypot(u / d / ea, v / d / eb), k = (d + (re - d) * round) / d;
    return [P.c[0] + (u * ux - v * uz) * k, P.c[1] + (u * uz + v * ux) * k];
  });
  for (let k = 0; k < passes; k++) r = r.map((q, i) => { const a = r[(i - 1 + n) % n], b = r[(i + 1) % n]; return [(a[0] + 2 * q[0] + b[0]) / 4, (a[1] + 2 * q[1] + b[1]) / 4]; });
  const [cx, cz] = areaCentroid(r), s = Math.sqrt(a0 / area(r));
  return r.map(([x, z]) => [cx + (x - cx) * s, cz + (z - cz) * s]);
}

/**
 * A shell over a plan: rings rising from the plan to a crest, each shrunk toward a centre that slides from the plan's
 * centre (at the foot) to the crest (at the top), so the shell rises steeply on the side nearer its crest and slopes
 * away long and low on the other; and lower toward that far end (`low`: its height there, a share of H).
 * crest: [along, across] the plan's long axis, a share of its half length. Returns { geo, rows } (rows: Vector3 rings).
 */
function shellGeometry(plan, H, { crest, low, sides = 0.55, k = 26 }) {
  const n = plan.length, P = pca(plan), [ux, uz] = P.dir, c = areaCentroid(plan), half = P.len / 2;
  const cx = c[0] + (ux * crest[0] - uz * crest[1]) * half, cz = c[1] + (uz * crest[0] + ux * crest[1]) * half;
  const rows = [];
  for (let j = 0; j <= k; j++) {
    const th = j / k * Math.PI / 2, sc = Math.pow(Math.cos(th), sides), ox = lerp(cx, c[0], sc), oz = lerp(cz, c[1], sc);
    rows.push(plan.map(([x, z]) => {
      const px = ox + (x - c[0]) * sc, pz = oz + (z - c[1]) * sc, u = ((px - c[0]) * ux + (pz - c[1]) * uz) / half;
      return new THREE.Vector3(px, H * Math.sin(th) * lerp(low, 1, smooth(Math.min(1, Math.max(0, (u * Math.sign(crest[0]) + 1) / (1 + Math.abs(crest[0])))))), pz);
    }));
  }
  const pos = [], idx = [];
  for (const row of rows) for (const p of row) pos.push(p.x, p.y, p.z);
  for (let j = 0; j < k; j++) for (let i = 0; i < n; i++) { const a = j * n + i, b = j * n + (i + 1) % n, c2 = a + n, d = b + n; idx.push(a, c2, b, b, c2, d); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); geo.computeVertexNormals();
  // (wound to face out: the normal at the foot points away from the centre)
  const nn = geo.attributes.normal;
  if (nn.getX(0) * (pos[0] - c[0]) + nn.getZ(0) * (pos[2] - c[1]) < 0) { for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]]; geo.setIndex(idx); geo.computeVertexNormals(); }
  return { geo, rows };
}

// the shells: the Concert Hall's crest toward its east end (by the Theatre), the Theatre's toward its north end, both
// sloping long and low the other way; [height, crest along / across the long axis (its direction as PCA gives it),
// height at the low end]
const SHELLS = { 'Esplanade Concert Hall': { H: 31, crest: [0.3, 0], low: 0.5 }, 'Esplanade Theatre': { H: 36, crest: [-0.28, 0], low: 0.45 } };

export function buildEsplanade(city, quality) {
  const group = new THREE.Group(); group.name = 'Esplanade';
  const podium = city.buildings.find(b => b.n === 'Esplanade Theatres on the Bay');
  const domes = [
    city.buildings.find(b => b.n === 'Esplanade Concert Hall'),
    city.buildings.find(b => b.n === 'Esplanade Theatre'),
  ].filter(Boolean);
  // the glazing under the shades: warm grey (a dark mirror read navy blue under the phone's sky light)
  const glassMat = nightGlowMaterial(0xffc98a, 0.85, { base: 0x5a6266, rough: 0.25, metal: 0.55 });
  // champagne-silver aluminium: pale enough to read silver against the sky (a near-mirror took the sky's teal)
  const shadeMat = new THREE.MeshStandardMaterial({ color: 0xd6cebd, roughness: 0.4, metalness: 0.6, side: THREE.DoubleSide });
  // specular anti-aliasing: a ~1.5 m shade a few pixels across or less puts each pixel on whichever facet it hits, and
  // the facets mirror sun and sky in different directions — the far domes sparkled. As a shade shrinks below ~3 px its
  // facets shade with the shade's average instead: the dome's normal (local +Y), roughened by the facets' spread.
  const uPxH = { value: 1000 };
  shadeMat.onBeforeCompile = sh => {
    sh.uniforms.uPxH = uPxH;
    sh.vertexShader = 'uniform float uPxH; varying float vShadeAvg;\n' + sh.vertexShader.replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
      {
        // the shade's size in pixels: ~1.5 m at its depth, through the projection, on the target being drawn
        vec4 c = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float px = 1.5 * projectionMatrix[1][1] / max(-c.z, 1.0) * 0.5 * uPxH;
        vShadeAvg = 1.0 - smoothstep(1.0, 3.0, px);
        objectNormal = normalize(mix(objectNormal, vec3(0.0, 1.0, 0.0), vShadeAvg));
      }`);
    sh.fragmentShader = 'varying float vShadeAvg;\n' + sh.fragmentShader.replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.62, vShadeAvg);');
  };
  shadeMat.customProgramCacheKey = () => 'esplanade-shade-aa2';
  // spike: a shallow triangular pyramid; base in XZ plane, apex +Y
  const spike = (() => {
    const s = 1.25, h = 1.15;
    const a = new THREE.Vector3(-s, 0, -s * 0.58), b = new THREE.Vector3(s, 0, -s * 0.58), c = new THREE.Vector3(0, 0, s * 1.15), t = new THREE.Vector3(0.0, h, -0.35);
    const pos = [];
    for (const [p, q, r] of [[a, t, b], [b, t, c], [c, t, a]]) pos.push(p.x, p.y, p.z, q.x, q.y, q.z, r.x, r.y, r.z);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    return g;
  })();
  const B = new Bucket();
  const spikes = [];
  const exList = [];
  domes.forEach(d => {
    const plan = domePlan(ringOf(d), 160), S = SHELLS[d.n], { geo, rows } = shellGeometry(plan, S.H, S), c = areaCentroid(plan);
    B.add(glassMat, geo);
    const k = rows.length - 1, n = rows[0].length;
    // every shade on every preset (they are one instanced draw, and the spikes are what make the domes read), up to the
    // crown: the dome's rows, then a ring halfway from the last row to the apex; rows thin out (a stride round each row)
    // as they shrink, so the shades stay the same size
    const rings = [...rows.slice(0, k), rows[k - 1].map(p => p.clone().lerp(rows[k][0], 0.5)), rows[k]];
    const spacing0 = rings[1][1].distanceTo(rings[1][0]);
    for (let j = 1; j <= k; j++) {
      const R = rings[j], stride = Math.max(1, Math.round(spacing0 / Math.max(1e-3, R[1].distanceTo(R[0]))));
      for (let i = 0; i + stride <= n; i += stride) {
        const i1 = (i + stride) % n;
        const p = R[i].clone().lerp(R[i1], (j % 2) * 0.5);
        const t1 = R[i1].clone().sub(R[(i - stride + n) % n]);
        const t2 = rings[j + 1][i].clone().sub(rings[j - 1][i]);
        const nrm = new THREE.Vector3().crossVectors(t1, t2).normalize();
        const out = new THREE.Vector3(p.x - c[0], p.y * 0.3, p.z - c[1]);
        if (nrm.dot(out) < 0) nrm.negate();
        const tang = t2.clone().normalize();
        // the shades spread over the cell: scale by local spacing
        const sx = Math.min(1.2, t1.length() / 2 / 2.2), sz = Math.min(1.2, t2.length() / 2 / 2.2);
        spikes.push({ p, nrm, tang, sx, sz });
      }
    }
    exList.push(d);
  });
  const inst = new THREE.InstancedMesh(spike, shadeMat, spikes.length);
  const m4 = new THREE.Matrix4(), basis = new THREE.Matrix4(), x = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pos = new THREE.Vector3();
  spikes.forEach((s, i) => {
    // local Y -> normal, local Z -> up-the-dome tangent
    const yv = s.nrm, zv = s.tang.clone().sub(yv.clone().multiplyScalar(s.tang.dot(yv))).normalize();
    x.crossVectors(yv, zv).normalize();
    basis.makeBasis(x, yv, zv);
    q.setFromRotationMatrix(basis);
    // (about as wide as its cell: the glass shows between them, as on the real shells; each opened to its own angle, so
    // they rise from 0.6 to 1 m and the dome isn't a uniform field of pyramids)
    const open = 0.27 + 0.13 * (Math.sin(s.p.x * 12.9898 + s.p.z * 78.233 + s.p.y * 37.719) * 43758.5453 % 1 + 1) % 1;
    sc.set(s.sx * 0.95, (s.sx + s.sz) * open, s.sz * 0.95);
    pos.copy(s.p).addScaledVector(yv, 0.15);
    inst.setMatrixAt(i, m4.compose(pos, q, sc));
  });
  inst.instanceMatrix.needsUpdate = true; inst.computeBoundingSphere();
  inst.castShadow = true; inst.receiveShadow = true;
  { const size = new THREE.Vector2(); inst.onBeforeRender = r => { const rt = r.getRenderTarget(); uPxH.value = rt ? rt.height : r.getDrawingBufferSize(size).y; }; }
  {
    const M = materials(), stageMat = nightGlowMaterial(0xffe2b8, 0.25, { base: 0xd9d4ca, rough: 0.7 });
    const deck = new THREE.CylinderGeometry(1, 1, STAGE.h, 40, 1, false, Math.PI / 2, Math.PI); // the half toward the seats
    deck.scale(STAGE.rx, 1, STAGE.rz); deck.translate(STAGE.x, STAGE.h / 2, STAGE.z);
    B.add(stageMat, deck);
    // the stage's lighting rig: an open portal of box truss across its back, the bay seen through it (a solid backdrop
    // read from the bridge and the promenade as a black billboard)
    { const x0 = STAGE.x - STAGE.rx + 0.6, x1 = STAGE.x + STAGE.rx - 0.6, z = STAGE.z + 0.3, top = 7.2, t = 0.45;
      for (const x of [x0, x1]) B.add(M.steel, new THREE.BoxGeometry(t, top, t).translate(x, top / 2, z));
      for (const y of [top - 0.15, top - 1.05]) B.add(M.steel, new THREE.BoxGeometry(x1 - x0, 0.22, t).translate(STAGE.x, y, z));
      for (let k = 0, n = 10; k < n; k++) { // the truss's lacing: diagonals between the chords
        const xa = x0 + (x1 - x0) * k / n, xb = x0 + (x1 - x0) * (k + 1) / n, d = new THREE.BoxGeometry(Math.hypot(xb - xa, 0.9), 0.1, 0.1);
        d.rotateZ((k % 2 ? 1 : -1) * Math.atan2(0.9, xb - xa)); B.add(M.steel, d.translate((xa + xb) / 2, top - 0.6, z));
      }
    }
    for (let k = 0; k < 5; k++) {
      // seating terraces: rings of steps facing the stage
      const r0 = 10 + k * 2.6, a0 = Math.PI * 0.12, a1 = Math.PI * 0.88, sh = new THREE.Shape();
      sh.absarc(0, 0, r0 + 2.6, a0, a1, false); sh.absarc(0, 0, r0, a1, a0, true);
      const step = new THREE.ExtrudeGeometry(sh, { depth: 0.45 * (k + 1), bevelEnabled: false, curveSegments: 24 });
      step.rotateX(-Math.PI / 2); step.translate(STAGE.x, 0, STAGE.z); // (shape +y -> north)
      B.add(M.stone, step);
    }
    for (const [dx, dz] of [[-22, -8], [22, -8], [-14, -24], [14, -24]]) B.add(M.steel, new THREE.CylinderGeometry(0.35, 0.45, 15, 10).translate(STAGE.x + dx, 7.5, STAGE.z + dz));
  }
  // the podium round the domes (OSM 133, which the city drew as a beige office block with a window grid): the Esplanade
  // Mall's curved glass-and-steel front, shopfronts below and a glazed floor above behind slim steel mullions, under a
  // roof terrace that oversails it. At night the shops glow and the floor above shows a dim band of its interior.
  const podiumColliders = [];
  if (podium) {
    const r = ringOf(podium), H = podium.h || 13, SHOP = 4.5, M = materials();
    const shopMat = facadeMaterial({ wall: 0xc9cdd0, glass: 0x45535a, cell: [3.2, SHOP], frame: [0.04, 0.06, 0.16], lit: 0.9, seed: 21, warm: 0xffe2bd, cool: 0xfff6ea, litIntensity: 0.3, curtains: 0, vary: 0.35, glassMetal: 0.14, glassRough: 0.2, wallMetal: 0.6, wallRough: 0.35 });
    const upperMat = facadeMaterial({ wall: 0xd4d6d5, glass: 0x4a5960, cell: [1.6, (H - SHOP) / 2], frame: [0.05, 0.1, 0.12], bands: 0.25, lit: 0.6, seed: 22, warm: 0xffe8cc, cool: 0xf4f7ff, litIntensity: 0.12, curtains: 0.2, vary: 0.35, glassMetal: 0.14, glassRough: 0.2, wallMetal: 0.6, wallRough: 0.35 });
    B.add(shopMat, extrudeFootprint(r, 0, SHOP, { top: false }));
    B.add(upperMat, extrudeFootprint(r, SHOP, H, { top: false }));
    const roof = offsetRing(r, 1.2);
    B.add(M.stone, capGeometry(roof, H + 0.45, false));
    B.add(M.stone, capGeometry(roof, H, true));
    B.add(M.steel, extrudeFootprint(roof, H, H + 0.45, { top: false }));
    const g = extrudeFootprint(r, 0, H);
    podiumColliders.push({ type: 'trimesh', vertices: new Float32Array(g.attributes.position.array), indices: new Uint32Array([...Array(g.attributes.position.count).keys()]) });
  }
  const meshes = B.build({ name: 'esplanade' });
  meshes.forEach(m => group.add(m));
  group.add(inst);
  const colliders = [...podiumColliders, ...exList.map((d, i) => { const c = areaCentroid(ringOf(d)); return { type: 'cylinder', center: [c[0], 10, c[1]], radius: i === 0 ? 40 : 42, halfHeight: 10 }; })];
  return {
    group, exclusions: exclusionsForBuildings(podium ? [...exList, podium] : exList), colliders, reflective: [...meshes, inst],
    pois: [{ id: 'esplanade', name: 'Esplanade – Theatres on the Bay', x: 700, y: 0, z: -300 }],
    // the domes stand free on their podium with the promenade open to the bay: no park trees against the building, and
    // none in the foreground of the classic view from the Merlion and the Esplanade Bridge (south-west)
    clearings: [{ x: STAGE.x, z: STAGE.z - 12, r: 30 }, ...[...exList, podium].filter(Boolean).map(b => {
      const r = ringOf(b), [x, z] = areaCentroid(r), view = b !== podium;
      const reach = view ? VIEW_CLEAR : 16;
      return { x, z, r: Math.max(...r.map(p => Math.hypot(p[0] - x, p[1] - z))) + reach, inside: (px, pz) => { const d = ringDist(px, pz, r); return d < 16 || (view && d < reach && (px - x) * VIEW_DIR[0] + (pz - z) * VIEW_DIR[1] > 0); } };
    })],
  };
}
