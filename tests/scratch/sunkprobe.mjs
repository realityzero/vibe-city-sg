// Traffic and parked vehicles below the drawn road: every car near a view sampled for a while, its y against the
// first surface a ray from 6 m above it hits (the static world, not cars or people).
//   node tests/scratch/sunkprobe.mjs --url http://127.0.0.1:4173/ [--t 9.5] [--secs 20]
import { launch } from '../mobile/lib.mjs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), T = +arg('t', 9.5), SECS = +arg('secs', 20);
const h = await launch('chromium', { exclusive: false, device: { viewport: { width: 1200, height: 700 }, deviceScaleFactor: 1 } });
await h.page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=${T}&q=high&fixedres`, { waitUntil: 'load' });
await h.page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000 });
await h.page.evaluate(() => {
  const g = __game, V = g.camera.position.constructor, pos = [1400, 28, -70], look = [1572, 75, -266];
  const at = new V(look[0] + (pos[0] - look[0]) * 0.25, 0, look[2] + (pos[2] - look[2]) * 0.25);
  g.player.teleport(g.safe.find(at) || at, 0);
  g.cameraRig.override = { position: new V(...pos), lookAt: new V(...look), snap: true, fov: 62 };
});
const seen = {};
for (let s = 0; s < SECS; s += 2) {
  await h.page.waitForTimeout(2000);
  const r = await h.page.evaluate(() => {
    const g = __game, down = { x: 0, y: -1, z: 0 };
    const top = c => g.physics.raycast({ x: c.pos.x, y: c.pos.y + 6, z: c.pos.z }, down, 12)?.point.y ?? null;
    return g.traffic.cars.filter(c => Math.hypot(c.pos.x - 1400, c.pos.z + 70) < 220).map(c => ({ id: c.id, type: c.type, x: +c.pos.x.toFixed(1), y: +c.pos.y.toFixed(2), z: +c.pos.z.toFixed(1), top: +(top(c) ?? NaN).toFixed(2), mode: c.mode, far: !!c.far, cls: c.lane?.cls ?? c.fromLane?.cls }));
  });
  for (const c of r) (seen[c.id] ||= []).push(c);
}
const rows = Object.values(seen).map(a => a[a.length - 1]);
for (const c of Object.values(seen).flat()) if (!(c.top - c.y < 0.6)) console.log('sunk/odd', JSON.stringify(c));
console.log('lorries', JSON.stringify(rows.filter(c => c.type === 'lorry')));
console.log('all near:', rows.length, 'y range', Math.min(...rows.map(c => c.y)), Math.max(...rows.map(c => c.y)));
await h.browser.close();
