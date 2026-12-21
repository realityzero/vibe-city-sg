// Gardens by the Bay: Supertree Grove (instanced), OCBC Skyway, Flower Dome and Cloud Forest gridshell conservatories.
import {
  THREE, U, Bucket, materials, canvasTexture, rng, lerp, smooth, ringOf, areaCentroid, resampleRing, exclusionsForBuildings,
  tubeAlong, circlePoly, signedArea, domeGeometry, strut, flipFaces, extrudeFootprint, offsetRing, capGeometry,
} from './common.js';
import { BED_KINDS, BED_PATH, BED_R, bedVariant } from '../streetpieces.js';

// Supertree Grove trees (x, z, height): the OSM building:part stacks' positions; their heights 25-50 m as the real
// grove's (OSM gives most of them the same 41 m), the two the Skyway rings round and its neighbours among the tallest
const GROVE = [
  [1662, 559, 50], [1688, 517, 45], [1639, 599, 42], [1684, 591, 30], [1631, 630, 27], [1714, 498, 33],
  [1715, 580, 25], [1722, 532, 36], [1705, 553, 28], [1652, 505, 40], [1623, 520, 35], [1610, 553, 31],
];
// the other six, three in each of two gardens: the Silver Garden's north of the grove (OSM's parts 6712-6714, as
// mapped), the Golden Garden's east of it (round OSM's garden, its trees unmapped: on open ground between its paths)
const VISITORS_CENTRE = 6376;
const OUTLIERS = [[1618, 288, 26], [1595, 292, 26], [1622, 311, 30], [1884, 500, 28], [1869, 527, 25], [1854, 494, 26]];

const LATTICE_TEX = 256;
function latticeTexture() {
  return canvasTexture(LATTICE_TEX, LATTICE_TEX, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 9; ctx.lineCap = 'round';
    for (let i = -4; i <= 8; i++) {
      ctx.beginPath(); ctx.moveTo(i * w / 4, 0); ctx.lineTo(i * w / 4 + w, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(i * w / 4, h); ctx.lineTo(i * w / 4 + w, 0); ctx.stroke();
    }
    ctx.lineWidth = 6;
    for (let j = 0; j <= 4; j++) { ctx.beginPath(); ctx.moveTo(0, j * h / 4); ctx.lineTo(w, j * h / 4); ctx.stroke(); }
  }, { srgb: false });
}
function foliageTexture() {
  // the trunks' vertical gardens: ferns, bromeliads and orchids in many greens, with purple / pink / yellow flowers,
  // clumped on the planting panels with the dark frame showing between them
  return canvasTexture(256, 256, (ctx, w, h) => {
    const R = rng(77);
    ctx.fillStyle = '#16200f'; ctx.fillRect(0, 0, w, h);
    const cols = ['#4f8a34', '#5f9e3c', '#3a6528', '#77a845', '#8fb84e', '#2f5a24', '#6a2f6e', '#b35a9a', '#d96ea6', '#e8c64a', '#c44f3a'];
    for (let i = 0; i < 1300; i++) {
      ctx.fillStyle = cols[(R() < 0.82 ? R() * 6 : 6 + R() * 5) | 0];
      const x = R() * w, y = R() * h, r = 2 + R() * 6, ry = r * (0.6 + R() * 0.8), a = R() * 3;
      for (const ox of [0, x < 8 ? w : x > w - 8 ? -w : null]) if (ox !== null) { ctx.beginPath(); ctx.ellipse(x + ox, y, r, ry, a, 0, Math.PI * 2); ctx.fill(); }
    }
  });
}

// canonical 50 m Supertree: a slender planted trunk (a concrete core clad in a vertical garden, held in a steel
// diagrid) opening at 35 m into a wide, shallow bell of 16 curved steel branches (more than twice as wide as it is
// deep), each forking on its way out, their tips turned up round a thin ring; a web of steel spans only the bell's
// outer third, and a planted bowl closes the trunk's top
const ST_H = 50, ST_CANOPY = 35;
const trunkR = y => 1.9 + 1.1 * Math.exp(-y / 2.2) + 1.4 * Math.pow(smooth(Math.min(1, Math.max(0, (y - 18) / (ST_CANOPY - 18)))), 1.4);
// a branch's line out from the trunk's top, [out, up] in metres: a trumpet's bell, leaving the trunk steeply and
// flattening out toward the rim, only its tip turned up
const BRANCH = new THREE.SplineCurve([[0, 0], [1.1, 2.4], [2.6, 4.8], [4.6, 7.0], [7.0, 9.0], [9.6, 10.7], [12.2, 12.0], [14.2, 12.9], [15.3, 13.6], [15.8, 14.5]]
  .map(([r, y]) => new THREE.Vector2(trunkR(ST_CANOPY) + r, ST_CANOPY + y)));
const canopyR = t => BRANCH.getPointAt(t).x;
const WEB_FROM = 0.62; // (the web's share of the branches' length: their outer third)

/** a tube along a curve, its radius tapering from r0 to r1 */
function taperTube(curve, r0, r1, segs, radial) {
  const g = new THREE.TubeGeometry(curve, segs, 1, radial, false), p = g.attributes.position, c = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const r = lerp(r0, r1, i / segs);
    curve.getPointAt(i / segs, c);
    for (let j = 0; j <= radial; j++) { const k = i * (radial + 1) + j; p.setXYZ(k, c.x + (p.getX(k) - c.x) * r, c.y + (p.getY(k) - c.y) * r, c.z + (p.getZ(k) - c.z) * r); }
  }
  return g;
}

