// What the TAA pass costs at the iPhone 12's settings with the view still and moving (every pixel through the motion
// path), for variants of its shaders (in-page patches, as taascore.mjs's --variants) interleaved. As passcost.mjs:
// after real frames the pass alone is rendered many times over (synced with a 1-pixel readPixels, each repeat ending
// its render pass, the canvas draw going to an offscreen target of the canvas size), timed by the fastest batch. The
// view "moves" by last frame's pose standing a degree of yaw away (the static world ~6 rendered px a frame: a fast
// pan). A14 estimate: x4.5.
//   node tests/scratch/taacost.mjs [--url http://127.0.0.1:5205/] [--variants "name:a.js+b.js;name2:c.js"] [--rounds 6]
import { launch } from '../mobile/lib.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:5205/'), ROUNDS = +arg('rounds', 6);
const VARIANTS = [['base', []], ...arg('variants', '').split(';').filter(Boolean).map(v => { const [n, ps] = v.split(':'); return [n, ps.split('+')]; })];
const VIEWS = [['spawn street', null], ['CBD street', [[80, 2.2, -30], [200, 20, -60]]]];

const h = await launch('chromium', { exclusive: true });
await h.page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=11&fixedres&q=low`, { waitUntil: 'load' });
await h.page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 240000 });
await h.page.waitForTimeout(3000);
const variants = VARIANTS.map(([name, files]) => [name, files.map(f => fs.readFileSync(f, 'utf8'))]);
for (const [view, cam] of VIEWS) {
  await h.page.evaluate(cam => { const g = __game, V = g.camera.position.constructor; g.cameraRig.override = cam ? { position: new V(...cam[0]), lookAt: new V(...cam[1]), snap: true } : null; }, cam);
  await h.page.waitForTimeout(1500);
  const r = await h.page.evaluate(([variants, ROUNDS]) => {
    const g = __game, R = g.R, T = R.taa, c = R.composer, rr = R.renderer, gl = rr.getContext(), px = new Uint8Array(4);
    g.paused = true;
    for (let i = 0; i < 4; i++) R.render(1 / 60);
    const RT = T.histories[0].constructor, tiny = new RT(4, 4, { depthBuffer: false });
    const canvas = new RT(R.canvas.width, R.canvas.height, { depthBuffer: false });
    const set0 = rr.setRenderTarget.bind(rr); rr.setRenderTarget = (t, ...a) => set0(t ?? canvas, ...a);
    const sync = () => { set0(tiny); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
    const breakPass = () => { rr.setRenderTarget(tiny); rr.clear(true, false, false); };
    const batch = (fn, n = 40) => { sync(); const t0 = performance.now(); for (let i = 0; i < n; i++) { fn(); breakPass(); } sync(); return (performance.now() - t0) / n; };
    // last frame's view a degree of yaw away
    const cam = g.camera, q = cam.quaternion.clone();
    cam.rotateY(0.0175); cam.updateMatrixWorld();
    const away = T.viewProj.clone().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    cam.quaternion.copy(q); cam.updateMatrixWorld();
    const pass = moving => { T.prevViewProj.copy(moving ? away : T.viewProj); T.render(rr, c.inputBuffer); };
    const shaders = ['resolve', 'present'].map(k => [k, T[k].fragmentShader]);
    const use = patches => { for (const [k, src] of shaders) { T[k].fragmentShader = src; T[k].needsUpdate = true; } for (const p of patches) (0, eval)(p); for (let i = 0; i < 3; i++) pass(true); };
    const best = variants.map(() => [Infinity, Infinity]);
    for (let round = 0; round < ROUNDS; round++) variants.forEach(([, patches], i) => { use(patches); for (const m of [0, 1]) best[i][m] = Math.min(best[i][m], batch(() => pass(m === 1))); });
    use([]); rr.setRenderTarget = set0; tiny.dispose(); canvas.dispose(); g.paused = false;
    return variants.map(([name], i) => [name, ...best[i]]);
  }, [variants, ROUNDS]);
  console.log(`${view}:`);
  for (const [k, still, moving] of r) console.log(`  ${k.padEnd(16)} still ${still.toFixed(3)} ms   moving ${moving.toFixed(3)} ms   (A14 est. ${(still * 4.5).toFixed(2)} / ${(moving * 4.5).toFixed(2)} ms)`);
}
await h.browser.close();
