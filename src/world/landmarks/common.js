// Shared helpers for the procedural landmarks: material library, geometry buckets, frames, footprint utils.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { U } from '../../gfx/globals.js';
import { NOISE, TENANCY } from '../../gfx/shaderlib.js';

export { THREE, U };

// ---------------------------------------------------------------- random / math
export function rng(seed = 1) {
  let s = seed >>> 0 || 1;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const smooth = t => t * t * (3 - 2 * t);

/** Local frame: origin (x,z), local +x along unit dir (ux,uz) in world, local +z = (-uz, ux) rotated accordingly. */
export function frameMatrix(x, z, ux, uz, y = 0) {
  const theta = Math.atan2(-uz, ux);
  const m = new THREE.Matrix4().makeRotationY(theta);
  m.setPosition(x, y, z);
  return m;
}
export function frameFromAngle(x, z, theta, y = 0) {
  const m = new THREE.Matrix4().makeRotationY(theta);
  m.setPosition(x, y, z);
  return m;
}

// ---------------------------------------------------------------- footprints from city.json
export function ringOf(b) { const r = []; for (let i = 0; i < b.p.length; i += 2) r.push([b.p[i], b.p[i + 1]]); return r; }
export function centroidOf(r) { let x = 0, z = 0; for (const p of r) { x += p[0]; z += p[1]; } return [x / r.length, z / r.length]; }
export function areaCentroid(r) {
  let a = 0, cx = 0, cz = 0;
  for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; const c = p[0] * q[1] - q[0] * p[1]; a += c; cx += (p[0] + q[0]) * c; cz += (p[1] + q[1]) * c; }
  if (Math.abs(a) < 1e-6) return centroidOf(r);
  return [cx / (3 * a), cz / (3 * a)];
}
export function signedArea(r) { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; }
export function pointInRing(x, z, r) {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const xi = r[i][0], zi = r[i][1], xj = r[j][0], zj = r[j][1]; // (no destructuring: an iterator per vertex)
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
export function circlePoly(x, z, r, n = 24) { const out = []; for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; out.push([x + Math.cos(a) * r, z + Math.sin(a) * r]); } return out; }
export function rectPoly(x, z, hx, hz, theta = 0) {
  const c = Math.cos(theta), s = Math.sin(theta);
  return [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]].map(([a, b]) => [x + a * c + b * s, z - a * s + b * c]);
}
/** Exclusion polygons for a list of city buildings: the footprint itself plus a tiny square at its vertex-average centroid. */
export function exclusionsForBuildings(list) {
  const out = [];
  for (const b of list) {
    const r = ringOf(b);
    out.push(r);
    const [cx, cz] = centroidOf(r);
    out.push([[cx - 1.5, cz - 1.5], [cx + 1.5, cz - 1.5], [cx + 1.5, cz + 1.5], [cx - 1.5, cz + 1.5]]);
  }
  return out;
}
/** A clearing (no trees) over a footprint the city builder skips: nothing stamps it off-limits to the tree planting,
 * so its trees would stand through the landmark's roof. */
export function footprintClearing(ring, margin = 1) {
  const [x, z] = centroidOf(ring), out = offsetRing(ring, margin);
  return { x, z, r: Math.max(...out.map(p => Math.hypot(p[0] - x, p[1] - z))), inside: (px, pz) => pointInRing(px, pz, out) };
}
/** Resample a closed ring to n points evenly spaced by arc length. */
export function resampleRing(r, n) {
  const segs = []; let total = 0;
  for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; const l = Math.hypot(q[0] - p[0], q[1] - p[1]); segs.push(l); total += l; }
  const out = []; let si = 0, acc = 0;
  for (let k = 0; k < n; k++) {
    const target = k / n * total;
    while (acc + segs[si] < target && si < r.length - 1) { acc += segs[si]; si++; }
    const t = segs[si] > 0 ? (target - acc) / segs[si] : 0;
    const p = r[si], q = r[(si + 1) % r.length];
    out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
  }
  return out;
}
/** Principal axis of a ring: {c:[x,z], dir:[ux,uz], len, wid}. */
export function pca(r) {
  const [cx, cz] = centroidOf(r); let sxx = 0, szz = 0, sxz = 0;
  for (const [x, z] of r) { const dx = x - cx, dz = z - cz; sxx += dx * dx; szz += dz * dz; sxz += dx * dz; }
  const ang = 0.5 * Math.atan2(2 * sxz, sxx - szz);
  const ux = Math.cos(ang), uz = Math.sin(ang);
  let mn = 1e9, mx = -1e9, mn2 = 1e9, mx2 = -1e9;
  for (const [x, z] of r) { const u = (x - cx) * ux + (z - cz) * uz, v = -(x - cx) * uz + (z - cz) * ux; mn = Math.min(mn, u); mx = Math.max(mx, u); mn2 = Math.min(mn2, v); mx2 = Math.max(mx2, v); }
  return { c: [cx + ux * (mn + mx) / 2 - uz * (mn2 + mx2) / 2, cz + uz * (mn + mx) / 2 + ux * (mn2 + mx2) / 2], dir: [ux, uz], len: mx - mn, wid: mx2 - mn2 };
}

