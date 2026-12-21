// Kena Stomp (missions/stomp.js) end to end, on the phone and desktop profiles, at Maxwell Food Centre at lunch: each
// offence committed through the game's own detectors (cutting a stall's queue, a thrown durian left lying, a durian at
// the MRT gantry, jaywalking across a main road), then an officer called by the Kaypoh meter who reaches him and
// writes the summons, and one he drives away from. Fails unless each act puts its phones on the meter, someone
// shouts and films, the Stomp card comes up, the summons lands (NEA's for the posts' fines, the meter cleared), the
// scooter is under the LTA officer, and the HUD shows one thing per slot with no two overlays overlapping (sampled
// every 100 ms throughout, as in hudpile.mjs). Screenshots of the card, the officer coming and the summons.
//   node tests/scratch/stomp.mjs [--url http://127.0.0.1:4173/] [--sets phone,desktop] [--out /tmp/vc-stomp]
import { launch } from '../mobile/lib.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), SETS = arg('sets', 'phone,desktop').split(','), OUT = arg('out', '/tmp/vc-stomp');
fs.mkdirSync(OUT, { recursive: true });
let failed = 0;

for (const set of SETS) {
  const phone = set === 'phone';
  const h = await launch('chromium', { exclusive: false, device: phone ? undefined : { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 } });
  const page = h.page, errs = [], v = [];
  const check = (ok, what) => { console.log(set, ok ? 'ok  ' : 'FAIL', what); if (!ok) v.push(what); };
  page.on('pageerror', e => errs.push(e.message));
  await page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=12.5${phone ? '&q=low' : '&q=high'}&fixedres`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play' && __game.player.controlsEnabled && !document.querySelector('.vc-toast'), null, { timeout: 300000, polling: 250 });
  // the HUD sampled every 100 ms from here on: what holds each slot, and the boxes of everything visible
  await page.evaluate(() => {
    const g = __game, q = s => document.querySelector(s), S = window.__S = { samples: [], barks: [], acts: [] };
    const box = e => { if (!e) return null; const s = getComputedStyle(e); if (s.display === 'none' || s.visibility === 'hidden' || +s.opacity < 0.05) return null; const r = e.getBoundingClientRect(); return r.width && r.height ? [r.left, r.top, r.right, r.bottom].map(Math.round) : null; };
    const bark = g.ui.bark.bind(g.ui); g.ui.bark = (text, ...a) => { S.barks.push(text); return bark(text, ...a); };
    g.events.on('kenaStomp', e => S.acts.push(`${e.id}:${e.heat}`));
    setInterval(() => {
      const tk = q('.vc-ticket');
      S.samples.push({ t: Math.round(performance.now()), up: [...g.ui.attention.up.keys()], ticket: tk.classList.contains('go') && box(tk.querySelector('.slip')), stub: tk.classList.contains('stub') && box(tk.querySelector('.stub')),
        clip: q('.vc-clip.on') && box(q('.vc-clip')), header: q('.vc-clip.on .vc-views') && box(q('.vc-clip .vc-views')), note: box(q('.vc-help.vc-show')), goal: box(q('.vc-goal.on')), hud: box(q('.vc-hud-col')) });
    }, 100);
  });
  const stomp = () => page.evaluate(() => ({ heat: __game.stomp.heat, posts: __game.stomp.posts, officer: __game.stomp.officer && { state: __game.stomp.officer.state, by: __game.stomp.officer.agency.name, d: Math.round(__game.stomp.officer.p.pos.distanceTo(__game.player.position)) } }));
  const until = async (what, fn, ms, arg) => { try { await page.waitForFunction(fn, arg, { timeout: ms, polling: 100 }); return true; } catch { console.log(set, `  (timed out: ${what})`); return false; } };

  // 1. cutting the queue at a stall of Maxwell Food Centre: stood at its counter in front of whoever is first
  await page.evaluate(() => { const g = __game; g.relocate(new (g.player.position.constructor)(-452, 0, 740), Math.PI / 2); });
  await page.waitForTimeout(3500);
  const head = await page.evaluate(() => {
    const g = __game, St = g.scenes.seating, S = St.S, P = g.player.position, V = P.constructor;
    let best = null;
    for (const [id] of St.active) {
      if (id >= 0 || id < -St.nS) continue;
      const o = (-1 - id) * 5, c = Math.cos(S[o + 2]), s = Math.sin(S[o + 2]), hx = S[o] + 0.4 * c + 0.3 * s, hz = S[o + 1] - 0.4 * s + 0.3 * c;
      const q = St.queueAt(hx, hz);
      if (q && (!best || q.length > best.n)) best = { x: hx, z: hz, yaw: Math.atan2(s, c), n: q.length };
    }
    if (!best) return null;
    g.player.teleport(new V(best.x, 0.12, best.z), best.yaw); g.cameraRig.yaw = best.yaw + Math.PI * 0.8;
    return best;
  });
  check(!!head, `a stall queue to cut${head ? ` (${head.n} in it)` : ''}`);
  if (head) {
    const ok = await until('the queue cut posted', () => __S.acts.some(a => a.startsWith('queue')), 6000);
    check(ok, 'cutting the queue is posted');
    await until('the Stomp card', () => document.querySelector('.vc-clip.on.stomp'), 6000);
    await page.waitForTimeout(1600);
    await page.screenshot({ path: `${OUT}/${set}-queue-card.png` });
    const s = await stomp();
    check(s.heat === 2, `the queue puts 2 phones on the meter (${s.heat})`);
    check(await page.evaluate(() => !document.querySelector('.vc-kaypoh').classList.contains('vc-hidden') && document.querySelectorAll('.vc-kaypoh .ph i.on').length === 2), 'the Kaypoh meter shows 2 phones');
    check(await page.evaluate(() => !!document.querySelector('.vc-clip.on.stomp')), 'the post is a Stomp clip card');
    check(await page.evaluate(() => __game.peds.peds.some(p => p.pose && p.poseAnim === 13)), 'someone in the queue films him');
  }
  // 2. a thrown durian that hits nobody, left lying: littering, and the meter at 3 calls NEA
  await page.waitForTimeout(6500);
  await page.evaluate(() => {
    const g = __game, P = g.player, peds = g.peds.peds;
    // (the way with nobody in it to hit, out of the queue)
    let yaw = 0, bestN = 1e9;
    for (let k = 0; k < 16; k++) { const a = k / 16 * Math.PI * 2, fx = -Math.sin(a), fz = -Math.cos(a); const n = peds.filter(p => { const dx = p.pos.x - P.position.x, dz = p.pos.z - P.position.z, d = Math.hypot(dx, dz); return d < 22 && (dx * fx + dz * fz) / d > 0.7; }).length; if (n < bestN) { bestN = n; yaw = a; } }
    P.position.x -= Math.sin(yaw) * -1.5; P.position.z -= Math.cos(yaw) * -1.5; // (a step back out of the queue)
    P.teleport(P.position.clone(), yaw); P.facing = yaw;
    g.durians.carried = 1; g.durians.wantThrow = true;
  });
  check(await until('the durian lying', () => __S.acts.some(a => a.startsWith('litter')), 6000), 'a durian left lying is posted (littering)');
  check(await until('an officer sent', () => __game.stomp.officer?.state === 'come', 12000), 'three phones bring an officer');
  let s = await stomp();
  console.log(set, '  officer', JSON.stringify(s.officer));
  check(s.officer?.by === 'NEA', `littering last: NEA comes (${s.officer?.by})`);
  check(await page.evaluate(() => document.querySelector('.vc-kaypoh .lb').textContent === 'NEA coming'), 'the meter says NEA coming');
  check(await page.evaluate(() => __game.allBlips().some(b => b.type === 'police')), 'the officer is on the radar');
  // (he waits for him; the camera turned to see him come)
  const trail = setInterval(() => page.evaluate(() => { const O = __game.stomp.officer; return O && `${O.state} d ${Math.round(O.p.pos.distanceTo(__game.player.position))} stuck ${O.stuckT.toFixed(1)} open ${O.open}`; }).then(t => t && console.log(set, '   ', t)).catch(() => {}), 1000);
  await until('the officer near', () => __game.stomp.officer && __game.stomp.officer.p.pos.distanceTo(__game.player.position) < 9, 20000);
  clearInterval(trail);
  await page.evaluate(() => { const g = __game, o = g.stomp.officer?.p, P = g.player.position; if (o) g.cameraRig.yaw = Math.atan2(-(o.pos.x - P.x), -(o.pos.z - P.z)) + 0.35; });
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${OUT}/${set}-nea-coming.png` });
  check(await until('the summons', () => document.querySelector('.vc-ticket.go') && /NEA/.test(document.querySelector('.vc-ticket .hd').textContent), 20000), 'NEA reaches him and the summons lands');
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/${set}-nea-summons.png` });
  const tk = await page.evaluate(() => ({ what: document.querySelector('.vc-ticket .what').textContent, amt: document.querySelector('.vc-ticket .amt').textContent, stamp: document.querySelector('.vc-ticket .stamp').textContent, heat: __game.stomp.heat }));
  console.log(set, '  summons', JSON.stringify(tk));
  check(tk.amt.includes('300') && /stomp/i.test(tk.stamp) && tk.heat === 0, 'the summons is the posts\' fines (S$300), stamped Stomped, and the meter clears');
  // 3. by Raffles Place: a durian at an MRT gantry, then jaywalking across a main road: LTA comes, on an e-scooter, and
  // he drives off
  await page.waitForTimeout(5000);
  await page.evaluate(() => { const g = __game; g.relocate(new (g.player.position.constructor)(290, 0, 510), 0); });
  await page.waitForTimeout(3000);
  await page.evaluate(() => { const g = __game; g.durians.carried = 1; g.durians.mrt('Raffles Place'); });
  check(await until('the durian posted', () => __S.acts.some(a => a.startsWith('durian')), 4000), 'a durian through the MRT gantry is posted');
  await page.waitForTimeout(3000);
  // (a car coming with someone on the pavement there to see it: the phone's thinner crowd may take a few looks, and
  // at the last a walker is brought over to be there)
  let jw = false;
  for (let k = 0; k < 12 && !jw; k++) jw = await page.evaluate(last => {
    const g = __game, F = g.fines, V = g.player.position.constructor;
    for (const c of g.traffic.cars) {
      if (c.speed < 4 || c.pos.distanceTo(g.player.position) > 400) continue;
      const fx = -Math.sin(c.yaw), fz = -Math.cos(c.yaw), x = c.pos.x + fx * 18, z = c.pos.z + fz * 18, h = F.laneUnder(x, z, 0, 0, 1.8);
      if (!h || h.lane.cls > 3 || h.s < h.lane.s0 + 12 || h.s > h.lane.s1 - 12) continue;
      if (!g.stomp.witness(new V(x, 0, z))) {
        const q = last && g.peds.peds.find(p => !p.script && !p.pose && !p.sitting && p.state === 'walk');
        if (!q) continue;
        q.pos.x = x - fz * 9; q.pos.z = z + fx * 9;
      }
      g.player.teleport(new V(x, 0, z), c.yaw + Math.PI / 2);
      F.jaywalk(x, z);
      const w = g.stomp.witness(new V(x, 0, z));
      return `free ${F.free()} · witness ${w ? `${w.variant} ${w.state} ${Math.round(Math.hypot(w.pos.x - x, w.pos.z - z))} m` : 'none'}`;
    }
    return false;
  }, k === 11) || (await page.waitForTimeout(1000), false);
  check(jw, `a main road with traffic coming to jaywalk across (${jw})`);
  check(jw && await until('the jaywalk posted', () => __S.acts.some(a => a.startsWith('jaywalk')), 5000), 'jaywalking across a main road (ticketed) is posted');
  if (jw) {
    check(await until('LTA sent', () => __game.stomp.officer?.state === 'come', 12000), 'the meter at 3 again brings an officer');
    s = await stomp();
    check(s.officer?.by === 'LTA', `jaywalking last: LTA comes (${s.officer?.by})`);
    await page.waitForTimeout(1500);
    check(await page.evaluate(() => __game.peds.life.scooters.mesh.count > 0 && __game.peds.life.scooters.mesh.visible), 'the LTA officer rides an e-scooter');
    await until('the LTA officer near', () => __game.stomp.officer && __game.stomp.officer.p.pos.distanceTo(__game.player.position) < 26, 20000);
    await page.evaluate(() => { const g = __game, o = g.stomp.officer?.p, P = g.player.position; if (o) g.cameraRig.yaw = Math.atan2(-(o.pos.x - P.x), -(o.pos.z - P.z)) + 0.35; });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/${set}-lta-coming.png` });
    const st = await page.evaluate(() => { __game.debugCar('sedan'); return __game.stomp.officer?.state; });
    check(st === 'come' && await until('LTA gives up', () => __game.stomp.officer?.state !== 'come', 3000) && !(await page.evaluate(() => __game.stomp.officer?.wrote)), `driving off (he was ${st}), the officer gives up`);
    s = await stomp();
    check(s.heat >= 3, `the meter stays up after an escape (${s.heat})`);
  }

  // the HUD: one thing per slot, nothing overlapping
  const samples = await page.evaluate(() => __S.samples), barks = await page.evaluate(() => __S.barks);
  console.log(set, `  posts ${(await page.evaluate(() => __S.acts)).join(', ')} · barks: ${barks.slice(-12).join(' | ')}`);
  const overl = (a, b) => a && b && Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 2 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 2, clash = new Set();
  let last = '';
  for (const s of samples) {
    const k = `${s.up.join('+') || '-'} | ${['ticket', 'stub', 'clip', 'note'].filter(x => s[x]).join(' ') || '-'}`;
    if (k !== last) { console.log(set, '   ', String(s.t - samples[0].t).padStart(6), 'ms  slots:', k); last = k; }
    if (s.clip && (s.ticket || s.stub)) clash.add('a clip card and a ticket together');
    const vis = ['ticket', 'stub', 'clip', 'header', 'note', 'goal', 'hud'].filter(k => s[k]);
    for (let i = 0; i < vis.length; i++) for (let j = i + 1; j < vis.length; j++) if (!(vis[i] === 'clip' && vis[j] === 'header') && overl(s[vis[i]], s[vis[j]])) clash.add(`${vis[i]} overlaps ${vis[j]}`);
  }
  check(!clash.size, `one overlay per slot, no overlaps over ${samples.length} samples${clash.size ? `: ${[...clash].join('; ')}` : ''}`);
  check(!errs.length, `no page errors${errs.length ? `: ${errs.slice(0, 3).join(' | ')}` : ''}`);
  console.log(set, v.length ? `FAIL ${v.length}` : 'PASS');
  if (v.length) failed++;
  await h.browser.close();
}
process.exitCode = failed ? 1 : 0;
