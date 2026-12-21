// The HUD under a pile-up (ui/attention.js): a near miss's CLOSE SHAVE, a red-light ticket, a bystander's clip card,
// a district's name and a controls tip all asked for in the same instant while driving at ~80 km/h, then the car
// stopped, on the phone and desktop profiles, and another district's name the moment the ticket lands. Samples what
// is on screen every 100 ms (screenshots at 0.3, 2.2, 7.0 and 7.5 s) and fails if CLOSE SHAVE
// and a landing ticket show together, a clip card and a ticket do, a tip shows at speed or beside another overlay, or
// any two visible overlays overlap; on the phone, also that a long text is one line until a tap opens it.
//   node tests/scratch/hudpile.mjs [--url http://127.0.0.1:4173/] [--sets phone,desktop] [--out /tmp/vc-hudpile]
import { launch } from '../mobile/lib.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), SETS = arg('sets', 'phone,desktop').split(','), OUT = arg('out', '/tmp/vc-hudpile');
fs.mkdirSync(OUT, { recursive: true });
let failed = 0;

for (const set of SETS) {
  const phone = set === 'phone';
  const h = await launch('chromium', { exclusive: false, device: phone ? undefined : { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 } });
  const page = h.page, errs = [];
  page.on('pageerror', e => errs.push(e.message));
  await page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=12.5${phone ? '&q=low' : '&q=high'}&fixedres`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play' && __game.player.controlsEnabled && !document.querySelector('.vc-toast'), null, { timeout: 300000, polling: 250 });
  // at the wheel on a long straight lane by Raffles Place, the stick held forward: ~80 km/h
  await page.evaluate(() => { const g = __game; g.debugTp(290, 510, 0); g.debugCar('sedan'); });
  await page.waitForTimeout(3000);
  await page.evaluate(() => {
    const g = __game, P = g.player.position, V = P.constructor;
    const l = g.roadnet.lanes.filter(l => l.cls >= 2 && l.cls <= 4 && !l.edge.y && l.s1 - l.s0 > 250).sort((a, b) => Math.hypot(a.path.x(0) - P.x, a.path.z(0) - P.z) - Math.hypot(b.path.x(0) - P.x, b.path.z(0) - P.z))[0];
    const p = new V(), d = new V(); l.path.sample(l.s0 + 10, p, d);
    for (const c of [...g.traffic.cars]) if (c.pos.distanceTo(p) < 120) g.traffic.despawn(c);
    g.roadnet.allGreen = true;
    const yaw = Math.atan2(-d.x, -d.z); g.player.teleport(p, yaw); g.cameraRig.yaw = yaw;
    g.player.vehicle.body.setLinvel({ x: d.x * 23, y: 0, z: d.z * 23 }, true);
    const st = g.input.stick; st.active = true; st.x = 0; st.y = 1;
  });
  await page.waitForTimeout(700);
  // everything at once, then sample for 11 s (the stick let go at 6 s: a calm moment for the tip)
  const run = page.evaluate(() => new Promise(done => {
    const g = __game, ui = g.ui, out = [], t0 = performance.now();
    ui.closeShave(45, 1);
    g.fines.charge('Red-light camera', 400, 'Ran a red at 83 km/h · <b>12 demerit points</b>', { flash: true, points: 12 });
    // (a creator on the verge filming it: the bystander still is rendered for real, as in play)
    const P = g.player.position, f = g.player.vehicle.body.linvel(), n = Math.hypot(f.x, f.z) || 1;
    ui.views(27000, '#closecall');
    g.events.emit('views', { views: 27000, kind: 'nearmiss', tag: '#closecall', pos: P.clone(), handle: '@kopi.kakis', by: { pos: P.clone().set(P.x + f.x / n * 25 - f.z / n * 9, P.y, P.z + f.z / n * 25 + f.x / n * 9), hs: 1 } });
    ui.hint('<b>W/S</b> drive & brake, <b>A/D</b> steer.', 'Hold <b>GAS</b> to drive, <b>BRAKE</b> to stop.', 6000);
    ui.hud.flashZone('Chinatown');
    const box = e => { if (!e) return null; const s = getComputedStyle(e); if (s.display === 'none' || s.visibility === 'hidden' || +s.opacity < 0.05) return null; const r = e.getBoundingClientRect(); return r.width && r.height ? [r.left, r.top, r.right, r.bottom].map(Math.round) : null; };
    const q = s => document.querySelector(s);
    let entered = false;
    const tick = () => {
      const t = performance.now() - t0, tk = q('.vc-ticket');
      // (and into the next district just as the ticket lands: its name asked for under the ticket)
      if (!entered && tk.classList.contains('go')) { entered = true; ui.hud.flashZone('Bugis'); }
      if (t > 6000) { const st = g.input.stick; st.active = false; st.y = 0; g.player.vehicle?.body.setLinvel({ x: 0, y: 0, z: 0 }, true); }
      out.push({ t: Math.round(t), kmh: Math.round(g.player.speed * 3.6), up: [...ui.attention.up.keys()],
        shave: q('.vc-shave.go') && box(q('.vc-shave')), ticket: tk.classList.contains('go') && box(tk.querySelector('.slip')), stub: tk.classList.contains('stub') && box(tk.querySelector('.stub')),
        clip: q('.vc-clip.on') && box(q('.vc-clip')), header: q('.vc-clip.on .vc-views') && box(q('.vc-clip .vc-views')), note: box(q('.vc-help.vc-show')),
        goal: box(q('.vc-goal.on')), floater: box(q('.vc-floater.go')), hud: box(q('.vc-hud-col')), zone: box(q('.vc-flash-zone.vc-show')) });
      if (t < 11000) setTimeout(tick, 100); else done(out);
    };
    tick();
  }));
  const T0 = Date.now();
  for (const [at, n] of [[300, 'pile'], [2200, 'landing'], [7000, 'ticket'], [7500, 'calm']]) { await page.waitForTimeout(Math.max(0, at - (Date.now() - T0))); await page.screenshot({ path: `${OUT}/${set}-${n}.png`, animations: 'allow' }); }
  const samples = await run;
  const v = [], overl = (a, b) => a && b && Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 2 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 2;
  for (const s of samples) {
    const others = ['shave', 'ticket', 'stub', 'clip'].filter(k => s[k]);
    if (s.shave && s.ticket) v.push(`${s.t} ms: CLOSE SHAVE and a landing ticket together`);
    if (s.clip && (s.ticket || s.stub)) v.push(`${s.t} ms: a clip card and a ticket together`);
    if (s.note && s.kmh > 34) v.push(`${s.t} ms: a tip at ${s.kmh} km/h`);
    if (s.note && others.length) v.push(`${s.t} ms: a tip beside ${others.join(', ')}`);
    const vis = ['shave', 'ticket', 'stub', 'clip', 'header', 'note', 'goal', 'floater', 'hud', 'zone'].filter(k => s[k]);
    for (let i = 0; i < vis.length; i++) for (let j = i + 1; j < vis.length; j++) {
      const a = vis[i], b = vis[j];
      if ((a === 'clip' && b === 'header') || (a === 'floater' && b === 'hud')) continue; // (the header is the card's; the floater leaves the cash)
      if (overl(s[a], s[b])) v.push(`${s.t} ms: ${a} overlaps ${b}`);
    }
  }
  // the timeline: who held the screen when
  let last = '';
  for (const s of samples) { const k = `${s.up.join('+') || '-'} | ${['shave', 'ticket', 'stub', 'clip', 'note', 'zone'].filter(x => s[x]).join(' ') || '-'}`; if (k !== last) { console.log(set, String(s.t).padStart(5), 'ms', String(s.kmh).padStart(3), 'km/h  slots:', k); last = k; } }
  // phone: a long text is one line until tapped, then opens in full
  if (phone) {
    await page.evaluate(() => { __game.ui.phone.text('Claudia', 'Eh, the AXS kiosk at Raffles Place can reinstate your licence, but only if you pay every single fine first. Don\'t say I never tell you.'); });
    await page.waitForTimeout(600);
    const a = await page.evaluate(() => { const t = document.querySelector('.vc-text:last-child'), r = t.getBoundingClientRect(); return { h: Math.round(r.height), more: t.classList.contains('more'), x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await page.touchscreen.tap(a.x, a.y);
    await page.waitForTimeout(500);
    const b = await page.evaluate(() => { const t = document.querySelector('.vc-text:last-child'); return { h: Math.round(t.getBoundingClientRect().height), open: t.classList.contains('open') }; });
    await page.screenshot({ path: `${OUT}/${set}-text-open.png` });
    console.log(set, `text: ${a.h} px one line (more ${a.more}) → tapped ${b.h} px (open ${b.open})`);
    if (!a.more || !b.open || b.h <= a.h * 1.5) v.push('a tapped text did not open');
  }
  const still = await page.evaluate(() => __game.clips.still);
  const uniq = [...new Set(v.map(x => x.replace(/^\d+ ms: /, '')))];
  console.log(set, uniq.length ? `FAIL ${uniq.length} kinds of clash (${v.length} samples):\n  ${uniq.join('\n  ')}` : 'PASS: one thing per slot, no tip at speed, no overlaps', still ? `· the clip's still: mean ${still.mean.toFixed(2)} spread ${still.spread.toFixed(3)}` : '· no clip still', errs.length ? `· page errors: ${errs.slice(0, 3).join(' | ')}` : '');
  if (uniq.length || errs.length) failed++;
  await h.browser.close();
}
process.exitCode = failed ? 1 : 0;
