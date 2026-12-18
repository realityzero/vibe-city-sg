// The Merlion (8.6 m, Lim Nang Seng, 1972): a lion's head with its mouth open in a compact mane of scroll curls (rows
// of them hugging the face, over the crown and down the nape), on a scaled fish body that rises out of curling waves,
// bends back at its foot and lifts its tail behind; it spouts a jet into Marina Bay. Plus the 2 m Merlion cub behind
// it, the same model at a lower tessellation. The sculpture is indexed geometry, one draw per material for both.
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { THREE, U, Bucket, canvasTexture, rng, lerp, smooth, circlePoly, frameFromAngle } from './common.js';
import { WATER_LEVEL } from '../../core/constants.js';

const V3 = THREE.Vector3;

// the head, mane, fins and waves: cement-fondu skin, faintly mottled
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
const SCALE_COLS = 26, SCALE_ROW = 0.55, SCALE_R = 0.8, SCALE_DEPTH = 0.05;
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

/**
 * The statues' stone, floodlit at night by lamps set in the deck in front of them (lamps: Vector4s, world position and
 * strength; cols: their colours, cycled by update()): each surface lit by how squarely it faces them, falling off with
 * distance — chest, face and jaw bright, the crown of the mane and the back in shadow — rather than glowing evenly.
 */
