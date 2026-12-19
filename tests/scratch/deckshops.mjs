// The void decks' shop rows and their Singapore Pools outlets: frames the outlet nearest each of a few estates from out
// on the deck's street side, on a draw day before the draw (queue out) and at night (boards lit, most shutters down),
// and counts the outlets and the people posed along the framed row (its queue and shoppers).
//   node tests/scratch/deckshops.mjs [--url http://127.0.0.1:4173/] [--q low|high] [--out /tmp/deckshops]
import { launch } from '../mobile/lib.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), Q = arg('q', 'low'), OUT = arg('out', '/tmp/deckshops');
fs.mkdirSync(OUT, { recursive: true });
const NEAR = [[-1866, -74], [-2580, 814]];
const h = await launch('chromium', { exclusive: false, device: Q === 'low' ? undefined : { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 } });
const errs = []; h.page.on('pageerror', e => errs.push(e.message));
for (const t of [16.5, 21]) {
  await h.page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=${t}&q=${Q}&fixedres`, { waitUntil: 'load' });
  await h.page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000 });
  for (const [k, [ex, ez]] of NEAR.entries()) {
    const r = await h.page.evaluate(async ([ex, ez]) => {
      const g = __game, V = g.camera.position.constructor, O = g.city.furniture.outlets;
      g.timeScale = 0; g.scenes.spice.day = 0; // (a Saturday: a draw day)
      document.getElementById('ui').style.display = 'none';
      let best = -1, bd = Infinity;
      for (let i = 0; i < O.length; i += 7) { const d = Math.hypot(O[i] - ex, O[i + 1] - ez); if (d < bd) { bd = d; best = i; } }
      if (best < 0) return { outlets: 0 };
      const x = O[best], z = O[best + 1], nx = Math.sin(O[best + 2]), nz = Math.cos(O[best + 2]);
      g.cameraRig.override = { position: new V(x + nx * 10 - nz * 3, 1.7, z + nz * 10 + nx * 3), lookAt: new V(x - nx * 2, 1.6, z - nz * 2), snap: true, fov: 62 };
      await new Promise(r => setTimeout(r, 5000));
      const atRow = g.peds.peds.filter(p => p.pose && Math.hypot(p.pos.x - x, p.pos.z - z) < 12).length;
      return { outlets: O.length / 7, at: [Math.round(x), Math.round(z)], dist: Math.round(bd), atRow };
    }, [ex, ez]);
    console.log(`t ${t} near [${ex}, ${ez}]: ${JSON.stringify(r)}`);
    await h.page.screenshot({ path: `${OUT}/${Q}-${k}-${t}.png` });
  }
}
if (errs.length) console.log('page errors:', errs.slice(0, 5));
await h.browser.close();