// ---------------------------------------------------------------- palette: plain materials, one draw
// A landmark is built from a dozen or more plain materials (stone, steel, glass, roof tiles, night-lit trims) that
// differ only in their constants, and a draw per material was most of its draw calls (and twice over in the water
// reflection). Bucket.build() folds every part whose material is plain into one mesh per side: each vertex carries
// the index of its material's record in a small float texture (colour, roughness, metalness, emission and how that
// follows the night), fetched once per vertex into flat varyings. Same shading, same shadows, one draw. Materials with
// maps, transparency or their own shader keep their own mesh, as does one the landmark animates (`userData.ownDraw`).
const PAL_MAX = 256, PAL_TEXELS = 3;
const palData = new Float32Array(PAL_MAX * PAL_TEXELS * 4);
const palTex = new THREE.DataTexture(palData, PAL_TEXELS, PAL_MAX, THREE.RGBAFormat, THREE.FloatType);
const palIndex = new Map(); // material -> record
const PLAIN_EMISSION = { day: 1, y0: 0, y1: 1, floor: 1 }; // an ordinary emissive term: constant, day and night
const MAPS = ['map', 'emissiveMap', 'normalMap', 'bumpMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'lightMap', 'alphaMap', 'displacementMap', 'envMap'];

/** how a material's emission follows the night when it is folded into the palette, or null if it can't be */
function paletteEmission(mat) {
  if (!mat.isMeshStandardMaterial || mat.isMeshPhysicalMaterial || mat.userData.ownDraw) return null;
  if (mat.transparent || mat.opacity !== 1 || mat.alphaTest > 0 || mat.flatShading || mat.wireframe || mat.envMapIntensity !== 1) return null;
  if (!mat.depthWrite || !mat.depthTest || mat.polygonOffset || mat.blending !== THREE.NormalBlending || MAPS.some(k => mat[k])) return null;
  if (mat.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile) return mat.userData.emission || null; // own shader
  return PLAIN_EMISSION;
}
function paletteIndex(mat, emission) {
  let i = palIndex.get(mat);
  if (i !== undefined) return i;
  i = palIndex.size;
  if (i >= PAL_MAX) throw new Error('landmark palette full');
  palIndex.set(mat, i);
  const e = mat.emissive.clone().multiplyScalar(mat.emissiveIntensity), o = i * PAL_TEXELS * 4;
  palData.set([mat.color.r, mat.color.g, mat.color.b, mat.roughness, e.r, e.g, e.b, mat.metalness, emission.day, emission.y0, emission.y1, emission.floor], o);
  palTex.needsUpdate = true;
  return i;
}
const palMats = new Map();
/** the shared palette material for one side / vertex-colour combination (each is one program) */
function paletteMaterial(side, vertexColors) {
  const key = side + (vertexColors ? 'c' : '');
  if (palMats.has(key)) return palMats.get(key);
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 1, side, vertexColors });
  mat.onBeforeCompile = sh => {
    sh.uniforms.uNight = U.night;
    sh.uniforms.uLmPal = { value: palTex };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 lmStyle;\nuniform highp sampler2D uLmPal;\nflat varying vec4 vLm0, vLm1, vLm2;\nvarying float vLmY;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{ int s = int(lmStyle.x + 0.5); vLm0 = texelFetch(uLmPal, ivec2(0, s), 0); vLm1 = texelFetch(uLmPal, ivec2(1, s), 0); vLm2 = texelFetch(uLmPal, ivec2(2, s), 0); }
vLmY = (modelMatrix * vec4(transformed, 1.0)).y;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight;\nflat varying vec4 vLm0, vLm1, vLm2;\nvarying float vLmY;')
      .replace('#include <color_fragment>', 'diffuseColor.rgb *= vLm0.rgb;\n#include <color_fragment>')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = vLm0.a;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vLm1.a;')
      // record: day level of the emission, then the uplight falloff (full at y0, the floor share by y1)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{ float k = 1.0 - smoothstep(vLm2.y, vLm2.z, vLmY); totalEmissiveRadiance = vLm1.rgb * mix(vLm2.x, 1.0, uNight) * (vLm2.w + (1.0 - vLm2.w) * k * k); }`);
  };
  mat.customProgramCacheKey = () => 'lmpal1';
  palMats.set(key, mat);
  return mat;
}

// ---------------------------------------------------------------- geometry buckets
/** Collects geometries per material; build() merges them into one mesh per material, plain materials into the palette. */
export class Bucket {
  constructor() { this.parts = new Map(); }
  add(mat, geo, matrix) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color', 'facade'].includes(k)) g.deleteAttribute(k);
    if (matrix) g.applyMatrix4(matrix);
    if (!this.parts.has(mat)) this.parts.set(mat, []);
    this.parts.get(mat).push(g);
    return this;
  }
  /** Adds every part of another bucket (built in its own local frame), transformed by `matrix`. */
  addBucket(other, matrix) {
    for (const [mat, list] of other.parts) for (const g of list) this.add(mat, g, matrix);
    return this;
  }
  /** Returns array of meshes: one per palette side, one per remaining material. */
  build({ castShadow = true, receiveShadow = true, name = '' } = {}) {
    const meshes = [], pal = new Map();
    const mesh = (geo, mat) => {
      geo.computeBoundingSphere(); geo.computeBoundingBox();
      const m = new THREE.Mesh(geo, mat);
      // see-through glass (transparent, no depth write) casts no hard shadow: it would also need its own double-sided
      // shadow-depth program, compiled mid-play the first time it comes near
      m.castShadow = castShadow && !(mat.transparent && !mat.depthWrite); m.receiveShadow = receiveShadow; m.name = name;
      m.matrixAutoUpdate = false; m.updateMatrix();
      meshes.push(m);
    };
    // a side with any vertex-coloured part carries colours for all its parts (white where the material had none)
    const coloured = new Set();
    for (const mat of this.parts.keys()) if (mat.vertexColors && paletteEmission(mat)) coloured.add(mat.side);
    for (const [mat, list] of this.parts) {
      const emission = paletteEmission(mat);
      if (emission) {
        if (!pal.has(mat.side)) pal.set(mat.side, []);
        const style = paletteIndex(mat, emission);
        for (const g of list) {
          // a palette vertex needs only its position, normal, style (and colour)
          for (const a of ['uv', 'facade', ...(mat.vertexColors ? [] : ['color'])]) g.deleteAttribute(a);
          if (coloured.has(mat.side) && !g.attributes.color) g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(1), 3));
          // (padded to 4 bytes: Metal wants 4-byte vertex strides, ANGLE would keep a converted copy otherwise)
          const st = new Uint8Array(g.attributes.position.count * 4); for (let i = 0; i < st.length; i += 4) st[i] = style;
          g.setAttribute('lmStyle', new THREE.BufferAttribute(st, 4));
          pal.get(mat.side).push(g);
        }
        continue;
      }
      // unify attribute sets
      const need = { color: list.some(g => g.attributes.color), facade: list.some(g => g.attributes.facade) };
      for (const g of list) {
        const n = g.attributes.position.count;
        if (need.color && !g.attributes.color) { const c = new Float32Array(n * 3).fill(1); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); }
        if (need.facade && !g.attributes.facade) g.setAttribute('facade', new THREE.Float32BufferAttribute(new Float32Array(n * 2), 2));
      }
      mesh(mergeGeometries(list, false), mat);
    }
    for (const [side, list] of pal) mesh(mergeGeometries(list, false), paletteMaterial(side, coloured.has(side)));
    return meshes;
  }
}

