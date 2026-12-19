// The Hungry Ghost getai (world/spice.js) at the estates near Bukit Merah and Tiong Bahru: the stage goes up while the
// camera looks away, then no parked car may stand in its footprint (the stage, the chairs, the bins). Exit code 1 if one does.
//   node tests/scratch/getai.mjs [--url http://127.0.0.1:4173/] [--at -1866,-74;-2230,880]
import { launch } from '../mobile/lib.mjs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), SPOTS = arg('at', '-1866,-74;-2230,880;-2580,814').split(';').map(s => s.split(',').map(Number));
const h = await launch('chromium', { exclusive: false });
const { page } = h, errs = [];
page.on('pageerror', e => errs.push(e.message));
await page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=21&q=low&fixedres`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play' && __game.player.controlsEnabled, null, { timeout: 300000, polling: 200 });
let bad = 0;
for (const [x, z] of SPOTS) {
  await page.evaluate(([x, z]) => {
    const g = __game, V = g.player.position.constructor; g.timeScale = 0;
    g.player.teleport(new V(x, 0, z), 0);
    g.cameraRig.override = { position: new V(x, 2, z), lookAt: new V(x, 200, z + 14), snap: true }; // (looking at the sky: it goes up)
  }, [x, z]);
  const up = await page.waitForFunction(([x, z]) => { const S = __game.scenes.spice.site; return S && Math.hypot(S.x - x, S.z - z) < 230; }, [x, z], { timeout: 30000, polling: 250 }).then(() => true, () => false);
  if (!up) { console.log(`${x},${z}: no getai`); continue; }
  // (a second for the parked cars round it to stream in)
  await page.waitForTimeout(2500);
  const r = await page.evaluate(() => {
    const g = __game, S = g.scenes.spice.site, c = Math.cos(S.yaw), s = Math.sin(S.yaw), inside = [];
    for (const car of g.traffic.cars) {
      if (car.state !== 'parked') continue;
      // the car's corners in the site's frame (stage -7.5..7.5 across, chairs and bins -4..13.5 along)
      const fx = -Math.sin(car.yaw), fz = -Math.cos(car.yaw), hl = car.len / 2, hw = car.spec.width / 2;
      for (const [a, b] of [[hl, hw], [hl, -hw], [-hl, hw], [-hl, -hw]]) {
        const X = car.pos.x + fx * a - fz * b, Z = car.pos.z + fz * a + fx * b, dx = X - S.x, dz = Z - S.z;
        const lx = dx * c - dz * s, lz = dx * s + dz * c;
        if (lx > -7.5 && lx < 7.5 && lz > -4 && lz < 13.5) { inside.push(`${car.type} at ${Math.round(car.pos.x)},${Math.round(car.pos.z)}`); break; }
      }
    }
    return { at: `${Math.round(S.x)},${Math.round(S.z)}`, inside };
  });
  bad += r.inside.length;
  console.log(`getai at ${r.at}: ${r.inside.length ? 'FAIL parked inside: ' + r.inside.join(', ') : 'ok'}`);
}
console.log(`${bad} parked car(s) in a getai${errs.length ? ` · page errors: ${errs.slice(0, 3).join(' | ')}` : ''}`);
await h.browser.close();
process.exitCode = bad || errs.length ? 1 : 0;
