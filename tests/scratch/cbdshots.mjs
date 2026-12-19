// Close-ups of the CBD's signature towers (UOB Plaza, OUB Centre, Republic Plaza, CapitaSpring, Guoco, MBFC), day and
// night, phone (Low) and/or desktop (High), with gallery.mjs's camera override:
//   node tests/scratch/cbdshots.mjs --url http://127.0.0.1:4173/ --out /tmp/vc-gallery/cbd [--sets phone,desktop] [--t 10,21] [--only uob,oub]
import { launch } from '../mobile/lib.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const OUT = arg('out', '/tmp/vc-gallery/cbd'), URL0 = arg('url', 'http://127.0.0.1:4173/'), SETS = arg('sets', 'phone,desktop').split(',');
const TIMES = arg('t', '10,21').split(',').map(Number), ONLY = arg('only', '');
fs.mkdirSync(OUT, { recursive: true });
// [name, camera, look-at, fov]
const VIEWS = [
  ['uob', [20, 120, -40], [135, 200, 170], 50],
  ['oub', [470, 150, 180], [233, 220, 258], 50],
  ['republic', [430, 140, 560], [214, 230, 443], 50],
  ['capitaspring', [300, 160, 140], [125, 220, 300], 50],
  ['guoco', [-170, 140, 930], [-369, 220, 1102], 50],
  ['mbfc', [850, 110, 640], [580, 200, 790], 50],
  ['raffles-aerial', [640, 330, -60], [220, 150, 330], 55],
];
for (const set of SETS) {
  const phone = set === 'phone';
  const h = await launch('chromium', { exclusive: false, device: phone ? undefined : { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 } });
  for (const t of TIMES) {
    await h.page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=${t}${phone ? '&q=low' : '&q=high'}&fixedres`, { waitUntil: 'load' });
    await h.page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000 });
    await h.page.evaluate(() => { __game.timeScale = 0; });
    await h.page.waitForTimeout(3000);
    for (const [name, pos, look, fov] of VIEWS) {
      if (ONLY && !ONLY.split(',').includes(name)) continue;
      await h.page.evaluate(([pos, look, fov]) => {
        const g = __game, V = g.camera.position.constructor;
        document.getElementById('ui').style.display = 'none';
        const at = new V(look[0] + (pos[0] - look[0]) * 0.25, 0, look[2] + (pos[2] - look[2]) * 0.25);
        g.player.teleport(g.safe.find(at) || at, 0);
        g.cameraRig.override = { position: new V(...pos), lookAt: new V(...look), snap: true, fov };
      }, [pos, look, fov]);
      await h.page.waitForTimeout(3500);
      await h.page.screenshot({ path: `${OUT}/${set}-${name}@${t}.png` });
      console.log(set, name, t);
    }
  }
  await h.browser.close();
}
