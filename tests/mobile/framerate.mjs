// End-to-end frame rate at the iPhone 12's settings: Safari's engine (default) with the iPhone 12 profile, so the game
// picks Low on its own; a fresh browser per run, on foot at the free-roam spawn while the camera turns slowly. Per run:
// game ticks per second, frame interval p50/p95, main-thread ms per frame (all rAF callbacks), the game's own pacing
// state (60 Hz slots missed, rAF cadence, 30 Hz pacing) and where dynamic resolution ended; then the median and range.
//   node tests/mobile/framerate.mjs [--url http://127.0.0.1:4173/] [--engine webkit|chromium] [--runs 3] [--secs 20]
//     [--q '&fixedres'] [--scene foot|drive]
import { launch } from './lib.mjs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), engine = arg('engine', 'webkit'), RUNS = +arg('runs', 3), SECS = +arg('secs', 20);
const Q = arg('q', ''), SCENE = arg('scene', 'foot');

async function run() {
  const h = await launch(engine, { exclusive: true });
  const { page } = h;
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    const F = window.__frames = { busy: [], gap: [], on: false };
    const raf = window.requestAnimationFrame.bind(window);
    let frameStart = 0, frameBusy = 0;
    window.requestAnimationFrame = cb => raf(ts => {
      if (ts !== frameStart) { if (F.on && frameStart) { F.busy.push(frameBusy); F.gap.push(ts - frameStart); } frameStart = ts; frameBusy = 0; }
      const t = performance.now(); try { cb(ts); } finally { frameBusy += performance.now() - t; }
    });
  });
  await page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=11${Q}`, { waitUntil: 'commit' });
  await page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000, polling: 500 });
  await page.waitForFunction(() => { const g = __game; return g.player.controlsEnabled && !g.cameraRig.override && !g.ui._sub; }, null, { timeout: 60000, polling: 500 });
  await page.evaluate(scene => {
    const g = __game;
    if (scene === 'drive') { g.debugTp(-60, 1000, 0); g.debugCar('infernus'); g.autopilot.engage({ x: 900, z: 250 }); }
    // the view turns a full circle every ~25 s (what a player looking around streams through), ticks counted
    const R = g.R, track = R.trackFrame.bind(R), T = window.__ticks = { n: 0, missed: 0, cpu: [] };
    R.trackFrame = o => { if (window.__frames.on) { T.n++; T.missed += o.missed; T.cpu.push(o.cpuMs); } return track(o); };
    let last = performance.now();
    const turn = () => { const now = performance.now(); if (scene === 'foot') g.cameraRig.yaw += (now - last) / 1000 * 0.25; last = now; requestAnimationFrame(turn); };
    requestAnimationFrame(turn);
  }, SCENE);
  await page.waitForTimeout(5000);
  await page.evaluate(() => { const F = window.__frames; F.busy.length = F.gap.length = 0; F.on = true; window.__t0 = performance.now(); window.__res = []; const R = __game.R; window.__resT = setInterval(() => __res.push(`${R.width}x${R.height}${R.shed ? ' shed' : ''}${R.slotMs ? ' 30Hz' : ''}`), 1000); });
  await page.waitForTimeout(SECS * 1000);
  const r = await page.evaluate(() => {
    const F = window.__frames, T = window.__ticks, R = __game.R; F.on = false; clearInterval(__resT);
    const secs = (performance.now() - __t0) / 1000;
    const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))] || 0; };
    const res = []; for (const x of __res) if (res[res.length - 1]?.[0] !== x) res.push([x, 1]); else res[res.length - 1][1]++;
    return { fps: T.n / secs, rafHz: F.gap.length / secs, gapP50: q(F.gap, 0.5), gapP95: q(F.gap, 0.95), busyP50: q(F.busy, 0.5), busyP95: q(F.busy, 0.95), tickP50: q(T.cpu, 0.5), tickP95: q(T.cpu, 0.95), missedPerTick: T.missed / Math.max(1, T.n), rafMs: R.rafMs, slotMs: R.slotMs || null, dyn: +R.dynScale.toFixed(2), px: `${R.width}x${R.height}`, shed: !!R.shed, quality: R.qualityName, calls: R.renderer.info.render.calls, res: res.map(([x, n]) => `${x} ${n}s`).join(' > ') };
  });
  await h.browser.close();
  r.errors = errors.length;
  return r;
}

const runs = [];
for (let i = 0; i < RUNS; i++) {
  const r = await run(); runs.push(r);
  console.log(`run ${i + 1}: ${r.fps.toFixed(1)} fps (rAF ${r.rafHz.toFixed(1)} Hz) · interval p50 ${r.gapP50.toFixed(1)} / p95 ${r.gapP95.toFixed(1)} ms · main thread p50 ${r.busyP50.toFixed(1)} / p95 ${r.busyP95.toFixed(1)} ms (tick ${r.tickP50.toFixed(1)} / ${r.tickP95.toFixed(1)}) · missed ${r.missedPerTick.toFixed(2)}/tick · raf ${r.rafMs?.toFixed(1)} ms${r.slotMs ? ' · PACED 30 Hz' : ''} · ${r.quality} ${r.px} (dyn ${r.dyn}${r.shed ? ', shed' : ''}) · ${r.calls} calls · errors ${r.errors}`);
  console.log(`        resolution: ${r.res}`);
}
const stat = k => { const v = runs.map(r => r[k]).sort((a, b) => a - b); return `${v[v.length >> 1].toFixed(1)} [${v[0].toFixed(1)}..${v[v.length - 1].toFixed(1)}]`; };
console.log(`median [range] of ${RUNS}: fps ${stat('fps')} · interval p50 ${stat('gapP50')} · p95 ${stat('gapP95')} · main thread p50 ${stat('busyP50')} · p95 ${stat('busyP95')} · dyn ${stat('dyn')}`);
