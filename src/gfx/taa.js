// Temporal anti-aliasing and upscaling for phones: the last pass of the chain, drawing the canvas at 1.5 x CSS pixels
// from a frame rendered and post-processed at ~0.8 x. Each frame the scene is drawn with a different sub-pixel offset
// of the projection (Halton 2,3, 32 phases), so over a few frames its samples land all over each canvas pixel. This
// pass keeps an image at the canvas resolution (the history), reprojects it onto the new frame — the static city from
// the depth buffer and the two camera poses, whatever moves on its own by its motion vectors — clips it to the new
// frame's 3x3 neighbourhood (whatever changed, lit up or was uncovered can't leave a trail) and blends in the new
// samples, each weighted by how close it fell to the pixel's centre. A still or slowly moving view converges to detail
// the internal resolution never had (signs, block numbers, leaves, louvres, railings, the cars' edges); where there is
// no history, the new frame alone is upscaled (the same weights, widened to the internal pixel). The canvas gets the
// history sharpened (FSR 1's RCAS), which never feeds back into it.
// The temporal blend runs in display space, after bloom and tone mapping (which see the jittered frame: a sub-pixel
// light's glow is averaged here with everything else), on sqrt-encoded colour (close to the display's gamma), stored
// in 8 bits with stochastic rounding so the history converges instead of stalling a few levels short (a 1/10 blend
// can't move an 8-bit value by less than 5 levels).
// Motion vectors: things that move on their own and were drawn this frame (trackMotion) draw their motion since last
// frame into an RG8 target at the internal resolution, kept to what the frame's depth buffer shows: rigid ones (cars,
// boats) as a box, each pixel's surface inside it moved through the box's two poses; people as their geometry, each
// vertex through this frame's and last frame's bones (or place, in the crowd). Their pixels are reprojected along it
// and accumulate like the static world, whatever the camera does. The history's alpha remembers where a mover stood:
// the static world refuses the history there (the mover's trail), a mover takes only history a mover left. It also
// keeps the weight of samples each pixel has gathered: one the history barely knows (uncovered behind a mover, after a
// cut) averages its next samples in at full weight instead of an eighth each, so it sharpens within a few frames.
// What no motion vector describes (falling rain, the water's ripples) takes alpha out of the frame it is drawn into:
// those pixels are reactive, the history held loosely there (no smear of the rain or the ripples a frame ago).
// Memory (iPhone 12): two RGBA8 histories at the canvas resolution (~3 MB each, read one / write the other) and the RG8
// motion target at the internal resolution (~0.4 MB).
import * as THREE from 'three';
import { Pass } from 'postprocessing';

// ---------------------------------------------------------------- motion vectors
// a pixel's motion since last frame, internal pixels, stored as sign * sqrt(|v| / MOTION_RANGE) in 8 bits around 128
// (finest where motion is slow and the history sharpest: ~0.06 px at 1 px a frame, ~0.5 px at 64); 0 = the static world
const MOTION_RANGE = 64;
const MOTION_U = {
  uViewProj: { value: new THREE.Matrix4() }, uPrevViewProj: { value: new THREE.Matrix4() }, // without the jitter
  uInvViewProj: { value: new THREE.Matrix4() }, // with it: the depth buffer's
  uHalf: { value: new THREE.Vector2() }, tDepth: { value: null },
};
const MOTION_ENCODE = /* glsl */`
uniform vec2 uHalf; // half the internal resolution
uniform highp sampler2D tDepth;
// this frame's and last frame's clip positions -> the encoded motion between them
vec4 motionOut(vec4 cur, vec4 prev) {
  vec2 v = prev.w > 0.0 ? (cur.xy / cur.w - prev.xy / prev.w) * uHalf : vec2(${MOTION_RANGE}.0);
  vec2 e = sign(v) * sqrt(min(abs(v) / ${MOTION_RANGE}.0, 1.0));
  return vec4((128.0 + 127.0 * e) / 255.0, 0.0, 1.0);
}`;
// A rigid mover's motion vectors: its box drawn from behind (so the camera may be inside it), each pixel's surface —
// from the depth buffer — that lies in the box moves with the box's two poses. Exact for every point of a rigid body
// (a car's wheels ride along), whatever its geometry costs; 36 vertices an object. `pose` (GLSL) sets M and P, the
// object's matrix this frame and last, and lo, hi, its box in its own space.
const BOX_VERT = (pars, pose) => /* glsl */`
uniform mat4 uPrevViewProj;
flat varying mat4 vToLocal, vToPrev;
flat varying vec3 vLo, vHi;
${pars}
void main() {
  mat4 M, P; vec3 lo, hi;
  ${pose}
  vToLocal = inverse(M); vToPrev = uPrevViewProj * P * vToLocal; vLo = lo; vHi = hi;
  gl_Position = projectionMatrix * viewMatrix * M * vec4(mix(lo, hi, position), 1.0);
}`;
const BOX_FRAG = /* glsl */`
uniform mat4 uViewProj, uInvViewProj;
flat varying mat4 vToLocal, vToPrev;
flat varying vec3 vLo, vHi;
${MOTION_ENCODE}
void main() {
  float d = texelFetch(tDepth, ivec2(gl_FragCoord.xy), 0).r;
  vec4 w = uInvViewProj * vec4(gl_FragCoord.xy / uHalf - 1.0, d * 2.0 - 1.0, 1.0);
  w /= w.w;
  vec3 l = (vToLocal * w).xyz;
  if (any(lessThan(l, vLo)) || any(greaterThan(l, vHi))) discard;
  gl_FragColor = motionOut(uViewProj * w, vToPrev * w);
}`;
/** the motion box: a unit cube, stretched to each object's bounds */
export const MOTION_BOX = (() => {
  const g = new THREE.BoxGeometry(1, 1, 1); g.translate(0.5, 0.5, 0.5);
  const b = new THREE.BufferGeometry(); b.setAttribute('position', g.getAttribute('position')); b.setIndex(g.index);
  return b;
})();
// motion materials not compiled yet, with the kind of object that draws them: compiled with the next frame, so no
// program is created in play (the first frame runs in the warm-up)
const unwarmed = [];
let collector = null; // the pass collecting this frame's movers

