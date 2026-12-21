// Scores the phone image in motion (Low, iPhone 12 landscape, canvas 1266x585). The game loop is stopped and the
// sim paused; each scene settles with the camera still, then moves the camera (and a car) at a fixed speed with the
// game stepped at dt 0 and the exposure held (no sim, no shader time: only the camera, the car and the TAA's jitter
// change), and compares the move's last frame with the same pose held still until the TAA has converged (history
// reset, 64 jittered frames). PSNR and SSIM on luma over each scene's crops, a gradient-energy ratio (sharpness:
// under 1 is softer than the still view), and for the car its own box (stair-steps, edge flicker) and the trail it
// left (ghosting). Score: the mean of the camera scenes' PSNR, the car's and its trail's (dB, higher is better).
// Not in the score: cut1 and cut4, the first and fourth frames after the history's reset against the converged still
// (the upscale with no history yet, as after a cut or where a mover uncovers the street).
// The still view itself must not change for the worse: with --base (another run's --out) each scene's converged still
// is compared with that run's (stillBase: PSNR, ~42 dB is the same image), and stillGrad is its own sharpness.
// --ghost scores instead what the motion vectors don't describe, the camera still and the clock running (dt 1/60):
// the bay's animated water and a downpour, each against its own last frame held (the clock stopped) until converged.
// The margin that keeps a still view's sub-sample detail must not hold these as a smear or as trails.
// --variants runs shader variants of the resolve interleaved with the unpatched one in the same page (A, B, A, B per
// scene and repetition): each a list of in-page patches, as --patch, applied over --patch.
//   node tests/scratch/taascore.mjs --url http://127.0.0.1:5205/ [--reps 3] [--only pan-slow,follow] [--out dir]
//                                   [--base dir] [--patch a.js,b.js (run in the page after load)] [--json out.json]
//                                   [--variants "name:a.js+b.js;name2:c.js"] [--ghost]
import { launch } from '../mobile/lib.mjs';
import { execFileSync } from 'child_process';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:5205/'), REPS = +arg('reps', 3), ONLY = arg('only', ''), OUT = arg('out', ''), BASE = arg('base', ''), PATCH = arg('patch', ''), JSON_OUT = arg('json', '');
const VARIANTS = [['base', []], ...arg('variants', '').split(';').filter(Boolean).map(v => { const [n, ps] = v.split(':'); return [n, ps.split('+')]; })];
const HOUR = +arg('t', 16), MOVE = 40, CONVERGE = 64, GHOST = process.argv.includes('--ghost');
if (OUT) fs.mkdirSync(OUT, { recursive: true });

