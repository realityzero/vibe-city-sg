// Shader programs compiled after the warm-up by the NDP flypast (the Chinook, its rotor discs, the flag) at 18:48 on the
// new game's Saturday, with the camera on it.
//   node tests/scratch/ndpprogs.mjs [--url http://127.0.0.1:4173/] [--q low|high]
import { chromium } from '../lib/browser.mjs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), Q = arg('q', 'low');
const browser = await chromium.launch({ headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = []; page.on('pageerror', e => errs.push(e.message));
await page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=18.7&q=${Q}&fixedres`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000 });
await page.waitForTimeout(4000);
await page.evaluate(() => { window.__p0 = new Set(__game.R.renderer.info.programs); __game.sky.time = 18.76; });
await page.waitForFunction(() => __game.scenes.spice.ndp.visible, null, { timeout: 120000, polling: 200 });
await page.evaluate(() => {
  const g = __game, S = g.scenes.spice;
  S.showT = 27;
  g.cameraRig.override = { fov: 40, track(cam) { const k = S.at(S.showT * 32); if (!k) return; const { p, yaw } = k, fx = -Math.sin(yaw), fz = -Math.cos(yaw); cam.position.set(p.x + fx * 60 - fz * 25, p.y - 8, p.z + fz * 60 + fx * 25); cam.lookAt(p.x, p.y - 7, p.z); } };
});
await page.waitForTimeout(4000);
const r = await page.evaluate(() => __game.R.renderer.info.programs.filter(p => !__p0.has(p)).map(p => p.name + ' ' + p.cacheKey.slice(0, 80)));
console.log('new programs with the flypast in view:', r.length); for (const l of r) console.log('  ', l);
if (errs.length) console.log('errors:', errs.slice(0, 5));
await browser.close();