/** whether two poses differ by less than shows (a parked car's physics settling: fractions of a millimetre) */
function samePose(a, b) {
  for (let i = 0; i < 16; i++) if (Math.abs(a.elements[i] - b.elements[i]) > 1e-4) return false;
  return true;
}

// (depth is tested in the shaders: the motion target has no depth buffer, and the frame's is read)
function motionMaterial(vertexShader, fragmentShader, uniforms, kind) {
  const m = new THREE.ShaderMaterial({ uniforms: { ...MOTION_U, ...uniforms }, vertexShader, fragmentShader, depthTest: false, depthWrite: false });
  unwarmed.push([m, kind]);
  return m;
}

/** A material drawing a rigid mover's motion vectors (see BOX_VERT): `pose` (GLSL in main(), after `pars`); uPrevModel
 * is the object's last matrixWorld, uBoxMin / uBoxMax its box. kind: 'mesh' | 'instanced'. */
export function boxMotionMaterial({ pars = '', pose = 'M = modelMatrix; P = uPrevModel; lo = uBoxMin; hi = uBoxMax;', kind = 'mesh' } = {}) {
  return Object.assign(motionMaterial(BOX_VERT('uniform mat4 uPrevModel;\nuniform vec3 uBoxMin, uBoxMax;\n' + pars, pose), BOX_FRAG, {
    uPrevModel: { value: new THREE.Matrix4() }, uBoxMin: { value: new THREE.Vector3() }, uBoxMax: { value: new THREE.Vector3(1, 1, 1) },
  }, kind), { side: THREE.BackSide });
}

function bounds(geometry) {
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  return geometry.boundingBox;
}
/** An object's motion box, from its bounds: with a margin for the depth buffer's precision (5 cm at ~300 m), and from
 * 10 cm up (its origin is on the road or the water, which mustn't move with it). */
export function motionBounds(box, margin = 0.08) {
  const min = box.min.clone().subScalar(margin);
  min.y = Math.max(min.y, 0.1);
  return new THREE.Box3(min, box.max.clone().addScalar(margin));
}
/** the uniforms of an object's motion box (see boxMotionMaterial) */
export const motionBox = box => { const b = motionBounds(box); return { uBoxMin: { value: b.min }, uBoxMax: { value: b.max } }; };

/**
 * Draws `object`'s motion vectors after each frame it is drawn in, with `material` (it may be shared: `values` holds
 * this object's uniforms, each { value }; uPrevModel, its last matrixWorld, is kept here). `proxy` draws it
 * (default: the motion box). `commit()` runs after the draw (this frame's pose becomes last frame's), `restart()`
 * before it when the object was not drawn last frame (its last pose is unknown: this frame's stands in), `before()`
 * before it every frame. `moved()`: whether anything but the object's own pose changed since last frame (default:
 * nothing else can); an object that stands still draws no motion vectors (the static world's reprojection is exact
 * for it: a parked car, a pool of cars at the lights).
 */
