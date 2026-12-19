// Yellow-box junctions (roadnet node.box): traffic may not stop inside one. Watches the box junctions round the
// gallery's junction-traffic view for a while at noon and logs car-seconds spent standing (< 0.5 m/s) inside a box, the
// most cars standing in one box at once, and cars through the boxes (so a fix can't pass by jamming the approaches).
//   node tests/scratch/yellowbox.mjs [--url http://127.0.0.1:4173/] [--set desktop|phone] [--secs 90] [--at -133,54]
import { launch } from '../mobile/lib.mjs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), SET = arg('set', 'desktop'), SECS = +arg('secs', 90), AT = arg('at', '-133,54').split(',').map(Number);
const phone = SET === 'phone';
const h = await launch('chromium', { exclusive: false, device: phone ? undefined : { viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 } });
const { page } = h, errs = [];
page.on('pageerror', e => errs.push(e.message));
await page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=12${phone ? '&q=low' : '&q=high'}&fixedres`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play' && __game.player.controlsEnabled, null, { timeout: 300000, polling: 200 });
const boxes = await page.evaluate(([x, z]) => {
  const g = __game, V = g.player.position.constructor;
  g.timeScale = 0;
  // (the gallery's camera over the junction, the player where the gallery puts him, a quarter of the way to it: traffic
  // streams in round him. Not in the junction: cars stopping for him would jam it)
  const at = new V(x + 9.5, 0, z + 9.5);
  g.player.teleport(g.safe.find(at) || at, 0);
  g.cameraRig.override = { position: new V(x + 38, 42, z + 38), lookAt: new V(x, 0, z), snap: true, fov: 62 };
  // (the painted boxes, as roadnet picks them: a build from before node.box is measured too)
  const box = n => { const h = Math.sin(n.x * 12.9898 + n.z * 78.233) * 43758.5453; return !!n.signal && n.degree >= 4 && n.maxHalfW >= 6 && h - Math.floor(h) < 0.75; };
  const near = g.roadnet.nodes.filter(n => box(n) && Math.hypot(n.x - x, n.z - z) < 160);
  const S = window.__yb = { standing: 0, peak: 0, through: new Set(), samples: 0 };
  setInterval(() => {
    S.samples++;
    for (const n of near) {
      let k = 0;
      for (const c of n.occ) { S.through.add(c.id); if (c.speed < 0.5) k++; }
      S.standing += k * 0.25; S.peak = Math.max(S.peak, k);
    }
  }, 250);
  return near.map(n => `${Math.round(n.x)},${Math.round(n.z)}`);
}, AT);
console.log(`${boxes.length} box junctions: ${boxes.join(' ')}`);
await page.waitForTimeout(SECS * 1000);
const r = await page.evaluate(() => { const S = __yb; return { standing: S.standing.toFixed(1), peak: S.peak, through: S.through.size, cars: __game.traffic.cars.length }; });
console.log(`${SECS} s: ${r.standing} car-s standing in a box, at most ${r.peak} in one box, ${r.through} cars through, ${r.cars} on the road${errs.length ? ` · page errors: ${errs.slice(0, 3).join(' | ')}` : ''}`);
await h.browser.close();