// Each scene: setup(g, V) in the page returns its state (s.v: a car to follow on screen); pose(g, V, s, i) sets frame
// i of the move (i < 0: the settle pose). crops: [x, y, w, h] in canvas pixels.
const SCENES = [
  // a pan across Bukit Merah's HDB blocks by day (window grids, block numbers, roofs): ~1.5 and ~5 rendered px a frame
  { name: 'pan-slow', crops: [[300, 120, 660, 330]],
    setup: (g, V) => ({ c: new V(-1745, 30, -13), a: -2.62, da: 0.0052 }),
    pose: (g, V, s, i) => { const a = s.a + Math.max(0, i) * s.da; g.cameraRig.override = { position: s.c.clone(), lookAt: new V(s.c.x + Math.cos(a) * 160, 10, s.c.z + Math.sin(a) * 160), snap: true }; } },
  { name: 'pan-fast', crops: [[300, 120, 660, 330]],
    setup: (g, V) => ({ c: new V(-1745, 30, -13), a: -2.79, da: 0.0175 }),
    pose: (g, V, s, i) => { const a = s.a + Math.max(0, i) * s.da; g.cameraRig.override = { position: s.c.clone(), lookAt: new V(s.c.x + Math.cos(a) * 160, 10, s.c.z + Math.sin(a) * 160), snap: true }; } },
  // the Raffles Place towers across the bay from the MBS promenade (lit floors at night with --t 21): ~1.5 rendered px a
  // frame. Only when named in --only (the default score's scenes stay as they were)
  { name: 'pan-skyline', optIn: true, crops: [[0, 40, 1266, 330]],
    setup: (g, V) => ({ c: new V(930, 14, 230), a: Math.atan2(420 - 230, 280 - 930) - 0.1, da: 0.0052 }),
    pose: (g, V, s, i) => { const a = s.a + Math.max(0, i) * s.da; g.cameraRig.override = { position: s.c.clone(), lookAt: new V(s.c.x + Math.cos(a) * 160, 34, s.c.z + Math.sin(a) * 160), snap: true }; } },
  // walking pace down a Chinatown street (shop signs, shutters, five-foot ways): forward motion, 1.4 m/s
  { name: 'dolly', crops: [[150, 100, 480, 380], [640, 100, 480, 380]],
    setup: (g, V) => { const a = new V(-465, 4, 428), b = new V(-537, 5.5, 387); return { a, f: b.clone().sub(a).normalize() }; },
    pose: (g, V, s, i) => { const p = s.a.clone().addScaledVector(s.f, Math.max(0, i) * 0.0233); g.cameraRig.override = { position: p, lookAt: p.clone().addScaledVector(s.f, 40), snap: true }; } },
  // the play-driving view: a car at 54 km/h on a main road, the camera behind it at the follow distance
  { name: 'follow', crops: [[120, 60, 1026, 470]], car: true,
    setup: road, pose: (g, V, s, i) => {
      const p = s.p.clone().addScaledVector(s.f, Math.max(0, i) * 0.25);
      s.v.root.position.copy(p);
      g.cameraRig.override = { position: p.clone().addScaledVector(s.f, -6.8).add(new V(0, 2.5, 0)), lookAt: p.clone().addScaledVector(s.f, 6).add(new V(0, 1.1, 0)), snap: true };
    } },
  // the same car passing a camera at the kerb at 54 km/h (no camera motion: whatever trails behind it is ghosting)
  { name: 'passby', crops: [[120, 60, 1026, 470]], car: true,
    setup: road, pose: (g, V, s, i) => {
      const p = s.p.clone().addScaledVector(s.f, (Math.max(0, i) - MOVE) * 0.25 - 4);
      s.v.root.position.copy(p);
      // (from the far lanes: the kerb side has trees between)
      const side = new V(s.f.z, 0, -s.f.x), at = s.p.clone().addScaledVector(s.f, -9);
      g.cameraRig.override = { position: at.clone().addScaledVector(side, 7).add(new V(0, 1.7, 0)), lookAt: at.clone().add(new V(0, 0.9, 0)), snap: true };
    } },
];
// guards, not in the score: the same moves with the clock running (wind in the leaves, clouds), so history that
// should have been refused shows as smear against the still, whose clock stops at the move's last frame
for (const n of ['pan-slow', 'follow']) SCENES.push({ ...SCENES.find(s => s.name === n), name: n + '-live', dt: 1 / 60 });
const GHOST_SCENES = [
  // the bay below the Merlion: its surface's animated normals, reprojected as if they stood still
  { name: 'water', dt: 1 / 60, crops: [[0, 330, 1266, 255]], setup: (g, V) => stand(g, V, [652, 7, 62], [611, 7, 22]), pose: (g, V, s) => { g.cameraRig.override = s.o; } },
  // a downpour down the street at the new game's spawn: the streaks fall ~9 rendered px a frame (no motion vectors)
  { name: 'rain', dt: 1 / 60, crops: [[0, 0, 1266, 585]],
    setup: (g, V) => {
      g.weather.force(1); g.weather.lightningStrike = () => { }; g.U.wet.value = 1;
      // (the sim is paused: the weather's update, which hands the rain its strength and the camera, doesn't run)
      const W = g.weather; W.mat.uniforms.uRain.value = 1; W.mat.uniforms.uCam.value.set(-375, 1.7, 406); W.mesh.visible = true;
      return stand(g, V, [-375, 1.7, 406], [-350, 1.5, 385]);
    },
    pose: (g, V, s) => { g.cameraRig.override = s.o; } },
];
// (page-side helpers: stringified into the page with each scene)
function road(g, V) {
  if (!g.__scoreRoad) {
    g.debugTp(-60, 1000, 0);
    const v = g.debugCar('sedan'), f = new V(0, 0, -1).applyQuaternion(v.root.quaternion).setY(0).normalize();
    g.player.root.visible = false; // (sat in a car the script moves, not the seat it would follow)
    g.__scoreRoad = { v, p: v.root.position.clone(), f };
  }
  return g.__scoreRoad;
}
function stand(g, V, pos, look) {
  // (the player near what the camera looks at, as the gallery's views: the city streams in round them)
  const at = new V(look[0] + (pos[0] - look[0]) * 0.25, 0, look[2] + (pos[2] - look[2]) * 0.25);
  g.player.teleport(g.safe.find(at) || at, 0); g.player.root.visible = false;
  return { o: { position: new V(...pos), lookAt: new V(...look), snap: true } };
}
function carBox(g, V, s) {
  const d = s.v.model.dims, cam = g.camera, W = g.R.renderer.getContext().drawingBufferWidth, H = g.R.renderer.getContext().drawingBufferHeight;
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const x of [-0.5, 0.5]) for (const y of [0, 1]) for (const z of [-0.5, 0.5]) {
    const q = new V(x * d.width, y * d.height, z * d.length).applyQuaternion(s.v.root.quaternion).add(s.v.root.position).project(cam);
    const px = (q.x * 0.5 + 0.5) * W, py = (0.5 - q.y * 0.5) * H;
    x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
  }
  return [Math.floor(x0), Math.floor(y0), Math.ceil(x1), Math.ceil(y1)];
}