export function trackMotion(object, material, { proxy = new THREE.Mesh(MOTION_BOX, material), values = {}, commit, restart, before, moved = () => false } = {}) {
  const prevModel = new THREE.Matrix4();
  values = { ...values, uPrevModel: { value: prevModel } };
  proxy.matrixAutoUpdate = false; proxy.frustumCulled = false;
  // (only the draw order reads an instanced or skinned proxy's bounds: never computed from arrays that may be gone)
  if (proxy.boundingSphere === null) proxy.boundingSphere = new THREE.Sphere();
  proxy.onBeforeRender = () => { for (const k in values) material.uniforms[k].value = values[k].value; material.uniformsNeedUpdate = true; };
  const mover = {
    object, proxy, drawn: -1, queued: -1, before,
    restart() { prevModel.copy(object.matrixWorld); restart?.(); },
    commit() { prevModel.copy(object.matrixWorld); commit?.(); },
  };
  const draw = object.onBeforeRender;
  object.onBeforeRender = function (renderer, scene, camera, ...rest) {
    draw.call(this, renderer, scene, camera, ...rest);
    if (collector?.view !== camera || !collector.collecting || mover.queued === collector.frame) return;
    mover.queued = collector.frame;
    // (standing still: as if drawn, its last pose is this one)
    if (mover.drawn === collector.frame - 1 && samePose(prevModel, object.matrixWorld) && !moved()) { mover.drawn = collector.frame; return; }
    proxy.matrixWorld.copy(object.matrixWorld);
    collector.movers.push(mover);
  };
  return mover;
}

const BODIES_MOTION = boxMotionMaterial({ kind: 'instanced', pars: 'attribute mat4 iPrevMatrix;\nattribute vec3 iLo, iHi;', pose: 'M = modelMatrix * instanceMatrix; P = modelMatrix * iPrevMatrix; lo = iLo; hi = iHi;' });

/** Motion vectors of many rigid bodies (up to `max`) in one draw, each in a box of its own, drawn in the frames
 * `object` is. Before each draw `fill(add)` offers every body: add(m, i, last, j, box) — its matrix this frame at
 * m[i..i+15], last frame's at last[j..j+15], its box in its own space (motionBounds) — and those that moved are
 * drawn.
 * `commit()` and `restart()` as trackMotion's, for every body. */
export function trackBodies(object, max, { fill, commit, restart }) {
  const attr = n => new THREE.InstancedBufferAttribute(new Float32Array(max * n), n).setUsage(THREE.DynamicDrawUsage);
  const g = new THREE.BufferGeometry(), prev = attr(16), lo = attr(3), hi = attr(3);
  g.setAttribute('position', MOTION_BOX.getAttribute('position')); g.setIndex(MOTION_BOX.index);
  g.setAttribute('iPrevMatrix', prev); g.setAttribute('iLo', lo); g.setAttribute('iHi', hi);
  const proxy = new THREE.InstancedMesh(g, BODIES_MOTION, max);
  proxy.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  let n = 0;
  const add = (m, i, last, j, box) => {
    let k = 0; while (k < 16 && m[i + k] === last[j + k]) k++;
    if (k === 16 || n === max) return; // (standing still: the static world's reprojection is exact for it)
    proxy.instanceMatrix.array.set(m.subarray(i, i + 16), n * 16); prev.array.set(last.subarray(j, j + 16), n * 16);
    box.min.toArray(lo.array, n * 3); box.max.toArray(hi.array, n * 3);
    n++;
  };
  return trackMotion(object, BODIES_MOTION, {
    proxy, commit, restart, moved: () => true,
    before() {
      n = 0; fill(add); proxy.count = n;
      for (const a of [proxy.instanceMatrix, prev, lo, hi]) { a.clearUpdateRanges(); a.addUpdateRange(0, Math.max(1, n) * a.itemSize); a.needsUpdate = true; }
    },
  });
}

/** Motion vectors of an InstancedMesh whose instances move (each keeping its slot), each rigid within `box` (default:
 * the geometry's bounds): last frame's matrices are kept per instance (64 B each). */
export function trackInstances(mesh, box = motionBounds(bounds(mesh.geometry))) {
  const cur = mesh.instanceMatrix.array, last = new Float32Array(cur.length);
  const keep = () => last.set(cur.subarray(0, mesh.count * 16));
  return trackBodies(mesh, mesh.instanceMatrix.count, {
    commit: keep, restart: keep, fill: add => { for (let o = 0; o < mesh.count * 16; o += 16) add(cur, o, last, o, box); },
  });
}

const RIGID_MOTION = boxMotionMaterial();

/** Motion vectors of a rigid object (with whatever rides on it) within `box`, in its own space. */
export function trackRigid(object, box) { return trackMotion(object, RIGID_MOTION, { values: motionBox(box) }); }

