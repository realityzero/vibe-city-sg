// Temporal anti-aliasing and upscaling for phones: the last pass of the chain, drawing the canvas at 1.5 x CSS pixels
// from a frame rendered and post-processed at ~0.8 x. Each frame the scene is drawn with a different sub-pixel offset
// of the projection (Halton 2,3, 32 phases), so over a few frames its samples land all over each canvas pixel. This
// pass keeps an image at the canvas resolution (the history), reprojects it onto the new frame from the depth buffer
// and the two camera poses — the static city lands exactly where it was — clips it to the new frame's 3x3
// neighbourhood (whatever changed, lit up or was uncovered can't leave a trail) and blends in the new samples, each
// weighted by how close it fell to the pixel's centre. A still or slowly moving view converges to detail the internal
// resolution never had (signs, block numbers, leaves, louvres, railings); where there is no history, the new frame
// alone is upscaled (the same weights, widened to the internal pixel). The canvas gets the history sharpened (FSR 1's
// RCAS), which never feeds back into it.
// The temporal blend runs in display space, after bloom and tone mapping (which see the jittered frame: a sub-pixel
// light's glow is averaged here with everything else), on sqrt-encoded colour (close to the display's gamma), stored
// in 8 bits with stochastic rounding so the history converges instead of stalling a few levels short (a 1/10 blend
// can't move an 8-bit value by less than 5 levels).
// Things that move on their own (cars, people, boats) have no motion vectors, and a small one's neighbourhood always
// holds the background it is crossing, so clipping alone would let them fade in like ghosts. Their materials write a
// stencil mark instead (markMoving), turned into a mark texture at the internal resolution each frame; the history's
// alpha remembers where moving things were:
//  - the static world: reprojected history, except where a moving thing stood last frame (that is its trail);
//  - moving things: the new frame upscaled, half of last frame's pixel at the same place if a moving thing was there
//    too (clipped hard);
//  - the player's vehicle (CARRIED, see carry()): one rigid body whose two poses are known, so its pixels are
//    reprojected exactly through them and accumulate like the static world, whatever the camera does.
// Memory (iPhone 12): two RGBA8 histories at the canvas resolution (~3 MB each, read one / write the other) and an R8
// mark texture at the internal resolution (~0.2 MB) that shares the composer's depth-stencil buffer.
import * as THREE from 'three';
import { Pass } from 'postprocessing';

export const MOVING = 1, CARRIED = 2;

/** Marks a material as drawing something that moves on its own (see above). Render state only: no new program. */
export function markMoving(material, mark = MOVING) {
  Object.assign(material, { stencilWrite: true, stencilRef: mark, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp });
  return material;
}

const halton = (i, b) => { let f = 1, r = 0; for (; i > 0; i = Math.floor(i / b)) { f /= b; r += f * (i % b); } return r; };
// (an upscaler wants ~8 samples per canvas pixel over the sequence: 8 x 1.875^2 at 1.5 / 0.8)
const JITTER = Array.from({ length: 32 }, (_, i) => [halton(i + 1, 2) - 0.5, halton(i + 1, 3) - 0.5]);

const VERT = 'void main() { gl_Position = vec4(position.xy, 1.0, 1.0); }';