function supertreeTemplate() {
  const prof = []; for (let i = 0; i <= 26; i++) { const y = i / 26 * (ST_CANOPY + 1); prof.push(new THREE.Vector2(trunkR(y), y)); }
  const skin = new THREE.LatheGeometry(prof, 24);
  const su = skin.attributes.uv.array; for (let i = 0; i < su.length; i += 2) { su[i] *= 3; su[i + 1] *= 6; }
  // the branches, and a fork off each from 40% out that swings round to meet the rim halfway to the next branch
  const at = (t, a) => { const p = BRANCH.getPointAt(t); return new THREE.Vector3(Math.cos(a) * p.x, p.y, Math.sin(a) * p.x); };
  const branches = [];
  for (let k = 0; k < 16; k++) {
    const a = k / 16 * Math.PI * 2, b = (k + 0.5) / 16 * Math.PI * 2;
    branches.push(taperTube(new THREE.CatmullRomCurve3([...Array(9).keys()].map(i => at(i / 8, a))), 0.36, 0.13, 18, 5));
    branches.push(taperTube(new THREE.CatmullRomCurve3([...Array(7).keys()].map(i => at(lerp(0.4, 1, i / 6), lerp(a, b, smooth(i / 6))))), 0.2, 0.12, 12, 4));
  }
  const ring = (t, tube) => { const p = BRANCH.getPointAt(t); return new THREE.TorusGeometry(p.x, tube, 4, 64).rotateX(Math.PI / 2).translate(0, p.y, 0); };
  // the web: a lattice band over the bell's outer third, just inside the branches
  const wprof = []; for (let i = 0; i <= 8; i++) { const p = BRANCH.getPointAt(lerp(WEB_FROM, 1, i / 8)); wprof.push(new THREE.Vector2(p.x - 0.08, p.y)); }
  const web = new THREE.LatheGeometry(wprof, 48);
  const wu = web.attributes.uv.array; for (let i = 0; i < wu.length; i += 2) { wu[i] *= 10; wu[i + 1] *= 1.3; }
  // the planted crown: a shallow bowl closing the trunk under the funnel
  const bowl = new THREE.CylinderGeometry(trunkR(ST_CANOPY + 1) + 0.6, trunkR(ST_CANOPY + 1), 1.0, 24); bowl.translate(0, ST_CANOPY + 0.6, 0);
  return { trunk: mergeList([skin, bowl]), lattice: mergeList([web]), ribs: mergeList([...branches, ring(WEB_FROM, 0.1)]), rim: ring(1, 0.17) };
}

function mergeList(list) {
  const out = list.map(g => { const n = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(n.attributes)) if (!['position', 'normal', 'uv'].includes(k)) n.deleteAttribute(k); if (!n.attributes.uv) n.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n.attributes.position.count * 2), 2)); return n; });
  return mergeSimple(out);
}
function mergeSimple(list) {
  let n = 0; for (const g of list) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  let o = 0;
  for (const g of list) { pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); uv.set(g.attributes.uv.array, o * 2); o += g.attributes.position.count; }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return out;
}

// Supertree night lighting: each tree is washed from its foot by coloured uplights (the planted trunk glows, fading
// up its height), points of LED light sit on the nodes of the web and of the trunk's diagrid (dots option), the
// branches' steel catches a wash and the ring round their tips glows. Emission is tinted per instance (instanceColor)
// and fades with U.night; the shared uniforms below are driven by update() (calmer between shows, vivid during
// Garden Rhapsody).
const SHOW = { wash: { value: 0.25 }, dotI: { value: 2.0 }, dotDen: { value: 0.35 } };
const TRUNK_CAP = 0.32; // brightest a trunk's planting glows (it read as a solid neon tube)
// The lattice (lattice option) is shaped by its texture's alpha only (the steel keeps its colour). Up close it's a
// cutout with a pixel-wide anti-aliased edge; as the bars' spacing nears a few pixels a hard cutout aliased into moire,
// so the alpha hands over to the bars' average coverage (the mip-filtered alpha) and blends — hence transparent.
const LATTICE_ALPHA = /* glsl */`
  float latA = texture2D(map, vMapUv).a;
  float lod = log2(max(fwidth(vMapUv.x), fwidth(vMapUv.y)) * ${LATTICE_TEX}.0 + 1e-6), fw = fwidth(latA) + 1e-4;
  diffuseColor.a = mix(smoothstep(alphaTest - fw * 0.5, alphaTest + fw * 0.5, latA), latA, smoothstep(2.0, 3.5, lod));
  if (diffuseColor.a < 0.004) discard;`;