// A mover whose parts move apart (the people up close) is drawn again in full, each vertex through this frame's pose
// and last frame's, kept to what the frame's depth shows of it. `body` (GLSL in main(), after `pars`) moves
// `transformed` and `prev`, the vertex in object space this frame and last (`position` to begin with), as the object's
// own vertex shader does; uPrevModel, the object's last matrixWorld, is applied after.
const GEOMETRY_VERT = (pars, body) => /* glsl */`
uniform mat4 uViewProj, uPrevViewProj, uPrevModel;
varying vec4 vCur, vPrev;
${pars}
void main() {
  vec3 transformed = position, prev = position;
  ${body}
  vCur = uViewProj * (modelMatrix * vec4(transformed, 1.0)); vPrev = uPrevViewProj * (uPrevModel * vec4(prev, 1.0));
  gl_Position = projectionMatrix * (modelViewMatrix * vec4(transformed, 1.0)); // (as three's project_vertex)
}`;
const GEOMETRY_FRAG = /* glsl */`
varying vec4 vCur, vPrev;
${MOTION_ENCODE}
void main() {
  // (another program's depth for the same surface may differ in its last bits)
  if (gl_FragCoord.z > texelFetch(tDepth, ivec2(gl_FragCoord.xy), 0).r + fwidth(gl_FragCoord.z) + 1e-7) discard;
  gl_FragColor = motionOut(vCur, vPrev);
}`;
/** A material drawing the motion vectors of a mover's geometry (see GEOMETRY_VERT). kind: 'mesh' | 'skinned'. */
function geometryMotionMaterial({ pars = '', body = '', uniforms = {}, kind = 'mesh' } = {}) {
  return motionMaterial(GEOMETRY_VERT(pars, body), GEOMETRY_FRAG, { uPrevModel: { value: new THREE.Matrix4() }, ...uniforms }, kind);
}

const SKINNED_MOTION = geometryMotionMaterial({
  kind: 'skinned',
  pars: /* glsl */`#include <skinning_pars_vertex>
uniform highp sampler2D uPrevBones;
uniform mat4 uPrevBindInv;
mat4 prevBone(const in float i) {
  int size = textureSize(uPrevBones, 0).x, j = int(i) * 4, x = j % size, y = j / size;
  return mat4(texelFetch(uPrevBones, ivec2(x, y), 0), texelFetch(uPrevBones, ivec2(x + 1, y), 0), texelFetch(uPrevBones, ivec2(x + 2, y), 0), texelFetch(uPrevBones, ivec2(x + 3, y), 0));
}`,
  body: /* glsl */`#include <skinbase_vertex>
#include <skinning_vertex>
  vec4 pv = bindMatrix * vec4(prev, 1.0);
  prev = (uPrevBindInv * (prevBone(skinIndex.x) * pv * skinWeight.x + prevBone(skinIndex.y) * pv * skinWeight.y
    + prevBone(skinIndex.z) * pv * skinWeight.z + prevBone(skinIndex.w) * pv * skinWeight.w)).xyz;`,
  uniforms: { uPrevBones: { value: null }, uPrevBindInv: { value: new THREE.Matrix4() } },
});

/** Motion vectors of a SkinnedMesh: last frame's bones are kept in a texture of their own. Returns its dispose(). */
export function trackSkinned(mesh) {
  const sk = mesh.skeleton, n = Math.max(4, Math.ceil(Math.sqrt(sk.bones.length * 4) / 4) * 4); // (three's bone texture layout)
  const bones = new THREE.DataTexture(new Float32Array(n * n * 4), n, n, THREE.RGBAFormat, THREE.FloatType);
  const bindInv = new THREE.Matrix4();
  const proxy = new THREE.SkinnedMesh(mesh.geometry, SKINNED_MOTION);
  proxy.bind(sk, mesh.bindMatrix);
  const keep = () => { bones.image.data.set(sk.boneMatrices); bones.needsUpdate = true; bindInv.copy(mesh.bindMatrixInverse); };
  trackMotion(mesh, SKINNED_MOTION, {
    proxy, values: { uPrevBones: { value: bones }, uPrevBindInv: { value: bindInv } }, restart: keep, commit: keep,
    moved() { const a = sk.boneMatrices, b = bones.image.data; for (let i = 0, k = sk.bones.length * 16; i < k; i++) if (a[i] !== b[i]) return true; return false; },
    before() { proxy.bindMatrix.copy(mesh.bindMatrix); proxy.bindMatrixInverse.copy(mesh.bindMatrixInverse); },
  });
  return () => bones.dispose();
}

const halton = (i, b) => { let f = 1, r = 0; for (; i > 0; i = Math.floor(i / b)) { f /= b; r += f * (i % b); } return r; };
// (an upscaler wants ~8 samples per canvas pixel over the sequence: 8 x 1.875^2 at 1.5 / 0.8)
const JITTER = Array.from({ length: 32 }, (_, i) => [halton(i + 1, 2) - 0.5, halton(i + 1, 3) - 0.5]);

const VERT = 'void main() { gl_Position = vec4(position.xy, 1.0, 1.0); }';

