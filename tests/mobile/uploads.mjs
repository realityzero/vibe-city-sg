// Texture uploads per frame during play at the iPhone 12's settings (WebKit), with size, format and caller. ANGLE on
// Apple GPUs writes a texture the GPU may still be reading (sampled earlier in the frame, or by a frame still in
// flight) only after flushing and waiting for the GPU: each such upload is a CPU-GPU stall. In steady play expect only
// what must change every frame (the player's bone matrices, written in turn into three textures).
//   node tests/mobile/uploads.mjs [--url http://127.0.0.1:4173/] [--engine webkit|chromium] [--scene foot|drive]
import { launch } from './lib.mjs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), engine = arg('engine', 'webkit'), SCENE = arg('scene', 'foot');
const h = await launch(engine, { exclusive: true });
const { page } = h;
await page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=11`, { waitUntil: 'commit' });
await page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000, polling: 500 });
await page.waitForFunction(() => { const g = __game; return g.player.controlsEnabled && !g.cameraRig.override && !g.ui._sub; }, null, { timeout: 60000, polling: 500 });
if (SCENE === 'drive') await page.evaluate(() => { const g = __game; g.debugTp(-60, 1000, 0); g.debugCar('infernus'); g.autopilot.engage({ x: 900, z: 250 }); });
await page.waitForTimeout(SCENE === 'drive' ? 6000 : 3000);
const FRAMES = 120;
const r = await page.evaluate(FRAMES => new Promise(res => {
  const gl = __game.R.renderer.getContext(), log = {};
  const caller = () => new Error().stack.split('\n').slice(3, 8).map(s => s.trim().replace(/^at /, '').replace(/\(?https?:\/\/[^)]*\/assets\//, '').replace(/:\d+:\d+\)?$/, '')).join(' < ');
  const orig = {};
  for (const name of ['texSubImage2D', 'texImage2D', 'texSubImage3D', 'texImage3D']) {
    const o = orig[name] = gl[name];
    gl[name] = (...a) => { const k = `${name} ${a.length >= 9 ? `${a[4]}x${a[5]} format 0x${a[6].toString(16)} type 0x${a[7].toString(16)}` : ''}  ${caller()}`; log[k] = (log[k] || 0) + 1; return o.apply(gl, a); };
  }
  let n = 0; const f = () => { if (++n <= FRAMES) requestAnimationFrame(f); else { for (const k in orig) delete gl[k]; res(Object.entries(log).sort((a, b) => b[1] - a[1])); } };
  requestAnimationFrame(f);
}), FRAMES);
await h.browser.close();
const total = r.reduce((a, [, n]) => a + n, 0) / FRAMES;
console.log(`texture uploads per frame: ${total.toFixed(2)}`);
for (const [k, n] of r) console.log(`${(n / FRAMES).toFixed(2).padStart(6)}  ${k}`);
