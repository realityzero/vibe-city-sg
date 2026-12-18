// The city's voices in a running game: City Talk bulletins (every memory kind, on the car radio), SPF control's chase
// chatter (every kind, then a real one-star chase starting) and street lines with their own text (Ah Beng, the NS boys, the
// karung guni, a creator). Each must find its takes (none in window.__voMissing, which the prod build fills here the
// way a dev build does), play them (City Talk on the radio bus with the music dipped, chatter as dialogue, street
// lines as barks) and keep the subtitle to the clips joined. Fails on console errors.
//   node tests/scratch/vocity.mjs [--url http://127.0.0.1:4332/]
import { launch } from '../mobile/lib.mjs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4332/');
const h = await launch('chromium', { exclusive: false, device: { viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 } });
const { page } = h, errs = [];
page.on('pageerror', e => errs.push(e.message));
page.on('console', m => { if (m.type() === 'error' && !/favicon/.test(m.text())) errs.push(m.text().slice(0, 200)); });
await page.goto(`${URL0}?skipTitle&newgame&freeroam=8&q=low`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play' && __game.player.controlsEnabled, null, { timeout: 300000, polling: 200 });

const r = await page.evaluate(async () => {
  const g = __game, A = g.audio, V = A.voice, vo = V.vo, sleep = ms => new Promise(res => setTimeout(res, ms));
  if (!A.ctx) await A.init();
  await A.ctx.resume?.();
  await vo.load();
  // what played, on which bus; misses the way a dev build logs them
  const played = [], play = vo.play.bind(vo);
  vo.play = (role, text, o = {}) => { const hd = play(role, text, o); played.push({ role, text, bus: o.bus || 'dialogue', ok: !!hd }); return hd; };
  window.__voMissing = [];
  V.noteMissing = (role, text) => { if (text && !vo.has(role, text)) window.__voMissing.push({ role, text }); };
  const subs = [], sub = g.ui.subtitle.bind(g.ui);
  g.ui.subtitle = (text, o) => { subs.push(text); return sub(text, o); };
  const idle = async (ms = 20000) => { const t0 = performance.now(); await sleep(200); while ((V.radioActive || V.dialogue > 0 || vo.handles.size || g.ui._sub) && performance.now() - t0 < ms) await sleep(100); };
  const out = { vo: vo.count, talk: [], chatter: [], street: [] };

  // ---- City Talk: in a car, a music station on, one bulletin per memory kind (a district, figures that round)
  g.debugCar('sedan'); await sleep(800);
  const R = A.radio; R.setStation(1); await sleep(1500);
  const T = g.cityTalk, D = { fine: { amt: 300, what: 'speed camera' }, fines: { amt: 1240 }, erp: { n: 4 }, viral: { views: 734000 }, landmark: { place: 'the Esplanade' } };
  for (const kind of ['fine', 'fines', 'erp', 'viral', 'wonRace', 'lostRace', 'merlion', 'landmark', 'stunt', 'busted', 'getaway']) {
    await idle(); V.cancelRadio();
    const n0 = played.length, s0 = subs.length, rand = Math.random;
    Math.random = () => 0.1; // (the radio, not a text)
    T.say({ kind, d: 'Tiong Bahru', data: D[kind] || {} });
    Math.random = rand;
    let dip = 1; for (let k = 0; k < 20; k++) { await sleep(100); dip = Math.min(dip, A.radioIn.gain.value); }
    await idle();
    const p = played.slice(n0).filter(x => x.role === 'newsdesk'); // (not the station's own DJ, if he got a word in)
    out.talk.push({ kind, sub: subs[s0], clips: p.length, radio: p.every(x => x.bus === 'radio' && x.ok), joined: p.map(x => x.text).join(' ') === subs[s0], dip: +dip.toFixed(2) });
  }
  R.setStation(-1);

  // ---- SPF control: every chatter kind (road from the lane graph under the car, its heading, the car)
  const W = g.wanted;
  for (const kind of ['start', 'bikes', 'cars', 'heli', 'roadblock', 'pit', 'box', 'lost', 'spotted', 'clear', 'suspended']) {
    for (let i = 0; i < 2; i++) {
      await idle(); W.sayT = 0; W.said.clear();
      const n0 = played.length, s0 = subs.length;
      W.say(kind, true);
      await idle();
      const p = played.slice(n0).filter(x => x.role === 'spf');
      out.chatter.push({ kind, sub: subs[s0], clips: p.length, dialogue: p.every(x => x.bus === 'dialogue' && x.ok), joined: p.map(x => x.text).join(' ') === subs[s0] });
    }
  }
  {
    await idle(); W.said.clear();
    const n0 = played.length, s0 = subs.length;
    W.add(1, 'Test: one star');
    await idle();
    const p = played.slice(n0).filter(x => x.role === 'spf');
    out.chatter.push({ kind: 'chase', sub: subs[s0], clips: p.length, dialogue: p.every(x => x.bus === 'dialogue' && x.ok), joined: p.map(x => x.text).join(' ') === subs[s0] });
    W.clear?.();
  }

  // ---- street lines with their own text, a few metres away
  const P = g.player.position, at = P.clone().setX(P.x + 4);
  for (const [kind, text, voice] of [['admire', 'Chicken lah!', 'ahbeng'], ['admire', 'Wah, 200 days to ORD only.', 'nsboy'], ['admire', 'Karung guni! Got old clothes or not?', 'uncle'],
    ['admire', 'Walao, so close! Posting now!', 'female'], ['hit', 'Oi! Thief! Catch him!', undefined], ['nearmiss', 'Walao, almost langgar me!', undefined], ['admire', 'Aiyoh, my office pants!', undefined]]) {
    await idle(); A._barkAt = 0; A._barkKindAt = {}; g._barkT = 0;
    const n0 = played.length;
    g.bark(kind, at, 0, { text, voice });
    await idle();
    const p = played.slice(n0).filter(x => x.text === text);
    out.street.push({ text, role: p[0]?.role, ok: p.length === 1 && p[0].text === text && p[0].bus === 'bark' && p[0].ok });
  }
  out.missing = window.__voMissing;
  return out;
});
await h.browser.close();

console.log(`manifest ${r.vo} lines`);
for (const t of r.talk) console.log(`talk ${t.kind.padEnd(9)} clips ${t.clips} radio ${t.radio} joined ${t.joined} music ${t.dip}  "${t.sub}"`);
for (const c of r.chatter) console.log(`spf  ${c.kind.padEnd(9)} clips ${c.clips} dialogue ${c.dialogue} joined ${c.joined}  "${c.sub}"`);
for (const s of r.street) console.log(`street ${String(s.role).padEnd(7)} ${s.ok}  "${s.text}"`);
console.log('missing', JSON.stringify(r.missing), 'errors', JSON.stringify(errs));
const bad = r.missing.length + errs.length + r.talk.filter(t => !t.clips || !t.radio || !t.joined || t.dip > 0.6).length
  + r.chatter.filter(c => !c.clips || !c.dialogue || !c.joined).length + r.street.filter(s => !s.ok).length;
console.log(bad ? `FAIL (${bad})` : 'PASS');
process.exitCode = bad ? 1 : 0;