export function triCount(obj) {
  let t = 0;
  obj.traverse(o => {
    if (!o.isMesh) return;
    const g = o.geometry; const n = g.index ? g.index.count / 3 : g.attributes.position.count / 3;
    t += n * (o.isInstancedMesh ? o.count : 1);
  });
  return Math.round(t);
}

// ---------------------------------------------------------------- geometry primitives
/**
 * Extrude a closed profile (in local (a, y) plane, a = local z) along local x from x0 to x1.
 * facade attribute: (x along extrusion, y) on sides, (a, y) on caps. smoothAngle merges normals below threshold.
 */
export function extrudeProfile(profile, x0, x1, { caps = true, smoothDeg = 25 } = {}) {
  const pos = [], nor = [], fac = [];
  const n = profile.length;
  // orientation: make CCW in (a,y)
  let area = 0; for (let i = 0; i < n; i++) { const p = profile[i], q = profile[(i + 1) % n]; area += p[0] * q[1] - q[0] * p[1]; }
  const P = area < 0 ? profile.slice().reverse() : profile;
  // per-edge normals in (a,y): for CCW polygon outward normal of edge (p->q) is (dy, -da)
  const en = [];
  for (let i = 0; i < n; i++) { const p = P[i], q = P[(i + 1) % n]; const da = q[0] - p[0], dy = q[1] - p[1]; const l = Math.hypot(da, dy) || 1; en.push([dy / l, -da / l]); }
  const cosT = Math.cos(smoothDeg * Math.PI / 180);
  const vn = (i, e) => { // normal at vertex i for edge e (smooth with neighbour if angle small)
    const prev = (i === e) ? (e - 1 + n) % n : (e + 1) % n;
    const a = en[e], b = en[prev];
    if (a[0] * b[0] + a[1] * b[1] > cosT) { const x = a[0] + b[0], y = a[1] + b[1]; const l = Math.hypot(x, y); return [x / l, y / l]; }
    return a;
  };
  let s = 0; // arc length along profile for facade u on sides? we use x for sides
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n; const p = P[i], q = P[j];
    const np = vn(i, i), nq = vn(j, i);
    // quad (x0,p) (x1,p) (x1,q) (x0,q); local coords: (x, y, z=a)
    const v = [[x0, p[1], p[0], np], [x1, p[1], p[0], np], [x1, q[1], q[0], nq], [x0, q[1], q[0], nq]];
    for (const k of [0, 2, 1, 0, 3, 2]) { const w = v[k]; pos.push(w[0], w[1], w[2]); nor.push(0, w[3][1], w[3][0]); fac.push(w[0], w[1]); }
    s += Math.hypot(q[0] - p[0], q[1] - p[1]);
  }
  if (caps) {
    const tris = THREE.ShapeUtils.triangulateShape(P.map(p => new THREE.Vector2(p[0], p[1])), []);
    for (const [a, b, c] of tris) {
      for (const k of [a, b, c]) { pos.push(x1, P[k][1], P[k][0]); nor.push(1, 0, 0); fac.push(P[k][0], P[k][1]); }
      for (const k of [a, c, b]) { pos.push(x0, P[k][1], P[k][0]); nor.push(-1, 0, 0); fac.push(P[k][0], P[k][1]); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('facade', new THREE.Float32BufferAttribute(fac, 2));
  return g;
}

/** Fix winding so faces point along their normals (mesh built with arbitrary ordering). */
export function fixWinding(g) {
  const p = g.attributes.position.array, n = g.attributes.normal.array;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), fn = new THREE.Vector3(), vn = new THREE.Vector3();
  const swap = (arr, i, j, size) => { for (let k = 0; k < size; k++) { const t = arr[i * size + k]; arr[i * size + k] = arr[j * size + k]; arr[j * size + k] = t; } };
  for (let t = 0; t < p.length / 9; t++) {
    a.fromArray(p, t * 9); b.fromArray(p, t * 9 + 3); c.fromArray(p, t * 9 + 6);
    fn.subVectors(b, a).cross(c.clone().sub(a));
    vn.fromArray(n, t * 9).add(c.fromArray(n, t * 9 + 3)).add(c.fromArray(n, t * 9 + 6));
    if (fn.dot(vn) < 0) {
      for (const [attr, size] of Object.values(g.attributes).map(at => [at.array, at.itemSize])) swap(attr, t * 3 + 1, t * 3 + 2, size);
    }
  }
  return g;
}

/** Turn a non-indexed geometry inside out (faces and normals), e.g. walls seen from inside a void. */
export function flipFaces(g) {
  for (const at of Object.values(g.attributes)) {
    const a = at.array, s = at.itemSize;
    for (let t = 0; t < at.count; t += 3) for (let k = 0; k < s; k++) { const i = (t + 1) * s + k, j = (t + 2) * s + k; const v = a[i]; a[i] = a[j]; a[j] = v; }
  }
  const n = g.attributes.normal.array; for (let i = 0; i < n.length; i++) n[i] = -n[i];
  return g;
}

/** Extrude a footprint ring (world x,z) between y0 and y1; walls get facade (perimeter metres, y). */
export function extrudeFootprint(ring, y0, y1, { top = true, bottom = false } = {}) {
  const r = signedArea(ring) < 0 ? ring.slice().reverse() : ring.slice(); // ensure positive area (CCW in x,z => clockwise seen from above)
  const pos = [], nor = [], fac = [];
  let u = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i], q = r[(i + 1) % r.length];
    const dx = q[0] - p[0], dz = q[1] - p[1]; const l = Math.hypot(dx, dz) || 1;
    // positive signed area in (x,z) with z south: outward normal = (dz, -dx)/l
    const nx = dz / l, nz = -dx / l;
    const v = [[p[0], y0, p[1], u], [q[0], y0, q[1], u + l], [q[0], y1, q[1], u + l], [p[0], y1, p[1], u]];
    for (const k of [0, 1, 2, 0, 2, 3]) { const w = v[k]; pos.push(w[0], w[1], w[2]); nor.push(nx, 0, nz); fac.push(w[3], w[1]); }
    u += l;
  }
  const tris = THREE.ShapeUtils.triangulateShape(r.map(p => new THREE.Vector2(p[0], p[1])), []);
  if (top) for (const [a, b, c] of tris) for (const k of [a, b, c]) { pos.push(r[k][0], y1, r[k][1]); nor.push(0, 1, 0); fac.push(r[k][0], r[k][1]); }
  if (bottom) for (const [a, b, c] of tris) for (const k of [a, c, b]) { pos.push(r[k][0], y0, r[k][1]); nor.push(0, -1, 0); fac.push(r[k][0], r[k][1]); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('facade', new THREE.Float32BufferAttribute(fac, 2));
  return fixWinding(g);
}

