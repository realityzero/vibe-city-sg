// Children on the estates' playgrounds: frames the playground nearest the gallery's playground view in the morning
// (toddlers and their minders) and after school, and counts the children posed on it and the grown-ups round it.
//   node tests/scratch/playkids.mjs [--url http://127.0.0.1:4173/] [--q low|high] [--out /tmp/playkids]
import { launch } from '../mobile/lib.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), Q = arg('q', 'low'), OUT = arg('out', '/tmp/playkids');
fs.mkdirSync(OUT, { recursive: true });
const h = await launch('chromium', { exclusive: false, device: Q === 'low' ? undefined : { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 } });
const errs = []; h.page.on('pageerror', e => errs.push(e.message));
for (const t of [10, 16.5]) {
  await h.page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=${t}&q=${Q}&fixedres`, { waitUntil: 'load' });
  await h.page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000 });
  const r = await h.page.evaluate(async () => {
    const g = __game, V = g.camera.position.constructor, F = g.city.furniture.pieces, S = g.scenes.seating;
    g.timeScale = 0;
    document.getElementById('ui').style.display = 'none';
    const PLAY = Number(Object.keys(S.kind).find(k => S.kind[k] === 'playground'));
    let best = -1, bd = Infinity;
    for (let i = 0; i < F.length; i += 6) if (F[i] === PLAY) { const d = Math.hypot(F[i + 1] + 1896, F[i + 3] - 22); if (d < bd) { bd = d; best = i; } }
    if (best < 0) return { playgrounds: 0 };
    const x = F[best + 1], z = F[best + 3];
    g.cameraRig.override = { position: new V(x + 9, 3.2, z + 9), lookAt: new V(x, 0.6, z), snap: true, fov: 62 };
    await new Promise(r => setTimeout(r, 5000));
    const near = g.peds.peds.filter(p => p.pose && Math.hypot(p.pos.x - x, p.pos.z - z) < 8);
    return { at: [Math.round(x), Math.round(z)], fromView: Math.round(bd), kids: near.filter(p => p.variant === 'student' && p.look.height < 1.5).length, grownUps: near.filter(p => p.variant !== 'student').length };
  });
  console.log(`t ${t}: ${JSON.stringify(r)}`);
  await h.page.screenshot({ path: `${OUT}/${Q}-${t}.png` });
}
if (errs.length) console.log('page errors:', errs.slice(0, 5));
await h.browser.close();