// ---------------------------------------------------------------- image measures (luma, canvas pixels, top row first)
function luma(rgba, w, h) {
  const y = new Float32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const s = ((h - 1 - j) * w + i) * 4; y[j * w + i] = 0.2126 * rgba[s] + 0.7152 * rgba[s + 1] + 0.0722 * rgba[s + 2]; }
  return y;
}
const rectMask = (w, h, rects, minus = []) => {
  const m = new Uint8Array(w * h);
  for (const [x0, y0, x1, y1] of rects) for (let j = Math.max(0, y0); j < Math.min(h, y1); j++) m.fill(1, j * w + Math.max(0, x0), j * w + Math.min(w, x1));
  for (const [x0, y0, x1, y1] of minus) for (let j = Math.max(0, y0); j < Math.min(h, y1); j++) m.fill(0, j * w + Math.max(0, x0), j * w + Math.min(w, x1));
  return m;
};
const cropMask = (w, h, crops) => rectMask(w, h, crops.map(([x, y, cw, ch]) => [x, y, x + cw, y + ch]));
function psnr(a, b, m) {
  let e = 0, n = 0;
  for (let k = 0; k < a.length; k++) if (m[k]) { const d = a[k] - b[k]; e += d * d; n++; }
  return n ? 10 * Math.log10(255 * 255 / Math.max(e / n, 1e-6)) : NaN;
}
// SSIM (Gaussian window 11, sigma 1.5) averaged over the mask
function blur(src, w, h) {
  const K = [], R = 5; let s = 0;
  for (let i = -R; i <= R; i++) { K.push(Math.exp(-i * i / (2 * 1.5 * 1.5))); s += K[K.length - 1]; }
  for (let i = 0; i < K.length; i++) K[i] /= s;
  const t = new Float32Array(w * h), o = new Float32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { let a = 0; for (let k = -R; k <= R; k++) a += K[k + R] * src[j * w + Math.min(w - 1, Math.max(0, i + k))]; t[j * w + i] = a; }
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { let a = 0; for (let k = -R; k <= R; k++) a += K[k + R] * t[Math.min(h - 1, Math.max(0, j + k)) * w + i]; o[j * w + i] = a; }
  return o;
}
function ssim(a, b, w, h, m) {
  const mul = (x, y) => x.map((v, k) => v * y[k]);
  const ma = blur(a, w, h), mb = blur(b, w, h), saa = blur(mul(a, a), w, h), sbb = blur(mul(b, b), w, h), sab = blur(mul(a, b), w, h);
  const C1 = (0.01 * 255) ** 2, C2 = (0.03 * 255) ** 2;
  let s = 0, n = 0;
  for (let k = 0; k < a.length; k++) if (m[k]) {
    const va = saa[k] - ma[k] ** 2, vb = sbb[k] - mb[k] ** 2, cab = sab[k] - ma[k] * mb[k];
    s += ((2 * ma[k] * mb[k] + C1) * (2 * cab + C2)) / ((ma[k] ** 2 + mb[k] ** 2 + C1) * (va + vb + C2)); n++;
  }
  return n ? s / n : NaN;
}
function gradEnergy(a, w, h, m) {
  let s = 0, n = 0;
  for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) { const k = j * w + i; if (!m[k]) continue; s += Math.hypot(a[k + 1] - a[k - 1], a[k + w] - a[k - w]); n++; }
  return n ? s / n : NaN;
}
const savePng = (rgba, w, h, f) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-i', '-', '-vf', 'vflip', f], { input: Buffer.from(rgba) });

