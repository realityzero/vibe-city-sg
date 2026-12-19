// The Merlion (8.6 m, Lim Nang Seng, 1972): a lion's head, mouth wide open, under a hood of mane that falls in layered
// flame-tipped flaps to the shoulders; a scaled fish body sitting upright on a base of waves in blue mosaic, its tail
// coiled up its flank into a fan; it spouts a jet into Marina Bay. Plus the 2 m Merlion cub behind it, the same model
// at a lower tessellation. The sculpture is indexed geometry, one draw per material for both.
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { THREE, U, Bucket, canvasTexture, rng, lerp, smooth, clamp, circlePoly, frameFromAngle, exclusionsForBuildings } from './common.js';
import { WATER_LEVEL } from '../../core/constants.js';

const V3 = THREE.Vector3;

// the head, mane and fins: cement-fondu skin, faintly mottled
function stoneTexture() {
  return canvasTexture(128, 128, (ctx, w, h) => {
    const R = rng(13);
    ctx.fillStyle = '#ece8df'; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 700; i++) { const g = 205 + Math.floor(R() * 45); ctx.fillStyle = `rgba(${g},${g - 4},${g - 10},0.5)`; ctx.fillRect(R() * w, R() * h, 1 + R() * 3, 1 + R() * 3); }
  });
}

// Fish scales, drawn by the body's shader on its uv grid (x: SCALE_COLS columns round the body, y: along it toward the
// tail, in column widths): rows of overlapping domes, each row lying over the next (the free edges face the tail). The
// dome's slope tilts the normal (sunlight and floodlight pick out every scale) and its rim is a dark groove; once a
// scale is down to a few pixels both give way to their average, so the body doesn't shimmer.
const SCALE_COLS = 22, SCALE_ROW = 0.55, SCALE_R = 0.8, SCALE_DEPTH = 0.05;
const SCALES_GLSL = /* glsl */`
{
  vec2 sp = vec2(vMapUv.x * ${SCALE_COLS}.0, vMapUv.y);
  float j0 = floor(sp.y / ${SCALE_ROW}), sR = ${SCALE_R};
  vec2 q = vec2(0.0, sR); bool hit = false;
  for (int k = 0; k < 2; k++) {        // the row ahead first: it lies on top
    float j = j0 - 1.0 + float(k), off = 0.5 * mod(j, 2.0), n = floor(sp.x - off) + off;
    for (int m = 0; m < 2; m++) {
      vec2 d = sp - vec2(n + float(m), j * ${SCALE_ROW});
      if (!hit && d.y >= 0.0 && dot(d, d) < sR * sR) { q = d; hit = true; }
    }
  }
  float r = length(q) / sR, cellPx = max(fwidth(sp.x), fwidth(sp.y)), detail = 1.0 - smoothstep(0.22, 0.55, cellPx);
  // height (m) = depth * (1 - r^2): its gradient in uv, then per screen pixel, then on the surface (Mikkelsen's
  // surface gradient: no tangents needed)
  vec2 dH = -2.0 * q / (sR * sR) * ${SCALE_DEPTH} * detail * vec2(${SCALE_COLS}.0, 1.0);
  vec2 duvx = dFdx(vMapUv), duvy = dFdy(vMapUv);
  float hx = dot(dH, duvx), hy = dot(dH, duvy);
  vec3 dpx = dFdx(vFlP), dpy = dFdy(vFlP), r1 = cross(dpy, flN), r2 = cross(flN, dpx);
  float det = dot(dpx, r1);
  if (abs(det) > 1e-12) flN = normalize(flN - (r1 * hx + r2 * hy) / det);
  normal = normalize((viewMatrix * vec4(flN, 0.0)).xyz);
  float groove = mix(0.14, smoothstep(0.72, 1.0, r), detail);
  diffuseColor.rgb *= 1.0 - 0.42 * groove;
}`;

// The base's mosaic, drawn by the stone's shader where a vertex's `tile` is 1 + how white its tiles are (0: plain stone):
// TILE-sized tiles (uv in metres) in navy, cobalt and a few sky blues, white ones thickening into the wave crests,
// set in grey grout; once a tile is down to a few pixels it gives way to the mosaic's average colour.
const TILE = 0.12;
const MOSAIC_GLSL = /* glsl */`
if (vTile > 0.5) {
  vec2 tp = vTileUv / ${TILE}, id = floor(tp), f = fract(tp);
  float w = clamp(vTile - 1.0, 0.0, 1.0), pick = rand(id + 17.3);
  vec3 navy = vec3(0.008, 0.018, 0.085), cobalt = vec3(0.02, 0.06, 0.24), sky = vec3(0.1, 0.22, 0.45), white = vec3(0.72, 0.74, 0.75), grout = vec3(0.18, 0.19, 0.2);
  vec3 tileCol = (rand(id) < w ? white : pick < 0.45 ? navy : pick < 0.87 ? cobalt : sky) * (0.82 + 0.3 * rand(id + 5.1));
  float px = max(fwidth(tp.x), fwidth(tp.y)), detail = 1.0 - smoothstep(0.2, 0.5, px);
  vec2 e = min(f, 1.0 - f);
  float joint = 1.0 - smoothstep(0.05 - px, 0.05 + px, min(e.x, e.y));
  vec3 mean = mix(mix(navy * 0.45 + cobalt * 0.42 + sky * 0.13, white, w), grout, 0.19);
  diffuseColor.rgb = mix(mean, mix(tileCol, grout, joint), detail);
}`;

/**
 * The statues' stone, floodlit at night by lamps set in the deck in front of them (lamps: Vector4s, world position and
 * strength; cols: their colours, cycled by update()): each surface lit by how squarely it faces them, falling off with
 * distance — chest, face and jaw bright, the crown of the mane and the back in shadow — rather than glowing evenly.
 */