// The trunk's steel diagrid (frame option), painted over its planting on the 45-degree grid of its LED nodes: bars
// with a pixel-wide anti-aliased edge up close, their share of the surface once they shrink under a pixel. Thin
// enough that the ferns and bromeliads stay the trunk's texture.
const FRAME_GRID = 2.0, FRAME_GLSL = /* glsl */`
{
  vec2 lp = vec2(vMapUv.x + vMapUv.y, vMapUv.x - vMapUv.y) * ${FRAME_GRID.toFixed(1)};
  vec2 d = abs(fract(lp + 0.5) - 0.5), fw = max(fwidth(lp), vec2(1e-4)), bar = clamp((0.06 - d) / fw + 0.5, 0.0, 1.0);
  stFrame = mix(max(bar.x, bar.y), 0.226, smoothstep(0.3, 0.7, max(fw.x, fw.y)));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.09, 0.04, 0.05), stFrame);
}`;
function showMaterial(params, glow, { dots = false, uplit = false, lattice = false, frame = false } = {}) {
  const m = new THREE.MeshStandardMaterial(params);
  const uGlow = { value: glow };
  m.userData.glow = uGlow;
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, { uNight: U.night, uGlow, uWash: SHOW.wash, uDotI: SHOW.dotI, uDotDen: SHOW.dotDen });
    if (uplit || lattice) sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vStY;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvStY = position.y / ${ST_H.toFixed(1)};`);
    if (lattice) sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', '').replace('#include <alphatest_fragment>', LATTICE_ALPHA);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uNight, uGlow, uWash, uDotI, uDotDen;${uplit || lattice ? '\nvarying float vStY;' : ''}${frame ? '\nfloat stFrame = 0.0;' : ''}`)
      .replace('#include <color_fragment>', frame ? FRAME_GLSL : '')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
#ifdef USE_COLOR
 ${uplit ? `// the lights' colour on the planting: strong at the foot, a glow left up under the canopy — on the leaves and
 // flowers (half their own colour, half the light's), the dark frame between them unlit, and capped: a lit vertical
 // garden, not a neon tube
 float k = 1.0 - smoothstep(0.0, 0.62, vStY), lum = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
 vec3 e = vColor.rgb * uGlow * uWash * mix(vec3(lum), diffuseColor.rgb, 0.5) * (0.35 + 2.6 * k * k) * smoothstep(0.012, 0.05, lum);
 e *= min(1.0, ${TRUNK_CAP.toFixed(2)} / max(max(e.r, e.g), max(e.b, 1e-4)))${frame ? ' * (1.0 - stFrame)' : ''};` : `float lineMask = (totalEmissiveRadiance.r + totalEmissiveRadiance.g + totalEmissiveRadiance.b + 0.001) / 3.0;
 vec3 e = vColor.rgb * uGlow * uWash * lineMask;${lattice ? `
 e *= mix(0.25, 1.0, smoothstep(0.6, 0.66, vStY)); // (the trunk's steel stays dark round its planting; the funnel glows)` : ''}`}
 ${dots ? `{
   // LED nodes where the diagonal bars cross (a 45-degree grid in UV), a share of them lit
   vec2 lp = vec2(vMapUv.x + vMapUv.y, vMapUv.x - vMapUv.y) * ${frame ? FRAME_GRID.toFixed(1) : '4.0'};
   vec2 cid = floor(lp + 0.5); vec2 f = lp - cid;
   float px = max(fwidth(lp.x), fwidth(lp.y));
   float on = step(fract(sin(dot(cid, vec2(12.9898, 78.233))) * 43758.5453), uDotDen);
   float d = 1.0 - smoothstep(0.07, 0.07 + max(0.06, px), length(f));
   // far away the dots are sub-pixel: their average instead of sparkle
   d = mix(d * on, uDotDen * 0.05, smoothstep(0.25, 0.6, px));
   e += vColor.rgb * uDotI * d;
 }` : ''}
 totalEmissiveRadiance = e * uNight;
#else
 totalEmissiveRadiance *= uNight;
#endif`);
  };
  m.customProgramCacheKey = () => 'lmshow3' + (dots ? 'd' : '') + (uplit ? 'u' : '') + (lattice ? 'l' : '') + (frame ? 'f' : '');
  return m;
}

