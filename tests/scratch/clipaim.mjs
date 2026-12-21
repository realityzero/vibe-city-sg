// What the bystander's clip still (world/bystander.js) shows: the moments the gallery stages (a Stomp post for cutting
// a hawker queue, a durian thrown at someone, a close shave past a car at 90 km/h) repeated --n times each, and every
// still the game renders checked the same frame from the same phone camera: the scene drawn again with the subject (the
// player, or the car he drives) and then without it, and the pixels that change counted. A still where the subject
// covers under MIN of the frame shows a wall, a sign or a shutter instead (FAIL); under SMALL, he is in it but a speck
// (counted: a still that doesn't read). Each card's still is saved as a PNG, and a contact sheet of them per set (ffmpeg).
//   node tests/scratch/clipaim.mjs [--url http://127.0.0.1:4173/] [--sets phone,desktop] [--kinds stomp,durian,nearmiss]
//                                  [--n 4] [--out /tmp/vc-clipaim] [--hide: his own camera kept pulled in to his head]
import { launch } from '../mobile/lib.mjs';
import { execFileSync } from 'child_process';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), SETS = arg('sets', 'phone,desktop').split(','), OUT = arg('out', '/tmp/vc-clipaim');
const KINDS = arg('kinds', 'stomp,durian,nearmiss').split(','), N = +arg('n', 4), MIN = 0.0025, SMALL = 0.01;
const HIDE = process.argv.includes('--hide'); // (his own camera kept pulled in to his head, hiding him from itself)
fs.mkdirSync(OUT, { recursive: true });
const log = (...a) => console.log(' ', ...a);
let failed = 0, small = 0, cardsN = 0;

