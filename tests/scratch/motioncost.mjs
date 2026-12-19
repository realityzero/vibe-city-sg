// What temporal AA's motion vectors cost at the iPhone 12's settings (gfx/taa.js), at views with traffic and people,
// the game stepped to a frame where things move:
//  - the motion pass alone, all of it and per kind of mover: this frame's movers drawn into the motion target many
//    times over, each repeat ending its render pass (a tile GPU would otherwise skip the overwritten work), timed by
//    the fastest batch (as passcost.mjs does), less the bare pass break;
//  - whole frames back to back (as phoneimgab.mjs does), each drawing this frame's movers again (rendering alone moves
//    nothing, and what stands still draws no motion vectors), against the same frames with nothing collected.
// On a build without motion vectors only the whole frames are timed: run it on both builds, alternately, to compare.
// Prints ms and the A14 estimate (x4.5).
//   node tests/scratch/motioncost.mjs [--url http://127.0.0.1:4337/] [--rounds 6]
import { launch } from '../mobile/lib.mjs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4337/'), ROUNDS = +arg('rounds', 6);
const VIEWS = [
  ['drive', g => { void g.debugTp(-60, 1000, 0); void g.debugCar('infernus'); g.autopilot.engage({ x: 900, z: 250 }); }, null, 420],
  ['junction', g => { const V = g.camera.position.constructor; g.player.teleport(new V(-124, 0, 64), 0); }, [[-95, 42, 92], [-133, 0, 54]], 120],
  ['pavement', g => { const V = g.camera.position.constructor; g.player.teleport(new V(-380, 0, 410), 0); }, [[-375, 1.7, 406], [-350, 1.5, 385]], 120],
];

const h = await launch('chromium', { exclusive: true });
const errs = []; h.page.on('pageerror', e => errs.push(e.message));
await h.page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=12&fixedres&q=low`, { waitUntil: 'load' });
await h.page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000 });
await h.page.evaluate(() => { __game.timeScale = 0; });
await h.page.waitForTimeout(3000);
for (const [view, setup, cam, warm] of VIEWS) {
  await h.page.evaluate(([setup, cam]) => {
    const g = __game, V = g.camera.position.constructor; if (!g.__tick) { g.__tick = g.tick; g.tick = () => { }; }
    g.cameraRig.override = cam ? { position: new V(...cam[0]), lookAt: new V(...cam[1]), snap: true, fov: 62 } : null;
    (0, eval)(`(${setup})`)(g);
  }, [setup.toString(), cam]);
  for (let k = 0; k < warm; k += 30) { await h.page.evaluate(n => { for (let i = 0; i < n; i++) __game.__tick(1 / 60); }, Math.min(30, warm - k)); await h.page.waitForTimeout(50); }
  const r = await h.page.evaluate(rounds => {
    const g = __game, R = g.R, taa = R.taa, rr = R.renderer, gl = rr.getContext(), px = new Uint8Array(4);
    const RT = taa.histories[0].constructor, tiny = new RT(4, 4, { depthBuffer: false });
    const sync = () => { rr.setRenderTarget(tiny); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
    const batch = (fn, n = 40) => { sync(); const t0 = performance.now(); for (let i = 0; i < n; i++) fn(); sync(); return (performance.now() - t0) / n; };
    const frame = () => { for (let i = 0; i < 8; i++) R.render(1 / 60); sync(); const t = []; for (let k = 0; k < 3; k++) t.push(batch(() => R.render(1 / 60))); return t.sort((a, b) => a - b)[1]; };
    const out = { frames: [] };
    if (!taa.drawMotion) { g.__tick(1 / 60); for (let k = 0; k < rounds; k++) out.frames.push(frame()); tiny.dispose(); return out; }
    // this frame's movers, kept to draw again
    let kept = []; const draw = taa.drawMotion.bind(taa);
    taa.drawMotion = r => { kept = taa.movers.slice(); draw(r); };
    g.__tick(1 / 60); taa.drawMotion = draw;
    const motionOnce = proxies => () => {
      rr.setRenderTarget(taa.motion); rr.clear(true, false, false);
      const ch = taa.motionScene.children; ch.push(...proxies);
      taa.shift(); rr.render(taa.motionScene, taa.view); taa.unjitter(); ch.length = 0;
      rr.setRenderTarget(tiny); rr.clear(true, false, false); // (ends the render pass)
    };
    const fastest = fn => Math.min(...[0, 1, 2, 3, 4, 5].map(() => batch(fn)));
    const brk = fastest(() => { rr.setRenderTarget(tiny); rr.clear(true, false, false); });
    const kind = m => { const o = m.object; return o.isSkinnedMesh ? 'people' : /crowd/i.test(o.name) ? 'crowd' : o.isInstancedMesh ? (o.name || 'traffic') : 'hero vehicles'; };
    const groups = { all: kept }; for (const m of kept) (groups[kind(m)] ??= []).push(m);
    const before = rr.info.render.calls; motionOnce(kept.map(m => m.proxy))(); out.draws = rr.info.render.calls - before;
    out.pass = Object.fromEntries(Object.entries(groups).map(([k, ms]) => [k, [ms.length, fastest(motionOnce(ms.map(m => m.proxy))) - brk]]));
    // whole frames, each drawing this frame's movers again, and with nothing collected
    const on = [], off = [];
    for (let k = 0; k < rounds; k++) {
      taa.drawMotion = r => { taa.movers.push(...kept); draw(r); }; on.push(frame()); taa.drawMotion = draw;
      Object.defineProperty(taa, 'collecting', { get: () => false, configurable: true }); off.push(frame()); delete taa.collecting;
    }
    Object.assign(out, { frames: on, off });
    tiny.dispose();
    return out;
  }, ROUNDS);
  await h.page.evaluate(() => { const g = __game; g.tick = g.__tick; delete g.__tick; g.cameraRig.override = null; g.autopilot?.disengage?.(); });
  const med = a => a.slice().sort((x, y) => x - y)[a.length >> 1], f = x => x.toFixed(3);
  console.log(`${view}: whole frame ${f(med(r.frames))} ms (A14 est. ${(med(r.frames) * 4.5).toFixed(1)})  [${r.frames.map(f).join(' ')}]`);
  if (!r.off) continue;
  const d = med(r.frames.map((x, i) => x - r.off[i]));
  console.log(`  without motion vectors ${f(med(r.off))} ms: paired ${d >= 0 ? '+' : ''}${f(d)} ms (A14 est. ${(d * 4.5).toFixed(2)})`);
  console.log(`  motion pass alone (${r.draws} draws): ${Object.entries(r.pass).map(([k, [n, ms]]) => `${k} (${n}) ${f(ms)} ms`).join(', ')}`);
}
if (errs.length) console.log('page errors:', errs.slice(0, 5));
await h.browser.close();