export function buildGardens(city, quality) {
  const M = materials();
  const group = new THREE.Group(); group.name = 'GardensByTheBay';
  const lat = latticeTexture();
  const steelCol = 0x56393f; // weathered purple-brown steel
  const latticeMat = showMaterial({ color: steelCol, roughness: 0.55, metalness: 0.5, map: lat, alphaTest: 0.45, transparent: true, side: THREE.DoubleSide, forceSinglePass: true, emissive: 0xffffff, emissiveMap: lat }, 1.0, { dots: true, lattice: true });
  const ribMat = showMaterial({ color: steelCol, roughness: 0.5, metalness: 0.55, emissive: 0xffffff }, 0.2);
  const rimMat = showMaterial({ color: 0x3d2a30, roughness: 0.5, metalness: 0.6, emissive: 0xffffff }, 3.6);
  const trunkMat = showMaterial({ map: foliageTexture(), roughness: 0.9, metalness: 0 }, 4.0, { uplit: true, dots: true, frame: true });
  const T = supertreeTemplate();

  const trees = [...GROVE, ...OUTLIERS]; // (all eighteen on every preset: one instanced draw each part)
  const n = trees.length;
  const mk = (geo, mat, cast = true) => {
    const im = new THREE.InstancedMesh(geo, mat, n);
    im.castShadow = cast; im.receiveShadow = true;
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    trees.forEach(([x, z, h], i) => {
      const k = h / ST_H;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (i * 1.7) % (Math.PI * 2));
      s.set(k * (0.9 + 0.1 * k), k, k * (0.9 + 0.1 * k));
      p.set(x, 0, z);
      im.setMatrixAt(i, m4.compose(p, q, s));
      im.setColorAt(i, new THREE.Color(1, 1, 1));
    });
    im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere();
    group.add(im);
    return im;
  };
  const showMeshes = [mk(T.trunk, trunkMat), mk(T.lattice, latticeMat), mk(T.ribs, ribMat), mk(T.rim, rimMat, false)];

  // (vertex-coloured planting: shrubs here, the conservatories' interiors below)
  const domeInner = new THREE.MeshStandardMaterial({ color: 0x47703a, roughness: 0.9, vertexColors: true });
  // ---- the grove floor: a dark granite apron round every tree, a ring of planting at its foot inside a low kerb
  const B = new Bucket();
  const paving = new THREE.MeshStandardMaterial({ color: 0x5f5c58, roughness: 0.7 }), kerb = new THREE.MeshStandardMaterial({ color: 0x55524e, roughness: 0.7 });
  for (const [x, z, h] of trees) {
    const k = h / ST_H, r0 = trunkR(0) * k, rk = r0 + 1.9, rp = r0 + 6.5 * k + 2.5;
    B.add(paving, new THREE.RingGeometry(rk, rp, 40).rotateX(-Math.PI / 2).translate(x, 0.06, z));
    B.add(kerb, new THREE.CylinderGeometry(rk, rk, 0.45, 40, 1, true).translate(x, 0.225, z));
    B.add(kerb, new THREE.RingGeometry(rk - 0.25, rk, 40).rotateX(-Math.PI / 2).translate(x, 0.45, z));
    B.add(M.planter, new THREE.RingGeometry(r0 * 0.9, rk - 0.25, 32).rotateX(-Math.PI / 2).translate(x, 0.42, z));
    // shrubs and flowering bromeliads round the trunk
    for (let i = 0; i < 9; i++) {
      const a = i / 9 * Math.PI * 2 + x, d = r0 + 0.95, sh = new THREE.IcosahedronGeometry(0.55 + 0.25 * ((i * 7) % 3) / 2, 0);
      { // (shaded round, not as facets: each vertex lit by its direction from the centre)
        const p = sh.attributes.position.array, nr = new Float32Array(p.length);
        for (let k = 0; k < p.length; k += 3) { const l = Math.hypot(p[k], p[k + 1], p[k + 2]) || 1; nr[k] = p[k] / l; nr[k + 1] = p[k + 1] / l; nr[k + 2] = p[k + 2] / l; }
        sh.setAttribute('normal', new THREE.BufferAttribute(nr, 3));
      }
      sh.scale(1, 0.7, 1).translate(x + Math.cos(a) * d, 0.55, z + Math.sin(a) * d);
      const c = new THREE.Color().setHSL(i % 3 ? 0.27 + 0.03 * (i % 2) : 0.9 - 0.05 * (i % 4), i % 3 ? 0.5 : 0.6, i % 3 ? 0.2 : 0.45);
      sh.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(sh.attributes.position.count * 3).map((_, j) => [c.r, c.g, c.b][j % 3]), 3));
      B.add(domeInner, sh);
    }
  }

  // ---- the bar in the 50 m tree's crown (on its core, up through the bell: a glazed drum under a planted roof just
  // within the rim), OCBC Skyway
  const [ox, oz] = GROVE[0], oy = ST_H - 4.2;
  B.add(M.darkSteel, new THREE.CylinderGeometry(2.4, 2.8, oy - ST_CANOPY, 16).translate(ox, (oy + ST_CANOPY) / 2, oz));
  B.add(M.white, new THREE.CylinderGeometry(8.6, 7.0, 1.6, 32).translate(ox, oy + 0.8, oz));
  B.add(M.darkGlass, new THREE.CylinderGeometry(8.4, 8.4, 2.6, 32, 1, true).translate(ox, oy + 2.9, oz));
  B.add(M.planter, new THREE.CylinderGeometry(8.9, 8.9, 0.5, 32).translate(ox, oy + 4.45, oz));
  // OCBC Skyway: a 2.8 m deck 22 m up on a 0.6 m steel edge beam, a mesh balustrade (alpha-tested, its bars handing
  // over to their average coverage as they shrink: the Supertree lattice's treatment, on the same texture) under a
  // handrail on posts, hung from the nearest trees' trunks by pairs of steel rods
  const skyRoad = city.roads.find(r => r.n === 'OCBC Skyway');
  const skyPts = [];
  if (skyRoad) for (let i = 0; i < skyRoad.p.length; i += 2) skyPts.push([skyRoad.p[i], skyRoad.p[i + 1]]);
  if (skyPts.length > 1) {
    const deckY = 22, w = 1.4, beam = 0.6, rail = 1.1;
    const fascia = new THREE.MeshStandardMaterial({ color: 0xdfe3e4, roughness: 0.45, metalness: 0.5 });
    const meshMat = new THREE.MeshStandardMaterial({ color: 0xbfc5c9, roughness: 0.45, metalness: 0.6, map: lat, alphaTest: 0.45, transparent: true, side: THREE.DoubleSide, forceSinglePass: true });
    meshMat.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', '').replace('#include <alphatest_fragment>', LATTICE_ALPHA); };
    meshMat.customProgramCacheKey = () => 'lmskymesh';
    const deck = [], edge = [], under = [], net = [], netUV = [];
    const quad = (out, a, b, c, d) => out.push(...a, ...b, ...c, ...a, ...c, ...d);
    let s = 0, post = 0;
    for (let i = 0; i < skyPts.length - 1; i++) {
      const [ax, az] = skyPts[i], [bx, bz] = skyPts[i + 1];
      const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz); if (l < 0.01) continue;
      const nx = -dz / l * w, nz = dx / l * w;
      quad(deck, [ax - nx, deckY, az - nz], [ax + nx, deckY, az + nz], [bx + nx, deckY, bz + nz], [bx - nx, deckY, bz - nz]);
      quad(under, [ax - nx, deckY - beam, az - nz], [bx - nx, deckY - beam, bz - nz], [bx + nx, deckY - beam, bz + nz], [ax + nx, deckY - beam, az + nz]);
      for (const sg of [-1, 1]) {
        const p = [ax + nx * sg, az + nz * sg], q = [bx + nx * sg, bz + nz * sg];
        quad(edge, [p[0], deckY - beam, p[1]], [q[0], deckY - beam, q[1]], [q[0], deckY + 0.08, q[1]], [p[0], deckY + 0.08, p[1]]);
        quad(net, [p[0], deckY + 0.08, p[1]], [q[0], deckY + 0.08, q[1]], [q[0], deckY + rail, q[1]], [p[0], deckY + rail, p[1]]);
        const u0 = s / 1.2, u1 = (s + l) / 1.2, v = (rail - 0.08) / 1.2;
        netUV.push(u0, 0, u1, 0, u1, v, u0, 0, u1, v, u0, v);
        B.add(M.steel, new THREE.BoxGeometry(l + 0.04, 0.06, 0.08).rotateY(Math.atan2(-dz, dx)).translate((p[0] + q[0]) / 2, deckY + rail + 0.03, (p[1] + q[1]) / 2));
      }
      for (; post < s + l; post += 2.4) {
        const t = (post - s) / l;
        for (const sg of [-1, 1]) B.add(M.steel, new THREE.BoxGeometry(0.05, rail, 0.05).translate(ax + dx * t + nx * sg, deckY + rail / 2, az + dz * t + nz * sg));
      }
      s += l;
    }
    const geo = (pos, uv = null) => {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.computeVertexNormals(); return g;
    };
    // (the path's points wind either way: the deck is wound to face up, its underside down)
    const facing = (g, dir) => { const n = g.attributes.normal.array, p = g.attributes.position.array; for (let i = 0; i < p.length; i += 9) if (n[i + 1] * dir < 0) for (let k = 0; k < 3; k++) { const t = p[i + 3 + k]; p[i + 3 + k] = p[i + 6 + k]; p[i + 6 + k] = t; } g.computeVertexNormals(); return g; };
    B.add(M.concrete, facing(geo(deck), 1));
    B.add(M.darkSteel, facing(geo(under), -1));
    B.add(fascia, geo(edge)); B.add(fascia, flipFaces(geo(edge)));
    B.add(meshMat, geo(net, netUV));
    // hangers: every ~9 m a pair of rods from the deck's edges up to the trunk of the nearest tree within reach
    let acc = 0;
    for (let i = 0; i < skyPts.length - 1; i++) {
      const [ax, az] = skyPts[i], [bx, bz] = skyPts[i + 1], dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz); if (l < 0.01) continue;
      for (; acc < l; acc += 9) {
        const x = ax + dx * acc / l, z = az + dz * acc / l;
        const t = GROVE.map(([tx, tz, h]) => ({ tx, tz, h, d: Math.hypot(tx - x, tz - z) })).sort((p, q) => p.d - q.d)[0];
        if (t.d > 16 || t.h < 34) continue;
        const k = t.h / ST_H, ay = Math.min(deckY + 11, ST_CANOPY * k - 0.5), r = trunkR(ay / k) * k * 0.95;
        const ux = (x - t.tx) / t.d, uz = (z - t.tz) / t.d, top = new THREE.Vector3(t.tx + ux * r, ay, t.tz + uz * r);
        for (const sg of [-1, 1]) B.add(M.darkSteel, strut(new THREE.Vector3(x - dz / l * w * sg, deckY + 0.05, z + dx / l * w * sg), top, 0.045, 5));
      }
      acc -= l;
    }
  }

  // ---- conservatories
  const byName = n => city.buildings.find(b => b.n === n);
  const fd = byName('Flower Dome'), cf = byName('Cloud Forest');
  const gridTex = canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = 'rgba(214,230,236,0.5)'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(245,247,248,1)'; ctx.lineWidth = 5;
    for (let i = -2; i <= 4; i++) {
      ctx.beginPath(); ctx.moveTo(i * w / 2, 0); ctx.lineTo(i * w / 2 + w, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(i * w / 2, h); ctx.lineTo(i * w / 2 + w, 0); ctx.stroke();
    }
    ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke(); ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(w, 0); ctx.stroke();
  }, { srgb: true });
  gridTex.repeat.set(1 / 7, 1 / 7);
  // silvery glass shells that still read from across the bay; lit from inside at night
  const domeGlass = new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: gridTex, roughness: 0.12, metalness: 0.2, transparent: true, side: THREE.DoubleSide, depthWrite: false, envMapIntensity: 1.6, emissive: 0xdce8ff, emissiveIntensity: 0.16 });
  domeGlass.onBeforeCompile = sh => {
    sh.uniforms.uNight = U.night;
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNight;').replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= uNight;');
  };
  domeGlass.customProgramCacheKey = () => 'lmdome';
  const domeExclusions = [];
  const domeMeshes = [];
  const R = rng(5);
  if (fd) {
    const ring = ringOf(fd);
    const pc = areaCentroid(ring);
    const { geo, c } = domeGeometry(ring, 38, { sides: 0.55, skew: (x, z) => 0.82 + 0.18 * Math.max(-1, Math.min(1, ((x - pc[0]) * 0.39 + (z - pc[1]) * 0.92) / 70)) });
    const dm = new THREE.Mesh(geo, domeGlass); dm.renderOrder = 2; domeMeshes.push(dm);
    // external steel arches across the short axis
    const ax = [Math.cos(22.5 * Math.PI / 180), Math.sin(22.5 * Math.PI / 180)];
    const ray = new THREE.Raycaster(); const tmpMesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    for (let k = -4; k <= 4; k++) {
      const pts = [];
      for (let s = -60; s <= 60; s += 3) {
        const x = c[0] + ax[0] * k * 17 - ax[1] * s, z = c[1] + ax[1] * k * 17 + ax[0] * s;
        ray.set(new THREE.Vector3(x, 200, z), new THREE.Vector3(0, -1, 0));
        const hit = ray.intersectObject(tmpMesh)[0];
        if (hit) pts.push(new THREE.Vector3(x, hit.point.y + 1.2, z));
      }
      if (pts.length > 4) {
        pts.unshift(new THREE.Vector3(pts[0].x, 0, pts[0].z)); pts.push(new THREE.Vector3(pts[pts.length - 1].x, 0, pts[pts.length - 1].z));
        B.add(M.white, tubeAlong(pts, 0.7, 6));
      }
    }
    // interior: terraces with trees and flower beds
    addInterior(B, ring, c, 12, R, domeInner, 26);
    domeExclusions.push(fd);
  }
  if (cf) {
    const ring = ringOf(cf);
    const { geo, c } = domeGeometry(ring, 58, { sides: 0.42 });
    const dm = new THREE.Mesh(geo, domeGlass); dm.renderOrder = 2; domeMeshes.push(dm);
    // the Cloud Mountain
    const mprof = []; for (let i = 0; i <= 14; i++) { const t = i / 14; mprof.push(new THREE.Vector2(lerp(24, 9, Math.pow(t, 0.7)) * (t < 0.98 ? 1 : 0.4), t * 42)); }
    const mt = new THREE.LatheGeometry(mprof, 24);
    const mp = mt.attributes.position; const col = [];
    for (let i = 0; i < mp.count; i++) {
      const x = mp.getX(i), y = mp.getY(i), z = mp.getZ(i); const a = Math.atan2(z, x);
      const bump = 1 + 0.12 * Math.sin(a * 5 + y * 0.3) + 0.08 * Math.sin(a * 11 - y * 0.5);
      mp.setXYZ(i, x * bump, y, z * bump);
      const g = 0.5 + 0.5 * Math.sin(a * 7 + y * 0.2); col.push(lerp(0.2, 0.35, g), lerp(0.42, 0.55, g), lerp(0.18, 0.25, g));
    }
    mt.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); mt.computeVertexNormals();
    mt.translate(c[0], 0, c[1]);
    B.add(domeInner, mt);
    // aerial walkway rings around the mountain
    for (const [y, r] of [[18, 22], [30, 17]]) { const t = new THREE.TorusGeometry(r, 0.5, 4, 40); t.rotateX(Math.PI / 2); t.translate(c[0], y, c[1]); B.add(M.darkSteel, t); }
    // waterfall
    const wf = new THREE.PlaneGeometry(5, 36); wf.translate(c[0] - 21, 18, c[1]); wf.rotateY(0);
    B.add(new THREE.MeshStandardMaterial({ color: 0xe8f4f8, roughness: 0.2, emissive: 0x99bbcc, emissiveIntensity: 0.15 }), wf);
    domeExclusions.push(cf);
  }
  // the Visitors Centre east of the grove: OSM's 9 levels drew a 30 m office slab in the gardens; it is a low glazed
  // pavilion under an oversailing planted roof
  const visitors = city.buildings.find(b => b.id === VISITORS_CENTRE), vcColliders = [];
  if (visitors) {
    const r = ringOf(visitors), roof = offsetRing(r, 1.8);
    B.add(M.darkGlass, extrudeFootprint(r, 0, 3.9, { top: false }));
    B.add(M.white, extrudeFootprint(offsetRing(r, 0.15), 3.9, 4.7, { top: false }));
    B.add(M.darkGlass, extrudeFootprint(r, 4.7, 8.4, { top: false }));
    B.add(M.white, extrudeFootprint(roof, 8.4, 9.2, { top: false, bottom: true }));
    B.add(M.planter, capGeometry(roof, 9.2));
    for (const [x, z] of resampleRing(roof, Math.round(r.length * 2))) B.add(M.white, new THREE.CylinderGeometry(0.18, 0.18, 8.4, 8).translate(x, 4.2, z));
    const g = extrudeFootprint(r, 0, 8.4);
    vcColliders.push({ type: 'trimesh', vertices: new Float32Array(g.attributes.position.array), indices: new Uint32Array([...Array(g.attributes.position.count).keys()]) });
  }
  const staticMeshes = B.build({ name: 'gardens' });
  staticMeshes.forEach(m => group.add(m));
  domeMeshes.forEach(m => { m.castShadow = false; m.receiveShadow = false; group.add(m); });

  // ---- exclusions: OSM supertree parts, skyway (rendered here), domes
  // (the Silver Garden's three, untagged, the city drew as 8 m square towers)
  const grove = city.buildings.filter(b => b.c === 0x76c82e || b.id === 6712 || b.id === 6713 || b.id === 6714);
  // two untagged garden structures by the grove (a 45 m curved screen, a round kiosk) the city drew as 4-storey
  // brick shophouses in the middle of the gardens
  const fillers = city.buildings.filter(b => b.id === 7200 || b.id === 6838 || b.id === VISITORS_CENTRE);
  const exclusions = exclusionsForBuildings([...grove, ...domeExclusions, ...fillers]);

  const colliders = [...vcColliders, ...trees.map(([x, z, h]) => ({ type: 'cylinder', center: [x, h * 0.3, z], radius: 2.6 * h / ST_H, halfHeight: h * 0.3 }))];
  for (const d of [fd, cf]) if (d) { const c = areaCentroid(ringOf(d)); colliders.push({ type: 'cylinder', center: [c[0], 12, c[1]], radius: d === fd ? 45 : 38, halfHeight: 12 }); }

  // lighting: calm, slowly drifting purples/blues between shows; Garden Rhapsody (19:45 and 20:45, 15 min) runs fast
  // colour waves across the grove with more and brighter nodes
  const col = new THREE.Color();
  const palette = [[0.78, 0.9], [0.9, 0.95], [0.6, 0.9], [0.08, 0.95], [0.33, 0.8], [0.52, 0.9]];
  const idle = [[0.76, 0.75], [0.84, 0.8], [0.66, 0.7], [0.56, 0.65]];
  let showK = 0;
  function update(dt, env) {
    if (U.night.value <= 0.01) return;
    const t = U.time.value, h = env?.time ?? 12;
    const show = (h >= 19.75 && h < 20) || (h >= 20.75 && h < 21) || env?.forceShow;
    showK += ((show ? 1 : 0) - showK) * Math.min(1, dt * 1.5);
    SHOW.wash.value = lerp(0.22, 0.55, showK);
    SHOW.dotDen.value = lerp(0.3, 0.75, showK);
    SHOW.dotI.value = lerp(2.2, 4.5, showK);
    rimMat.userData.glow.value = lerp(1.0, 3.6, showK);
    ribMat.userData.glow.value = lerp(0.04, 0.35, showK);
    const phase = Math.floor(t / 8) % palette.length;
    const blend = smooth(Math.min(1, (t % 8) / 2));
    const [h0, s0] = palette[(phase + palette.length - 1) % palette.length], [h1, s1] = palette[phase];
    for (let i = 0; i < n; i++) {
      const wave = 0.55 + 0.45 * Math.sin(t * 2.2 - i * 0.9);
      const hs = lerp(h0, h1, blend) + 0.04 * Math.sin(i * 1.3 + t * 0.5);
      const [ih, is] = idle[(i + Math.floor(t / 20)) % idle.length];
      const hue = showK > 0.5 ? hs : ih + 0.03 * Math.sin(t * 0.1 + i);
      col.setHSL(((hue % 1) + 1) % 1, lerp(is, lerp(s0, s1, blend), showK), lerp(0.42, 0.5 * wave + 0.15, showK));
      for (const m of showMeshes) m.setColorAt(i, col);
    }
    for (const m of showMeshes) m.instanceColor.needsUpdate = true;
  }

  const beds = gardenBeds(city, trees, quality);
  return {
    group, exclusions, colliders, update, furniture: beds,
    woods: beds.map(([, x, z]) => [x, z, BED_R + 0.8]), // (dark understorey round and between the beds, not mown lawn)
    reflective: [...staticMeshes],
    // the grove stands in an open plaza (park trees around it buried the trunks); the garden outliers in small lawns
    clearings: [{ x: 1666, z: 564, r: 105 }, ...OUTLIERS.map(([x, z, h]) => ({ x, z, r: canopyR(1) * h / ST_H + 4 }))],
    pois: [
      { id: 'supertrees', name: 'Supertree Grove', x: 1665, y: 0, z: 555 },
      { id: 'skyway', name: 'OCBC Skyway', x: 1640, y: 22, z: 560 },
      { id: 'flowerdome', name: 'Flower Dome', x: 1745, y: 0, z: 275 },
      { id: 'cloudforest', name: 'Cloud Forest', x: 1897, y: 0, z: 345 },
    ],
  };
}