/** Thin tube along points (array of Vector3), radius r, radial segments. */
export function tubeAlong(points, r, radial = 6, closed = false) {
  const curve = new THREE.CatmullRomCurve3(points, closed, 'centripetal');
  return new THREE.TubeGeometry(curve, Math.max(2, points.length * 2), r, radial, closed);
}
/** Straight cylinder between two points. */
export function strut(a, b, r, radial = 5) {
  const d = new THREE.Vector3().subVectors(b, a); const len = d.length();
  const g = new THREE.CylinderGeometry(r, r, len, radial, 1, true);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
  m.compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1));
  g.applyMatrix4(m);
  return g;
}

/** Grid surface from a function f(i/(nu), j/(nv)) -> Vector3, normals computed. */
export function paramSurface(fn, nu, nv) {
  const pos = [], uv = [], idx = [];
  const v3 = new THREE.Vector3();
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { fn(i / nu, j / nv, v3); pos.push(v3.x, v3.y, v3.z); uv.push(i / nu, j / nv); }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** Dome over a footprint ring: returns {geo (with uv in metres), heightAt(x,z)} */
export function domeGeometry(ring, H, { sides = 0.7, n = 120, k = 18, skew = null } = {}) {
  let r = signedArea(ring) < 0 ? ring.slice().reverse() : ring.slice();
  r = resampleRing(r, n);
  const c = areaCentroid(r);
  const rows = [];
  for (let j = 0; j <= k; j++) {
    const th = j / k * Math.PI / 2;
    const sc = Math.pow(Math.cos(th), sides);
    const row = [];
    for (let i = 0; i < n; i++) {
      const [x, z] = r[i];
      const px = c[0] + (x - c[0]) * sc, pz = c[1] + (z - c[1]) * sc;
      let y = H * Math.sin(th);
      if (skew) y *= skew(x, z);
      row.push(new THREE.Vector3(px, y, pz));
    }
    rows.push(row);
  }
  const pos = [], uv = [];
  // arc lengths for uv in metres
  const perim = rows.map(row => { const acc = [0]; for (let i = 1; i <= n; i++) acc.push(acc[i - 1] + row[i % n].distanceTo(row[i - 1])); return acc; });
  const merid = [new Array(n).fill(0)];
  for (let j = 1; j <= k; j++) merid.push(rows[j].map((p, i) => merid[j - 1][i] + p.distanceTo(rows[j - 1][i])));
  for (let j = 0; j < k; j++) for (let i = 0; i < n; i++) {
    const i1 = (i + 1) % n;
    const a = rows[j][i], b = rows[j][i1], cc = rows[j + 1][i], d = rows[j + 1][i1];
    const ua = perim[j][i], ub = perim[j][i + 1], uc = perim[j + 1][i] * (perim[j][n] / Math.max(1e-3, perim[j + 1][n])), ud = perim[j + 1][i + 1] * (perim[j][n] / Math.max(1e-3, perim[j + 1][n]));
    const va = merid[j][i], vb = merid[j][i1], vc = merid[j + 1][i], vd = merid[j + 1][i1];
    pos.push(a.x, a.y, a.z, cc.x, cc.y, cc.z, b.x, b.y, b.z, b.x, b.y, b.z, cc.x, cc.y, cc.z, d.x, d.y, d.z);
    uv.push(ua, va, uc, vc, ub, vb, ub, vb, uc, vc, ud, vd);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  // make normals point outward (away from centroid / up)
  const p = geo.attributes.position.array, nn = geo.attributes.normal.array;
  let dot = 0; for (let i = 0; i < p.length; i += 3) dot += (p[i] - c[0]) * nn[i] + p[i + 1] * nn[i + 1] + (p[i + 2] - c[1]) * nn[i + 2];
  if (dot < 0) {
    for (let t = 0; t < p.length / 9; t++) for (let q = 0; q < 3; q++) { const A = t * 9 + 3 + q, Bq = t * 9 + 6 + q; [p[A], p[Bq]] = [p[Bq], p[A]]; }
    const u2 = geo.attributes.uv.array; for (let t = 0; t < u2.length / 6; t++) for (let q = 0; q < 2; q++) { const A = t * 6 + 2 + q, Bq = t * 6 + 4 + q; [u2[A], u2[Bq]] = [u2[Bq], u2[A]]; }
    geo.computeVertexNormals();
  }
  return { geo, c, rows };
}


/** Offset a ring outward (positive d) along vertex normals; d may be a function (i, n) -> metres. */
export function offsetRing(ring, d) {
  const r = signedArea(ring) < 0 ? ring.slice().reverse() : ring.slice();
  const n = r.length, out = [];
  for (let i = 0; i < n; i++) {
    const a = r[(i - 1 + n) % n], b = r[i], c = r[(i + 1) % n];
    let e1x = b[0] - a[0], e1z = b[1] - a[1], l1 = Math.hypot(e1x, e1z) || 1; e1x /= l1; e1z /= l1;
    let e2x = c[0] - b[0], e2z = c[1] - b[1], l2 = Math.hypot(e2x, e2z) || 1; e2x /= l2; e2z /= l2;
    // outward normals for positive-area ring in x/z: (dz, -dx)
    let nx = e1z + e2z, nz = -e1x - e2x; const ln = Math.hypot(nx, nz) || 1; nx /= ln; nz /= ln;
    const cosHalf = Math.max(0.35, nx * e1z - nz * e1x);
    const dd = (typeof d === 'function' ? d(i, n) : d) / cosHalf;
    out.push([b[0] + nx * dd, b[1] + nz * dd]);
  }
  return out;
}
/** Flat polygon (world ring, optional hole rings) at height y, facing up (or down). */
export function capGeometry(ring, y, down = false, holes = []) {
  const v2 = r => r.map(p => new THREE.Vector2(p[0], p[1])), all = ring.concat(...holes);
  const tris = THREE.ShapeUtils.triangulateShape(v2(ring), holes.map(v2));
  const pos = [];
  for (const t of tris) for (const k of (down ? [t[0], t[2], t[1]] : t)) pos.push(all[k][0], y, all[k][1]);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  const nn = g.attributes.normal.array;
  let flip = false; for (let i = 1; i < nn.length; i += 9) { if ((nn[i] < 0) !== down) { flip = true; break; } }
  if (flip) { const pp = g.attributes.position.array; for (let t = 0; t < pp.length / 9; t++) for (let q = 0; q < 3; q++) { const A = t * 9 + 3 + q, B2 = t * 9 + 6 + q; [pp[A], pp[B2]] = [pp[B2], pp[A]]; } g.computeVertexNormals(); }
  return g;
}
function colorize(g, col) { const c = new Float32Array(g.attributes.position.count * 3); for (let k = 0; k < c.length; k += 3) { c[k] = col.r; c[k + 1] = col.g; c[k + 2] = col.b; } g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); return g; }
/** Small tree (trunk + blob canopy) with vertex colours, base at (x,y,z). */
export function blobTree(x, y, z, s = 1, R = Math.random) {
  const trunk = colorize(new THREE.CylinderGeometry(0.12 * s, 0.18 * s, 2.2 * s, 5).translate(x, y + 1.1 * s, z), new THREE.Color(0x5a4632));
  const crown = new THREE.IcosahedronGeometry(1.4 * s, 1); crown.scale(1, 0.75 + R() * 0.2, 1); crown.translate(x, y + 2.6 * s, z);
  colorize(crown, new THREE.Color().setHSL(0.26 + R() * 0.08, 0.45, 0.2 + R() * 0.1));
  return [trunk.index ? trunk.toNonIndexed() : trunk, crown.index ? crown.toNonIndexed() : crown];
}
/** Palm tree with vertex colours. */
export function palmGeometry(x, y, z, h = 6, R = Math.random) {
  const out = [];
  const lean = (R() - 0.5) * 0.3;
  const trunk = new THREE.CylinderGeometry(0.16, 0.24, h, 6); trunk.translate(0, h / 2, 0); trunk.rotateZ(lean); trunk.translate(x, y, z);
  out.push(colorize(trunk, new THREE.Color(0x7a6650)).toNonIndexed());
  const top = new THREE.Vector3(x - Math.sin(lean) * h, y + Math.cos(lean) * h, z);
  for (let i = 0; i < 7; i++) {
    const a = i / 7 * Math.PI * 2 + R();
    const f = new THREE.PlaneGeometry(0.7, 3.2, 1, 3); f.translate(0, 1.6, 0);
    const pa = f.attributes.position; for (let k = 0; k < pa.count; k++) { const yy = pa.getY(k); pa.setZ(k, -0.12 * yy * yy); }
    f.rotateX(-1.0 - R() * 0.4); f.rotateY(a); f.translate(top.x, top.y, top.z);
    f.computeVertexNormals();
    out.push(colorize(f, new THREE.Color().setHSL(0.27 + R() * 0.05, 0.5, 0.25 + R() * 0.08)).toNonIndexed());
  }
  return out;
}

// ---------------------------------------------------------------- textures
export function canvasTexture(w, h, draw, { repeat = true, srgb = true, aniso = 8 } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true }); draw(ctx, w, h);
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

