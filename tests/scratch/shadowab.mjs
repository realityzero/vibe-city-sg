// Sun-shadow look-dev: fixed views shot once per variant of the shadow settings, in one page (same crowd, same frame).
//   node tests/scratch/shadowab.mjs --url http://127.0.0.1:4327/ --out /tmp/vc-shadow [--set phone|desktop]
//        [--only sidewalk,stools] [--t 12] [--variants '[{"name":"stock"},{"name":"b","bias":-3e-5,"normalBias":0.1}]']
// A variant sets any of sky.dir.shadow's bias / normalBias / radius before its shots (front: true also casts people,
// furniture and cars from their sun-facing faces).
import { launch } from '../mobile/lib.mjs';
import fs from 'fs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), OUT = arg('out', '/tmp/vc-shadow'), SET = arg('set', 'phone'), ONLY = arg('only', '');
const VARIANTS = JSON.parse(arg('variants', '[{"name":"build"}]'));
fs.mkdirSync(OUT, { recursive: true });

// [name, camera, look-at, player stands at (default: a quarter of the way back from the look-at)]
const VIEWS = [
  ['stools', [-372, 2.2, 404], [-386, 0.6, 418], [-380, 0, 410]],
  ['sidewalk', [-382, 1.7, 412], [-350, 1.5, 385]],
  ['diners', [-430, 2.4, 727], [-446, 0.8, 737]],
  ['cbd-street', [272, 3, 488], [310, 8, 538]],
  ['supertrees', [1598, 6, 505], [1680, 24, 560]],
  ['hdb-blocks', [-1745, 30, -13], [-1885, 10, -103]],
  ['junction', [-95, 42, 92], [-133, 0, 54]],
  ['facades', [-330, 6, 395], [-300, 12, 360]],
];
const T = +arg('t', 12);
const list = VIEWS.filter(v => !ONLY || ONLY.split(',').includes(v[0]));
const phone = SET === 'phone';
const h = await launch('chromium', { exclusive: false, device: phone ? undefined : { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 } });
const errs = []; h.page.on('pageerror', e => errs.push(e.message));
await h.page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=${T}${phone ? '&q=low' : '&q=high'}&fixedres`, { waitUntil: 'load' });
await h.page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000 });
await h.page.evaluate(() => { __game.timeScale = 0; document.getElementById('ui').style.display = 'none'; });
await h.page.waitForTimeout(3000);
for (const [name, pos, look, stand] of list) {
  await h.page.evaluate(([pos, look, stand]) => {
    const g = __game, V = g.camera.position.constructor;
    const p = stand || [look[0] + (pos[0] - look[0]) * 0.25, 0, look[2] + (pos[2] - look[2]) * 0.25];
    g.player.teleport(new V(p[0], 0, p[2]), 2.2);
    g.cameraRig.override = { position: new V(...pos), lookAt: new V(...look), snap: true, fov: 62 };
  }, [pos, look, stand]);
  await h.page.waitForTimeout(3500);
  for (const v of VARIANTS) {
    await h.page.evaluate(v => {
      const s = __game.sky.dir.shadow;
      __game.__shadow0 ??= { bias: s.bias, normalBias: s.normalBias, radius: s.radius };
      Object.assign(s, __game.__shadow0);
      for (const k of ['bias', 'normalBias', 'radius']) if (v[k] != null) s[k] = v[k];
      // front: small things on the ground (people, furniture, cars) cast from their sun-facing faces
      const small = o => o.isMesh && o.castShadow && (/^(crowd|streetFurniture|street:)/.test(o.name) || o.isSkinnedMesh || (!o.name && (o.isInstancedMesh || o.customDepthMaterial)));
      __game.scene.traverse(o => { if (small(o)) for (const m of [].concat(o.material)) m.shadowSide = v.front ? 0 : null; });
    }, v);
    await h.page.waitForTimeout(400);
    await h.page.screenshot({ path: `${OUT}/${SET}-${name}-${v.name}.png` });
  }
}
if (errs.length) console.log('page errors:', errs.slice(0, 3));
await h.browser.close();
console.log(`${list.length * VARIANTS.length} shots -> ${OUT}`);