// every still rendered: the subject's share of the frame, measured right after the game's own render of it
const instrument = page => page.evaluate(() => {
  // (float: the scene pass is linear light, which in sun runs past 1 and an 8-bit target clips it white, him and all)
  const g = __game, C = g.clips, R = g.R.renderer, rt = new C.scene.constructor(180, 320, { type: 1015 /* FloatType */ }), A = new Float32Array(180 * 320 * 4), B = new Float32Array(A.length);
  const S = window.__clips = [];
  const draw = out => { R.setRenderTarget(rt); R.clear(); R.render(g.scene, C.cam); R.readRenderTargetPixels(rt, 0, 0, 180, 320, out); };
  const render = C.render.bind(C);
  C.render = () => {
    // (only a still taken: the job waits out its beat first, and a still that hides him is taken again from the next phone)
    // (him as the game's still drew him: shown or not, his own camera pulled in to his head hiding him or not)
    const P = g.player, subject = P.vehicle ? P.vehicle.root : P.root, r0 = R.render;
    let drawn = subject.visible;
    R.render = (sc, cam) => { if (cam === C.cam) drawn = subject.visible; return r0.call(R, sc, cam); };
    const job = C.job, was = C.busy; try { render(); } finally { R.render = r0; }
    if (!job || was || !C.busy) return;
    job.n = (job.n || 0) + 1;
    const sm = R.shadowMap, auto = sm.autoUpdate, prev = R.getRenderTarget(), hid = !P.vehicle && g.cameraRig.subjectHidden;
    sm.autoUpdate = false;
    const vis = subject.visible; subject.visible = drawn; draw(A); subject.visible = false; draw(B); subject.visible = vis;
    sm.autoUpdate = auto; R.setRenderTarget(prev);
    // (a pixel changes when it differs by a tenth of the brighter of the two, or by a hundredth in the dark)
    let px = 0;
    for (let i = 0; i < A.length; i += 4) {
      const d = Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]);
      if (d > 0.1 * (Math.max(A[i], B[i]) + Math.max(A[i + 1], B[i + 1]) + Math.max(A[i + 2], B[i + 2])) + 0.01) px++;
    }
    const e = C.cam.position, s = P.vehicle ? P.vehicle.position : P.position;
    S.push({ tag: job.tag, retake: job.n > 1, share: px / (180 * 320), dist: Math.round(Math.hypot(e.x - s.x, e.z - s.z) * 10) / 10, fov: Math.round(C.cam.fov), eyeY: Math.round((e.y - s.y) * 10) / 10,
      hidden: hid, probes: (C.probes || []).map((q, i) => q.x < 0 ? 'out' : `${q.x.toFixed(2)},${q.y.toFixed(2)}@${q.z.toFixed(1)}${C.fogged?.[i] ? ' fog' : ''}`) });
  };
  // (what the game's own check of each still read: its probes' points shown, him then what happened; a build from
  // before the probes has none)
  const seen = C.seen?.bind(C);
  if (seen) C.seen = (a, b) => { const n = seen(a, b), s = S[S.length - 1]; if (s) (s.seen ??= []).push(`${n}/${b - a}`); return n; };
  // each clip the street put out, and how many phones the game found to take it from (none: why, phone by phone);
  // every one makes the feed here (a crowd's clip otherwise gets a card 55% of the time, from 8000 views): the stills
  // are what is judged
  const E = window.__ev = [], on = C.onClip.bind(C);
  C.onClip = e => {
    const had = C.job, rnd = Math.random;
    Math.random = () => 0.01; on(e.by ? e : { ...e, views: Math.max(e.views, 8000) }); Math.random = rnd;
    const job = C.job !== had ? C.job : null, P = g.player.position, r = { kind: e.kind, by: !!e.by, eyes: job ? job.eyes.length : 0 };
    if (!job && !had && !C.busy && C.frame) {
      // (the same test the game makes: who is 6 to 26 m off, which of them fit him and it in a frame, and see both)
      const p = e.pos || P, off = e.pos ? Math.hypot(p.x - P.x, p.z - P.z) : 0, j = { at: off > 2 && off < 25 ? p.clone() : null }, to = P.clone();
      let near = 0, fit = 0, see = 0;
      for (const q of g.peds.peds) {
        const d = Math.hypot(q.pos.x - P.x, q.pos.z - P.z); if (d < 6 || d > (j.at ? 26 : 35) || q.state === 'flee' || q.state === 'knocked') continue;
        near++; const eye = C.eyeOf(q); if (!C.frame(eye, j, to)) continue; fit++; if (C.sees(eye, q, j)) see++;
      }
      Object.assign(r, { at: j.at ? Math.round(off) : 0, near, fit, see });
    }
    E.push(r);
  };
});

// the card's still (its canvas) to a PNG
const saveCard = async (page, file) => {
  const url = await page.evaluate(() => document.querySelector('.vc-clip canvas')?.toDataURL('image/png'));
  if (url) fs.writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
  return !!url;
};
const card = (page, ms) => page.waitForSelector('.vc-clip.on', { timeout: ms }).then(() => true, () => false);
const cardGone = page => page.waitForFunction(() => !document.querySelector('.vc-clip.on') && !__game.clips.job && !__game.clips.busy, null, { timeout: 20000, polling: 200 }).catch(() => {});

