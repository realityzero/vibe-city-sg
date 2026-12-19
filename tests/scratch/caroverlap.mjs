// Cars drawn into each other: the gallery's junction-traffic staging (player teleported beside the junction, the camera
// over it, 3.5 s to settle) repeated, and every pair of traffic cars within 120 m of it checked for overlapping bodies
// (their footprints as boxes, separating axes). Exit code 1 on any overlap.
//   node tests/scratch/caroverlap.mjs [--url http://127.0.0.1:4173/] [--n 6] [--at -133,54]
import { launch } from '../mobile/lib.mjs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), N = +arg('n', 6), AT = arg('at', '-133,54').split(',').map(Number);
const h = await launch('chromium', { exclusive: false, device: { viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 } });
const { page } = h, errs = [];
page.on('pageerror', e => errs.push(e.message));
await page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=12&q=high&fixedres`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play' && __game.player.controlsEnabled, null, { timeout: 300000, polling: 200 });
let bad = 0;
for (let k = 0; k < N; k++) {
  // (away and back: the traffic round the player is let go and laid out afresh, as at the gallery's teleport)
  await page.evaluate(([x, z, k]) => {
    const g = __game, V = g.player.position.constructor; g.timeScale = 0;
    const away = new V(x + 900 * (k % 2 ? 1 : -1), 0, z + 700); g.player.teleport(g.safe.find(away) || away, 0);
  }, [...AT, k]);
  await page.waitForTimeout(2500);
  await page.evaluate(([x, z]) => {
    const g = __game, V = g.player.position.constructor, at = new V(x + 9.5, 0, z + 9.5);
    g.player.teleport(g.safe.find(at) || at, 0);
    g.cameraRig.override = { position: new V(x + 38, 42, z + 38), lookAt: new V(x, 0, z), snap: true, fov: 62 };
  }, AT);
  for (const wait of [1500, 2000, 4000]) {
    await page.waitForTimeout(wait);
    const r = await page.evaluate(([x, z]) => {
      const cars = __game.traffic.cars.filter(c => Math.hypot(c.pos.x - x, c.pos.z - z) < 120);
      const box = c => { const fx = -Math.sin(c.yaw), fz = -Math.cos(c.yaw), hl = c.len / 2 - 0.1, hw = c.spec.width / 2 - 0.1; return { c: [c.pos.x, c.pos.z], ax: [[fx, fz], [-fz, fx]], e: [hl, hw] }; };
      const sep = (A, B) => { for (const [ux, uz] of [...A.ax, ...B.ax]) { const pr = P => P.e[0] * Math.abs(P.ax[0][0] * ux + P.ax[0][1] * uz) + P.e[1] * Math.abs(P.ax[1][0] * ux + P.ax[1][1] * uz); if (Math.abs((B.c[0] - A.c[0]) * ux + (B.c[1] - A.c[1]) * uz) > pr(A) + pr(B)) return true; } return false; };
      const out = [];
      for (let i = 0; i < cars.length; i++) for (let j = i + 1; j < cars.length; j++) {
        const a = cars[i], b = cars[j];
        if (Math.abs(a.pos.y - b.pos.y) > 2.5 || sep(box(a), box(b))) continue;
        const where = c => c.mode === 'conn' ? `in junction ${c.connNodeId}` : `lane ${c.lane?.id} s ${(c.s - (c.lane?.s0 ?? 0)).toFixed(1)}`;
        out.push(`${a.type}#${a.id} (${a.state}, ${where(a)}, ${a.speed.toFixed(1)} m/s) x ${b.type}#${b.id} (${b.state}, ${where(b)}, ${b.speed.toFixed(1)} m/s) at ${Math.round(a.pos.x)},${Math.round(a.pos.z)}`);
      }
      return { n: cars.length, out };
    }, AT);
    bad += r.out.length;
    console.log(`round ${k} +${wait} ms: ${r.n} cars, ${r.out.length ? 'FAIL ' + r.out.join(' | ') : 'ok'}`);
  }
}
console.log(`${bad} overlapping pair(s)${errs.length ? ` · page errors: ${errs.slice(0, 3).join(' | ')}` : ''}`);
await h.browser.close();
process.exitCode = bad || errs.length ? 1 : 0;