const RESOLVE = /* glsl */`
uniform sampler2D tColor;   // this frame after post (linear), drawn with the jitter, at the internal resolution
uniform highp sampler2D tDepth; // its depth
uniform sampler2D tMark;    // its marks: 0 static, 0.5 moving, 1 the carried vehicle
uniform sampler2D tHistory; // last frame's result: sqrt-encoded colour, alpha 1 where a moving thing was
uniform mat4 uReproject;    // this frame's NDC -> last frame's clip space (both without jitter): the static world
uniform mat4 uCarry;        // the same for points riding on the carried vehicle
uniform vec2 uJitter;       // this frame's sub-pixel offset, internal pixels
uniform vec2 uOut;          // the output size, pixels
uniform float uHistory;     // 0: no usable history (no temporal AA, a cut, a resize)
uniform float uFrame;

vec3 toYCoCg(vec3 c) { return vec3(dot(c, vec3(0.25, 0.5, 0.25)), dot(c, vec3(0.5, 0.0, -0.5)), dot(c, vec3(-0.25, 0.5, -0.25))); }
vec3 fromYCoCg(vec3 c) { return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }

// Catmull-Rom history fetch from 5 bilinear taps: a sharp resample, so the image doesn't soften frame after frame
vec3 historyAt(vec2 uv) {
  vec2 p = uv * uOut, t1 = floor(p - 0.5) + 0.5, f = p - t1;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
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
  float mark = texelFetch(tMark, kd, 0).r;
  bool moving = mark > 0.25 && mark < 0.75, carried = mark > 0.75;
  // reprojected through both camera poses (and, riding on the carried vehicle, both of its poses); a moving thing
  // looks at last frame's same pixel
  vec4 pc = (carried ? uCarry : uReproject) * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vec2 hv = moving ? uv : pc.xy / pc.w * 0.5 + 0.5;
  bool onScreen = moving || (pc.w > 0.0 && all(greaterThan(hv, vec2(0.0))) && all(lessThan(hv, vec2(1.0))));
  float was = texture2D(tHistory, hv).a; // a moving thing stood there last frame
  // how much of the result is the new frame alone (no usable history)
  float fresh = moving ? (was > 0.5 ? 0.5 : 1.0) : carried ? (onScreen && was > 0.5 ? 0.0 : 1.0) : (onScreen ? was : 1.0);
  if (uHistory < 0.5) fresh = 1.0;
  // a history resampled frame after frame softens: the faster the view sweeps across, the more of the new frame goes
  // in and the tighter the box (a still view averages ~25 jittered frames; driving past foliage, ~4)
  float motion = clamp(length((hv - uv) * inSize) / 10.0, 0.0, 1.0);
  // the new samples' weights: a Gaussian on their distance to the pixel's centre, as wide as an output pixel while the
  // history holds the detail (the pixel converges to the samples that fell on it), widening to an internal pixel in
  // motion and wherever the new frame stands alone (moving things, the uncovered): an anti-aliased spatial upscale
  float wide = moving ? 1.0 : max(fresh, clamp(motion * 4.0, 0.0, 1.0));
  float K = 2.29 / mix(scale.x * scale.x, 1.0, wide);
  // the 3x3 neighbourhood: its colour moments (the clip box) and this frame resampled at the pixel's centre
  vec2 f = vec2(k0) + 0.5 - qj;
  vec3 m1 = vec3(0.0), m2 = vec3(0.0), mn = vec3(1e9), mx = vec3(-1e9), cur = vec3(0.0);
  float wsum = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 c = toYCoCg(sqrt(max(texelFetch(tColor, clamp(k0 + ivec2(x, y), ivec2(0), lim), 0).rgb, 0.0)));
    m1 += c; m2 += c * c; mn = min(mn, c); mx = max(mx, c);
    vec2 o = f + vec2(x, y);
    float w = exp(-K * dot(o, o));
    cur += c * w; wsum += w;
  }
  cur /= wsum;
  vec3 res = cur;
  if (fresh < 1.0) {
    vec3 mu = m1 / 9.0, sigma = sqrt(max(m2 / 9.0 - mu * mu, 0.0));
    float gamma = moving ? 1.0 : mix(1.25, 0.85, motion);
    // this frame's share in proportion to the samples' weight, so the pixel converges to their weighted average: up
    // to ~1/8 for a sample right on a still pixel's centre, ~1/3 in fast motion
    float alpha = mix(0.12, 0.35, motion) * min(1.0, wsum);
    vec3 h = toYCoCg(moving ? texelFetch(tHistory, ivec2(gl_FragCoord.xy), 0).rgb : historyAt(hv));
    // clip the history toward the box centre (not a per-channel clamp: keeps its hue). A still view keeps a margin of
    // the samples' range: a feature thinner than a sample (a road marking, a lit window) is missed by some jitter
    // phases, and a box from only those would clip away, phase after phase, the detail the others resolved
    float still = moving ? 0.0 : 1.0 - clamp(motion * 5.0, 0.0, 1.0);
    vec3 r = (mx - mn) * still;
    vec3 lo = mix(max(mn, mu - gamma * sigma), mn - r, still), hi = mix(min(mx, mu + gamma * sigma), mx + r, still);
    vec3 centre = 0.5 * (hi + lo), ext = max(0.5 * (hi - lo), vec3(1e-4)), v = h - centre;
    vec3 a = abs(v / ext);
    float m = max(a.x, max(a.y, a.z));
    if (m > 1.0) h = centre + v / m;
    res = mix(moving ? h : mix(h, cur, alpha), cur, fresh);
  }
  // rounded stochastically to 8 bits (interleaved gradient noise, a new phase each frame)
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy + mod(uFrame, 64.0) * 5.588238, vec2(0.06711056, 0.00583715))));
  gl_FragColor = vec4(max(fromYCoCg(res), 0.0) + (n - 0.5) / 255.0, moving || carried ? 1.0 : 0.0);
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
    // this frame's marks, drawn through the composer's stencil (its depth-stencil texture is attached)
    this.marks = new THREE.WebGLRenderTarget(1, 1, { format: THREE.RedFormat, depthBuffer: true, stencilBuffer: true });
    this.marks.texture.generateMipmaps = false;
    const markMat = mark => new THREE.ShaderMaterial({ uniforms: { uMark: { value: mark === MOVING ? 0.5 : 1 } }, vertexShader: VERT,
      fragmentShader: 'uniform float uMark; void main() { gl_FragColor = vec4(uMark); }', depthTest: false, depthWrite: false,
      stencilWrite: true, stencilWriteMask: 0, stencilRef: mark, stencilFunc: THREE.EqualStencilFunc });
    this.markMats = [markMat(MOVING), markMat(CARRIED)];
    this.resolve = new THREE.ShaderMaterial({
      uniforms: {
        tColor: { value: null }, tDepth: { value: null }, tMark: { value: this.marks.texture }, tHistory: { value: null },
        uReproject: { value: new THREE.Matrix4() }, uCarry: { value: new THREE.Matrix4() }, uJitter: { value: new THREE.Vector2() },
        uOut: { value: new THREE.Vector2(1, 1) }, uHistory: { value: 0 }, uFrame: { value: 0 },
      },
      vertexShader: VERT, fragmentShader: RESOLVE, depthTest: false, depthWrite: false,
    });
    this.present = new THREE.ShaderMaterial({ uniforms: { tHistory: { value: null }, uSharpen: { value: 0 } }, vertexShader: VERT, fragmentShader: PRESENT, depthTest: false, depthWrite: false });
    this.fullscreenMaterial = this.resolve;
    this.frame = 0;
    this.saved = new THREE.Matrix4(); this.savedInv = new THREE.Matrix4();
    this.viewProj = new THREE.Matrix4(); this.prevViewProj = new THREE.Matrix4(); this.prevPos = new THREE.Vector3();
    this.carried = null; this.carriedPose = new THREE.Matrix4(); this.prevCarriedPose = null;
    this.reset = true;
    this._size = new THREE.Vector2(); this._clear = new THREE.Color();
  }

  /** marks the player's vehicle: its pixels are reprojected through its own two poses (see above) */
  carry(object) {
    if (object === this.carried) return;
    this.carried?.traverse(o => { if (o.material?.stencilRef === CARRIED) o.material.stencilRef = MOVING; });
    object?.traverse(o => { if (o.material?.stencilRef === MOVING) o.material.stencilRef = CARRIED; });
    this.carried = object; this.prevCarriedPose = null;
  }

  setDepthTexture(depthTexture) { this.resolve.uniforms.tDepth.value = depthTexture; this.marks.depthTexture = depthTexture; }
  setSize(width, height) { this.marks.setSize(width, height); this.reset = true; }

  /** offsets the projection by this frame's sub-pixel jitter (the RenderPass draws with it); returns true if applied */
  jitter() {
    const cam = this.view, { width: w, height: h } = this.marks;
    if (w < 2) return false;
    cam.updateMatrixWorld();
    this.viewProj.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const [jx, jy] = JITTER[this.frame++ % JITTER.length];
    this.resolve.uniforms.uJitter.value.set(jx, jy);
    this.saved.copy(cam.projectionMatrix); this.savedInv.copy(cam.projectionMatrixInverse);
    const e = cam.projectionMatrix.elements;
    e[8] -= 2 * jx / w; e[9] -= 2 * jy / h; // shifts the image by (jx, jy) pixels
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    return true;
  }
  unjitter() { this.view.projectionMatrix.copy(this.saved); this.view.projectionMatrixInverse.copy(this.savedInv); }

  render(renderer, inputBuffer) {
    const U = this.resolve.uniforms, cam = this.view, temporal = this.temporal;
    const out = renderer.getDrawingBufferSize(this._size), [prev, next] = this.histories;
    if (next.width !== out.x || next.height !== out.y) { for (const t of this.histories) t.setSize(out.x, out.y); this.reset = true; }
    if (temporal) {
      // this frame's marks from the stencil
      const clearAlpha = renderer.getClearAlpha(); renderer.getClearColor(this._clear);
      renderer.setRenderTarget(this.marks);
      renderer.setClearColor(0x000000, 0); renderer.clear(true, false, false); renderer.setClearColor(this._clear, clearAlpha);
      for (const m of this.markMats) { this.fullscreenMaterial = m; renderer.render(this.scene, this.camera); }
      // a cut (teleport, cutscene shot change) starts over rather than blending two unrelated views
      U.uHistory.value = this.reset || cam.position.distanceToSquared(this.prevPos) > 400 ? 0 : 1;
      const toWorld = U.uReproject.value.copy(this.viewProj).invert();
      // the carried vehicle: from this frame's view into its own frame, out to the world at its last pose (just taken
      // over: as if it stood still)
      if (this.carried) this.carriedPose.copy(this.carried.matrixWorld);
      U.uCarry.value.copy(this.carriedPose).invert().premultiply(this.prevCarriedPose ?? this.carriedPose).premultiply(this.prevViewProj).multiply(toWorld);
      toWorld.premultiply(this.prevViewProj);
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
    if (this.carried) (this.prevCarriedPose ??= new THREE.Matrix4()).copy(this.carriedPose);
    this.reset = false;
  }

  dispose() {
    super.dispose();
    for (const t of this.histories) t.dispose();
    this.marks.depthTexture = null; this.marks.dispose(); // (the depth-stencil texture is the composer's)
    for (const m of [this.resolve, this.present, ...this.markMats]) m.dispose();
  }
}