// ---------------------------------------------------------------- materials
const GLSL_HASH = /* glsl */`
float lmHash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
`;
// the share of window along one axis of the facade grid within a pixel's footprint: the exact box filter of the
// periodic pulse (frames a before and b after the opening in each cell; f the position in the cell, w the footprint in
// cells). A frame narrower than a pixel fades to its true share of the cell, not to a blurred stripe as wide as the pixel
const GLSL_WINBOX = /* glsl */`
float lmWinInt(float t, float a, float open) { float i = floor(t); return i * open + clamp(t - i - a, 0.0, open); }
float lmWinBox(float f, float w, float a, float b) {
  float open = 1.0 - a - b; w = max(w, 1e-4);
  return (lmWinInt(f + 0.5 * w, a, open) - lmWinInt(f - 0.5 * w, a, open)) / w;
}
`;

/**
 * Facade material with procedural window grid driven by the `facade` attribute (metres along wall, metres up).
 * opts: wall, glass colors; cell [colW, floorH]; frame [marginX, sill, head]; lit fraction; warm/cool lights.
 * At night rooms light the way the city's towers do (gfx/materials.js), in levels of detail each the mean of the one
 * below, so a far skyline reads as floors lit and never as confetti. Offices light by the tenant (gfx/shaderlib.js
 * TENANCY: whole floors, all round or one side of the core) over a lobby lit all evening; a hotel's or flat's two or
 * three rooms light together (`homes`), in blocks of 6 floors lit about the building's share.
 * A `hotel` lights room by room at an even occupancy instead (no tenancies, no blocks): its rooms blur into each
 * floor's band once they are a few pixels wide, the bands into the building once floors are about two.
 */