const RESOLVE = /* glsl */`
uniform sampler2D tColor;   // this frame after post (linear), drawn with the jitter, at the internal resolution
uniform highp sampler2D tDepth; // its depth
uniform sampler2D tMotion;  // its movers' motion since last frame (encoded, see MOTION_RANGE); 0: the static world
uniform sampler2D tHistory; // last frame's result: sqrt-encoded colour, alpha 1 where a mover was
uniform mat4 uReproject;    // this frame's NDC -> last frame's clip space (both without jitter): the static world
uniform vec2 uJitter;       // this frame's sub-pixel offset, internal pixels
uniform vec2 uOut;          // the output size, pixels
uniform float uHistory;     // 0: no usable history (no temporal AA, a cut, a resize)
uniform float uFrame;
// the most weight of samples a pixel's history counts (where this frame's share bottoms out, ~1/8 of a frame's)
const float HELD_MAX = 8.0;

vec3 toYCoCg(vec3 c) { return vec3(dot(c, vec3(0.25, 0.5, 0.25)), dot(c, vec3(0.5, 0.0, -0.5)), dot(c, vec3(-0.25, 0.5, -0.25))); }
vec3 fromYCoCg(vec3 c) { return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }

// the history fetched with Keys' cubic (a: -0.5 is Catmull-Rom) from 5 bilinear taps: a sharp resample, so the image
// doesn't soften frame after frame
vec3 historyAt(vec2 uv, float a) {
  vec2 p = uv * uOut, t1 = floor(p - 0.5) + 0.5, f = p - t1;
  vec2 w0 = a * f * (1.0 - f) * (1.0 - f), w1 = 1.0 + f * f * ((a + 2.0) * f - (a + 3.0));
  vec2 w3 = a * f * f * (1.0 - f), w2 = 1.0 - w0 - w1 - w3;
  vec2 w12 = w1 + w2, t12 = (t1 + w2 / w12) / uOut, t0 = (t1 - 1.0) / uOut, t3 = (t1 + 2.0) / uOut;
  vec3 c = texture2D(tHistory, vec2(t12.x, t0.y)).rgb * (w12.x * w0.y) + texture2D(tHistory, vec2(t0.x, t12.y)).rgb * (w0.x * w12.y)
    + texture2D(tHistory, t12).rgb * (w12.x * w12.y) + texture2D(tHistory, vec2(t3.x, t12.y)).rgb * (w3.x * w12.y)
    + texture2D(tHistory, vec2(t12.x, t3.y)).rgb * (w12.x * w3.y);
  return max(c / (w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y), 0.0);
}

void main() {
  ivec2 lim = textureSize(tColor, 0) - 1;
  vec2 inSize = vec2(lim + 1), scale = inSize / uOut, uv = gl_FragCoord.xy / uOut;
  // this pixel's centre in the jittered frame (internal pixels) and the nearest sample
  vec2 qj = gl_FragCoord.xy * scale + uJitter;
  ivec2 k0 = ivec2(qj);
  // the nearest surface in the 3x3 decides how the pixel moves: a silhouette carries its edge pixels along with it
  // (with the sample's own depth, an edge's history came from two places at once: stair-steps the size of a sample)
  ivec2 kd = k0; float depth = 1.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    ivec2 k = clamp(k0 + ivec2(x, y), ivec2(0), lim);
    float d = texelFetch(tDepth, k, 0).r;
    if (d < depth) { depth = d; kd = k; }
  }
  // a mover goes back along its motion vector, the static world is reprojected through both camera poses
  vec2 mo = texelFetch(tMotion, kd, 0).rg, e = (mo * 255.0 - 128.0) / 127.0;
  bool moving = mo.x > 0.0;
  vec4 pc = uReproject * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vec2 hv = moving ? uv - sign(e) * e * e * ${MOTION_RANGE}.0 / inSize : pc.xy / pc.w * 0.5 + 0.5;
  bool onScreen = (moving || pc.w > 0.0) && all(greaterThan(hv, vec2(0.0))) && all(lessThan(hv, vec2(1.0)));
  // the history's alpha there (its nearest texel): whether a mover stood there last frame (its top bit) and the weight
  // of the samples the pixel had gathered (the rest, 0..HELD_MAX)
  float ha = floor(texelFetch(tHistory, clamp(ivec2(hv * uOut), ivec2(0), textureSize(tHistory, 0) - 1), 0).a * 255.0 + 0.5);
  float was = step(127.5, ha), held = (ha - 128.0 * was) * (HELD_MAX / 127.0);
  // how much of the result is the new frame alone (no usable history): a mover takes what a mover left, the static
  // world what none did
  float fresh = !onScreen ? 1.0 : moving ? 1.0 - step(0.5, was) : was;
  if (uHistory < 0.5) fresh = 1.0;
  // a history resampled frame after frame softens: the faster the view sweeps across, the more of the new frame goes
  // in and the tighter the box (a still view averages ~25 jittered frames; driving past foliage, ~4)
  float motion = clamp(length((hv - uv) * inSize) / 10.0, 0.0, 1.0);
  // the new samples' weights: a Gaussian on their distance to the pixel's centre, as wide as an output pixel while the
  // history holds the detail (the pixel converges to the samples that fell on it), widening in motion to most of an
  // internal pixel (sd 0.36): a spatial upscale, anti-aliased but not so soft that the history, resampled from it frame
  // after frame, keeps a blur. Where the new frame stands alone (the uncovered, after a cut) wider still (sd 0.47): the
  // next frames' samples soon outweigh it, and narrower it showed as blocks an internal pixel wide
  float wide = max(fresh, clamp(motion * 4.0, 0.0, 1.0));
  float K = 2.29 / mix(mix(scale.x * scale.x, 0.6, wide), 1.0, fresh);
  // the 3x3 neighbourhood: its colour moments (the clip box) and this frame resampled at the pixel's centre
  vec2 f = vec2(k0) + 0.5 - qj;
  vec3 m1 = vec3(0.0), m2 = vec3(0.0), mn = vec3(1e9), mx = vec3(-1e9), cur = vec3(0.0);
  float wsum = 0.0, react = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec4 t = texelFetch(tColor, clamp(k0 + ivec2(x, y), ivec2(0), lim), 0);
    vec3 c = toYCoCg(sqrt(max(t.rgb, 0.0)));
    m1 += c; m2 += c * c; mn = min(mn, c); mx = max(mx, c);
    vec2 o = f + vec2(x, y);
    float w = exp(-K * dot(o, o));
    cur += c * w; wsum += w; react += max(1.0 - t.a, 0.0) * w;
  }
  cur /= wsum;
  // what the motion vectors don't describe marks itself by taking alpha out of the frame (the rain its coverage, the
  // water half): reactive, it keeps no still margin, a tight box and at least half the new frame. Weighed as the new
  // frame is (a streak's neighbours keep their history: the 3x3's max left a noisy fringe round all the rain crossed);
  // additive light lifts the alpha over 1 and counts for nothing (not against the rain beside a lamp)
  react = clamp(react / wsum * 4.0, 0.0, 1.0);
  vec3 res = cur;
  // the weight of samples the result holds: the new frame alone counts for half a frame's (its upscale is soft: the
  // next samples outweigh it)
  float holds = 0.5 * min(1.0, wsum);
  if (fresh < 1.0) {
    vec3 mu = m1 / 9.0, sigma = sqrt(max(m2 / 9.0 - mu * mu, 0.0));
    float gamma = mix(mix(1.25, 0.85, motion), 0.75, react);
    // this frame's share in proportion to the samples' weight, so the pixel converges to their weighted average: up
    // to ~1/8 for a sample right on a still pixel's centre, ~1/3 in fast motion (there against what the widened kernel
    // gathers on average, pi / K). While the history holds less than that (uncovered, after a cut) the pixel keeps a
    // running average: its first samples count in full
    float alpha = max(max(mix(0.12, 0.35, motion) * min(1.0, wsum / mix(1.0, 3.1416 / K, wide)), wsum / (held + wsum)), 0.5 * react);
    // clip the history toward the box centre (not a per-channel clamp: keeps its hue). The static world, reprojected
    // exactly by the camera, keeps the samples' whole range at any speed: a box tightened to their spread clipped
    // every edge and lit window a little each frame the view moved, and a pan went soft. A still view keeps a margin
    // too: a feature thinner than a sample (a road marking, a lit window) is missed by some jitter phases, and a box
    // from only those would clip away, phase after phase, the detail the others resolved. A moving view misses them
    // the same way: the static world's margin fades out only by 10 internal pixels a frame (gone by 2, a pan lost that
    // detail). The box tightens to the spread where the frame is reactive, and on a mover by 2 pixels a frame (the
    // pixels round its silhouette take its motion: a loose box let it leave a trail)
    float still = (1.0 - clamp(motion * (moving ? 5.0 : 1.0), 0.0, 1.0)) * (1.0 - react), tight = moving ? 1.0 - still : react;
    // (the history resampled sharper as the margin goes, a = -0.75 in fast motion: that cubic gains a little at low
    // frequencies, which under a margin compounds frame after frame)
    vec3 h = toYCoCg(historyAt(hv, mix(-0.75, -0.5, still)));
    vec3 r = (mx - mn) * still;
    vec3 lo = mix(mn - r, max(mn, mu - gamma * sigma), tight), hi = mix(mx + r, min(mx, mu + gamma * sigma), tight);
    vec3 centre = 0.5 * (hi + lo), ext = max(0.5 * (hi - lo), vec3(1e-4)), v = h - centre;
    vec3 a = abs(v / ext);
    float m = max(a.x, max(a.y, a.z));
    if (m > 1.0) h = centre + v / m;
    res = mix(mix(h, cur, alpha), cur, fresh);
    holds = min(HELD_MAX, mix(wsum / alpha, holds, fresh));
  }
  // rounded stochastically to 8 bits (interleaved gradient noise, a new phase each frame)
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy + mod(uFrame, 64.0) * 5.588238, vec2(0.06711056, 0.00583715))));
  gl_FragColor = vec4(max(fromYCoCg(res), 0.0) + (n - 0.5) / 255.0, ((moving ? 128.0 : 0.0) + floor(holds * (127.0 / HELD_MAX) + 0.5)) / 255.0);
}`;

