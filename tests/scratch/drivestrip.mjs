// The gallery's play-driving staging (autopilot from the Amoy Street side at 18:24), shot every 1.5 s, the camera's
// place logged: for things beside the road that one frame of the gallery may or may not catch (wall ads, shopfronts).
//   node tests/scratch/drivestrip.mjs --url http://127.0.0.1:4173/ --out /tmp/vc-drivestrip [--set phone|desktop] [--n 8]
import { launch } from '../mobile/lib.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), OUT = arg('out', '/tmp/vc-drivestrip'), phone = arg('set', 'desktop') === 'phone', N = +arg('n', 8);
fs.mkdirSync(OUT, { recursive: true });
const h = await launch('chromium', { exclusive: false, device: phone ? undefined : { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 } });
await h.page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=18.4${phone ? '&q=low' : '&q=high'}&fixedres`, { waitUntil: 'load' });
await h.page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000 });
await h.page.evaluate(() => { __game.timeScale = 0; });
await h.page.waitForTimeout(3000);
await h.page.evaluate(() => { const g = __game; g.cameraRig.override = null; void g.debugTp(-60, 1000, 0); void g.debugCar('infernus'); g.autopilot.engage({ x: 900, z: 250 }); });
await h.page.waitForTimeout(4000);
for (let i = 0; i < N; i++) {
  await h.page.waitForTimeout(1500);
  const c = await h.page.evaluate(() => { const p = __game.camera.position; return `${p.x.toFixed(0)},${p.y.toFixed(0)},${p.z.toFixed(0)}`; });
  await h.page.screenshot({ path: `${OUT}/${phone ? 'phone' : 'desktop'}-${i}.png` });
  console.log(i, c);
}
await h.browser.close();