const STAGE = {
  // at the k-th longest queue round Maxwell Food Centre, stood at its counter in front of the first in line
  stomp: async (page, k) => {
    await page.evaluate(() => { const g = __game; g.stomp.last.clear(); g.stomp.heat = 0; g.stomp.record.length = 0; g.relocate(new (g.player.position.constructor)(-452, 0, 740), Math.PI / 2); });
    await page.waitForTimeout(3500);
    log(await page.evaluate(k => {
      const g = __game, St = g.scenes.seating, S = St.S, V = g.player.position.constructor, qs = [];
      for (const [id] of St.active) {
        if (id >= 0 || id < -St.nS) continue;
        const o = (-1 - id) * 5, c = Math.cos(S[o + 2]), s = Math.sin(S[o + 2]), hx = S[o] + 0.4 * c + 0.3 * s, hz = S[o + 1] - 0.4 * s + 0.3 * c, q = St.queueAt(hx, hz);
        if (q) qs.push({ x: hx, z: hz, yaw: Math.atan2(s, c), n: q.length });
      }
      if (!qs.length) return 'no queue to cut';
      const b = qs.sort((a, b) => b.n - a.n)[k % qs.length];
      g.player.teleport(new V(b.x, 0.12, b.z), b.yaw); g.cameraRig.yaw = b.yaw - 1.9; g.cameraRig.pitch = -0.2;
      return `queue ${k % qs.length + 1} of ${qs.length} (${b.n} long)`;
    }, k));
    return card(page, 12000);
  },
  // someone standing 7 m off in a random direction, a durian thrown at them (G / THROW)
  durian: async (page, k, phone) => {
    for (let tries = 0; tries < 3; tries++) {
      await page.evaluate(() => { const g = __game; g.juice.filmT = 0; g.clips.coolT = 0; });
      const ok = await page.evaluate(() => {
        const g = __game, V = g.player.position.constructor, P = g.player.position, acts = g.activities.list; g.durians.carried = 3;
        const p = g.peds.peds.filter(p => p.state !== 'knocked' && !p.pose && !p.script && acts.every(a => Math.hypot(a.pos.x - p.pos.x, a.pos.z - p.pos.z) > 25)).sort((a, b) => a.pos.distanceTo(P) - b.pos.distanceTo(P))[0];
        if (!p) return false;
        g.peds.detach(p); p.state = 'idle'; p.t = 30;
        const yaw = Math.random() * Math.PI * 2; g.player.teleport(new V(p.pos.x + Math.sin(yaw) * 7, p.pos.y, p.pos.z + Math.cos(yaw) * 7), yaw); g.cameraRig.yaw = yaw;
        return true;
      });
      if (!ok) return false;
      await page.waitForTimeout(900);
      if (phone) await page.locator('.vc-touch .b-durian').tap(); else await page.keyboard.press('KeyG');
      if (await card(page, 6000)) return true;
      log('(no card: again)');
    }
    return false;
  },
  // a car in a lane with another of its road beside it and people near: past it at 90 km/h as it draws level
  nearmiss: async page => {
    for (let tries = 0; tries < 3; tries++) {
      // (a car again if the last run left him on foot)
      await page.evaluate(() => { const g = __game; g.juice.filmT = 0; g.clips.coolT = 0; if (!g.player.vehicle) { g.debugTp(290, 510, 0); g.debugCar('sedan'); } else g.player.teleport(new (g.player.position.constructor)(290, 0, 510), 0); });
      await page.waitForTimeout(2500);
      const r = await page.evaluate(() => {
        const g = __game, P = g.player.position, V = P.constructor, net = g.roadnet, v = g.player.vehicle;
        const beside = c => net.lanes.find(o => o.edge === c.lane.edge && o.to === c.lane.to && Math.abs(o.idx - c.lane.idx) === 1);
        const near = g.traffic.cars.filter(c => c.state === 'drive' && c.mode === 'lane' && c.type !== 'police' && c.lane.cls <= 5 && !c.lane.edge.y && c.s - c.lane.s0 > 10 && c.lane.s1 - c.s > 12 && beside(c) && g.juice.watchers(c.pos.x, c.pos.z, 25) >= 2)
          .sort((a, b) => a.pos.distanceTo(P) - b.pos.distanceTo(P)), c = near[Math.floor(Math.random() * Math.min(3, near.length))];
        if (!c || !v) return null;
        const l = beside(c), p = new V(), d = new V(); l.path.sample(Math.max(l.s0, c.s - 9), p, d);
        const yaw = Math.atan2(-d.x, -d.z); g.player.teleport(p, yaw); g.cameraRig.yaw = yaw;
        v.body.setLinvel({ x: d.x * 25, y: 0, z: d.z * 25 }, true); window.__shaved = c;
        return `past a ${c.type} at ${Math.round(c.pos.x)},${Math.round(c.pos.z)}`;
      });
      if (!r) { log('(no car to shave)'); continue; }
      log(r);
      await page.waitForTimeout(380);
      await page.evaluate(() => { const g = __game, v = g.player.vehicle; g.juice.filmT = 0; g.juice.nearMiss({ obj: window.__shaved, ped: false, min: 0.4, rel: 20, spd: v.speed }, v, performance.now() / 1000); });
      if (await card(page, 6000)) return true;
      log('(no card: again)');
    }
    return false;
  },
};