function floodlit(map, lamps, cols, { base = 0xffffff, rough = 0.62, scales = false } = {}) {
  const mat = new THREE.MeshStandardMaterial({ color: base, map, roughness: rough, emissive: 0xffffff, emissiveMap: map });
  mat.onBeforeCompile = sh => {
    sh.uniforms.uNight = U.night; sh.uniforms.uLamps = { value: lamps }; sh.uniforms.uLampCol = { value: cols };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFlP, vFlN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFlP = (modelMatrix * vec4(transformed, 1.0)).xyz; vFlN = mat3(modelMatrix) * objectNormal;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uNight; uniform vec4 uLamps[${lamps.length}]; uniform vec3 uLampCol[${lamps.length}]; varying vec3 vFlP, vFlN;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\nvec3 flN = normalize(vFlN);${scales ? SCALES_GLSL : ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  vec3 k = vec3(0.02);
  for (int i = 0; i < ${lamps.length}; i++) { vec3 d = uLamps[i].xyz - vFlP; float r = length(d); k += uLampCol[i] * (uLamps[i].w * max(dot(flN, d / r), 0.0) / (1.0 + r * r * 0.018)); }
  totalEmissiveRadiance *= uNight * k;
}`);
  };
  mat.customProgramCacheKey = () => 'lmflood2' + lamps.length + (scales ? 's' : '');
  return mat;
}

// ---------------------------------------------------------------- the sculpture's pieces (indexed geometry)
/** an ellipsoid (radii rx, ry, rz) at c, turned by Euler angles e */
function ell(c, rx, ry, rz, seg, e = null) {
  const g = new THREE.SphereGeometry(1, seg, Math.max(6, Math.round(seg * 0.66)));
  g.scale(rx, ry, rz);
  if (e) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...e)));
  return g.translate(c[0], c[1], c[2]);
}

/**
 * A scroll curl in its own frame (the mane's locks, the waves' crests): a tube coiled `turns` times inward and rising
 * into a domed spiral, the coil in the xz plane and y out of the surface it sits on, both ends rounded off. Unit size:
 * the coil's outer radius is 1 and it stands ~1 proud of its base. hand: 1 / -1 for the mirror image.
 */
function curlGeometry(segs, radial, hand = 1, turns = 1.35, T = 0.5) {
  const th1 = turns * Math.PI * 2, pos = [], nor = [], uv = [], idx = [];
  const centre = (t, out) => { const th = t * th1 * hand, rho = 1 - 0.8 * t; return out.set(rho * Math.cos(th), T * (0.6 + 1.25 * Math.sin(t * Math.PI / 2)), rho * Math.sin(th)); };
  const radius = t => T * (1 - 0.62 * t);
  const P = new V3(), A = new V3(), Bv = new V3(), Tg = new V3(), S = new V3(), W = new V3(), up = new V3(0, 1, 0);
  const frame = t => { centre(Math.min(1, t + 0.005), A); centre(Math.max(0, t - 0.005), Bv); Tg.subVectors(A, Bv).normalize(); S.crossVectors(Tg, up).normalize(); W.crossVectors(S, Tg); centre(t, P); };
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, r = radius(t);
    frame(t);
    for (let j = 0; j <= radial; j++) {
      const v = j / radial * Math.PI * 2, c = Math.cos(v), s = Math.sin(v);
      const nx = S.x * c + W.x * s, ny = S.y * c + W.y * s, nz = S.z * c + W.z * s;
      pos.push(P.x + nx * r, P.y + ny * r, P.z + nz * r); nor.push(nx, ny, nz); uv.push(j / radial, t * turns);
    }
  }
  for (let i = 0; i < segs; i++) for (let j = 0; j < radial; j++) { const a = i * (radial + 1) + j, b = a + radial + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  // round ends: a point a radius past each end section
  for (const [t, ring, dir] of [[1, segs * (radial + 1), 1], [0, 0, -1]]) {
    frame(t);
    const tip = pos.length / 3, r = radius(t);
    pos.push(P.x + Tg.x * r * dir, P.y + Tg.y * r * dir, P.z + Tg.z * r * dir); nor.push(Tg.x * dir, Tg.y * dir, Tg.z * dir); uv.push(0.5, t * turns);
    for (let j = 0; j < radial; j++) dir > 0 ? idx.push(ring + j, tip, ring + j + 1) : idx.push(ring + j + 1, tip, ring + j);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

const _ref = new V3(), _t1 = new V3(), _t2 = new V3(), _n = new V3(), _m = new THREE.Matrix4();
/** a curl template placed at p, its face along n (spun by `spin` about it), its outer radius `size` */
function placeCurl(tpl, p, n, size, spin) {
  _n.copy(n).normalize();
  _ref.set(0, 1, 0); if (Math.abs(_n.y) > 0.9) _ref.set(1, 0, 0);
  _t1.crossVectors(_ref, _n).normalize().applyAxisAngle(_n, spin);
  _t2.crossVectors(_t1, _n);
  _m.makeBasis(_t1, _n, _t2).scale(new V3(size, size, size)).setPosition(p);
  return tpl.clone().applyMatrix4(_m);
}

/** the body: a tube along the spine (x, y pairs in the statue's plane), section radius r(s) and lateral squash kz(s)
 * by arc length s 0..1; uv.x round it, uv.y along it in scale columns (scales shrink as the tail narrows) */
function fishBody(spine, rad, kz, segs, radial) {
  const curve = new THREE.CatmullRomCurve3(spine.map(([x, y]) => new V3(x, y, 0)), false, 'centripetal');
  const pos = [], nor = [], uv = [], idx = [], P = new V3(), Tg = new V3(), N = new V3(), Z = new V3(0, 0, 1);
  let along = 0, prev = null;
  for (let i = 0; i <= segs; i++) {
    const s = i / segs, r = rad(s), k = kz(s);
    curve.getPointAt(s, P); curve.getTangentAt(s, Tg);
    N.crossVectors(Z, Tg).normalize(); // in the statue's plane, square to the spine
    if (prev) along += P.distanceTo(prev) / (2 * Math.PI * r / SCALE_COLS);
    prev = P.clone();
    for (let j = 0; j <= radial; j++) {
      const v = j / radial * Math.PI * 2, c = Math.cos(v), sn = Math.sin(v);
      pos.push(P.x + N.x * c * r, P.y + N.y * c * r, sn * r * k);
      const nx = N.x * c * k, ny = N.y * c * k, nz = sn, l = Math.hypot(nx, ny, nz); // (an ellipse's normal)
      nor.push(nx / l, ny / l, nz / l); uv.push(j / radial, along);
    }
  }
  for (let i = 0; i < segs; i++) for (let j = 0; j < radial; j++) { const a = i * (radial + 1) + j, b = a + radial + 1; idx.push(a, a + 1, b, b, a + 1, b + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return { geo: g, curve };
}

// statue-local frame: facing +x, up +y, base on the deck at y = 0; ~8.6 m to the crown of the mane. The head and its
// mane are modelled at HEAD_S = 1 and scaled up round HEAD: a lion's head a third again as wide as the fish's body
const HEAD = new V3(0.45, 6.8, 0), HEAD_S = 1.18;
const MOUTH = new V3(HEAD.x + 1.5 * HEAD_S, HEAD.y - 0.72 * HEAD_S, 0);
// the fish: up from the neck inside the head, down the chest into the waves, bending back at the foot, the tail lifted
// behind (its fin at the end)
const SPINE = [[0.32, 6.5], [0.28, 5.5], [0.14, 4.3], [-0.06, 3.1], [-0.42, 2.0], [-1.05, 1.22], [-1.9, 1.02], [-2.62, 1.45], [-3.02, 2.3], [-3.1, 3.25], [-2.88, 4.05]];
const BODY_R = [[0, 0.95], [0.12, 1.14], [0.3, 1.12], [0.45, 0.98], [0.6, 0.76], [0.8, 0.48], [1, 0.26]];
const bodyR = s => { let i = 1; while (i < BODY_R.length - 1 && BODY_R[i][0] < s) i++; const [s0, r0] = BODY_R[i - 1], [s1, r1] = BODY_R[i]; return lerp(r0, r1, smooth(Math.min(1, Math.max(0, (s - s0) / (s1 - s0))))); };
const bodyKz = s => lerp(1, 0.72, smooth(Math.min(1, Math.max(0, (s - 0.35) / 0.45))));

/**
 * One statue in its local frame, pieces per material: { stone: [], body: [], dark: [] } (indexed geometries).
 * lod 1: the hero's tessellation; lower for the cub (2 m tall: the same shapes, fewer facets).
 */
function merlionPieces(lod) {
  const P = { stone: [], body: [], dark: [] }, R = rng(7);
  const q = n => Math.max(3, Math.round(n * lod));
  const sph = q(22), small = q(12);
  const H = (x, y, z) => [HEAD.x + x, HEAD.y + y, HEAD.z + z];
  const mirror = f => { for (const s of [-1, 1]) f(s); };

  // ---- waves: a sculpted mound with a ring of curling crests round it, a smaller ring higher up
  {
    const prof = [[3.2, 0], [3.15, 0.3], [2.9, 0.7], [2.4, 1.05], [1.8, 1.3], [1.0, 1.45], [0.02, 1.5]].map(([r, y]) => new THREE.Vector2(r, y));
    const mound = new THREE.LatheGeometry(prof, q(30));
    const mp = mound.attributes.position;
    for (let i = 0; i < mp.count; i++) {
      const x = mp.getX(i), y = mp.getY(i), z = mp.getZ(i), a = Math.atan2(z, x), k = 1 + 0.07 * Math.sin(a * 7 + y * 2.2) + 0.04 * Math.sin(a * 13 - y);
      mp.setXYZ(i, x * k, y * (1 + 0.06 * Math.sin(a * 5)), z * k);
    }
    mound.computeVertexNormals();
    P.stone.push(mound);
    for (const [n, rr, y, tilt, size, a0] of [[9, 2.6, 0.6, 0.25, 0.5, 0.2], [7, 1.85, 1.12, 0.5, 0.4, 0.55]]) {
      for (let i = 0; i < n; i++) {
        const a = a0 + i / n * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
        const tpl = curlGeometry(q(16), q(6), i % 2 ? 1 : -1, 1.2, 0.46);
        P.stone.push(placeCurl(tpl, new V3(c * rr, y, s * rr), new V3(c * (1 - tilt), tilt + 0.25, s * (1 - tilt)), size * (0.9 + 0.2 * R()), R() * 6.28));
      }
    }
  }

  // ---- the fish body and its tail fin (the fin fans out in the statue's plane past the tail's end)
  const { geo: body, curve } = fishBody(SPINE, bodyR, bodyKz, q(64), q(30));
  P.body.push(body);
  {
    const E = curve.getPointAt(1), T = curve.getTangentAt(1), N = new V3().crossVectors(new V3(0, 0, 1), T).normalize();
    const fin = new THREE.Shape();
    fin.moveTo(-0.1, -0.24);
    fin.bezierCurveTo(0.45, -0.5, 0.95, -0.95, 1.38, -1.02);  // one lobe out to its tip...
    fin.quadraticCurveTo(1.08, -0.45, 0.82, 0.0);            // ...back in to the notch
    fin.quadraticCurveTo(1.08, 0.45, 1.38, 1.02);
    fin.bezierCurveTo(0.95, 0.95, 0.45, 0.5, -0.1, 0.24);
    fin.lineTo(-0.1, -0.24);
    const fg = mergeVertices(new THREE.ExtrudeGeometry(fin, { depth: 0.1, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 2, curveSegments: q(10) }).deleteAttribute('uv').translate(0, 0, -0.05));
    fg.computeVertexNormals();
    // shape x along the tail's tangent, y across it in the statue's plane, extrusion sideways
    const toTail = new THREE.Matrix4().makeBasis(T, N, new V3(0, 0, 1)).setPosition(E);
    P.stone.push(addUV(fg).applyMatrix4(toTail));
    // the fin's rays, raised on both faces
    for (let k = -3; k <= 3; k++) {
      if (k === 0) continue;
      const tipY = k / 3 * 0.95, tipX = 1.3 - 0.4 * Math.abs(Math.abs(k / 3) - 1) - (Math.abs(k) === 1 ? 0.35 : 0);
      for (const side of [-1, 1]) {
        const a = new V3(0.05, 0, side * 0.1), b = new V3(tipX - 0.08, tipY, side * 0.1);
        const ray = new THREE.CylinderGeometry(0.035, 0.05, a.distanceTo(b), q(5), 1, true);
        const d = b.clone().sub(a).normalize();
        ray.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new V3(0, 1, 0), d))).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
        P.stone.push(ray.applyMatrix4(toTail));
      }
    }
  }

  // ---- the head: the mane's mass behind the face, the skull, brow, eyes, nose, cheeks and the open mouth (pieces from
  // here on are the head's, scaled round HEAD at the end)
  const n0 = P.stone.length, d0 = P.dark.length;
  P.stone.push(ell(H(-0.38, 0.0, 0), 1.05, 1.4, 1.4, sph));          // mane mass (the curls sit on it)
  P.stone.push(ell(H(0.15, 0.08, 0), 0.98, 1.02, 0.92, sph));         // skull and face
  P.stone.push(ell(H(0.75, 0.44, 0), 0.42, 0.3, 0.72, sph));          // forehead
  mirror(s => {
    P.stone.push(ell(H(0.98, 0.36, s * 0.36), 0.3, 0.15, 0.36, small, [s * 0.28, 0, 0])); // brow ridge, frowning in
    P.stone.push(ell(H(1.0, 0.18, s * 0.42), 0.13, 0.15, 0.15, small));                   // eyeball in its socket
    P.dark.push(ell(H(1.11, 0.18, s * 0.45), 0.05, 0.075, 0.065, q(8)));                   // pupil
    P.stone.push(ell(H(1.15, -0.32, s * 0.36), 0.42, 0.32, 0.36, sph));                   // cheek / whisker pad
    P.stone.push(ell(H(1.34, -0.52, s * 0.3), 0.3, 0.13, 0.3, small));                    // upper lip
    P.dark.push(ell(H(1.62, -0.17, s * 0.15), 0.06, 0.05, 0.08, q(8)));                    // nostril
    P.stone.push(ell(H(-0.12, 0.98, s * 0.74), 0.13, 0.24, 0.12, small, [s * 0.5, 0, 0])); // ear, in the mane
    // fangs: two down from the upper jaw, two up from the lower
    for (const [x, y, z, len, dir] of [[1.5, -0.6, 0.22, 0.17, -1], [1.36, -0.92, 0.2, 0.13, 1]]) {
      const f = new THREE.ConeGeometry(0.05, len, q(6), 1, true);
      if (dir < 0) f.rotateX(Math.PI);
      P.stone.push(f.translate(...H(x, y + dir * len / 2, s * z)));
    }
  });
  P.stone.push(ell(H(1.12, 0.05, 0), 0.3, 0.32, 0.22, small));                          // bridge of the nose
  P.stone.push(ell(H(1.48, -0.12, 0), 0.24, 0.2, 0.36, small));                         // nose
  P.dark.push(ell(H(1.27, -0.73, 0), 0.42, 0.25, 0.42, small));                         // the open mouth
  P.stone.push(ell(H(1.0, -1.02, 0), 0.55, 0.22, 0.48, sph));                           // lower jaw...
  P.stone.push(ell(H(1.28, -0.98, 0), 0.3, 0.18, 0.32, small));                         // ...and chin

  // ---- the mane: tight scroll curls in rows round the face (each row further back and turned further out), over the
  // crown and down the nape, mirrored left and right (their spirals too)
  const cs = q(20), cr = q(6), tpl = [curlGeometry(cs, cr, 1), curlGeometry(cs, cr, -1)];
  const lock = (x, y, z, n, size) => {
    const side = z < -0.02 ? 0 : z > 0.02 ? 1 : (R() < 0.5 ? 0 : 1);
    P.stone.push(placeCurl(tpl[side], new V3(...H(x, y, z)), n, size * (0.92 + 0.16 * R()), (z >= 0 ? 1 : -1) * (0.6 + 0.8 * R())));
  };
  // rows: count, x of the ring, its radius, how far its curls face forward (1) / out (0) / back (-), their size, the
  // arc it spans from the crown (the bottom is the jaw and the chest)
  const ROWS = [[11, 0.3, 1.04, 0.72, 0.21, 2.2], [13, -0.04, 1.33, 0.38, 0.22, 2.35], [15, -0.44, 1.43, 0.02, 0.23, 2.5], [14, -0.86, 1.27, -0.45, 0.23, 2.6], [10, -1.2, 0.88, -0.8, 0.22, Math.PI]];
  ROWS.forEach(([n, x, rho, fwd, size, span], row) => {
    for (let i = 0; i < n; i++) {
      const t = row === 4 ? i / n : i / (n - 1), phi = -span + t * 2 * span + (row % 2 ? 0.5 : 0) * (2 * span / n);
      const dy = Math.cos(phi), dz = Math.sin(phi), side = Math.sqrt(Math.max(0, 1 - fwd * fwd));
      lock(x, dy * rho, dz * rho, new V3(fwd, dy * side, dz * side), size);
    }
  });
  lock(-1.43, 0, 0, new V3(-1, 0, 0), 0.22);
  // the nape: two rows cascading down behind the neck
  for (const [n, y, rr, size] of [[7, -1.25, 1.18, 0.22], [6, -1.78, 1.1, 0.22]]) {
    for (let i = 0; i < n; i++) {
      const th = Math.PI * (0.64 + 0.72 * i / (n - 1)) + (n % 2 ? 0 : 0.05), c = Math.cos(th), s = Math.sin(th);
      lock(c * rr - 0.15, y, s * rr, new V3(c, -0.3, s), size);
    }
  }
  const head = new THREE.Matrix4().makeTranslation(HEAD.x, HEAD.y, HEAD.z).scale(new V3(HEAD_S, HEAD_S, HEAD_S)).multiply(new THREE.Matrix4().makeTranslation(-HEAD.x, -HEAD.y, -HEAD.z));
  for (const g of [...P.stone.slice(n0), ...P.dark.slice(d0)]) g.applyMatrix4(head);
  return P;
}

/** (an extrusion's uv dropped above: a box projection, enough for the mottling) */
function addUV(g) {
  const p = g.attributes.position, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) { uv[i * 2] = p.getX(i) + p.getZ(i); uv[i * 2 + 1] = p.getY(i); }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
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
  const stone = floodlit(tex, lamps, cols, { base: 0xe6e1d6, rough: 0.7 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2c2a27, roughness: 0.9 });
  const plinth = new THREE.MeshStandardMaterial({ color: 0xb8b0a2, roughness: 0.85 });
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
    exclusions: [circlePoly(612.5, 22.5, 5, 12)],
    reflective: group.children.filter(c => c.isMesh),
    furniture,
  };
}
