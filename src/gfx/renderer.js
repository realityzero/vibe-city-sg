// WebGL2 renderer + pmndrs post-processing (bloom, AgX tone mapping, SMAA, vignette) + dynamic resolution; on phones
// temporal anti-aliasing that upscales to the canvas (taa.js).
import * as THREE from 'three';
import { setPrimaryRenderer } from './texrelease.js';
import './heightfog.js'; // altitude-aware haze for every material (patches three's fog chunks)
import { VibeVisionEffect } from './vibevision.js';
import { N8AOPostPass } from 'n8ao';
import { AutoExposurePass, ExposureEffect } from './autoexposure.js';
import { FilmGradeEffect } from './filmgrade.js';
import { U } from './globals.js';
import { TAAPass } from './taa.js';
import { EffectComposer, RenderPass, EffectPass, GodRaysEffect, BlendFunction, BloomEffect, ToneMappingEffect, ToneMappingMode, SMAAEffect, SMAAPreset, FXAAEffect, VignetteEffect, BrightnessContrastEffect, HueSaturationEffect } from 'postprocessing';

// Contrast-adaptive sharpening (the RCAS kernel of AMD FSR 1): a negative-lobe cross filter whose lobe is limited
// per pixel so the result stays within the 4 neighbours' range — no halos, no overshoot, flat areas untouched. Runs
// on sqrt-encoded colour (close to the display's gamma, where RCAS is tuned). uSharpen: 0 off .. 1 full strength.
const SHARPEN_GLSL = /* glsl */`
uniform float uSharpen;
vec4 sharpen(const in vec4 c) {
  vec3 b = sqrt(max(texture2D(inputBuffer, vUvUp).rgb, 0.0)), d = sqrt(max(texture2D(inputBuffer, vUvLeft).rgb, 0.0));
  vec3 f = sqrt(max(texture2D(inputBuffer, vUvRight).rgb, 0.0)), h = sqrt(max(texture2D(inputBuffer, vUvDown).rgb, 0.0));
  vec3 e = sqrt(max(c.rgb, 0.0));
  vec3 mn = min(min(b, d), min(f, h)), mx = max(max(b, d), max(f, h));
  vec3 hitMin = min(mn, e) / (4.0 * mx + 1e-4), hitMax = (1.0 - max(mx, e)) / (4.0 * mn - 4.0 - 1e-4);
  vec3 l = max(-hitMin, hitMax);
  // RCAS's noise guard: a pixel that stands out of its neighbours' range on its own (texture grain near the pixel
  // grid, a lone speck) is sharpened half as much, so fine aliasing isn't amplified into a checker pattern
  const vec3 W = vec3(0.25, 0.5, 0.25);
  float lb = dot(b, W), ld = dot(d, W), lf = dot(f, W), lh = dot(h, W), le = dot(e, W);
  float range = max(max(max(lb, ld), max(lf, lh)), le) - min(min(min(lb, ld), min(lf, lh)), le);
  float nz = 1.0 - 0.5 * clamp(abs(0.25 * (lb + ld + lf + lh) - le) / (range + 1e-4), 0.0, 1.0);
  float lobe = max(-0.1875, min(max(l.r, max(l.g, l.b)), 0.0)) * uSharpen * nz;
  vec3 o = (lobe * (b + d + f + h) + e) / (4.0 * lobe + 1.0);
  return vec4(o * o, c.a);
}
`;

export const QUALITY = {
  // low (every phone): 0.8 x CSS pixels (iPhone 12 landscape: ~675x312), paid for by the narrower horizontal FOV on
  // wide phones (CameraRig) and refined by dynamic resolution; temporal anti-aliasing that upscales to a canvas of
  // 1.5 x CSS pixels (taa.js: a still view converges to that resolution's detail) instead of the browser's blurry
  // ~3.75x stretch; lite water reflections (quarter-res, amortised); no film grain (at that magnification it reads as
  // noise, not film)
  low: { pixelRatio: 0.8, upscale: 1.5, taa: true, shadows: 1024, shadowRadius: 110, reflections: 'lite', bloom: true, smaa: false, sharpen: 0.5, grain: false, ao: false, treeDist: 600, treeNear: 90, crownShell: true, drawDist: 2600 },
  medium: { pixelRatio: 1.0, shadows: 2048, shadowRadius: 150, reflections: true, bloom: true, smaa: true, ao: false, treeDist: 900, treeNear: 170, drawDist: 3500 },
  high: { pixelRatio: 1.25, shadows: 2048, shadowRadius: 170, reflections: true, bloom: true, smaa: true, ao: true, godrays: true, treeDist: 1300, treeNear: 230, drawDist: 5000 },
  ultra: { pixelRatio: 2.0, shadows: 4096, shadowRadius: 220, reflections: true, bloom: true, smaa: true, ao: true, godrays: true, treeDist: 1800, treeNear: 320, drawDist: 7000 },
};