for (const set of SETS) {
  const phone = set === 'phone';
  const h = await launch('chromium', { exclusive: false, device: phone ? undefined : { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 } });
  const page = h.page, errs = [];
  page.on('pageerror', e => errs.push(e.message));
  await page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=12.5${phone ? '&q=low' : '&q=high'}&fixedres`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play' && __game.player.controlsEnabled && !document.querySelector('.vc-toast'), null, { timeout: 300000, polling: 250 });
  await instrument(page);
  if (HIDE) await page.evaluate(() => { const r = __game.cameraRig, h = r.hideSubject.bind(r); r.hideSubject = () => h(true); });
  const cards = [];
  for (const kind of KINDS) {
    if (kind === 'nearmiss') { await page.evaluate(() => { const g = __game; g.debugTp(290, 510, 0); g.debugCar('sedan'); }); await page.waitForTimeout(3000); }
    if (kind === 'durian') await page.evaluate(() => { const g = __game; if (g.player.vehicle) g.player.exitVehicle(true); g.wanted.clear(); g.wanted.crime = () => {}; });
    for (let k = 0; k < N; k++) {
      const from = await page.evaluate(() => __clips.length);
      const shown = await STAGE[kind](page, k, phone);
      await page.waitForTimeout(600);
      const file = `${OUT}/${set}-${kind}-${k}.png`;
      const shown_ = shown && await saveCard(page, file);
      if (shown_) cards.push(file);
      const shots = await page.evaluate(from => __clips.slice(from), from);
      // (the card shows the last still taken; the ones before it the game turned down itself)
      shots.forEach((s, i) => {
        const shown = shown_ && i === shots.length - 1, bad = shown && s.share < MIN, speck = shown && !bad && s.share < SMALL;
        if (bad) failed++; if (speck) small++; if (shown) cardsN++;
        console.log(set, kind, k, `${s.tag}${s.retake ? ' (retake)' : ''}: subject ${(s.share * 100).toFixed(1)}% of the still, ${s.dist} m off, fov ${s.fov}, phone ${s.eyeY} m up`, !shown ? '(not shown)' : bad ? 'FAIL' : speck ? 'small' : 'ok');
        if (bad || speck) log(`its check read ${(s.seen || []).join(' + ') || 'nothing'}${s.hidden ? ' · his own camera had him hidden' : ''} · probes ${s.probes.join(' | ')}`);
      });
      if (!shots.length) console.log(set, kind, k, 'no still rendered · clips put out:', JSON.stringify(await page.evaluate(() => __ev.splice(0))));
      else await page.evaluate(() => __ev.splice(0));
      console.log(set, kind, k, shown ? `card → ${file}` : 'no card');
      await page.evaluate(() => { const g = __game; for (const p of g.peds.peds) if (p.state === 'film') p.t = 0; });
      await cardGone(page);
    }
  }
  if (cards.length) {
    const sheet = `${OUT}/${set}-sheet.png`;
    try { execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...cards.flatMap(f => ['-i', f]), '-filter_complex', `${cards.map((_, i) => `[${i}]`).join('')}hstack=inputs=${cards.length}`, sheet]); console.log(set, 'sheet →', sheet); } catch (e) { console.log(set, 'sheet failed', e.message.split('\n')[0]); }
  }
  if (errs.length) { console.log(set, 'page errors:', errs.slice(0, 3)); failed++; }
  await h.browser.close();
}
console.log(`${cardsN} card(s), ${small} with him small (under ${SMALL * 100}%)`);
console.log(failed ? `FAIL: ${failed} still(s) without the subject` : 'PASS: every still shows the subject');
process.exitCode = failed ? 1 : 0;