export function facadeMaterial(opts = {}) {
  const o = Object.assign({
    wall: 0xe8e6e0, glass: 0x5d7480, cell: [3.6, 3.5], frame: [0.08, 0.12, 0.1], lit: 0.45,
    // curtain-wall glass is a dielectric: dark at normal incidence, sky-reflective at grazing angles (0.85 read as a mirror)
    warm: 0xffc27a, cool: 0xcfe4ff, litIntensity: 2.2, seed: 1, glassRough: 0.08, wallRough: 0.6, glassMetal: 0.3, wallMetal: 0.05,
    bands: 0, // horizontal spandrel band strength
    yMin: 0, groundLit: 0, wallGlow: 0, wallGlowColor: 0xfff1dc,
    wallGlowY: [0, 1, 1], // floodlit from below: the wall glow full at y0, fading to the floor share by y1 (1: even)
    accent: 0, accentA: 0x3f7fbf, accentB: 0xe08a3c,
    curtains: 0.45, // share of lit rooms with the curtains drawn (dim)
    vary: 1, // room-to-room variation of brightness and glass tint (0: one even glow, as shop glazing: every room lit)
    homes: false, // lit by the flat or hotel room (2-3 rooms together) rather than by the office tenancy
    hotel: false, // every room lit or not on its own at the `lit` occupancy, each floor about as full as the next
  }, opts);
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0.2 });
  mat.onBeforeCompile = sh => {
    sh.uniforms.uNight = U.night;
    sh.uniforms.uWall = { value: new THREE.Color(o.wall) };
    sh.uniforms.uGlass = { value: new THREE.Color(o.glass) };
    sh.uniforms.uCell = { value: new THREE.Vector2(...o.cell) };
    sh.uniforms.uFrame = { value: new THREE.Vector3(...o.frame) };
    sh.uniforms.uLit = { value: o.lit };
    sh.uniforms.uWarm = { value: new THREE.Color(o.warm) };
    sh.uniforms.uCool = { value: new THREE.Color(o.cool) };
    sh.uniforms.uLitI = { value: o.litIntensity };
    sh.uniforms.uSeed = { value: o.seed };
    sh.uniforms.uRough = { value: new THREE.Vector4(o.glassRough, o.wallRough, o.glassMetal, o.wallMetal) };
    sh.uniforms.uBands = { value: o.bands };
    sh.uniforms.uYMin = { value: o.yMin };
    sh.uniforms.uWallGlow = { value: new THREE.Color(o.wallGlowColor).multiplyScalar(o.wallGlow) };
    sh.uniforms.uWallGlowY = { value: new THREE.Vector3(...o.wallGlowY) };
    sh.uniforms.uVary = { value: o.vary };
    sh.uniforms.uHomes = { value: o.homes ? 1 : 0 };
    sh.uniforms.uHotel = { value: o.hotel ? 1 : 0 };
    sh.uniforms.uAccent = { value: o.accent };
    sh.uniforms.uCurtains = { value: o.curtains };
    sh.uniforms.uAccA = { value: new THREE.Color(o.accentA) };
    sh.uniforms.uAccB = { value: new THREE.Color(o.accentB) };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 facade;\nvarying vec2 vFacade;\nvarying vec2 vSide;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFacade = facade;\nvSide = (modelMatrix * vec4(objectNormal, 0.0)).xz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec2 vFacade, vSide;
uniform float uNight, uLit, uLitI, uSeed, uBands, uYMin;
uniform vec3 uWall, uGlass, uFrame, uWarm, uCool, uWallGlow, uWallGlowY, uAccA, uAccB; uniform float uAccent, uCurtains, uVary, uHomes, uHotel;
uniform vec2 uCell; uniform vec4 uRough;
${GLSL_HASH}
${GLSL_WINBOX}
${NOISE}
${TENANCY}
float fWin, fFar; vec2 fId, fF, fFw;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  vec2 c = vFacade / uCell; fId = floor(c); vec2 f = fract(c); fF = f;
  vec2 fw = vec2(fwidth(c.x), fwidth(c.y)); fFw = fw;
  // each axis of the grid filtered on its own, so it fades to its own average coverage where its period goes sub-pixel
  // (no sparkle): a curtain wall's floor bands outlast its columns
  float wx = lmWinBox(f.x, fw.x, uFrame.x, uFrame.x), wy = lmWinBox(f.y, fw.y, uFrame.y, uFrame.z);
  fWin = wx * wy * step(uYMin, vFacade.y);
  vec2 farA = smoothstep(vec2(0.3), vec2(0.9), fw);
  fFar = max(farA.x, farA.y);
  float grime = 0.92 + 0.08 * lmHash(floor(vFacade * vec2(0.5, 0.25)) + uSeed);
  vec3 wall = uWall * grime;
  { float ah = lmHash(fId * 0.73 + 17.0 + uSeed); if (ah < uAccent) wall = mix(uAccA, uAccB, step(0.5, lmHash(fId + 5.0))) * grime; }
  float band = uBands * (1.0 - wy);
  wall = mix(wall, wall * 0.8, band);
  float tint = 1.0 + 0.3 * uVary * (mix(lmHash(fId + uSeed * 7.0), 0.5, fFar) - 0.5);
  diffuseColor.rgb *= mix(wall, uGlass * tint, fWin);
}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(uRough.y, uRough.x, fWin);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(uRough.w, uRough.z, fWin);')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
if (uNight > 0.0 && uHotel > 0.5) {
  // a hotel: a room is lit at its floor's occupancy, brighter or dimmer by its lamps and curtains. The occupancy drifts
  // smoothly from floor to floor (value noise over three floors) about a coarser drift (over ten floors, and along
  // ~40 m of facade), so floors of fuller and emptier rooms make gentle horizontal bands. Rooms under ~4 px wide melt
  // into their floor's band, and the bands into the coarse drift once three floors are under ~2 px: no blotches of lit
  // and dark rooms on a far tower, no stripes finer than a pixel to crawl, and no flat even glow either. A dark room
  // keeps a little light (the corridor's under its door, the city's on its curtains): not a black hole in the slab
  float dc = fId.y / 10.0, ci = floor(dc), ct = smoothstep(0.0, 1.0, dc - ci);
  float coarse = uLit * (0.82 + 0.36 * mix(lmHash(vec2(ci * 0.53 + 7.0, uSeed * 13.0)), lmHash(vec2(ci * 0.53 + 7.53, uSeed * 13.0)), ct)) * (0.9 + 0.2 * vnoise(vec2(vFacade.x / 40.0, uSeed)));
  float dy = fId.y / 3.0, di = floor(dy), dt = smoothstep(0.0, 1.0, dy - di);
  float floorLit = min(coarse * (0.88 + 0.24 * mix(lmHash(vec2(di * 0.71 + 2.0, uSeed * 31.0)), lmHash(vec2(di * 0.71 + 2.71, uSeed * 31.0)), dt)), 1.0);
  float hr = lmHash(fId * 1.37 + uSeed), dh = lmHash(fId * 2.1 + 9.0);
  float room = (hr < floorLit ? 1.0 : 0.12) * (dh < uCurtains ? 0.6 + 0.2 * dh / uCurtains : 0.88 + 0.12 * dh);
  float roomAvg = uCurtains * 0.7 + (1.0 - uCurtains) * (0.88 + 0.06 * (1.0 + uCurtains));
  // (floor-to-ceiling glass: lit rooms side by side run together into the floor's band)
  float pane = (0.8 + 0.2 * smoothstep(0.0, 0.3, min(fF.x, 1.0 - fF.x))) * (0.75 + 0.25 * (1.0 - fF.y));
  vec2 lod = vec2(smoothstep(0.2, 0.45, max(fFw.x, fFw.y * 0.8)), smoothstep(0.8, 1.6, fFw.y));
  float L = mix(mix(room * pane, mix(0.12, 1.0, floorLit) * roomAvg * 0.8, lod.x), mix(0.12, 1.0, coarse) * roomAvg * 0.8, lod.y);
  vec3 col = mix(mix(uWarm, uCool, step(0.7, lmHash(fId + 3.1 + uSeed))), mix(uWarm, uCool, 0.3), lod.x);
  totalEmissiveRadiance += col * L * uLitI * fWin * uNight;
} else if (uNight > 0.0) {
  float hr = lmHash(fId * 1.37 + uSeed), dh = lmHash(fId * 2.1 + 9.0);
  float on, share, tenant, colLod, glow = 0.0;
  if (uHomes > 0.5) {
    // a hotel's or flat's few rooms lit together at the share of the block of 6 floors they are in (about the building's)
    float blkY = fId.y - mod(fId.y, 6.0);
    float blkLit = clamp(uLit * mix(0.74, 1.26, lmHash(vec2(blkY * 0.37, uSeed * 59.0))), 0.0, 1.0);
    float spanW = 2.0 + step(0.5, fract(uSeed * 3.1));
    tenant = floor((fId.x + spanW * lmHash(vec2(fId.y * 2.11 + 3.0, uSeed * 7.0))) / spanW);
    bool spanOn = uVary < 0.01 || lmHash(vec2(tenant * 7.7 + fId.y * 1.31, uSeed * 17.0)) < blkLit;
    on = spanOn && hr < 0.94 ? 1.0 : 0.0;   // (a room or two of a lit span dark)
    // the share lit: the rooms up close; the block where floors go under ~1.5 px; the building where blocks do
    vec2 lod = vec2(smoothstep(0.5, 0.85, max(fFw.y, fFw.x / spanW)), smoothstep(3.0, 5.0, fFw.y));
    share = mix(mix(spanOn ? 1.0 : 0.0, blkLit, lod.x), uVary < 0.01 ? 1.0 : uLit, lod.y);
    colLod = lod.x;
  } else {
    // an office: the tenant's floors, its lobby lit all evening (a desk or two lit on a dark floor)
    vec2 side = normalize(vSide + 1e-4);
    bool lobby = vFacade.y < uCell.y;
    tenant = tenantRun(fId.y, uSeed);
    on = uVary < 0.01 || lobby || tenantFloor(fId.y, uSeed, side, uLit) > 0.5 ? step(hr, 0.96) : step(hr, 0.03);
    share = uVary < 0.01 || lobby ? 1.0 : tenantLit(fId.y + fF.y, fFw.y, uSeed, side, uLit);
    colLod = smoothstep(0.6, 2.0, fFw.y);
    glow = tenantGlow(fFw.y);
  }
  // lamps and curtains by the room (an office's open plan varies little); a room's light falls off toward its side
  // walls and the ceiling line: soft panes, not solid lit rectangles
  float dim = mix(0.8, dh < uCurtains ? 0.18 + 0.2 * dh : 0.55 + 0.45 * dh, uVary * (0.4 + 0.6 * uHomes));
  float pane = (0.55 + 0.45 * smoothstep(0.0, 0.42, min(fF.x, 1.0 - fF.x))) * (0.75 + 0.25 * (1.0 - fF.y));
  // (offices cool white LED throughout: a warm tenant per block read as orange slabs; homes mostly warm)
  float coolS = uHomes > 0.5 ? 0.28 : 1.0;
  vec3 lc = mix(uWarm, uCool, step(1.0 - coolS, lmHash(vec2(tenant, fId.y * uHomes) + 3.1 + uSeed)));
  float farLit = smoothstep(0.3, 1.1, max(fFw.x, fFw.y));
  float litAmt = mix(glow, 1.0, mix(on, share * 0.94, farLit));
  float dimAvg = mix(0.8, uCurtains * (0.18 + 0.1 * uCurtains) + (1.0 - uCurtains) * (0.775 + 0.225 * uCurtains), uVary * (0.4 + 0.6 * uHomes));
  vec3 col = mix(lc, mix(uWarm, uCool, coolS), colLod);
  totalEmissiveRadiance += col * litAmt * uLitI * mix(dim * pane, dimAvg * 0.72, farLit) * fWin * uNight;
}
if (uNight > 0.0) {
  float up = 1.0 - smoothstep(uWallGlowY.x, uWallGlowY.y, vFacade.y);
  totalEmissiveRadiance += uWallGlow * (1.0 - fWin) * uNight * (uWallGlowY.z + (1.0 - uWallGlowY.z) * up * up);
}`);
  };
  mat.customProgramCacheKey = () => 'lmfacade8';
  return mat;
}

/** Emissive "light" material whose intensity follows U.night (and optional base daytime glow). */
export function nightGlowMaterial(color, intensity = 3, { day = 0, base = 0x222222, rough = 0.5, metal = 0.0, side = THREE.FrontSide, transparent = false, opacity = 1 } = {}) {
  const mat = new THREE.MeshStandardMaterial({ color: base, roughness: rough, metalness: metal, emissive: new THREE.Color(color), emissiveIntensity: intensity, side, transparent, opacity });
  mat.onBeforeCompile = sh => {
    sh.uniforms.uNight = U.night;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\ntotalEmissiveRadiance *= mix(${day.toFixed(3)}, 1.0, uNight);`);
  };
  mat.customProgramCacheKey = () => 'lmglow' + day.toFixed(3);
  mat.userData.emission = { day, y0: 0, y1: 1, floor: 1 }; // (what the palette needs to reproduce it)
  return mat;
}

