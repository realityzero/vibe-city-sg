// Outer world shots: from the air over the core's edge, and from streets outside the core.
// node tests/scratch/islandshots.mjs [--url http://127.0.0.1:5201/] [--out /tmp/vc-island/shot] [--only air,street] [--t 12]
//   [--q low --vp 844x390] (the phone preset at an iPhone 12's landscape size)
import { chromium } from '../lib/browser.mjs';
const arg = (k, d) => process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d;
const URL0 = arg('--url', 'http://127.0.0.1:5201/'), OUT = arg('--out', '/tmp/vc-island/shot'), only = arg('--only', '')?.split(',').filter(Boolean), T = arg('--t', '12');
const Q = arg('--q', ''), [VW, VH] = arg('--vp', '1280x720').split('x').map(Number);
// [name, player x, z, camera offset x, y, z, look x, y, z (relative to the player)]
const SHOTS = [
  ['air_east', 3600, -600, -1400, 700, 900, 0, 0, 0], // the core's east edge from above Kallang
  ['air_west', -3600, 0, 1200, 600, -600, -800, 0, 0],
  ['street_geylang', 5200, -1600, -6, 3, 0, 40, 2, 0],
  ['street_queenstown', -5200, -1200, 0, 3, 8, 0, 2, -40],
  ['air_north', 0, -9000, 0, 900, 2200, 0, 0, -1500],
];
const fs = await import('fs'); fs.mkdirSync(OUT.replace(/\/[^/]*$/, ''), { recursive: true });
const browser = await chromium.launch({ headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: VW, height: VH } });
page.on('pageerror', e => console.log('[pageerror]', e.message));
page.on('console', m => { if (/island|outer world|error/i.test(m.text())) console.log('[console]', m.text().slice(0, 300)); });
await page.goto(URL0 + `?skipTitle&newgame&freeroam=1&stats&fixedres&t=${T}${Q ? '&q=' + Q : ''}`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game?.worldReady, null, { timeout: 180000 });
console.log('ready', await page.evaluate(() => JSON.stringify({ island: !!__game.island, tiles: __game.island?.tiles.size, stats: __game.island?.stats })));
await page.evaluate(() => { __game.ui.hud.setVisible(false); });
for (const [name, x, z, cx, cy, cz, lx, ly, lz] of SHOTS) {
  if (only.length && !only.some(o => name.startsWith(o))) continue;
  const t0 = Date.now();
  const ok = await page.evaluate(async ({ x, z }) => { const g = __game; const V = g.camera.position.constructor; g.timeScale = 0; const s = await g.island?.settle(x, z); g.player.teleport(new V(x, 0, z), 0); return s; }, { x, z });
  await page.evaluate(({ x, z, cx, cy, cz, lx, ly, lz }) => { const g = __game, V = g.camera.position.constructor; g.cameraRig.override = { position: new V(x + cx, cy, z + cz), lookAt: new V(x + lx, ly, z + lz), snap: true, fov: 60 }; }, { x, z, cx, cy, cz, lx, ly, lz });
  await page.waitForTimeout(2500);
  // let the tiles round the camera stream in too
  await page.evaluate(async () => { const c = __game.camera.position; await __game.island?.settle(c.x, c.z); });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}_${name}.png` });
  console.log(name, 'settled', ok, `${Date.now() - t0} ms`, await page.evaluate(() => JSON.stringify({ tiles: __game.island?.tiles.size, calls: __game.R.renderer.info.render.calls, tris: __game.R.renderer.info.render.triangles, y: +__game.player.position.y.toFixed(2), swimming: __game.player.swimming, water: __game.city.isWater(__game.player.position.x, __game.player.position.z) })));
}
// the map screen: zoomed all the way out over the island, then in on a street outside the core
if (!only.length || only.includes('map')) {
  for (const [name, scale, x, z] of [['map_island', 0.02, 0, -3000], ['map_out', 0.12, 0, 0], ['map_east', 1.2, 5200, -1600]]) {
    await page.evaluate(({ scale, x, z }) => { const g = __game; g.ui.hud.setVisible(true); g.ui.map.close(); g.openMap(); const v = g.ui.map.view; v.scale = scale; v.cx = x; v.cz = z; }, { scale, x, z });
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${OUT}_${name}.png` });
    console.log(name);
  }
}
await browser.close();
