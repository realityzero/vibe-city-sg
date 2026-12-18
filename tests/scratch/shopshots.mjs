// Close-ups of shophouse rows and HDB gables (desktop High, or the phone with --phone), with shader errors and page
// errors from the console:
//   node tests/scratch/shopshots.mjs --url http://127.0.0.1:4326/ --out /tmp/shots [--phone] [--t 11] [--only a,b]
import { launch } from '../mobile/lib.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), OUT = arg('out', '/tmp/shopshots'), PHONE = process.argv.includes('--phone');
const T = +arg('t', 11), ONLY = arg('only', '');
fs.mkdirSync(OUT, { recursive: true });

// [name, camera, look-at]
const VIEWS = [
  ['southbridge-row', [-377, 2.2, 417], [-367, 5, 400]],      // the Southbridge Hotel's five units, across the street
  ['clarke-quay-fronts', [-470, 4, -330], [-430, 4, -300]],
  ['kampong-glam', [1101, 2.5, -1763], [1116, 4, -1748]],     // the row along North Bridge Road's back lane
  ['hdb-gable', [-1756, 12, -48], [-1786, 24, -50]],          // Blk 10's east gable (Bukit Merah)
  ['hdb-crown', [-1765, 55, -15], [-1818, 36, -47]],
  ['central-hdb', [-560, 25, 430], [-680, 45, 560]],          // Chinatown's HDB towers (333-335 Kreta Ayer, 4-5)
];

const h = await launch('chromium', { exclusive: false, device: PHONE ? undefined : { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 } });
const errs = [];
h.page.on('pageerror', e => errs.push('pageerror: ' + e.message));
h.page.on('console', m => { const t = m.text(); if (/shader|error|ERROR/i.test(t) && !/favicon/.test(t)) errs.push(t.slice(0, 600)); });
await h.page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=${T}${PHONE ? '&q=low' : '&q=high'}&fixedres`, { waitUntil: 'load' });
await h.page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000 });
await h.page.evaluate(() => { __game.timeScale = 0; document.getElementById('ui').style.display = 'none'; });
for (const [name, pos, look] of VIEWS.filter(v => !ONLY || ONLY.split(',').includes(v[0]))) {
  await h.page.evaluate(([pos, look]) => {
    const g = __game, V = g.camera.position.constructor;
    g.player.teleport(new V(look[0] + (pos[0] - look[0]) * 0.25, 0, look[2] + (pos[2] - look[2]) * 0.25), 0);
    g.cameraRig.override = { position: new V(...pos), lookAt: new V(...look), snap: true, fov: 62 };
  }, [pos, look]);
  await h.page.waitForTimeout(3500);
  await h.page.screenshot({ path: `${OUT}/${PHONE ? 'phone' : 'desktop'}-${name}.png` });
}
console.log(errs.length ? errs.slice(0, 8).join('\n') : 'no errors');
await h.browser.close();