/**
 * The grove's planting, as street furniture (world/streetpieces.js 'bed' and 'gardenPalm': instanced near the
 * camera with the city's furniture, no draw of its own): two rings of beds round every tree's granite apron with a
 * few palms among them, and between the paths beds massed edge to edge with palms standing out of them, a few small
 * glades of lawn left open where long waves dip. The beds are planted in drifts: low ones along the paths (flowering
 * shrubs, a stretch of one colour, or bromeliads among ferns), behind them the taller kinds (mounded foliage, heliconia
 * stands) where slow waves over the garden say so; each tree's inner ring flowers in one colour. [kind, x, z, yaw, h]
 */
function gardenBeds(city, trees, quality) {
  const C = { x: 1666, z: 564, r: 100 }, hash = (x, z) => { const v = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453; return v - Math.floor(v); };
  const segs = [];
  for (const r of city.roads) {
    if (r.b) continue;
    for (let i = 0; i + 3 < r.p.length; i += 2) if (Math.hypot(r.p[i] - C.x, r.p[i + 1] - C.z) < C.r + 80) segs.push(r.p[i], r.p[i + 1], r.p[i + 2], r.p[i + 3], r.w / 2);
  }
  const pathDist = (x, z) => {
    let d = Infinity;
    for (let i = 0; i < segs.length; i += 5) {
      const ax = segs[i], az = segs[i + 1], vx = segs[i + 2] - ax, vz = segs[i + 3] - az, t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz || 1)));
      d = Math.min(d, Math.hypot(x - ax - vx * t, z - az - vz * t) - segs[i + 4]);
    }
    return d;
  };
  // slow waves over the garden (-1..1): which kind a stretch of bed is planted with, and a drift's colour
  const wave = (x, z, k) => (Math.sin(x * 0.045 + k) + Math.sin(z * 0.052 + 2 * k) + Math.sin((x + z) * 0.031 + 3 * k)) / 3;
  const shade = (x, z) => Math.min(BED_KINDS - 1, Math.floor((wave(x, z, 4) * 0.5 + 0.5) * BED_KINDS));
  // (the low kinds by the paths; the larger patches behind them, clear of the paving)
  const planted = (x, z) => pathDist(x, z) < BED_R + 0.3
    ? (wave(x, z, 1) > 0 ? bedVariant('flowers', shade(x, z)) : bedVariant('bromeliads', shade(x, z)))
    : bedVariant(wave(x, z, 2) > 0.1 ? 'tall' : 'foliage', Math.floor(hash(x * 1.7, z) * BED_KINDS));
  const aprons = trees.map(([x, z, h]) => { const k = h / ST_H; return [x, z, trunkR(0) * k + 6.5 * k + 2.5]; });
  const out = [], taken = [];
  const free = (x, z, r) => aprons.every(([ax, az, ar]) => Math.hypot(x - ax, z - az) > ar + 0.4) && taken.every(([tx, tz]) => Math.hypot(tx - x, tz - z) > r) && pathDist(x, z) > BED_PATH;
  const put = (kind, x, z, h = hash(z, x)) => { out.push([kind, x, z, hash(x, z) * 6.283, h]); taken.push([x, z]); };
  for (const [x, z, rp] of aprons) for (const [dr, step] of [[BED_PATH + 0.1, 2.4], [BED_PATH + 3.3, 2.7]]) {
    const R = rp + dr, n = Math.round(2 * Math.PI * R / step), ring = bedVariant('flowers', Math.floor(hash(x, z) * BED_KINDS));
    for (let k = 0; k < n; k++) {
      const a = k / n * Math.PI * 2 + x, px = x + Math.cos(a) * R, pz = z + Math.sin(a) * R;
      if (!free(px, pz, 1.9)) continue;
      if (dr > 3 && hash(px * 0.7, pz) < 0.12) put('gardenPalm', px, pz); else put('bed', px, pz, dr > 3 ? planted(px, pz) : ring);
    }
  }
  // the planting between the paths (a little sparser on Low: fewer pieces near the camera)
  const step = quality === 'low' ? 4.4 : 3.2;
  for (let gx = C.x - C.r; gx <= C.x + C.r; gx += step) for (let gz = C.z - C.r; gz <= C.z + C.r; gz += step) {
    const x = gx + (hash(gx, gz) - 0.5) * step * 0.6, z = gz + (hash(gz, gx) - 0.5) * step * 0.6;
    if (Math.hypot(x - C.x, z - C.z) > C.r) continue;
    if (Math.sin(x * 0.07) + Math.sin(z * 0.06 + 1.3) + Math.sin((x + z) * 0.045 + 0.7) < -1.2 || !free(x, z, 2.4)) continue;
    if (hash(z * 1.3, x) < 0.09) put('gardenPalm', x, z); else put('bed', x, z, planted(x, z));
  }
  return out;
}

function addInterior(B, ring, c, n, R, mat, maxH) {
  const blob = new THREE.IcosahedronGeometry(1, 1);
  for (let i = 0; i < 70; i++) {
    const a = R() * Math.PI * 2, rr = Math.sqrt(R()) * 0.75;
    // point inside ring by shrinking a random boundary point toward centroid
    const p = ring[(R() * ring.length) | 0];
    const x = c[0] + (p[0] - c[0]) * rr, z = c[1] + (p[1] - c[1]) * rr;
    const s = 1.5 + R() * 2.6;
    const g = blob.clone(); g.scale(s, s * (0.9 + R() * 0.5), s); g.translate(x, s * 0.7, z);
    const colr = new THREE.Color().setHSL(0.22 + R() * 0.15, 0.5, 0.25 + R() * 0.15);
    if (R() < 0.15) colr.setHSL(0.9 + R() * 0.1, 0.55, 0.5);
    const cs = new Float32Array(g.attributes.position.count * 3); for (let k = 0; k < cs.length; k += 3) { cs[k] = colr.r; cs[k + 1] = colr.g; cs[k + 2] = colr.b; }
    g.setAttribute('color', new THREE.Float32BufferAttribute(cs, 3));
    B.add(mat, g);
  }
}
