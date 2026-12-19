// Shader programs compiled after warm-up while the camera tours the landmarks by day and by night (0 expected).
//   node tests/scratch/lmprogs.mjs [--url http://127.0.0.1:4173/] [--phone]
import { launch } from '../mobile/lib.mjs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), PHONE = process.argv.includes('--phone');
// [time, camera, look-at]: the Merlion, the Supertrees (and the show), the Esplanade, the skyline and its crowns
const VIEWS = [
  [10.5, [631, 8.5, 34], [612.5, 7.2, 22.5]], [20.5, [652, 7, 62], [611, 7, 22]],
  [10.5, [1760, 24, 668], [1600, 30, 500]], [19.85, [1745, 6, 650], [1600, 38, 500]],
  [10, [620, 25, -190], [700, 8, -300]], [21, [860, 22, -150], [700, 15, -310]],
  [9.5, [1010, 24, 250], [300, 95, 360]], [21, [930, 14, 230], [280, 100, 420]], [22, [-200, 420, 900], [200, 0, 100]],
];
const h = await launch('chromium', { exclusive: false, device: PHONE ? undefined : { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 } });
const errs = []; h.page.on('pageerror', e => errs.push(e.message));
h.page.on('console', m => { if (m.text().startsWith('[landmarks]')) console.log(m.text().slice(0, 160)); }); // (their draws and triangles)
await h.page.goto(`${URL0}?skipTitle&newgame&freeroam=8&q=${PHONE ? 'low' : 'high'}&fixedres&t=12`, { waitUntil: 'load' });
await h.page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000 });
await h.page.evaluate(() => { window.__p0 = new Set(__game.R.renderer.info.programs); });
for (const [t, pos, look] of VIEWS) {
  await h.page.evaluate(([t, pos, look]) => {
    const g = __game, V = g.camera.position.constructor;
    g.sky.time = t; g.timeScale = 0;
    g.cameraRig.override = { position: new V(...pos), lookAt: new V(...look), snap: true, fov: 62 };
  }, [t, pos, look]);
  await h.page.waitForTimeout(2500);
}
const r = await h.page.evaluate(() => __game.R.renderer.info.programs.filter(p => !__p0.has(p)).map(p => `${p.name} ${p.cacheKey.slice(0, 120)}`));
console.log(`new programs after warm-up (${PHONE ? 'phone' : 'desktop'}, ${VIEWS.length} views day and night):`, r.length);
for (const l of r) console.log('  ', l);
if (errs.length) console.log('page errors:', errs.slice(0, 3));
await h.browser.close();