/** Surface washed by floodlights from below at night: emission strongest at the foot (y0) and fading out by y1,
 * over a small uniform floor — the white petals / facades that are lit, rather than glowing, in night photos. */
export function uplitMaterial(color, intensity = 1, { y0 = 0, y1 = 40, floor = 0.05, base = 0xeeeeee, rough = 0.5, metal = 0.0, side = THREE.FrontSide, map = null } = {}) {
  const mat = new THREE.MeshStandardMaterial({ color: base, roughness: rough, metalness: metal, emissive: new THREE.Color(color), emissiveIntensity: intensity, side, map, emissiveMap: map });
  mat.onBeforeCompile = sh => {
    sh.uniforms.uNight = U.night;
    sh.uniforms.uUp = { value: new THREE.Vector3(y0, y1, floor) };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vUpY;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvUpY = (modelMatrix * vec4(transformed, 1.0)).y;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight; uniform vec3 uUp; varying float vUpY;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  { float k = 1.0 - smoothstep(uUp.x, uUp.y, vUpY); totalEmissiveRadiance *= uNight * (uUp.z + (1.0 - uUp.z) * k * k); }`);
  };
  mat.customProgramCacheKey = () => 'lmuplit';
  mat.userData.emission = { day: 0, y0, y1, floor };
  return mat;
}

/** where a tower's red aviation lights stand on its roof at height y: the footprint's two corners furthest out along
 * a diagonal of its oriented box, a little in from its edge (a round roof's own outline, not its box's corners)
 * ([x, y, z, x, y, z]) */
export function roofCorners(ring, y) {
  const P = pca(ring), [ux, uz] = P.dir, dx = ux * P.len - uz * P.wid, dz = uz * P.len + ux * P.wid, out = [];
  for (const s of [-1, 1]) {
    let best = ring[0], bd = -Infinity;
    for (const p of ring) { const d = s * ((p[0] - P.c[0]) * dx + (p[1] - P.c[1]) * dz); if (d > bd) { bd = d; best = p; } }
    out.push(best[0] + (P.c[0] - best[0]) * 0.08, y, best[1] + (P.c[1] - best[1]) * 0.08);
  }
  return out;
}

/**
 * Red aviation obstruction lights on the tall roofs (points: [x, y, z, ...]), all one Points draw: never under 3 px,
 * so the far skyline keeps its red pinpricks, each flashing slowly out of step with the rest. Hidden by day. On a
 * phone (`low`) never under 2 px and half as bright: its frame is drawn at a fraction of the screen's resolution and
 * upscaled, and at 3 px and full strength each light bloomed into a red ball on every roof corner.
 */
export function aviationLights(points, low = false) {
  const n = points.length / 3, R = rng(91), g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  g.setAttribute('phase', new THREE.Float32BufferAttribute(Float32Array.from({ length: n }, R), 1));
  g.computeBoundingSphere();
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: U.time, uNight: U.night, uPxH: { value: 1000 }, uMinPx: { value: low ? 2 : 3 }, uGain: { value: low ? 3.5 : 7 } },
    vertexShader: /* glsl */`
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute float phase; uniform float uTime, uNight, uPxH, uMinPx, uGain; varying float vA;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = max(uMinPx, 1.2 * projectionMatrix[1][1] * 0.5 * uPxH / -mv.z);
        vA = uGain * uNight * (0.5 + 0.5 * smoothstep(0.55, 0.85, 0.5 + 0.5 * sin(uTime * 1.9 + phase * 6.2832)));
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */`
      #include <logdepthbuf_pars_fragment>
      varying float vA;
      void main() {
        #include <logdepthbuf_fragment>
        vec2 c = gl_PointCoord - 0.5; float d = dot(c, c);
        if (d > 0.25) discard;
        gl_FragColor = vec4(vec3(1.0, 0.057, 0.031) * vA * (1.0 - 3.2 * d), 1.0);
      }`,
  });
  const pts = new THREE.Points(g, mat);
  pts.name = 'aviation_lights'; pts.matrixAutoUpdate = false;
  const size = new THREE.Vector2();
  pts.onBeforeRender = r => { const rt = r.getRenderTarget(); mat.uniforms.uPxH.value = rt ? rt.height : r.getDrawingBufferSize(size).y; };
  return pts;
}