// to the canvas: the history sharpened with RCAS (FSR 1's contrast-adaptive sharpening: a negative-lobe cross whose
// lobe is limited per pixel to the 4 neighbours' range — no halos, flat areas untouched), on its sqrt-encoded colour
const PRESENT = /* glsl */`
uniform sampler2D tHistory;
uniform float uSharpen; // 0 off .. 1 full strength
vec3 tap(ivec2 p, ivec2 lim) { return texelFetch(tHistory, clamp(p, ivec2(0), lim), 0).rgb; }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), lim = textureSize(tHistory, 0) - 1;
  vec3 b = tap(p + ivec2(0, 1), lim), d = tap(p - ivec2(1, 0), lim), e = tap(p, lim), f = tap(p + ivec2(1, 0), lim), h = tap(p - ivec2(0, 1), lim);
  vec3 mn = min(min(b, d), min(f, h)), mx = max(max(b, d), max(f, h));
  vec3 hitMin = min(mn, e) / (4.0 * mx + 1e-4), hitMax = (1.0 - max(mx, e)) / (4.0 * mn - 4.0 - 1e-4);
  vec3 l = max(-hitMin, hitMax);
  // noise guard: a pixel standing out of its neighbours' range on its own is sharpened half as much
  const vec3 W = vec3(0.25, 0.5, 0.25);
  float lb = dot(b, W), ld = dot(d, W), lf = dot(f, W), lh = dot(h, W), le = dot(e, W);
  float range = max(max(max(lb, ld), max(lf, lh)), le) - min(min(min(lb, ld), min(lf, lh)), le);
  float nz = 1.0 - 0.5 * clamp(abs(0.25 * (lb + ld + lf + lh) - le) / (range + 1e-4), 0.0, 1.0);
  float lobe = max(-0.1875, min(max(l.r, max(l.g, l.b)), 0.0)) * uSharpen * nz;
  vec3 c = (lobe * (b + d + f + h) + e) / (4.0 * lobe + 1.0);
  gl_FragColor = vec4(c * c, 1.0);
  #include <colorspace_fragment>
}`;

