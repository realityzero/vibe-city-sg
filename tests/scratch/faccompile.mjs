// Time to compile, link and first draw the city's facade programs (walls: the batched facades; wallsPlain: their near
// detail twin), each forced fresh N times with a throwaway define, one object at a time on its own layer into a 4x4
// target, finished with a 1-pixel read. What a bigger facade shader costs the load's long tasks.
//   node tests/scratch/faccompile.mjs http://127.0.0.1:5201/ [N=5]
import { launch } from '../mobile/lib.mjs';
const url = process.argv[2] || 'http://127.0.0.1:4173/', N = +(process.argv[3] || 5);
const h = await launch('chromium', { exclusive: false });
await h.page.goto(url + '?skipTitle&newgame&freeroam=8&q=low', { waitUntil: 'load' });
await h.page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000 });
await h.page.waitForTimeout(2000);
const r = await h.page.evaluate(async N => {
  const g = __game, R = g.R.renderer, gl = R.getContext(), mats = g.city.mats, out = {};
  const lights = []; g.scene.traverse(o => { if (o.isLight) lights.push(o); });
  const RT = lights.find(l => l.shadow?.map).shadow.map.constructor, rt = new RT(4, 4), px = new Uint8Array(4);
  for (const name of ['walls', 'wallsPlain']) {
    const shown = o => { for (let a = o; a; a = a.parent) if (!a.visible) return false; return true; };
    let obj = null; g.scene.traverse(o => { if (!obj && o.material === mats[name] && shown(o)) obj = o; });
    if (!obj) { out[name] = 'no object'; continue; }
    const m = mats[name], defs = m.defines, cam = g.camera.clone(), t = [], newProgs = [];
    cam.layers.set(30); obj.layers.enable(30); for (const l of lights) l.layers.enable(30);
    const fc = obj.frustumCulled; obj.frustumCulled = false;
    for (let i = 0; i < N; i++) {
      // (the define set right before the timed render: a game frame in between would compile it first)
      await new Promise(res => setTimeout(res, 50));
      m.defines = Object.assign({}, defs, { FAC_BENCH: 1 + i + Math.floor(Math.random() * 1e6) * 8 }); m.needsUpdate = true;
      const n0 = R.info.programs.length, t0 = performance.now();
      R.setRenderTarget(rt); R.render(g.scene, cam); R.readRenderTargetPixels(rt, 0, 0, 1, 1, px); R.setRenderTarget(null);
      t.push(Math.round(performance.now() - t0)); newProgs.push(R.info.programs.length - n0);
    }
    m.defines = defs; m.needsUpdate = true;
    obj.layers.disable(30); for (const l of lights) l.layers.disable(30); obj.frustumCulled = fc;
    const s = [...t].sort((a, b) => a - b);
    out[name] = { ms: t, median: s[s.length >> 1], newProgs };
  }
  rt.dispose();
  return out;
}, N);
console.log(JSON.stringify(r));
await h.browser.close();