let _lib = null;
export function materials() {
  if (_lib) return _lib;
  _lib = {
    white: new THREE.MeshStandardMaterial({ color: 0xf1eee8, roughness: 0.62, metalness: 0.02 }),
    whiteSmooth: new THREE.MeshStandardMaterial({ color: 0xf7f6f2, roughness: 0.35, metalness: 0.05 }),
    stone: new THREE.MeshStandardMaterial({ color: 0xd9d1c0, roughness: 0.8, metalness: 0.0 }),
    concrete: new THREE.MeshStandardMaterial({ color: 0xb9b6ae, roughness: 0.85, metalness: 0.0 }),
    darkConcrete: new THREE.MeshStandardMaterial({ color: 0x6e6c68, roughness: 0.9, metalness: 0.0 }),
    steel: new THREE.MeshStandardMaterial({ color: 0xc9ced3, roughness: 0.32, metalness: 0.9 }),
    darkSteel: new THREE.MeshStandardMaterial({ color: 0x3c4249, roughness: 0.45, metalness: 0.75 }),
    rustSteel: new THREE.MeshStandardMaterial({ color: 0x5a3b35, roughness: 0.6, metalness: 0.55 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x86a3b4, roughness: 0.06, metalness: 0.92 }),
    darkGlass: new THREE.MeshStandardMaterial({ color: 0x2c3a44, roughness: 0.05, metalness: 0.95 }),
    clearGlass: new THREE.MeshPhysicalMaterial({ color: 0xcfe6ee, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide }),
    terracotta: new THREE.MeshStandardMaterial({ color: 0xa9553a, roughness: 0.7, metalness: 0.0 }),
    roofGrey: new THREE.MeshStandardMaterial({ color: 0x5e6266, roughness: 0.6, metalness: 0.4 }),
    gold: new THREE.MeshStandardMaterial({ color: 0xd8a83c, roughness: 0.25, metalness: 1.0 }),
    foliage: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0.0, vertexColors: true, side: THREE.DoubleSide }),
    foliageSolid: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0.0, vertexColors: true }), // closed crowns: one side
    planter: new THREE.MeshStandardMaterial({ color: 0x4b7a32, roughness: 0.92 }),
    patina: new THREE.MeshStandardMaterial({ color: 0x5f9a86, roughness: 0.55, metalness: 0.35 }),
    pool: new THREE.MeshStandardMaterial({ color: 0x1d8fb6, roughness: 0.05, metalness: 0.3, emissive: 0x0a4a66, emissiveIntensity: 0.25 }),
    water: new THREE.MeshStandardMaterial({ color: 0x24434c, roughness: 0.04, metalness: 0.6 }),
    deck: new THREE.MeshStandardMaterial({ color: 0x8c7a66, roughness: 0.75, metalness: 0.0 }),
    paving: new THREE.MeshStandardMaterial({ color: 0xbdb5a8, roughness: 0.85, metalness: 0.0 }),
    warmLight: nightGlowMaterial(0xffd7a0, 4.0),
    whiteLight: nightGlowMaterial(0xffffff, 5.0),
    coolLight: nightGlowMaterial(0xbfe0ff, 4.0),
  };
  return _lib;
}