// ---------------------------------------------------------------- run
const h = await launch('chromium', { exclusive: false });
const errs = [], consoleErrs = []; h.page.on('pageerror', e => errs.push(e.message));
h.page.on('console', m => { if (m.type() === 'error') consoleErrs.push(m.text()); }); // (a patch that fails to compile shows only here)
// the page's Math.random seeded (mulberry32): tree variants, spawns and the like come out the same every load
await h.ctx.addInitScript(() => { let a = 0x2545f491; Math.random = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; });
await h.page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=${HOUR}&q=low&fixedres&rain=0`, { waitUntil: 'load' }); // (dry from the start: the afternoon downpour greyed the haze before it could be stopped)
await h.page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000 });
await h.page.evaluate(() => { __game.timeScale = 0; document.getElementById('ui').style.display = 'none'; });
await h.page.waitForTimeout(2000);
for (const f of PATCH ? PATCH.split(',') : []) await h.page.evaluate(fs.readFileSync(f, 'utf8'));
await h.page.evaluate(() => { window.__shaders = ['resolve', 'present'].map(k => [k, __game.R.taa[k].fragmentShader]); });
const useVariant = async ps => {
  await h.page.evaluate(() => { for (const [k, src] of __shaders) { const m = __game.R.taa[k]; m.fragmentShader = src; m.needsUpdate = true; } });
  for (const f of ps) await h.page.evaluate(fs.readFileSync(f, 'utf8'));
};
await h.page.evaluate(([roadSrc, boxSrc, standSrc, MOVE]) => {
  const g = __game;
  g.__tick = g.tick; g.tick = () => { };
  g.paused = true; // (the sim stands still; camera, render and TAA run)
  // what the sim spawned at random is cleared (frozen where it stood, it made every load's scene a little different)
  const T = g.traffic.renderer;
  for (const p of [...[...T.types.values()].map(t => t.pool), ...Object.values(T.wheelPools), ...Object.values(T.farPools)]) p.mesh.visible = false;
  T.pools.visible = false; g.traffic.cars.length = 0;
  for (const c of [g.peds.crowd, g.peds.far.crowd]) { c.mesh.visible = false; c.setCount(0); }
  window.road = (0, eval)(`(${roadSrc})`); window.carBox = (0, eval)(`(${boxSrc})`); window.stand = (0, eval)(`(${standSrc})`); window.MOVE = MOVE;
  // steps the game n frames at dt; returns the canvas (RGBA, bottom row first) after the last
  window.__frame = (pose, s, i, dt, read) => {
    pose(g, g.camera.position.constructor, s, i);
    g.__tick(dt);
    const box = s.v ? carBox(g, g.camera.position.constructor, s) : null;
    if (!read) return { box };
    const r = g.R.renderer, gl = r.getContext(); r.setRenderTarget(null);
    const w = gl.drawingBufferWidth, hh = gl.drawingBufferHeight, px = new Uint8Array(w * hh * 4);
    gl.readPixels(0, 0, w, hh, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let bin = ''; for (let k = 0; k < px.length; k += 0x8000) bin += String.fromCharCode.apply(null, px.subarray(k, k + 0x8000));
    return { box, w, h: hh, rgba: btoa(bin) };
  };
}, [road.toString(), carBox.toString(), stand.toString(), MOVE]);

const results = [];
let frames = 0;
for (const sc of GHOST ? GHOST_SCENES : SCENES) {
  if ((ONLY || sc.optIn) && !ONLY.split(',').includes(sc.name)) continue;
  await h.page.evaluate(([setup, pose]) => { const g = __game; window.__s = (0, eval)(`(${setup})`)(g, g.camera.position.constructor); window.__pose = (0, eval)(`(${pose})`); g.camera.fov = 62; g.camera.updateProjectionMatrix(); },
    [sc.setup.toString(), sc.pose.toString()]);
  // (after a teleport the city round the new spot streams in before the first settle)
  if (GHOST) for (let k = 0; k < 300; k++) { await h.page.evaluate(() => __frame(__pose, __s, -1, 1 / 60, false)); if (k % 10 === 9) await h.page.waitForTimeout(60); }
  for (let rep = 0; rep < REPS; rep++) for (const [variant, ps] of VARIANTS) {
    if (VARIANTS.length > 1) await useVariant(ps);
    const step = (i, dt, read = false) => h.page.evaluate(([i, dt, read]) => __frame(__pose, __s, i, dt, read), [i, dt, read]);
    // settle: streaming (in real time: workers), LOD hand-overs, a converged history at the start pose; then the eye
    // adaptation (which runs on the wall clock) is set to this view's and held through the move and the still
    await h.page.evaluate(() => { __game.R.autoExposure.enabled = true; __game.U.time.value = 500; }); // (the wind's phase: the same leaves every run)
    for (let k = 0; k < 150; k++) { await step(-1, 1 / 60); if (k % 10 === 9) await h.page.waitForTimeout(40); }
    await h.page.evaluate(() => { __game.R.autoExposure.adaptMat.uniforms.reset.value = 1; });
    await step(-1, 0);
    await h.page.evaluate(() => { __game.R.autoExposure.enabled = false; });
    // the move (frame 0 .. MOVE-1), then the same last pose held still from a reset history
    const boxes = [];
    let mv;
    for (let i = 0; i < MOVE; i++) { const r = await step(i, sc.dt || 0, i === MOVE - 1); boxes.push(r.box); if (i === MOVE - 1) mv = r; }
    await h.page.evaluate(() => { __game.R.taa.reset = true; });
    let ref, ref2; const cut = {};
    for (let k = 0; k < CONVERGE; k++) { const r = await step(MOVE - 1, 0, k === 0 || k === 3 || k === CONVERGE - 9 || k === CONVERGE - 1); if (k === 0 || k === 3) cut[k] = r; if (k === CONVERGE - 9) ref2 = r; if (k === CONVERGE - 1) ref = r; }
    frames += 151 + MOVE + CONVERGE;
    const W = mv.w, H = mv.h, A = Buffer.from(mv.rgba, 'base64'), B = Buffer.from(ref.rgba, 'base64');
    const ya = luma(A, W, H), yb = luma(B, W, H), yc = luma(Buffer.from(ref2.rgba, 'base64'), W, H);
    const m = cropMask(W, H, sc.crops);
    const r = { variant, scene: sc.name, rep, psnr: psnr(ya, yb, m), ssim: ssim(ya, yb, W, H, m), grad: gradEnergy(ya, W, H, m) / gradEnergy(yb, W, H, m), floor: psnr(yc, yb, m), stillGrad: gradEnergy(yb, W, H, m),
      cut1: psnr(luma(Buffer.from(cut[0].rgba, 'base64'), W, H), yb, m), cut4: psnr(luma(Buffer.from(cut[3].rgba, 'base64'), W, H), yb, m) };
    if (BASE && fs.existsSync(`${BASE}/${sc.name}-still.rgba`)) r.stillBase = psnr(luma(fs.readFileSync(`${BASE}/${sc.name}-still.rgba`), W, H), yb, m);
    if (sc.car) {
      const car = boxes[MOVE - 1], pad = ([x0, y0, x1, y1], p) => [x0 - p, y0 - p, x1 + p, y1 + p];
      const cm = rectMask(W, H, [pad(car, 2)]);
      r.carPsnr = psnr(ya, yb, cm); r.carSsim = ssim(ya, yb, W, H, cm);
      // the trail: where the car stood over the last 8 frames and no longer is
      const tm = rectMask(W, H, boxes.slice(MOVE - 9, MOVE - 1), [pad(car, 1)]);
      r.trailPsnr = psnr(ya, yb, tm);
    }
    results.push(r);
    console.log(Object.entries(r).map(([k, v]) => `${k}=${typeof v === 'number' ? v.toFixed(k === 'rep' ? 0 : 3) : v}`).join(' '));
    const dir = VARIANTS.length > 1 ? `${OUT}/${variant}` : OUT;
    if (OUT && rep === 0) { fs.mkdirSync(dir, { recursive: true }); savePng(A, W, H, `${dir}/${sc.name}-move.png`); savePng(B, W, H, `${dir}/${sc.name}-still.png`); fs.writeFileSync(`${dir}/${sc.name}-still.rgba`, B); }
  }
}
const med = xs => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : NaN; };
const span = xs => { const s = xs.filter(Number.isFinite); return s.length ? Math.max(...s) - Math.min(...s) : NaN; };
const summary = {};
for (const [variant] of VARIANTS) {
  console.log(`\n[${variant}] scene  psnr (range)      ssim    grad   floor  stillGrad stillBase   car psnr (range) ssim   trail psnr (range)`);
  const per = {};
  for (const name of [...new Set(results.map(r => r.scene))]) {
    const R = results.filter(r => r.scene === name && r.variant === variant), M = k => med(R.map(r => r[k])), S = k => span(R.map(r => r[k]));
    per[name] = Object.fromEntries(['psnr', 'ssim', 'grad', 'floor', 'stillGrad', 'stillBase', 'carPsnr', 'carSsim', 'trailPsnr', 'cut1', 'cut4'].map(k => [k, M(k)]));
    console.log(`${name.padEnd(12)} ${M('psnr').toFixed(2)} (${S('psnr').toFixed(2)})`.padEnd(30) + ` ${M('ssim').toFixed(4)}  ${M('grad').toFixed(3)}  ${M('floor').toFixed(1)}   ${M('stillGrad').toFixed(2)}     ${Number.isFinite(M('stillBase')) ? M('stillBase').toFixed(1) : '-'}`
      + (R[0].carPsnr != null ? `      ${M('carPsnr').toFixed(2)} (${S('carPsnr').toFixed(2)}) ${M('carSsim').toFixed(4)}   ${M('trailPsnr').toFixed(2)} (${S('trailPsnr').toFixed(2)})` : '')
      + `   cut1 ${M('cut1').toFixed(2)} cut4 ${M('cut4').toFixed(2)}`);
  }
  // the score: the camera scenes' PSNR, the passing car's own box (its edges) and its trail (ghosting), equally weighted
  const parts = Object.entries(per).filter(([n]) => !n.endsWith('-live')).flatMap(([n, p]) => n === 'passby' ? [p.carPsnr, p.trailPsnr] : [p.psnr]);
  const score = parts.reduce((a, x) => a + x, 0) / parts.length;
  console.log(`[${variant}] score (mean of ${parts.length} parts, dB): ${score.toFixed(3)}`);
  summary[variant] = { per, score };
}
console.log(`\nframes stepped: ${frames}   page errors: ${errs.length}   console errors: ${consoleErrs.length}`);
if (consoleErrs.length) console.log('console errors:', consoleErrs.slice(0, 3).map(t => t.slice(0, 300)));
if (errs.length) console.log('page errors:', errs.slice(0, 3));
if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify({ url: URL0, patch: PATCH, variants: VARIANTS, results, summary, errors: errs.length, frames }, null, 1));
await h.browser.close();