// dynamic resolution steps down to this fraction of the preset's pixel ratio before anything else is given up
const DYN_FLOOR = 0.75;
// share of last frame's bloom kept while the view holds still (Renderer.setupPost): 3/4 averages the flicker of
// lights a pixel or two big over ~7 frames
const BLOOM_HOLD = 0.75;

export class Renderer {
  constructor(canvas, quality = 'high') {
    this.canvas = canvas;
    // (no depth buffer on the canvas: the scene renders into the composer's targets, the canvas only gets full-screen
    // passes — at 1.5 x CSS pixels on a phone that buffer alone would be ~3 MB)
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false, depth: false, logarithmicDepthBuffer: false });
    setPrimaryRenderer(r); // texture sources are freed once this renderer has them (gfx/texrelease.js)
    r.outputColorSpace = THREE.SRGBColorSpace;
    // shader info-log reads force synchronous driver waits; keep them for development only
    r.debug.checkShaderErrors = !!import.meta.env?.DEV || new URLSearchParams(location.search).has('debug');
    r.toneMapping = THREE.NoToneMapping;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap; // r186 swaps PCFSoft for PCF on the first shadow render (recompiling every program) — set it up front
    r.info.autoReset = false;
    // A/B switches for the phone image (tests): ?notaa (FXAA instead), ?noupscale (the browser stretches the canvas)
    const params = new URLSearchParams(location.search);
    this.allow = { taa: !params.has('notaa'), upscale: !params.has('noupscale') };
    this.setQuality(quality);
    this.composer = null;
    this.dynScale = 1;
    this.frameTimes = [];
  }

  setQuality(name) {
    this.qualityName = name;
    this.q = QUALITY[name] || QUALITY.high;
    this.dynScale = 1; this.shed = false;
    this.setResolutionPreference(this.resPref ?? 1);
  }
  /** user resolution scale x quality pixel ratio x a per-GPU cap (base M1/M2 GPUs start with fewer pixels so the
   * first minute is already at 60 fps; dynamic resolution refines it from there) */
  setResolutionPreference(scale = 1) {
    this.resPref = scale;
    this.basePixelRatio = Math.min(window.devicePixelRatio || 1, this.q.pixelRatio, this.autoPixelCap ?? Infinity) * scale;
    this.resize();
  }
  detectGpu() {
    const gl = this.renderer.getContext(), dbg = gl.getExtension('WEBGL_debug_renderer_info');
    this.gpuName = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
    // base (non Pro/Max/Ultra) Apple silicon: M1 7-8 GPU cores, M2 8-10
    if (/Apple M1(?! (Pro|Max|Ultra))/.test(this.gpuName)) this.autoPixelCap = 1.0;
    else if (/Apple M2(?! (Pro|Max|Ultra))/.test(this.gpuName)) this.autoPixelCap = 1.15;
    return this.gpuName;
  }

  setupPost(scene, camera) {
    this.scene = scene; this.camera = camera;
    const c = this.composer = new EffectComposer(this.renderer, { frameBufferType: THREE.HalfFloatType });
    this.renderPass = new RenderPass(scene, camera);
    this.renderPass.clearPass.setClearFlags(true, true, true);
    c.addPass(this.renderPass);
    // temporal AA: the scene is drawn with this frame's sub-pixel jitter, every later pass sees the plain projection
    // (the pass itself is the last of the chain, see below)
    this.taa = new TAAPass(camera);
    { const rp = this.renderPass, draw = rp.render.bind(rp);
      rp.render = (...a) => { const j = this.taa.enabled && this.taa.temporal && this.taa.jitter(); try { draw(...a); } finally { if (j) this.taa.unjitter(); } }; }
    this.autoExposure = new AutoExposurePass();
    this.exposureFx = new ExposureEffect();
    this.autoExposure.onTexture = t => { this.exposureFx.uniforms.get('tExposure').value = t; };
    c.addPass(this.autoExposure);
    // ambient occlusion (half-res, depth-aware upsample): contact shadows under cars, in arcades and street canyons
    this.ao = new N8AOPostPass(scene, camera, innerWidth, innerHeight);
    Object.assign(this.ao.configuration, { aoRadius: 1.0, distanceFalloff: 1.0, intensity: 1.6, halfRes: true, depthAwareUpsampling: true, aoSamples: 8, denoiseSamples: 4, denoiseRadius: 4, gammaCorrection: false, color: new THREE.Color(0, 0, 0) });
    c.addPass(this.ao);
    this.bloom = new BloomEffect({ intensity: 0.8, luminanceThreshold: 1.0, luminanceSmoothing: 0.3, mipmapBlur: true, radius: 0.62, levels: 6 });
    // bloom from half resolution (like most engines): the luminance extract is half-res and the blur chain starts at a
    // quarter — the same glow widths as a 7-level chain from full res, at a quarter of the pixel work
    this.bloom.luminancePass.resolution.scale = 0.5;
    { const mip = this.bloom.mipmapBlurPass, set = mip.setSize.bind(mip); mip.setSize = (w, h) => set(Math.ceil(w * 0.5), Math.ceil(h * 0.5)); }
    // what feeds the bloom is capped (hue kept) at night: a sign or lamp a few pixels big but 10-20x over white
    // spread into a blob of glow many times its size, worst at a phone's resolution
    // At night it keys on the brightest channel, not luminance: a red lantern or a blue tube is as bright to the eye as
    // a white lamp of the same peak, but a red's luminance is a fifth of the white's (a blue's a fourteenth) — pushed
    // up to the threshold, the lantern paper went peach-white under ACES before it glowed
    { const lm = this.bloom.luminanceMaterial; lm.uniforms.bloomMax = new THREE.Uniform(1e4); lm.uniforms.bloomHue = new THREE.Uniform(0);
      lm.fragmentShader = 'uniform float bloomMax;\nuniform float bloomHue;\n' + lm.fragmentShader.replace('vec4 texel=texture2D(inputBuffer,vUv);', 'vec4 texel=texture2D(inputBuffer,vUv);texel.rgb*=min(1.0,bloomMax/max(max(texel.r,max(texel.g,texel.b)),1e-4));')
        .replace('float l=luminance(texel.rgb);', 'float l=mix(luminance(texel.rgb),max(texel.r,max(texel.g,texel.b)),bloomHue);'); }
    // the glow is composited from that quarter-resolution chain: one bilinear tap magnifies each of its texels 4x into
    // a square with creased edges round a small bright light (a phone's chain is ~170 px wide, then upscaled again).
    // A cubic B-spline in 4 bilinear taps rounds it off.
    { const b = this.bloom, texel = new THREE.Uniform(new THREE.Vector2(1, 1)), setSize = b.setSize.bind(b);
      b.uniforms.set('bloomTexel', texel);
      b.setSize = (w, h) => { setSize(w, h); const t = b.mipmapBlurPass.texture.image; texel.value.set(1 / t.width, 1 / t.height); };
      b.fragmentShader = b.fragmentShader.replace('uniform float intensity;', `uniform float intensity;uniform vec2 bloomTexel;
        vec4 bloomSpline(vec2 uv){
          vec2 st=uv/bloomTexel-0.5,i=floor(st),f=st-i,f2=f*f,f3=f2*f;
          vec2 w0=(1.0-3.0*f+3.0*f2-f3)/6.0,w1=(4.0-6.0*f2+3.0*f3)/6.0,w3=f3/6.0,g0=w0+w1,g1=1.0-g0;
          vec2 p0=(i-0.5+w1/g0)*bloomTexel,p1=(i+1.5+w3/g1)*bloomTexel;
          return g0.y*(g0.x*texture2D(map,p0)+g1.x*texture2D(map,vec2(p1.x,p0.y)))+g1.y*(g0.x*texture2D(map,vec2(p0.x,p1.y))+g1.x*texture2D(map,p1));
        }`).replace('outputColor=texture2D(map,uv)*intensity;', 'outputColor=bloomSpline(uv)*intensity;'); }
    // A light a pixel or two big, or a lit line thinner than one, flickers in the bloom from frame to frame: the TAA
    // jitter moves it over the pixel grid, and which pixels it lights decides how much glow it makes. The TAA history,
    // clipped to each new frame and blended at weights that follow the sample grid, printed that flicker as a lattice
    // of squares round the light (the Flyer's rim at night). While the view holds still the glow is averaged over
    // frames instead (bloomKeep: the share of last frame's glow kept, set in render()). A non-finite texel in last
    // frame's glow is no history: NaN * 0 is NaN, so mixing it in at any share kept one bad frame's block for good.
    // This frame's glow gets the same test, and no glow is below zero: one bad pixel, blurred through the mips, blacked
    // out half the desktop frame for as long as it lasted (MBS at night, about one capture in five).
    { const b = this.bloom, mip = b.mipmapBlurPass, blur = mip.render.bind(mip), setSize = mip.setSize.bind(mip);
      const acc = [0, 1].map(() => new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, type: THREE.HalfFloatType }));
      const mat = new THREE.ShaderMaterial({
        uniforms: { tCur: { value: null }, tPrev: { value: null }, uKeep: { value: 0 } },
        vertexShader: 'varying vec2 vUv;\nvoid main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 1.0, 1.0); }',
        fragmentShader: 'uniform sampler2D tCur, tPrev;\nuniform float uKeep;\nvarying vec2 vUv;\nvoid main() {\n  vec4 c = texture2D(tCur, vUv), p = texture2D(tPrev, vUv);\n  if (!all(lessThan(abs(c), vec4(6e4)))) c = vec4(0.0);\n  c = max(c, vec4(0.0));\n  gl_FragColor = all(lessThan(abs(p), vec4(6e4))) ? mix(c, p, uKeep) : c;\n}',
        depthTest: false, depthWrite: false });
      let k = 0, fresh = true;
      this.bloomKeep = 0;
      mip.setSize = (w, h) => { setSize(w, h); const t = mip.texture.image; for (const a of acc) a.setSize(t.width, t.height); fresh = true; };
      mip.render = (renderer, input, ...rest) => {
        blur(renderer, input, ...rest);
        const u = mat.uniforms, out = acc[k];
        u.tCur.value = mip.texture; u.tPrev.value = acc[1 - k].texture; u.uKeep.value = fresh ? 0 : this.bloomKeep;
        const own = mip.fullscreenMaterial; mip.fullscreenMaterial = mat;
        renderer.setRenderTarget(out); renderer.render(mip.scene, mip.camera);
        mip.fullscreenMaterial = own;
        b.uniforms.get('map').value = out.texture; k = 1 - k; fresh = false;
      };
    }
    const tm = { aces: ToneMappingMode.ACES_FILMIC, agx: ToneMappingMode.AGX, neutral: ToneMappingMode.NEUTRAL }[new URLSearchParams(location.search).get('tm')] ?? ToneMappingMode.ACES_FILMIC;
    this.tone = new ToneMappingEffect({ mode: tm });
    const film = !new URLSearchParams(location.search).has('nofilm');
    this.gradeSat = film ? 0.04 : 0.12;
    this.grade = new HueSaturationEffect({ saturation: this.gradeSat, hue: 0 });
    this.bc = new BrightnessContrastEffect({ contrast: film ? 0.05 : 0.06, brightness: 0.0 });
    this.vignette = new VignetteEffect({ darkness: 0.3, offset: 0.34 });
    this.film = new FilmGradeEffect({ split: film ? 0.6 : 0, grain: film ? 0.011 : 0, lift: film ? 0.005 : 0 });
    c.addPass(new EffectPass(camera, this.bloom, this.exposureFx, this.tone, this.grade, this.bc, this.vignette, this.film));
    // crepuscular rays at golden hour: a sun disc mesh far away, occluded by the city in the god-ray mask
    this.sunMesh = new THREE.Mesh(new THREE.SphereGeometry(160, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffd9a0, fog: false, depthWrite: false, transparent: true, opacity: 0.9 }));
    this.sunMesh.frustumCulled = false; this.sunMesh.matrixAutoUpdate = true;
    scene.add(this.sunMesh);
    this.godRays = new GodRaysEffect(camera, this.sunMesh, { blendFunction: BlendFunction.SCREEN, samples: 36, density: 0.94, decay: 0.92, weight: 0.32, exposure: 0.42, clampMax: 0.85, resolutionScale: 0.32, blur: true });
    this.godPass = new EffectPass(camera, this.godRays);
    this.godPass.enabled = false;
    c.addPass(this.godPass);
    this.vibe = new VibeVisionEffect();
    this.vibePass = new EffectPass(camera, this.vibe);
    this.vibePass.enabled = false;
    c.addPass(this.vibePass);
    this.smaa = new SMAAEffect({ preset: SMAAPreset.MEDIUM });
    this.smaaPass = new EffectPass(camera, this.smaa);
    c.addPass(this.smaaPass);
    // the composer only draws to the screen from the last pass *added*: with SMAA off (low preset) every frame used to
    // end in an off-screen buffer — a black game. This pass is the screen output whenever SMAA is off: FXAA, the
    // phone's only anti-aliasing. Its edge test runs on perceptual (sqrt) luma: the composer's buffers are linear,
    // where the stock luminance() leaves most edges in shade and at night below its threshold.
    // Pixels FXAA leaves alone (no edge) are sharpened instead: the phone's frame is upscaled ~3.75x by the browser, a
    // bilinear stretch that softens everything (see SHARPEN_GLSL).
    const fxaa = new FXAAEffect();
    fxaa.fragmentShader = 'float fxaaLuma(vec3 c) { return sqrt(max(luminance(c), 0.0)); }\n' + fxaa.fragmentShader.replaceAll('luminance(texture2D', 'fxaaLuma(texture2D').replace('luminance(inputColor.rgb)', 'fxaaLuma(inputColor.rgb)')
      .replace('vec4 fxaa(', SHARPEN_GLSL + 'vec4 fxaa(').replace('{return inputColor;}', '{return sharpen(inputColor);}');
    fxaa.uniforms.set('uSharpen', this.sharpenU = new THREE.Uniform(0));
    this.outPass = new EffectPass(camera, fxaa);
    c.addPass(this.outPass);
    // phones: the canvas is drawn by temporal AA, upscaling (taa.js) — or with ?notaa by a spatial upscale of
    // whichever of the above ran last
    c.addPass(this.taa);
    this.applyQualityToPost();
    this.resize();
  }

  applyQualityToPost() {
    if (!this.composer) return;
    const up = this.upscaling, taa = !!this.q.taa && this.allow.taa;
    // anti-aliasing: TAA, else SMAA, else FXAA; the last pass that runs draws the canvas
    this.taa.temporal = taa; this.taa.enabled = taa || up;
    this.smaaPass.enabled = !!this.q.smaa; this.outPass.enabled = !this.q.smaa && !taa;
    const last = this.taa.enabled ? this.taa : this.q.smaa ? this.smaaPass : this.outPass;
    for (const p of [this.smaaPass, this.outPass, this.taa]) if (p.renderToScreen !== (p === last)) p.renderToScreen = p === last;
    if (this.ao) this.ao.enabled = !!this.q.ao && this.aoAllowed !== false;
    this.film.uniforms.get('uGrain').value = this.q.grain === false ? 0 : this.film.grain;
    // sharpening: as the upscaler draws the canvas, else in the FXAA output pass when it does
    this.taa.sharpen = this.q.sharpen ?? 0;
    this.sharpenU.value = this.taa.enabled ? 0 : this.q.sharpen ?? 0;
    this.bloom.blendMode.opacity.value = this.q.bloom && !new URLSearchParams(location.search).has('nobloom') ? 1 : 0;
  }

  /** the frame is upscaled in the engine (phones): the canvas holds the upscaler's output, not the internal frame */
  get upscaling() { return !!this.q.upscale && this.allow.upscale; }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    const pr = this.basePixelRatio * this.dynScale;
    this.width = Math.floor(w * pr); this.height = Math.floor(h * pr);
    // the canvas: at the internal resolution, or at the upscaler's output resolution (never above the screen's)
    this.renderer.setPixelRatio(this.upscaling ? Math.max(pr, Math.min(window.devicePixelRatio || 1, this.q.upscale)) : pr);
    this.renderer.setSize(w, h, false);
    this.canvas.style.width = w + 'px'; this.canvas.style.height = h + 'px';
    // the composer's buffers and passes at the internal resolution (its own setSize would follow the canvas)
    const c = this.composer;
    if (c) {
      c.inputBuffer.setSize(this.width, this.height); c.outputBuffer.setSize(this.width, this.height);
      c.depthRenderTarget?.setSize(this.width, this.height);
      for (const p of c.passes) p.setSize(this.width, this.height);
    }
    if (this.camera) { this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }
    this.onResize?.(this.width, this.height);
  }

  // GPU time of reflection + main render via EXT_disjoint_timer_query_webgl2 (async: results arrive a few frames
  // later). Includes some CPU-submission gaps, so it's a hint for headroom, not an exact GPU profile.
  gpuBegin() {
    const T = this._gt || (this._gt = { ext: this.renderer.getContext().getExtension('EXT_disjoint_timer_query_webgl2'), pending: [], active: null, n: 0, samples: [] });
    if (!T.ext || T.active || T.pending.length >= 6 || (T.n++ & 1)) return; // every other frame is plenty
    const gl = this.renderer.getContext(); T.active = gl.createQuery(); gl.beginQuery(T.ext.TIME_ELAPSED_EXT, T.active);
  }
  gpuEnd() {
    const T = this._gt; if (!T?.ext) return;
    const gl = this.renderer.getContext();
    if (T.active) { gl.endQuery(T.ext.TIME_ELAPSED_EXT); T.pending.push(T.active); T.active = null; }
    if (gl.getParameter(T.ext.GPU_DISJOINT_EXT)) { for (const q of T.pending) gl.deleteQuery(q); T.pending.length = 0; T.samples.length = 0; this.gpuMs = 0; return; }
    while (T.pending.length && gl.getQueryParameter(T.pending[0], gl.QUERY_RESULT_AVAILABLE)) {
      const q = T.pending.shift(); const ms = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6; gl.deleteQuery(q);
      T.samples.push(ms); this.gpuMs = this.gpuMs ? this.gpuMs * 0.9 + ms * 0.1 : ms;
    }
  }
  resetFrameStats() { this._dyn = null; if (this._gt) this._gt.samples.length = 0; }

  // Dynamic resolution for a steady 60 fps. Under vsync, averages and medians hide a GPU that misses every 8th frame,
  // so the game loop reports how many 60 Hz slots each tick missed. Per one-second window: >5% missed slots twice in a
  // row (and not CPU-bound — fewer pixels wouldn't help) steps resolution down; a clean run with GPU headroom probes
  // back up, with exponential backoff if the probe fails. Every resize reallocates all post targets (a 30-40 ms
  // hitch), hence the cooldowns. The ladder: resolution down to DYN_FLOOR, then the extras go (onShed: the water's
  // mirror of the city), and only then resolution below the floor — the phone image is what suffers most from fewer
  // pixels, even upscaled.
  trackFrame({ missed = 0, cpuMs = 0, eligible = true } = {}) {
    const now = performance.now();
    if (!eligible) { if (this._dyn) this._dyn.start = now; return; }
    const D = this._dyn || (this._dyn = { start: now, slots: 0, missed: 0, cpu: [], bad: 0, good: 0, changed: -1e9, lastUp: -1e9, beforeUp: null, backoff: 6 });
    if (now < D.start) return; // settling after a resize: its own reallocation hitch must not count as overload
    // a frame that lost 3+ slots is a one-off hitch (GC, a load, another app), not a GPU that's too slow: skip it
    if (missed < 3) { D.slots += 1 + missed; D.missed += missed; D.cpu.push(cpuMs); }
    if (now - D.start < 1000) return;
    const ratio = D.missed / D.slots;
    const pct = (a, p) => { const s = a.slice().sort((x, y) => x - y); return s[Math.floor((s.length - 1) * p)] ?? 0; };
    const cpu90 = pct(D.cpu, 0.9);
    const T = this._gt, gpu90 = T?.samples.length ? pct(T.samples, 0.9) : null; if (T) T.samples.length = 0;
    this.missRatio = ratio; this.cpu90 = cpu90; this.gpu90 = gpu90;
    D.start = now; D.slots = D.missed = 0; D.cpu.length = 0;
    if (!this.dynamicResolution) return;
    const overloaded = ratio > 0.05, cpuBound = cpu90 > 15;
    D.bad = overloaded && !cpuBound ? D.bad + 1 : 0;
    D.good = ratio === 0 && (gpu90 === null || gpu90 < 12.5) ? D.good + 1 : 0;
    let step = { scale: this.dynScale, shed: !!this.shed };
    // iOS Low Power Mode caps rAF at 30 Hz: every other 60 Hz slot is "missed" whatever the resolution. Signature: no
    // drop on the way down to DYN_FLOOR brought the miss ratio under ~0.42, and there it is ~1/2 with callbacks ~33 ms
    // apart (a GPU that takes 17-33 ms a frame looks the same after one step, and gets back under 16.7 ms on the way
    // down) -> undo the drops and pace the loop to 30 Hz slots (the game loop goes back to 60 once callbacks arrive at
    // 60 Hz again)
    if (D.preDrop && now - D.changed > 1500) {
      if (ratio < 0.42 || !(this.rafMs > 28)) D.preDrop = null; // the drops helped, or callbacks come at 60 Hz: not the cap
      else if (Math.abs(ratio - 0.5) < 0.08 && this.dynScale <= DYN_FLOOR + 0.01) {
        this.slotMs = 1000 / 30; step = D.preDrop.step; D.bad = D.good = 0; D.preDrop = null;
        if (this.setDynStep(step)) { D.changed = now; D.start = now + 1000; }
        return;
      }
    }
    const { scale, shed } = step, d = ratio > 0.2 ? 0.14 : 0.08;
    if (D.bad >= 2 && now - D.changed > 3000) {
      if (now - D.lastUp < 6000) { step = D.beforeUp; D.backoff = Math.min(64, D.backoff * 2); D.lastUp = -1e9; } // the probe up failed
      else {
        D.preDrop ??= { step }; // (where the ladder started)
        step = scale > DYN_FLOOR + 0.01 ? { scale: Math.max(DYN_FLOOR, scale - d), shed } : !shed && this.onShed ? { scale, shed: true } : { scale: Math.max(0.55, scale - d), shed };
      }
    } else if ((scale < 1 || shed) && D.good >= D.backoff && now - D.changed > 6000) {
      D.beforeUp = step; D.lastUp = now;
      step = scale < DYN_FLOOR - 0.01 ? { scale: Math.min(DYN_FLOOR, scale + 0.05), shed } : shed ? { scale, shed: false } : { scale: Math.min(1, scale + 0.05), shed };
    }
    if (this.setDynStep(step)) { D.changed = now; D.bad = D.good = 0; D.start = now + 1000; D.slots = D.missed = 0; D.cpu.length = 0; }
  }
  /** applies a step of the dynamic-resolution ladder; returns true if anything changed */
  setDynStep({ scale, shed }) {
    const changed = Math.abs(scale - this.dynScale) > 0.01 || shed !== !!this.shed;
    if (shed !== !!this.shed) { this.shed = shed; this.onShed?.(shed); }
    this.setDynScale(scale);
    return changed;
  }
  setDynScale(s) { if (Math.abs(s - this.dynScale) > 0.01) { this.dynScale = s; this.resize(); } }

  // place the god-ray sun and enable the pass only while the sun is low and visible
  updateSun(sunDir, rain, camera) {
    if (!this.sunMesh) return;
    const low = sunDir.y > -0.02 && sunDir.y < 0.42 && rain < 0.3 && !!this.q.godrays;
    this.sunMesh.position.copy(camera.position).addScaledVector(sunDir, 12000);
    this.sunMesh.visible = low;
    const fwd = this._f || (this._f = new THREE.Vector3()); camera.getWorldDirection(fwd);
    // only while the sun disc is on (or just off) screen
    const sp = (this._sunNdc || (this._sunNdc = new THREE.Vector3())).copy(this.sunMesh.position).project(camera);
    this.godPass.enabled = low && fwd.dot(sunDir) > 0 && Math.abs(sp.x) < 1.3 && Math.abs(sp.y) < 1.3;
    if (low) this.godRays.blendMode.opacity.value = THREE.MathUtils.smoothstep(sunDir.y, -0.02, 0.06) * (1 - THREE.MathUtils.smoothstep(sunDir.y, 0.25, 0.42)) * (1 - rain / 0.3);
  }

  render(dt) {
    if (this.film) {
      // golden-hour grade while the sun is within ~18 deg of the horizon (handing over to the night grade at dusk)
      const sy = U.sunDir.value.y, fu = this.film.uniforms;
      fu.get('uNight').value = U.night.value;
      fu.get('uGolden').value = (1 - THREE.MathUtils.smoothstep(sy, 0.12, 0.32)) * THREE.MathUtils.smoothstep(sy, -0.1, 0.0) * (1 - U.rain.value);
    }
    // eye adaptation ceiling: daylight 1.4 (a dark tower filling the frame mustn't turn the sky to paper), more room in
    // the golden hour when the low sun leaves streets in shadow under a dimming sky, night 1.6 (night stays night: at
    // 1.95 a dark frame was lifted until its unlit walls and lawns read as dusk)
    if (this.autoExposure) { const golden = 1 - THREE.MathUtils.smoothstep(U.sunDir.value.y, 0.04, 0.28); this.autoExposure.maxE = THREE.MathUtils.lerp(THREE.MathUtils.lerp(1.4, 2.3, golden), 1.6, U.night.value) * (1 - 0.3 * U.rain.value); }
    // a downpour drains the colour out of the afternoon
    this.grade.saturation = THREE.MathUtils.lerp(this.gradeSat, -0.3, U.rain.value * (1 - U.night.value));
    // physically-based bloom: no hard threshold (a thresholded sky around the sun bloomed into a disc with a coloured
    // rim); a small fraction of the blurred frame is added, so only genuinely bright things glow. Night = stronger.
    if (this.bloom) {
      const n = Math.min(1, U.night.value * 1.4);
      this.bloom.luminanceMaterial.threshold = THREE.MathUtils.lerp(0.6, 0.35, n);
      this.bloom.luminanceMaterial.smoothing = THREE.MathUtils.lerp(2.5, 1.2, n);
      this.bloom.intensity = (this._bloomI ?? 1) * THREE.MathUtils.lerp(0.2, 0.52, n);
      this.bloom.luminanceMaterial.uniforms.bloomMax.value = THREE.MathUtils.lerp(1e4, 8, n);
      this.bloom.luminanceMaterial.uniforms.bloomHue.value = n;
      // (see setupPost) up to BLOOM_HOLD of last frame's glow is kept while the view moves under ~1/4 pixel a frame
      // (a light 20 m off taken as typical for the camera's travel), none once it moves 1.5 pixels
      const c = this.camera, S = this._still || (this._still = { q: new THREE.Quaternion(), p: new THREE.Vector3(1e9, 0, 0) });
      const px = THREE.MathUtils.degToRad(c.getEffectiveFOV()) / Math.max(1, this.height);
      const moved = (2 * Math.acos(Math.min(1, Math.abs(S.q.dot(c.quaternion)))) + c.position.distanceTo(S.p) / 20) / px;
      this.bloomKeep = BLOOM_HOLD * (1 - THREE.MathUtils.smoothstep(moved, 0.25, 1.5));
      S.q.copy(c.quaternion); S.p.copy(c.position);
    }
    // procedural detail is filtered for the displayed pixel: under temporal upscaling, a fraction of a rendered one
    U.pixelFoot.value = this.taa?.enabled && this.taa.temporal ? this.width / this.canvas.width : 1;
    if (this.composer) this.composer.render(dt); else this.renderer.render(this.scene, this.camera);
  }
}