export class TAAPass extends Pass {
  /** @param {THREE.PerspectiveCamera} view the scene camera (jittered while the RenderPass draws) */
  constructor(view) {
    super('TAAPass');
    this.view = view;
    this.needsDepthTexture = true;
    this.needsSwap = false;
    /** false: a spatial upscale only (no jitter, no history) */
    this.temporal = true;
    this.sharpen = 0;
    // last frame's result and this frame's (swapped after each frame)
    this.histories = [0, 1].map(() => new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false }));
    for (const t of this.histories) t.texture.generateMipmaps = false;
    // this frame's motion vectors (each kept to what the frame's depth shows: no depth buffer of its own)
    this.motion = new THREE.WebGLRenderTarget(1, 1, { format: THREE.RGFormat, depthBuffer: false });
    this.motion.texture.generateMipmaps = false;
    this.motionScene = new THREE.Scene(); this.motionScene.matrixWorldAutoUpdate = false;
    this.movers = []; // this frame's (trackMotion)
    collector = this;
    this.resolve = new THREE.ShaderMaterial({
      uniforms: {
        tColor: { value: null }, tDepth: { value: null }, tMotion: { value: this.motion.texture }, tHistory: { value: null },
        uReproject: { value: new THREE.Matrix4() }, uJitter: { value: new THREE.Vector2() },
        uOut: { value: new THREE.Vector2(1, 1) }, uHistory: { value: 0 }, uFrame: { value: 0 },
      },
      vertexShader: VERT, fragmentShader: RESOLVE, depthTest: false, depthWrite: false,
    });
    this.present = new THREE.ShaderMaterial({ uniforms: { tHistory: { value: null }, uSharpen: { value: 0 } }, vertexShader: VERT, fragmentShader: PRESENT, depthTest: false, depthWrite: false });
    this.fullscreenMaterial = this.resolve;
    this.frame = 0;
    this.saved = new THREE.Matrix4(); this.savedInv = new THREE.Matrix4();
    this.viewProj = new THREE.Matrix4(); this.prevViewProj = new THREE.Matrix4(); this.prevPos = new THREE.Vector3();
    this.reset = true;
    this._size = new THREE.Vector2(); this._clear = new THREE.Color();
  }

  /** movers drawn by the view this frame queue their motion vectors (trackMotion) */
  get collecting() { return this.enabled && this.temporal; }

  setDepthTexture(depthTexture) { this.resolve.uniforms.tDepth.value = MOTION_U.tDepth.value = depthTexture; }
  setSize(width, height) { this.motion.setSize(width, height); this.reset = true; }

  /** offsets the projection by this frame's sub-pixel jitter (the RenderPass draws with it); returns true if applied */
  jitter() {
    const cam = this.view;
    if (this.motion.width < 2) return false;
    cam.updateMatrixWorld();
    this.viewProj.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.resolve.uniforms.uJitter.value.fromArray(JITTER[this.frame++ % JITTER.length]);
    this.shift();
    return true;
  }
  /** offsets the projection by this frame's jitter (undone by unjitter) */
  shift() {
    const cam = this.view, { width: w, height: h } = this.motion, j = this.resolve.uniforms.uJitter.value;
    this.saved.copy(cam.projectionMatrix); this.savedInv.copy(cam.projectionMatrixInverse);
    const e = cam.projectionMatrix.elements;
    e[8] -= 2 * j.x / w; e[9] -= 2 * j.y / h; // shifts the image by (jx, jy) pixels
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  }
  unjitter() { this.view.projectionMatrix.copy(this.saved); this.view.projectionMatrixInverse.copy(this.savedInv); }

  /** this frame's motion vectors: every mover drawn this frame, once more with its motion material and the jitter */
  drawMotion(renderer) {
    const clearAlpha = renderer.getClearAlpha(); renderer.getClearColor(this._clear);
    renderer.setRenderTarget(this.motion);
    renderer.setClearColor(0x000000, 0); renderer.clear(true, false, false); renderer.setClearColor(this._clear, clearAlpha);
    if (unwarmed.length) this.compileMotion(renderer);
    const list = this.movers, drawn = this.motionScene.children;
    if (!list.length) return;
    MOTION_U.uViewProj.value.copy(this.viewProj); MOTION_U.uPrevViewProj.value.copy(this.prevViewProj);
    MOTION_U.uHalf.value.set(this.motion.width / 2, this.motion.height / 2);
    for (const m of list) { if (m.drawn !== this.frame - 1) m.restart(); m.before?.(); drawn.push(m.proxy); }
    this.shift();
    MOTION_U.uInvViewProj.value.multiplyMatrices(this.view.projectionMatrix, this.view.matrixWorldInverse).invert();
    try { renderer.render(this.motionScene, this.view); } finally { this.unjitter(); }
    for (const m of list) { m.commit(); m.drawn = this.frame; }
    drawn.length = 0; list.length = 0;
  }
  /** compiles the motion materials made since the last frame, each on a stand-in of the objects that will draw it */
  compileMotion(renderer) {
    const scene = new THREE.Scene(), g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(9, 3));
    for (const [m, kind] of unwarmed.splice(0)) {
      const o = kind === 'instanced' ? new THREE.InstancedMesh(g, m, 1) : kind === 'skinned' ? new THREE.SkinnedMesh(g, m) : new THREE.Mesh(g, m);
      if (o.isSkinnedMesh) o.bind(new THREE.Skeleton([new THREE.Bone()]));
      scene.add(o);
    }
    renderer.compile(scene, this.view);
    g.dispose();
  }

  render(renderer, inputBuffer) {
    const U = this.resolve.uniforms, cam = this.view, temporal = this.temporal;
    const out = renderer.getDrawingBufferSize(this._size), [prev, next] = this.histories;
    if (next.width !== out.x || next.height !== out.y) { for (const t of this.histories) t.setSize(out.x, out.y); this.reset = true; }
    if (temporal) {
      this.drawMotion(renderer);
      // a cut (teleport, cutscene shot change) starts over rather than blending two unrelated views
      U.uHistory.value = this.reset || cam.position.distanceToSquared(this.prevPos) > 400 ? 0 : 1;
      U.uReproject.value.copy(this.viewProj).invert().premultiply(this.prevViewProj);
    } else { U.uHistory.value = 0; U.uJitter.value.set(0, 0); }
    U.tColor.value = inputBuffer.texture; U.tHistory.value = prev.texture;
    U.uOut.value.copy(out); U.uFrame.value = this.frame;
    this.fullscreenMaterial = this.resolve;
    renderer.setRenderTarget(next);
    renderer.render(this.scene, this.camera);
    this.present.uniforms.tHistory.value = next.texture; this.present.uniforms.uSharpen.value = this.sharpen;
    this.fullscreenMaterial = this.present;
    renderer.setRenderTarget(null);
    renderer.clear(true, false, false); // (a tile GPU then starts the canvas blank instead of loading last frame's)
    renderer.render(this.scene, this.camera);
    this.histories.reverse();
    if (!temporal) return;
    this.prevViewProj.copy(this.viewProj); this.prevPos.copy(cam.position);
    this.reset = false;
  }

  dispose() {
    super.dispose();
    for (const t of this.histories) t.dispose();
    this.motion.dispose();
    for (const m of [this.resolve, this.present]) m.dispose();
    if (collector === this) collector = null;
  }
}
