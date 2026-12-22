// Do street people keep out of the player on foot? Loads the busy Chinatown pavement of the gallery's play-onfoot view
// (the new game's spawn) at 11:00, phone (Low) and desktop (High), and samples every frame, for the people about (seated
// and scripted people reported apart): the nearest one to him and the person-frames inside his body (centres closer
// than 0.45 m), in five parts:
//   stand  he stands at the spawn
//   line   trials: he is put 2.5 m ahead of a walker on the walker's own line, and stands there (`aside`: how far to
//          his side that walker is, on average, when 1 m short of him: stepping round him, not sliding off him)
//   drop   trials: he is put down where someone stands or walks (the first half second after each put not counted)
//   walk   he walks on from the spawn
//   getai  he stands at the back of a getai's audience at 21:00, where the gallery's getai view puts him
// Screenshots after `stand`, `walk` and `getai` go to --out.
//   node tests/scratch/pedplayer.mjs [--url http://127.0.0.1:4173/] [--sets phone,desktop] [--secs 10] [--trials 12]
//                                    [--out /tmp/vc-pedplayer]
import { launch } from '../mobile/lib.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), SETS = arg('sets', 'phone,desktop').split(','), OUT = arg('out', '/tmp/vc-pedplayer');
const SECS = +arg('secs', '10'), TRIALS = +arg('trials', '12');
fs.mkdirSync(OUT, { recursive: true });

// put: 'line' | 'drop' | null (he stays where he is); each trial `secs` long
const sample = (page, secs, trials = 1, put = null) => page.evaluate(([secs, trials, put]) => new Promise(res => {
  const g = __game, P = g.player.position, V = P.constructor;
  const r = { frames: 0, inside: 0, near: 0, min: Infinity, seatedInside: 0, minSeated: Infinity, trials: 0, aside: [] };
  let mark = null; // the line walker, until 1 m short of him
  // (crowd anims 7 and 8: sit, sit_eat)
  const ambient = p => !p.sitting && !p.script && !(p.pose && (p.poseAnim === 7 || p.poseAnim === 8)) && p.state !== 'knocked' && p.state !== 'dive';
  const place = () => {
    const near = g.peds.peds.filter(p => ambient(p) && Math.hypot(p.pos.x - P.x, p.pos.z - P.z) < 40);
    if (put === 'line') {
      const W = near.filter(p => p.state === 'walk' && p.sw && !p.target), w = W[Math.floor(Math.random() * W.length)];
      if (!w) return false;
      const at = new V(), d = new V(); w.sw.path.sample(w.s, at, d);
      g.player.teleport(new V(w.pos.x + d.x * w.dir * 2.5, w.pos.y, w.pos.z + d.z * w.dir * 2.5), g.player.facing);
      mark = { w, fx: d.x * w.dir, fz: d.z * w.dir };
    } else {
      const w = near[Math.floor(Math.random() * near.length)];
      if (!w) return false;
      g.player.teleport(new V(w.pos.x, w.pos.y, w.pos.z), g.player.facing);
    }
    return true;
  };
  let k = 0, t0 = 0;
  const next = () => { t0 = performance.now(); if (put && !place()) return false; r.trials++; return true; };
  next();
  const tick = () => {
    const counted = performance.now() - t0 > 500;
    if (counted) r.frames++;
    if (mark) {
      const dx = P.x - mark.w.pos.x, dz = P.z - mark.w.pos.z;
      if (dx * mark.fx + dz * mark.fz < 1) { r.aside.push(Math.abs(dz * mark.fx - dx * mark.fz)); mark = null; }
    }
    for (const p of g.peds.peds) {
      if (p.state === 'knocked' || p.state === 'dive' || Math.abs(p.pos.y - P.y) > 1.2) continue;
      const d = Math.hypot(p.pos.x - P.x, p.pos.z - P.z);
      if (!counted) continue;
      if (!ambient(p)) { r.minSeated = Math.min(r.minSeated, d); if (d < 0.45) r.seatedInside++; continue; }
      r.min = Math.min(r.min, d); if (d < 0.45) r.inside++; if (d < 1) r.near++;
    }
    if (performance.now() - t0 < secs * 1000) return requestAnimationFrame(tick);
    if (++k < trials && next()) return requestAnimationFrame(tick);
    res(r);
  };
  requestAnimationFrame(tick);
}), [secs, trials, put]);
const fmt = r => `${r.aside.length ? `aside ${(r.aside.reduce((a, b) => a + b, 0) / r.aside.length).toFixed(2)} m (${r.aside.length}), ` : ''}min ${r.min.toFixed(2)} m, inside (<0.45 m) ${r.inside} person-frames, within 1 m ${r.near}; seated/scripted min ${r.minSeated === Infinity ? '-' : r.minSeated.toFixed(2)} inside ${r.seatedInside}  (${r.trials} x, ${r.frames} frames)`;

for (const set of SETS) {
  const phone = set === 'phone';
  const h = await launch('chromium', { exclusive: false, device: phone ? undefined : { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 } });
  const errs = []; h.page.on('pageerror', e => errs.push(e.message));
  await h.page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=11&q=${phone ? 'low' : 'high'}&fixedres`, { waitUntil: 'load' });
  await h.page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000 });
  await h.page.waitForFunction(() => __game.player.controlsEnabled && !document.querySelector('.vc-toast'), null, { timeout: 60000 });
  const spawn = () => h.page.evaluate(() => { const g = __game, V = g.player.position.constructor; g.timeScale = 0; g.cameraRig.override = null; g.player.teleport(new V(-388.8, 0, 402), -2.14); });
  await spawn();
  console.log(`${set.padEnd(8)} stand  ${fmt(await sample(h.page, SECS))}`);
  await h.page.screenshot({ path: `${OUT}/${set}-stand.png` });
  console.log(`${set.padEnd(8)} line   ${fmt(await sample(h.page, 2.5, TRIALS, 'line'))}`);
  console.log(`${set.padEnd(8)} drop   ${fmt(await sample(h.page, 2, TRIALS, 'drop'))}`);
  await spawn();
  await h.page.waitForTimeout(1500);
  await h.page.keyboard.down('KeyW');
  const walk = await sample(h.page, SECS);
  await h.page.keyboard.up('KeyW');
  await h.page.screenshot({ path: `${OUT}/${set}-walk.png` });
  console.log(`${set.padEnd(8)} walk   ${fmt(walk)}`);
  await h.page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=21&q=${phone ? 'low' : 'high'}&fixedres`, { waitUntil: 'load' });
  await h.page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000 });
  await h.page.evaluate(() => {
    const g = __game, V = g.player.position.constructor;
    g.timeScale = 0; g.player.teleport(new V(-1866, 0, -74), 0);
  });
  await h.page.waitForFunction(() => !!__game.scenes.spice.site, null, { timeout: 30000, polling: 250 });
  await h.page.evaluate(() => {
    const g = __game, S = g.scenes.spice.site, V = g.player.position.constructor, c = Math.cos(S.yaw), s = Math.sin(S.yaw);
    const x = S.x + 4.5 * c + 13 * s, z = S.z - 4.5 * s + 13 * c, yaw = Math.atan2(-(S.x - x), -(S.z - z));
    g.player.teleport(new V(x, 0, z), yaw); g.cameraRig.yaw = yaw;
  });
  console.log(`${set.padEnd(8)} getai  ${fmt(await sample(h.page, 4))}`);
  await h.page.screenshot({ path: `${OUT}/${set}-getai.png` });
  if (errs.length) console.log(set, 'page errors:', errs.slice(0, 3));
  await h.browser.close();
}
