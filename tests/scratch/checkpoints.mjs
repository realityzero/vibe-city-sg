// Starts the game at every mission checkpoint on the phone profile and checks each reaches a playable state with the
// world seeded for that point and no errors; also the title's Mission Select, the pause menu's jump (a reload into a
// fresh session) and that none of it touches the saved game.
//   node tests/scratch/checkpoints.mjs --url http://127.0.0.1:4331/ [--out /tmp/vc-checkpoints] [--only m4:chase,m7:lap2]
import { launch } from '../mobile/lib.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4331/'), OUT = arg('out', '/tmp/vc-checkpoints'), ONLY = arg('only', '');
fs.mkdirSync(OUT, { recursive: true });
const PHONE = '&q=low&fixedres';
const SAVE = { v: 1, money: 777, progress: { missionsDone: ['lion_city'], money: 0, kaya: [3], stats: { distance: 1, carjacks: 0, peds: 0, erp: 0, fines: 0 } }, time: 9, pos: [0, 0] };

const h = await launch('chromium', { exclusive: false });
const { page } = h;
let errors = [];
page.on('console', m => { if (m.type() === 'error' && !/AudioContext was not allowed|PCFSoftShadowMap/.test(m.text())) errors.push(m.text().slice(0, 300)); });
page.on('pageerror', e => errors.push(e.message));
const ready = () => page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 120000 });
const tap = sel => page.locator(sel).first().tap();
const state = () => page.evaluate(() => {
  const g = __game, a = g.missions.active, p = g.player;
  return { n: a ? g.missions.list.indexOf(a.mission) + 1 : 0, active: a?.mission.id ?? null, cp: a?.ctx.checkpoint ?? null, done: g.progress.missionsDone.length,
    money: g.money, hour: +g.sky.time.toFixed(2), ride: p.vehicle?.type ?? null, valuation: g.missions.valuation, users: g.missions.users, sandbox: !!g.sandbox,
    at: [Math.round(p.position.x), Math.round(p.position.z)] };
});
const playable = () => page.evaluate(() => !!document.querySelector('.vc-mg') || (__game.player.controlsEnabled && !__game.ui.root.classList.contains('vc-cine')));
async function untilPlayable(ms = 90000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await playable()) return true; await page.keyboard.press('Enter'); await page.waitForTimeout(500); }
  return false;
}
const savedGame = () => page.evaluate(() => localStorage.getItem('vibecity.save.v1'));
const results = [];
const check = (name, ok, info) => { results.push({ name, ok, info }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${JSON.stringify(info)}`); };

// ---- the title: press start, Mission Select, list every checkpoint, start one by tapping it
await page.goto(URL0 + '?' + PHONE.slice(1), { waitUntil: 'load' });
await page.evaluate(s => localStorage.setItem('vibecity.save.v1', JSON.stringify(s)), SAVE);
const save0 = await savedGame();
await page.waitForTimeout(800); await page.mouse.click(422, 195);
await page.waitForSelector('.vc-menu button:not([disabled])');
await page.waitForTimeout(900);
await page.screenshot({ path: `${OUT}/title_menu.png` });
await page.locator('.vc-menu button', { hasText: 'Mission Select' }).tap();
await page.waitForSelector('.vc-title-panel .vc-msel');
await page.screenshot({ path: `${OUT}/title_missions.png` });
const refs = await page.$$eval('.vc-msel .pt', bs => bs.map(b => b.dataset.ref));
console.log('checkpoints', refs.join(' '));
await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
const focused = await page.evaluate(() => document.activeElement?.dataset?.ref);
check('arrow keys walk the chips', focused === refs[2], { focused });
await tap('.vc-msel .pt[data-ref="m5:drive"]');
await ready(); await untilPlayable();
await page.waitForTimeout(2500);
let s = await state();
check('title pick m5:drive', s.active === 'demo_day' && s.cp === 'drive' && s.ride === 'infernus' && s.sandbox && errors.length === 0, { ...s, errors });
await page.screenshot({ path: `${OUT}/title_pick_m5_drive.png` });

// ---- the pause menu: Missions tab, tap a checkpoint, the page reloads into it
errors = [];
await page.evaluate(() => __game.togglePause());
await tap('.vc-pause .tabs button[data-tab="missions"]');
await page.waitForTimeout(400);
await page.screenshot({ path: `${OUT}/pause_missions.png` });
await page.evaluate(() => document.querySelector('.vc-pause .pane.missions').scrollTop = 1e4);
await page.waitForTimeout(200);
await page.screenshot({ path: `${OUT}/pause_missions_end.png` });
await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), tap('.vc-pause .vc-msel .pt[data-ref="m7:lap2"]')]);
await page.waitForTimeout(800); await page.mouse.click(422, 195); // (press start: the gesture that unlocks audio)
await ready(); await untilPlayable();
await page.waitForTimeout(2500);
s = await state();
check('pause jump m7:lap2', s.active === 'street_circuit' && s.cp === 'lap2' && s.ride === 'infernus' && s.done === 6 && errors.length === 0, { ...s, errors });
await page.screenshot({ path: `${OUT}/pause_jump_m7_lap2.png` });

// ---- every checkpoint by URL
const expect = ref => {
  const [m] = ref.split(':');
  if (m === 'freeroam') return { done: 8, n: 0 };
  if (m === 'go_viral' || m === 'getaway') return { done: 3, n: 0 };
  return { done: +m.slice(1) - 1, n: +m.slice(1), cp: ref.split(':')[1] };
};
for (const ref of refs.filter(r => !ONLY || ONLY.split(',').includes(r))) {
  errors = [];
  await page.goto(`${URL0}?skipTitle&checkpoint=${ref}${PHONE}`, { waitUntil: 'load' });
  await ready();
  await page.waitForTimeout(1500);
  const s0 = await state();
  const ok = await untilPlayable();
  await page.waitForTimeout(2500);
  const s1 = await state(), e = expect(ref);
  const pass = ok && s0.done === e.done && s0.sandbox && (e.n ? s0.n === e.n && s0.cp === e.cp : ref === 'freeroam' ? !s0.active : !!s0.active) && errors.length === 0;
  check(ref, pass, { seeded: s0, after: s1, errors });
  await page.screenshot({ path: `${OUT}/${ref.replace(':', '_')}.png` });
}

// ---- ?mission=N still works; quitting a checkpoint run lands on the title
errors = [];
await page.goto(`${URL0}?skipTitle&newgame&mission=3${PHONE}`, { waitUntil: 'load' });
await ready(); await page.waitForTimeout(1500);
s = await state();
check('?mission=3', s.active === 'chope' && s.cp === 'start' && s.done === 2 && Math.abs(s.hour - 11.75) < 0.1 && errors.length === 0, { ...s, errors });
await page.evaluate(() => __game.togglePause());
await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), tap('.vc-pause .act.quit')]);
check('quit drops the start params', !/mission=|skipTitle/.test(page.url()), { url: page.url() });

const save1 = await savedGame();
check('saved game untouched', save0 === save1, { before: save0?.slice(0, 80), after: save1?.slice(0, 80) });
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed${failed.length ? '; failed: ' + failed.map(r => r.name).join(', ') : ''}`);
fs.writeFileSync(`${OUT}/results.json`, JSON.stringify(results, null, 1));
await h.browser.close();
process.exit(failed.length ? 1 : 0);