function floodlit(map, lamps, cols, { base = 0xffffff, rough = 0.62, scales = false, mosaic = false } = {}) {
  const mat = new THREE.MeshStandardMaterial({ color: base, map, roughness: rough, emissive: 0xffffff, emissiveMap: map });
  mat.onBeforeCompile = sh => {
    sh.uniforms.uNight = U.night; sh.uniforms.uLamps = { value: lamps }; sh.uniforms.uLampCol = { value: cols };
    const mos = mosaic ? 'varying float vTile; varying vec2 vTileUv;' : '';
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vFlP, vFlN;${mosaic ? 'attribute float tile; ' + mos : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvFlP = (modelMatrix * vec4(transformed, 1.0)).xyz; vFlN = mat3(modelMatrix) * objectNormal;${mosaic ? 'vTile = tile; vTileUv = uv;' : ''}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uNight; uniform vec4 uLamps[${lamps.length}]; uniform vec3 uLampCol[${lamps.length}]; varying vec3 vFlP, vFlN;${mos}`)
      .replace('#include <map_fragment>', `#include <map_fragment>${mosaic ? MOSAIC_GLSL : ''}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\nvec3 flN = normalize(vFlN);${scales ? SCALES_GLSL : ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  vec3 k = vec3(0.02);
  for (int i = 0; i < ${lamps.length}; i++) { vec3 d = uLamps[i].xyz - vFlP; float r = length(d); k += uLampCol[i] * (uLamps[i].w * max(dot(flN, d / r), 0.0) / (1.0 + r * r * 0.018)); }${mosaic ? '\n  if (vTile > 0.5) totalEmissiveRadiance = diffuseColor.rgb;' : ''}
  totalEmissiveRadiance *= uNight * k;
}`);
  };
  mat.customProgramCacheKey = () => 'lmflood2' + lamps.length + (scales ? 's' : '') + (mosaic ? 'm' : '');
  return mat;
}

// ---------------------------------------------------------------- the sculpture's pieces (indexed geometry)
// Statue-local frame: facing +x, up +y, its left side toward -z; the foot of the waves on the deck at y = 0 and 8.6 m
// to the tips of the ears. Proportions from photographs of it: the lion's head (jaw to crown) a quarter of the height,
// under a hood of mane falling in two tiers to just under half of it; a fish body half again as deep as it is wide,
// sitting broad on its base of waves; the tail coiled up the left flank into a fan; a pectoral fin raised at the chest.

/** an ellipsoid (radii rx, ry, rz) at c, turned by Euler angles e */
function ell(c, rx, ry, rz, seg, e = null) {
  const g = new THREE.SphereGeometry(1, seg, Math.max(6, Math.round(seg * 0.66)));
  g.scale(rx, ry, rz);
  if (e) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...e)));
  return g.translate(c[0], c[1], c[2]);
}
const ss = (a, b, x) => smooth(clamp((x - a) / (b - a), 0, 1));

/** an indexed grid of (nu + 1) x (nv + 1) vertices (u fastest), wound so its normals point away from `inside` */
function grid(pos, uv, nu, nv, inside) {
  const idx = [];
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + nu + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  const p = g.attributes.position, n = g.attributes.normal;
  let s = 0; for (let i = 0; i < p.count; i++) s += (p.getX(i) - inside.x) * n.getX(i) + (p.getY(i) - inside.y) * n.getY(i) + (p.getZ(i) - inside.z) * n.getZ(i);
  if (s < 0) { for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]]; g.setIndex(idx); g.computeVertexNormals(); }
  return g;
}

/**
 * A grid surface given a thickness: the inner skin is the outer pushed in along its normals, and strips along the
 * edges listed (`hem`: the last row, `sides`: the first and last columns) close the gap between them.
 */
function thickShell(pos, uv, nu, nv, inside, thick, { hem = true, sides = true } = {}) {
  const outer = grid(pos, uv, nu, nv, inside), op = outer.attributes.position.array, on = outer.attributes.normal.array, N = op.length / 3;
  const P = [...op], Nn = [...on], UV = [...uv], idx = [...outer.index.array];
  for (let i = 0; i < N; i++) { for (let k = 0; k < 3; k++) { P.push(op[i * 3 + k] - on[i * 3 + k] * thick); Nn.push(-on[i * 3 + k]); } UV.push(uv[i * 2], uv[i * 2 + 1]); }
  for (let i = 0, n = outer.index.count; i < n; i += 3) idx.push(N + idx[i], N + idx[i + 2], N + idx[i + 1]);
  // a rim: [vertex on the edge, its neighbour inward from the edge] pairs; its normal carries the surface on out
  const rim = list => {
    const b = P.length / 3, d = new V3(), e = new V3();
    for (const [v, w] of list) {
      d.set(op[v * 3] - op[w * 3], op[v * 3 + 1] - op[w * 3 + 1], op[v * 3 + 2] - op[w * 3 + 2]).normalize();
      for (const off of [0, -thick]) { P.push(op[v * 3] + on[v * 3] * off, op[v * 3 + 1] + on[v * 3 + 1] * off, op[v * 3 + 2] + on[v * 3 + 2] * off); Nn.push(d.x, d.y, d.z); UV.push(uv[v * 2], uv[v * 2 + 1]); }
    }
    for (let k = 0; k + 1 < list.length; k++) {
      const a = b + k * 2, c = a + 2;
      // wound to face along the rim's normal
      e.set(P[c * 3] - P[a * 3], P[c * 3 + 1] - P[a * 3 + 1], P[c * 3 + 2] - P[a * 3 + 2]).cross(d.set(P[(a + 1) * 3] - P[a * 3], P[(a + 1) * 3 + 1] - P[a * 3 + 1], P[(a + 1) * 3 + 2] - P[a * 3 + 2]));
      if (e.x * Nn[a * 3] + e.y * Nn[a * 3 + 1] + e.z * Nn[a * 3 + 2] > 0) idx.push(a, c, a + 1, a + 1, c, c + 1); else idx.push(a, a + 1, c, a + 1, c + 1, c);
    }
  };
  const at = (i, j) => j * (nu + 1) + i;
  if (hem) rim([...Array(nu + 1).keys()].map(i => [at(i, nv), at(i, nv - 1)]));
  if (sides) for (const [i, i1] of [[0, 1], [nu, nu - 1]]) rim([...Array(nv + 1).keys()].map(j => [at(i, j), at(i1, j)]));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(Nn, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
  g.setIndex(idx);
  return g;
}

// the body's sections up its height: [y, back x, front x, half width] — broad on the waves, in a little under the
// pectoral fin, the throat forward under the jaw, closing up inside the head
const BODY = [[0.5, -1.62, 1.5, 1.02], [1.6, -1.62, 1.5, 1.0], [2.4, -1.6, 1.42, 0.97], [3.3, -1.57, 1.3, 0.95], [4.2, -1.5, 1.12, 0.92], [5.0, -1.35, 1.1, 0.88], [5.8, -1.1, 1.18, 0.82], [6.5, -0.8, 1.2, 0.75], [7.1, -0.5, 0.9, 0.5]];
const catmull = (p0, p1, p2, p3, t) => 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t);
/** the body's elliptical section at height y: centre x, half depth a, half width b */
function section(y) {
  let i = 0;
  while (i < BODY.length - 2 && BODY[i + 1][0] < y) i++;
  const t = clamp((y - BODY[i][0]) / (BODY[i + 1][0] - BODY[i][0]), 0, 1);
  const at = k => catmull(BODY[Math.max(0, i - 1)][k], BODY[i][k], BODY[i + 1][k], BODY[Math.min(BODY.length - 1, i + 2)][k], t);
  const back = at(1), front = at(2);
  return { cx: (back + front) / 2, a: (front - back) / 2, b: at(3) };
}
/** how far the body's surface stands out to the side at (x, y) */
const flank = (x, y) => { const s = section(y), u = (x - s.cx) / s.a; return s.b * Math.sqrt(Math.max(0, 1 - u * u)); };
const girth = s => Math.PI * (3 * (s.a + s.b) - Math.sqrt((3 * s.a + s.b) * (s.a + 3 * s.b))); // (Ramanujan's ellipse)

/** the body: its sections stacked from inside the head down into the waves; uv.x round it, uv.y down it in scale
 * columns (the scales keep their size as the girth changes, their free edges facing down) */
function bodyGeometry(rows, cols) {
  const y1 = BODY[BODY.length - 1][0], y0 = BODY[0][0], pos = [], uv = [];
  let along = 0;
  for (let j = 0; j <= rows; j++) {
    const y = y1 - (y1 - y0) * j / rows, s = section(y);
    if (j) along += (y1 - y0) / rows * SCALE_COLS / girth(s);
    for (let i = 0; i <= cols; i++) { const v = i / cols * Math.PI * 2; pos.push(s.cx + s.a * Math.cos(v), y, s.b * Math.sin(v)); uv.push(i / cols, along); }
  }
  const g = grid(pos, uv, cols, rows, new V3(0, 3.5, 0)), n = g.attributes.normal;
  for (let j = 0; j <= rows; j++) { // (the seam's two columns share one normal)
    const a = j * (cols + 1), b = a + cols, x = n.getX(a) + n.getX(b), y = n.getY(a) + n.getY(b), z = n.getZ(a) + n.getZ(b), l = Math.hypot(x, y, z);
    n.setXYZ(a, x / l, y / l, z / l); n.setXYZ(b, x / l, y / l, z / l);
  }
  return g;
}

// the mane: a hood round the back of the head in three stepped tiers, each from one side of the face to the other and
// framing it (from the front the mane is half as wide again as the face), each a thick slab flaring to a hem cut into
// pointed lappets, creased between them, their tips turned out; each tier hangs from under the one above and stands
// out less, so from the side the mane comes down the back in steps. The top one rounds over the crown; the others wrap
// the neck and the body, standing off it by `off` (at the back / at its front edges) round its section between `sec`.
// [top, hem y at the back / at its front edges, angle of its front edges from the back, lappets, depth of their points,
// thickness; the top one's plan: centre x and radii x / z at the hem]
const HOOD = [
  { top: 8.55, hem: [6.45, 6.95], span: 2.45, lobes: 6, dip: 0.4, thick: 0.22, cx: -0.3, r: [1.55, 1.55] },
  { top: 7.3, hem: [5.45, 6.0], span: 2.36, lobes: 7, dip: 0.42, thick: 0.5, off: [0.7, 0.62], sec: [5.6, 6.4] },
  { top: 6.2, hem: [4.35, 4.85], span: 2.26, lobes: 8, dip: 0.45, thick: 0.4, off: [0.48, 0.45], sec: [4.4, 5.6] },
];
function hoodTier(t, nu, nv) {
  const pos = [], uv = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const v = j / nv, th = (i / nu * 2 - 1) * t.span, f = i / nu * t.lobes, s = (f - Math.floor(f)) * 2 - 1;
    const tip = Math.pow(1 - Math.abs(s), 2.2), side = Math.abs(th) / t.span, crease = ss(0.6, 1, Math.abs(s)) * Math.sqrt(v), flap = Math.cos(s * Math.PI / 2);
    const y = lerp(t.top, lerp(t.hem[0], t.hem[1], Math.pow(side, 1.6)) - t.dip * tip, v);
    const c = Math.cos(th), sn = Math.sin(th);
    if (t.r) {
      // domed over the crown, flaring down to the hem, each flap rounded and its point turned out
      const d = 1 - Math.min(1, v / 0.38), k = Math.sqrt(1 - d * d) * (1 + 0.08 * v * v + 0.18 * tip * v * v * v + 0.03 * flap * v) * (1 - 0.1 * crease);
      pos.push(t.cx - t.r[0] * k * c, y, t.r[1] * k * sn);
    } else {
      // the body's section pushed out along its normal: the tier hugs the chest at its front edges
      const b = section(clamp(y, t.sec[0], t.sec[1])), nx = -c / b.a, nz = sn / b.b, l = Math.hypot(nx, nz);
      const off = lerp(t.off[0], t.off[1], Math.pow(side, 1.5)) * (0.7 + 0.3 * v) + 0.2 * tip * v * v * v + 0.05 * flap * v - 0.12 * crease;
      pos.push(b.cx - b.a * c + nx / l * off, y, b.b * sn + nz / l * off);
    }
    uv.push(i / nu * 3, v * 2);
  }
  return thickShell(pos, uv, nu, nv, new V3(-0.2, (t.top + t.hem[0]) / 2, 0), t.thick);
}

// the tail: out of the waves at the front of the left flank, up it, over and back down into a coil, tapering
const TAIL = [[1.32, 0.95], [1.46, 1.6], [1.38, 2.35], [1.1, 2.88], [0.62, 3.02], [0.24, 2.66], [0.24, 2.2], [0.6, 2.04], [0.84, 2.32]];
const tailR = t => lerp(0.44, 0.13, Math.pow(t, 0.8));
/** a tube along the coil, half sunk in the flank; uv as the body's, 6 columns of scales round it */
function tailGeometry(segs, radial) {
  const curve = new THREE.CatmullRomCurve3(TAIL.map(([x, y], i) => new V3(x, y, -(flank(x, y) + 0.55 * tailR(i / (TAIL.length - 1))))), false, 'centripetal');
  const g = new THREE.TubeGeometry(curve, segs, 1, radial, false), p = g.attributes.position, uv = g.attributes.uv, c = new V3();
  let along = 0;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, r = tailR(t);
    curve.getPointAt(t, c);
    if (i) along += curve.getLength() / segs * 6 / (2 * Math.PI * r);
    for (let j = 0; j <= radial; j++) {
      const k = i * (radial + 1) + j;
      p.setXYZ(k, c.x + (p.getX(k) - c.x) * r, c.y + (p.getY(k) - c.y) * r, c.z + (p.getZ(k) - c.z) * r);
      uv.setXY(k, j / radial * 6 / SCALE_COLS, along);
    }
  }
  return g;
}
/** the tail's fin: a fan of ridged rays from the coil up and back across the flank, its edge scalloped ray by ray */
function tailFin(nu, nv) {
  const F = [0.66, 2.86], rays = 9, pos = [], uv = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const u = i / nu, v = j / nv, f = u * rays, s = (f - Math.floor(f)) * 2 - 1, ray = Math.pow(1 - Math.abs(s), 1.5);
    const a = lerp(1.42, 2.72, u), r = 1.62 * v * (1 + 0.08 * ray * v);
    const x = F[0] + r * Math.cos(a), y = F[1] + r * Math.sin(a);
    pos.push(x, y, -(flank(x, y) + 0.1 + 0.08 * ray * Math.sqrt(v)));
    uv.push(u * 2, v);
  }
  return thickShell(pos, uv, nu, nv, new V3(F[0], F[1], 0), 0.12);
}

// the face is scaled up by FACE_S round FACE (and nudged forward); the jet leaves the mouth between the fangs
const FACE = new V3(0.9, 7.45, 0), FACE_S = 1.16;
const MOUTH = new V3(1.86, 6.92, 0).sub(FACE).add(new V3(0.08, 0, 0)).multiplyScalar(FACE_S).add(FACE);

/**
 * One statue in its local frame, pieces per material: { stone: [], body: [], dark: [] } (indexed geometries; the
 * stone's carry `tile`, the base of waves its mosaic). lod 1: the hero's tessellation; lower for the cub (2 m tall).
 */
function merlionPieces(lod) {
  const P = { stone: [waveBase(lod)], body: [], dark: [] };
  const q = n => Math.max(3, Math.round(n * lod));
  const sph = q(22), small = q(12);
  const mirror = f => { for (const s of [-1, 1]) f(s); };

  // ---- the fish: body, tail and fin, the pectoral fin before the chest (two lobes pressed together)
  P.body.push(bodyGeometry(q(44), q(48)), tailGeometry(q(40), q(10)));
  P.stone.push(tailFin(q(36), q(8)));
  mirror(s => P.stone.push(pectoralLobe(s, q(36), q(6))));

  // ---- the head: skull, brow, eyes, the long muzzle and its whisker pads, the mouth wide open on its fangs, ears
  // (modelled a little small and scaled up round FACE below)
  const s0 = P.stone.length, d0 = P.dark.length;
  P.stone.push(ell([0.35, 7.55, 0], 1.05, 0.95, 0.95, sph));            // skull
  P.stone.push(ell([0.98, 8.0, 0], 0.5, 0.34, 0.74, sph));              // forehead
  P.stone.push(ell([1.46, 7.86, 0], 0.48, 0.27, 0.3, small, [0, 0, -0.35])); // bridge of the nose
  P.stone.push(ell([1.68, 7.7, 0], 0.18, 0.17, 0.42, small));           // nose, broad and flat
  P.stone.push(ell([1.24, 6.5, 0], 0.56, 0.25, 0.5, sph));              // lower jaw...
  P.stone.push(ell([1.52, 6.5, 0], 0.3, 0.19, 0.32, small));            // ...and chin
  P.dark.push(ell([1.5, 6.86, 0], 0.44, 0.28, 0.42, small));            // the open mouth
  mirror(s => {
    P.stone.push(ell([1.16, 8.16, s * 0.38], 0.3, 0.14, 0.34, small, [s * 0.3, 0, 0])); // brow ridge, frowning in
    P.stone.push(ell([1.2, 8.03, s * 0.43], 0.13, 0.15, 0.15, small));                  // eyeball in its socket
    P.dark.push(ell([1.31, 8.03, s * 0.46], 0.05, 0.075, 0.065, q(8)));                  // pupil
    P.stone.push(ell([1.48, 7.36, s * 0.42], 0.4, 0.28, 0.42, sph));                   // whisker pad, the cheeks broad
    P.stone.push(ell([1.68, 7.13, s * 0.32], 0.3, 0.14, 0.33, small));                  // upper lip
    P.dark.push(ell([1.92, 7.66, s * 0.16], 0.06, 0.05, 0.09, q(8)));                    // nostril
    P.stone.push(ell([0.5, 8.32, s * 0.82], 0.12, 0.2, 0.14, small, [s * 0.5, 0, -0.2])); // ear, small and rounded, at the face's corner
    // fangs: two down from the upper jaw, two up from the lower
    for (const [x, y, z, len, dir] of [[1.8, 7.06, 0.22, 0.19, -1], [1.64, 6.68, 0.2, 0.14, 1]]) {
      const f = new THREE.ConeGeometry(0.05, len, q(6), 1, true);
      if (dir < 0) f.rotateX(Math.PI);
      P.stone.push(f.translate(x, y + dir * len / 2, s * z));
    }
  });
  const face = new THREE.Matrix4().makeTranslation(FACE.x, FACE.y, 0).scale(new V3(FACE_S, FACE_S, FACE_S)).multiply(new THREE.Matrix4().makeTranslation(-FACE.x + 0.08, -FACE.y, 0));
  for (const g of [...P.stone.slice(s0), ...P.dark.slice(d0)]) g.applyMatrix4(face);
  // ---- the mane's hood, its two tiers
  for (const t of HOOD) P.stone.push(hoodTier(t, q(56), q(16)));
  for (const g of P.stone) if (!g.attributes.tile) g.setAttribute('tile', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count), 1));
  return P;
}

// the pectoral fin's outline (statue x, y), from its root on the chest round its scalloped tip and back
const FIN = [[1.3, 4.42], [1.48, 4.8], [1.56, 5.25], [1.6, 5.62], [1.5, 5.72], [1.38, 5.5], [1.22, 5.3], [0.95, 5.2]], FIN_ROOT = [0.95, 4.35];
/** one lobe of the pectoral fin (side s: -1 / 1): a fan from its root to the outline, fluted into six rays, opening
 * away from the other lobe and cupping outward toward its edge, given a thickness */
function pectoralLobe(s, nu, nv) {
  const curve = new THREE.SplineCurve([new THREE.Vector2(...FIN_ROOT), ...FIN.map(([x, y]) => new THREE.Vector2(x, y))]);
  const pos = [], uv = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const o = curve.getPoint(0.04 + 0.92 * i / nu), t = 0.1 + 0.9 * j / nv;
    const x = FIN_ROOT[0] + (o.x - FIN_ROOT[0]) * t, y = FIN_ROOT[1] + (o.y - FIN_ROOT[1]) * t;
    const z = s * (0.07 + 0.1 * t + 0.14 * t * t + 0.012 * t * Math.sin(i / nu * Math.PI * 12));
    pos.push(x - 0.06 * t * t, y, z); uv.push(x + z, y);
  }
  return thickShell(pos, uv, nu, nv, new V3(1.25, 5.0, -s), 0.07);
}

/** the base: a low mound of waves in blue mosaic, longer fore and aft than across: rolls of wave sweeping out from
 * under the statue and round it, rounded, a thin line of white tiles along each crest over the navy, each rounding over
 * at the rim, and rising at its front into a breaking crest. uv: metres across its surface (each ring a whole
 * number of tiles round, no seam); `tile`: 1 + how white the tiles are there (see MOSAIC_GLSL). */
const ROLLS = 15;
function waveBase(lod) {
  const nr = Math.max(10, Math.round(30 * lod)), na = Math.max(30, Math.round(ROLLS * 8 * lod)), pos = [], white = [];
  for (let j = 0; j <= nr; j++) for (let i = 0; i <= na; i++) {
    const r = j / nr, a = i / na * Math.PI * 2, front = Math.exp(-Math.pow(Math.atan2(Math.sin(a), Math.cos(a)) / 0.55, 2));
    const crest = 0.55 * front * ss(0.5, 0.82, r) * (1 - ss(0.86, 1, r));
    // a roll's section: round-topped, pinched into a groove where it meets the next; each sweeps round as it runs out
    const f = a / (Math.PI * 2) * ROLLS + 1.4 * r * r, roll = Math.pow(Math.abs(Math.cos(Math.PI * (f - Math.round(f)))), 0.7);
    const plan = r * (1 + 0.05 * Math.sin(a * 3 + 0.4) + 0.035 * roll * ss(0.7, 1, r));
    // the mound rounds over at the rim, roll by roll
    const y = 0.7 * Math.pow(Math.max(0, 1 - Math.pow(r, 3)), 0.45) + 0.2 * (roll - 0.6) * ss(0.12, 0.45, r) * (1 - 0.5 * ss(0.85, 1, r)) + crest;
    pos.push(0.3 + 3.3 * plan * Math.cos(a), Math.max(0, y), 2.4 * plan * Math.sin(a));
    white.push(Math.max(ss(0.93, 0.99, roll) * ss(0.2, 0.45, r) * (1 - ss(0.88, 0.97, r)), ss(0.45, 0.55, crest)));
  }
  // uv: distance along each ring (scaled to a whole number of tiles) and down each spoke
  const P = (i, j) => (j * (na + 1) + i) * 3, d = (p, q) => Math.hypot(pos[p] - pos[q], pos[p + 1] - pos[q + 1], pos[p + 2] - pos[q + 2]);
  const uv = new Float32Array((nr + 1) * (na + 1) * 2), down = new Float32Array(na + 1);
  for (let j = 0; j <= nr; j++) {
    let L = 0; const along = [0];
    for (let i = 1; i <= na; i++) along.push(L += d(P(i, j), P(i - 1, j)));
    const k = L > 0 ? Math.max(1, Math.round(L / TILE)) * TILE / L : 0;
    for (let i = 0; i <= na; i++) {
      if (j) down[i] += d(P(i, j), P(i, j - 1));
      uv[(j * (na + 1) + i) * 2] = along[i] * k; uv[(j * (na + 1) + i) * 2 + 1] = down[i];
    }
  }
  const g = grid(pos, uv, na, nr, new V3(0.3, -1, 0));
  g.setAttribute('tile', new THREE.Float32BufferAttribute(white.map(w => 1 + w), 1));
  return g;
}

/**
 * The statues' water jets, all of them one ribbon mesh and one Points. The stream is a ribbon along the arc turned to
 * face the camera (never under ~1.5 px wide, fainter by as much as it was widened): a clear glassy rope at the mouth,
 * bright at its edges, turning white and aerated as it falls, with glints running down it. Where it lands, a churned
 * patch of foam on the water (a flat quad in the same mesh) and a burst of spray: the Points are droplets thrown up
 * from the landing point and a drifting mist, plus a few drops shed along the arc. Lit like the scene by day; at night
 * the deck's uplights shine up the stream (uGlow: their colour), so the fountain glows in it and the foam with it.
 * jets: [{ mouth, v0 (world space), count, size, water }]
 */
function waterJets(jets, uGlow) {
  const total = jets.reduce((n, j) => n + j.count, 0);
  const seeds = new Float32Array(total * 4), launch = new Float32Array(total * 4), vel = new Float32Array(total * 4), drop = new Float32Array(total * 2);
  const R = rng(3), arcs = [];
  const pos = [], tang = [], rib = [], idx = [];
  let i = 0;
  for (const { mouth, v0, count, size, water } of jets) {
    const tLand = (v0.y + Math.sqrt(v0.y * v0.y + 2 * 9.81 * (mouth.y - water))) / 9.81;
    for (let k = 0; k < count; k++, i++) {
      seeds.set([R(), R() * 2 - 1, R() * 2 - 1, R()], i * 4);
      launch.set([mouth.x, mouth.y, mouth.z, size], i * 4);
      vel.set([v0.x, v0.y, v0.z, tLand], i * 4);
      drop.set([0.06 * size / 0.55, water], i * 2);
    }
    // the stream: SEG sections along the arc, two vertices each (rib: along 0..1, side -1 / 1, width in metres)
    const SEG = 36, b0 = pos.length / 3;
    for (let k = 0; k <= SEG; k++) {
      const t = k / SEG, tt = t * tLand, p = [mouth.x + v0.x * tt, mouth.y + v0.y * tt - 4.905 * tt * tt, mouth.z + v0.z * tt];
      const d = new THREE.Vector3(v0.x, v0.y - 9.81 * tt, v0.z).normalize(), w = lerp(0.16, 0.5, Math.pow(t, 1.4)) * size / 0.55;
      for (const side of [-1, 1]) { pos.push(...p); tang.push(d.x, d.y, d.z); rib.push(t, side, w); }
      if (k < SEG) { const a = b0 + k * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      arcs.push(new THREE.Vector3(...p));
    }
    // the foam where it lands (rib.x 2: a flat patch, rib.yz its local -1..1)
    const end = arcs[arcs.length - 1], fr = 1.7 * size / 0.55, b1 = pos.length / 3;
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { pos.push(end.x + u * fr, water + 0.03, end.z + v * fr); tang.push(0, 1, 0); rib.push(2, u, v); }
    idx.push(b1, b1 + 2, b1 + 1, b1, b1 + 3, b1 + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(total * 3), 3));
  g.setAttribute('seed', new THREE.Float32BufferAttribute(seeds, 4));
  g.setAttribute('launch', new THREE.Float32BufferAttribute(launch, 4));
  g.setAttribute('vel', new THREE.Float32BufferAttribute(vel, 4));
  g.setAttribute('drop', new THREE.Float32BufferAttribute(drop, 2));
  // (positions come from the shader: bound the arcs and their splashes for culling)
  g.boundingSphere = new THREE.Sphere().setFromPoints(arcs); g.boundingSphere.radius += 4;
  // what lights the water: the sky by day; at night the uplights' colour, brightest at the mouth over the deck and
  // fading as the stream falls away from them over the bay
  const LIGHT = /* glsl */`vec3 jetLight(float along) { return mix(vec3(0.86, 0.93, 1.0), uGlow * (1.0 - 0.6 * along), uNight); }`;
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uTime: U.time, uNight: U.night, uPxH: { value: 1000 }, uGlow },
    vertexShader: /* glsl */`
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute vec4 seed, launch, vel; attribute vec2 drop; uniform float uTime, uPxH;
      varying float vA, vGlint, vAlong;
      void main() {
        float tLand = vel.w, water = drop.y;
        vec3 land = launch.xyz + vel.xyz * tLand + vec3(0.0, -4.905, 0.0) * tLand * tLand;
        vec3 p; float size;
        vGlint = step(0.9, fract(seed.w * 17.0 + uTime * (0.6 + seed.x)));
        if (seed.w < 0.3) {
          // a drop shed along the arc, drifting off it a little
          float t = fract(uTime / tLand * 0.8 + seed.x) * tLand;
          p = launch.xyz + (vel.xyz + vec3(seed.y, seed.z * 0.5, seed.y * seed.z) * drop.x * 4.0) * t + vec3(0.0, -4.905, 0.0) * t * t;
          size = launch.w * 0.18; vA = 0.5 * (1.0 - smoothstep(0.85, 1.0, t / tLand)); vAlong = t / tLand;
        } else {
          // the burst where it lands: droplets thrown up and out (back the way the stream came, mostly), and mist
          bool mist = seed.w > 0.8;
          float life = mist ? 1.6 : 0.85, t = fract(uTime / life + seed.x) * life;
          vec3 back = -normalize(vec3(vel.x, 0.0, vel.z));
          vec3 v = vec3(seed.y * 1.6 + back.x * 0.9, 1.6 + 2.2 * fract(seed.w * 7.3), seed.z * 1.6 + back.z * 0.9) * (launch.w / 0.55);
          if (mist) v *= vec3(0.6, 0.35, 0.6);
          p = land + v * t + vec3(0.0, mist ? -0.6 : -4.905, 0.0) * t * t;
          p.y = max(p.y, water + 0.02);
          size = launch.w * (mist ? 0.9 + 1.6 * t : 0.16);
          vA = (mist ? 0.16 : 0.55) * (1.0 - t / life); vAlong = 1.0;
        }
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        // never under 1.5 px: a drop smaller than a pixel gives up alpha in proportion (no sparkle on a phone)
        float px = size * projectionMatrix[1][1] * 0.5 * uPxH / -mv.z;
        gl_PointSize = max(1.5, px); vA *= min(1.0, px / 1.5);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */`
      #include <logdepthbuf_pars_fragment>
      varying float vA, vGlint, vAlong; uniform float uNight; uniform vec3 uGlow;
      ${LIGHT}
      void main() {
        #include <logdepthbuf_fragment>
        vec2 c = gl_PointCoord - 0.5; float d = dot(c, c);
        if (d > 0.25) discard;
        float a = (1.0 - d * 4.0) * vA * (1.0 + vGlint);
        gl_FragColor = vec4(jetLight(vAlong) * (1.05 + 1.4 * vGlint), a);
      }`,
  });
  const pts = new THREE.Points(g, mat);
  const ribbon = new THREE.BufferGeometry();
  ribbon.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  ribbon.setAttribute('tang', new THREE.Float32BufferAttribute(tang, 3));
  ribbon.setAttribute('rib', new THREE.Float32BufferAttribute(rib, 3));
  ribbon.setIndex(idx);
  ribbon.computeBoundingSphere();
  const streamMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { uTime: U.time, uNight: U.night, uPxH: { value: 1000 }, uGlow },
    vertexShader: /* glsl */`#include <common>
      #include <logdepthbuf_pars_vertex>
      attribute vec3 tang, rib; uniform float uPxH;
      varying vec3 vRib; varying float vCover;
      void main(){
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vRib = rib; vCover = 1.0;
        if (rib.x < 1.5) {
          // across the stream, square to the view: at least 1.5 px wide, the coverage it really has kept in alpha
          vec3 across = normalize(cross((modelViewMatrix * vec4(tang, 0.0)).xyz, mv.xyz));
          float px = 2.0 * -mv.z / (projectionMatrix[1][1] * uPxH), w = max(rib.z, 1.5 * px);
          vCover = rib.z / w;
          mv.xyz += across * rib.y * w * 0.5;
        }
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */`#include <logdepthbuf_pars_fragment>
      varying vec3 vRib; varying float vCover; uniform float uTime, uNight; uniform vec3 uGlow;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1.0, 0.0)), f.x), mix(h(i + vec2(0.0, 1.0)), h(i + vec2(1.0, 1.0)), f.x), f.y); }
      ${LIGHT}
      void main(){
        #include <logdepthbuf_fragment>
        if (vRib.x > 1.5) {
          // the foam: a churned ring round where the stream hits, flickering
          vec2 q = vRib.yz; float r = length(q);
          float n = h(floor(q * 7.0) + floor(uTime * 9.0) * vec2(0.37, 0.71));
          float a = smoothstep(1.0, 0.45, r) * (0.18 + 0.4 * n) * (0.6 + 0.4 * smoothstep(0.0, 0.5, r));
          gl_FragColor = vec4(jetLight(1.0) * 1.1, a);
          return;
        }
        float t = vRib.x, s = vRib.y, edge = smoothstep(0.45, 1.0, abs(s));
        // aerated streaks racing down it (more the further it falls) and glints, soft value noise long along the
        // stream; where its cells are under a pixel they give way to their average (no shimmer)
        float cells = t * 70.0 - uTime * 22.0, sub = smoothstep(0.4, 1.0, fwidth(t * 70.0));
        float streak = mix(smoothstep(0.58 - 0.3 * t, 0.95, noise(vec2(s * 2.0 + 3.0, cells))), 0.2 + 0.2 * t, sub);
        float glint = smoothstep(0.9, 0.98, noise(vec2(s * 5.0 + 9.0, cells * 1.7 + 31.0))) * (1.0 - sub);
        float a = (0.1 + 0.45 * edge + 0.4 * streak * (0.35 + t)) * (1.0 - 0.4 * smoothstep(0.92, 1.0, t)) + 0.6 * glint;
        gl_FragColor = vec4(jetLight(t) * (1.0 + 0.5 * edge + 0.5 * streak + 1.6 * glint), min(a, 1.0) * vCover);
      }`,
  });
  const stream = new THREE.Mesh(ribbon, streamMat);
  // the render target being drawn (main or reflection) sets the pixel size
  const size = new THREE.Vector2(), pxH = r => { const rt = r.getRenderTarget(); return rt ? rt.height : r.getDrawingBufferSize(size).y; };
  pts.onBeforeRender = r => { mat.uniforms.uPxH.value = pxH(r); };
  stream.onBeforeRender = r => { streamMat.uniforms.uPxH.value = pxH(r); };
  const grp = new THREE.Group(); grp.add(pts, stream);
  return grp;
}

function graniteTexture() {
  const t = canvasTexture(256, 256, (ctx, w, h) => {
    const r = rng(41), n = 4, sz = w / n;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const v = 200 + Math.floor(r() * 22), tint = Math.floor(r() * 8);
      ctx.fillStyle = `rgb(${v},${v - 3 - tint},${v - 10 - tint})`; ctx.fillRect(x * sz, y * sz, sz, sz);
      for (let k = 0; k < 90; k++) { const g = 150 + Math.floor(r() * 90); ctx.fillStyle = `rgba(${g},${g - 6},${g - 12},0.35)`; ctx.fillRect(x * sz + r() * sz, y * sz + r() * sz, 1.5, 1.5); }
    }
    ctx.strokeStyle = 'rgba(96,90,82,0.85)'; ctx.lineWidth = 2;
    for (let i = 0; i <= n; i++) { ctx.beginPath(); ctx.moveTo(i * sz, 0); ctx.lineTo(i * sz, h); ctx.stroke(); ctx.beginPath(); ctx.moveTo(0, i * sz); ctx.lineTo(w, i * sz); ctx.stroke(); }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

// Merlion Park is an open granite promontory (the statue at its tip, the viewing pier in front), not a lawn: paving
// over the land of the site, with the grove kept back on the Fullerton side (the clearing below keeps trees off it).
const PLAZA = { x: 604, z: 18, r: 40, west: 571 };
const onPlaza = (x, z) => x >= PLAZA.west && (x - PLAZA.x) ** 2 + (z - PLAZA.z) ** 2 < PLAZA.r * PLAZA.r;
function plazaGeometry(isWater) {
  const pos = [], uv = [], idx = [], y = 0.07, cell = 0.5, tile = 2.4;
  const quad = (x0, x1, z0, z1) => {
    const b = pos.length / 3;
    pos.push(x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1);
    uv.push(x0 / tile, z0 / tile, x1 / tile, z0 / tile, x1 / tile, z1 / tile, x0 / tile, z1 / tile);
    idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
  };
  for (let z = PLAZA.z - PLAZA.r; z < PLAZA.z + PLAZA.r; z += cell) {
    let run = null; // runs of paved cells along x become one quad
    for (let x = PLAZA.west; x <= PLAZA.x + PLAZA.r; x += cell) {
      // the paving meets the granite coping the ground draws along the waterline (0.75 m wide), over its quay wall
      const cx = x + cell / 2, cz = z + cell / 2, e = 0.75;
      const paved = x < PLAZA.x + PLAZA.r && onPlaza(cx, cz) && !isWater(cx, cz) && !isWater(cx + e, cz) && !isWater(cx - e, cz) && !isWater(cx, cz + e) && !isWater(cx, cz - e);
      if (paved && run === null) run = x;
      else if (!paved && run !== null) { quad(run, x, z, z + cell); run = null; }
    }
  }
  if (!idx.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, i) => i % 3 === 1 ? 1 : 0), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

// the uplights' colours at night: a warm white key on the face, and coloured washes from either side and behind that
// drift slowly round the wheel, each out of step with the others
const KEY = new THREE.Color(1.0, 0.86, 0.7);
const WHEEL = [0.92, 0.76, 0.55, 0.47, 0.1, 0.0].map(h => new THREE.Color().setHSL(h, 0.9, 0.55));
function wheelColour(t, out) {
  const n = WHEEL.length, f = ((t % n) + n) % n, i = Math.floor(f);
  return out.copy(WHEEL[i]).lerp(WHEEL[(i + 1) % n], smooth(Math.min(1, (f - i) * 1.6)));
}

// The park's south side by the water, where OSM's kiosk (a 12 m slab) stood: three low granite steps to sit on,
// facing the bay, and a small kiosk behind them. Local frame: +x toward the bay, z along the steps.
const KIOSK_SLAB = 7707, STEPS = { x: 613.4, z: 54.3, yaw: -0.32, len: 14 };
function southSteps(B, granite, mats) {
  const F = frameFromAngle(STEPS.x, STEPS.z, STEPS.yaw), colliders = [];
  const box = (mat, w, h, d, x, y, z) => B.add(mat, new THREE.BoxGeometry(w, h, d).translate(x, y, z), F);
  for (let k = 0; k < 3; k++) {
    const h = 0.42 * (k + 1), x = 1.8 - 1.8 * k;
    box(granite, 1.8, h + 0.3, STEPS.len, x, h / 2 - 0.15, 0);
    const c = new THREE.Vector3(x, h / 2, 0).applyMatrix4(F);
    colliders.push({ type: 'box', center: [c.x, c.y, c.z], half: [0.9, h / 2, STEPS.len / 2], yaw: STEPS.yaw });
  }
  // the kiosk: a cream box under an overhanging roof, its counter window toward the bay under a teal awning
  const kx = -5.6, kz = 3.4;
  box(mats.wall, 3.0, 2.7, 2.4, kx, 1.35, kz);
  box(mats.roof, 3.9, 0.22, 3.3, kx, 2.81, kz);
  box(mats.dark, 0.06, 0.95, 1.9, kx + 1.51, 1.45, kz);
  box(mats.wall, 0.4, 0.08, 2.1, kx + 1.7, 0.96, kz);
  B.add(mats.awning, new THREE.BoxGeometry(0.9, 0.05, 2.3).rotateZ(-0.3).translate(kx + 1.9, 2.25, kz), F);
  const c = new THREE.Vector3(kx, 1.35, kz).applyMatrix4(F);
  colliders.push({ type: 'box', center: [c.x, c.y, c.z], half: [1.5, 1.35, 1.2], yaw: STEPS.yaw });
  return colliders;
}

/** the back of the park, by One Fullerton: rain trees in raised granite beds every 12 m, a bench facing the statue
 * between each two and a bin (street furniture the city builder sets out: [kind, x, z, yaw, h]) */
function parkFurniture(isWater) {
  const out = [], dry = (x, z, r) => [0, 1, 2, 3, 4, 5, 6, 7].every(k => !isWater(x + Math.cos(k * Math.PI / 4) * r, z + Math.sin(k * Math.PI / 4) * r));
  const x = PLAZA.west + 8;
  for (let z = PLAZA.z; z <= PLAZA.z + 24; z += 12) {
    if (onPlaza(x, z) && dry(x, z, 4)) out.push(['treeBed', x, z, 0, ((z * 0.37) % 1 + 1) % 1]);
    if (onPlaza(x + 2.4, z + 6) && dry(x + 2.4, z + 6, 2)) out.push(['bench', x + 2.4, z + 6, Math.PI / 2, 0], ['bin', x + 2.4, z + 7.4, 0, 0.2]);
  }
  return out;
}

export function buildMerlion(city, quality, renderer, env = {}) {
  const statues = [
    // the hero statue a touch over life size (8.6 m -> ~10.8 m): read from across the bay against the CBD behind it
    { x: 612.5, z: 22.5, yaw: -0.12, scale: 1.25, name: 'Merlion', id: 'merlion', water: WATER_LEVEL, hero: true },
    { x: 590, z: 22.4, yaw: -0.05, scale: 0.26, name: 'Merlion Cub', id: 'merlion_cub', water: 0.6 },
  ];
  const frameOf = s => frameFromAngle(s.x, s.z, s.yaw, s.hero ? 0.02 : 0.6).multiply(new THREE.Matrix4().makeScale(s.scale, s.scale, s.scale));
  // uplights set in the deck in front of each statue (local: +x is where it faces), aimed up at it; [x, z, strength,
  // phase on the colour wheel (null: the warm key)]
  const lamps = [], cols = [], phases = [];
  for (const s of statues) {
    const F = frameOf(s);
    const set = s.hero ? [[3.9, -2.4, 0.42, 0], [4.2, 0, 0.15, null], [3.9, 2.4, 0.42, 0.7], [-3.6, 0, 0.16, 1.4]] : [[4.2, 0, 0.12, 1.2]];
    for (const [x, z, w, ph] of set) {
      const p = new THREE.Vector3(x, 0.2, z).applyMatrix4(F);
      lamps.push(new THREE.Vector4(p.x, p.y, p.z, w)); cols.push(new THREE.Color().copy(ph === null ? KEY : WHEEL[0])); phases.push(ph);
    }
  }
  const tex = stoneTexture();
  const body = floodlit(tex, lamps, cols, { base: 0xe9e5dc, rough: 0.6, scales: true });
  const stone = floodlit(tex, lamps, cols, { base: 0xe6e1d6, rough: 0.7, mosaic: true });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2c2a27, roughness: 0.9 });
  const plinth = new THREE.MeshStandardMaterial({ color: 0x5e5a54, roughness: 0.85 }); // dark granite
  const group = new THREE.Group(); group.name = 'Merlion';
  const pois = [], colliders = [];
  const parts = { stone: [], body: [] }, B = new Bucket(), jets = []; // both statues: one draw per material, one for their jets
  for (const s of statues) {
    const F = frameOf(s), P = merlionPieces(s.hero ? 1 : 0.45);
    for (const k of ['stone', 'body']) for (const g of P[k]) parts[k].push(g.applyMatrix4(F));
    for (const g of P.dark) B.add(dark, g, F);
    // platform the statue stands on (main merlion: semicircular viewing deck at the water's edge)
    if (s.hero) {
      const deck = new THREE.CylinderGeometry(4.2, 4.4, 1.8, 32); deck.translate(0, -0.9 + 0.02, 0); B.add(plinth, deck, F);
    } else {
      const ped = new THREE.CylinderGeometry(2.6, 2.8, 2.2, 20); ped.translate(0, -1.1, 0); B.add(plinth, ped, F);
      const basin = new THREE.TorusGeometry(5.5, 0.35, 6, 32); basin.rotateX(Math.PI / 2); basin.translate(6, -2.4, 0); B.add(plinth, basin, F);
    }
    // jet in world space
    const dir = new THREE.Vector3(Math.cos(s.yaw), 0, -Math.sin(s.yaw));
    jets.push({
      mouth: MOUTH.clone().applyMatrix4(F), v0: dir.multiplyScalar(7.2 * Math.sqrt(s.scale)).add(new THREE.Vector3(0, 1.6 * Math.sqrt(s.scale), 0)),
      count: s.hero ? 280 : 70, size: s.hero ? 0.55 : 0.35, water: s.hero ? WATER_LEVEL : 0.1,
    });
    pois.push({ id: s.id, name: s.name, x: s.x, y: 0, z: s.z });
    colliders.push({ type: 'cylinder', center: [s.x, 4.3 * s.scale, s.z], radius: 2.5 * s.scale, halfHeight: 4.3 * s.scale });
  }
  colliders.push(...southSteps(B, new THREE.MeshStandardMaterial({ color: 0xa39e95, roughness: 0.8 }), {
    wall: new THREE.MeshStandardMaterial({ color: 0xebe5d6, roughness: 0.7 }), roof: new THREE.MeshStandardMaterial({ color: 0x4c5054, roughness: 0.6 }),
    dark, awning: new THREE.MeshStandardMaterial({ color: 0x2b7b80, roughness: 0.6 }),
  }));
  const sculpture = [];
  for (const [k, mat] of [['stone', stone], ['body', body]]) {
    const g = mergeGeometries(parts[k], false);
    g.computeBoundingSphere(); g.computeBoundingBox();
    const m = new THREE.Mesh(g, mat);
    m.name = 'merlion'; m.castShadow = m.receiveShadow = true; m.matrixAutoUpdate = false;
    sculpture.push(m);
  }
  for (const m of [...sculpture, ...B.build({ name: 'merlion' })]) group.add(m);
  const glow = { value: new THREE.Color() };
  group.add(waterJets(jets, glow));
  const plaza = env.isWater && plazaGeometry(env.isWater);
  if (plaza) {
    const m = new THREE.Mesh(plaza, new THREE.MeshStandardMaterial({ map: graniteTexture(), roughness: 0.78, metalness: 0 }));
    m.name = 'merlion_plaza'; m.receiveShadow = true; group.add(m);
  }

  // the uplights' colours drift (a hue step every ~9 s); the jet takes the mean of the hero's lamps
  const SPEED = 1 / 9;
  function update() {
    if (U.night.value <= 0.01) return;
    const t = U.time.value * SPEED;
    phases.forEach((ph, i) => { if (ph !== null) wheelColour(t + ph, cols[i]); });
    const hero = cols.slice(0, 4);
    glow.value.setRGB(0, 0, 0); for (const c of hero) glow.value.add(c); glow.value.multiplyScalar(0.62 / hero.length);
  }
  update();

  // (the park's own trees, in their beds, are the only ones left standing on it)
  const furniture = env.isWater ? parkFurniture(env.isWater) : [], beds = furniture.filter(f => f[0] === 'treeBed');
  return {
    group, colliders, pois, update,
    clearings: [{ x: PLAZA.x, z: PLAZA.z, r: PLAZA.r, inside: (x, z) => x >= PLAZA.west - 2 && !beds.some(b => Math.hypot(b[1] - x, b[2] - z) < 0.5) }],
    exclusions: [circlePoly(612.5, 22.5, 5, 12), ...exclusionsForBuildings(city.buildings.filter(b => b.id === KIOSK_SLAB))],
    reflective: group.children.filter(c => c.isMesh),
    furniture,
  };
}
