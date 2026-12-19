// Do walkers keep out of each other? On a busy pavement (Chinatown at noon, the gallery's sidewalk-crowd) and an estate
// footpath, samples every frame for a while: pairs of street walkers whose bodies overlap (closer than 0.45 m), walkers
// on each side of their walk (keep left), and how many are held up behind someone; the overlaps by kind (same walkway
// and direction, same walkway head on, on different walkways).
//   node tests/scratch/crowdgap.mjs [--url http://127.0.0.1:4173/] [--q low|high] [--secs 20]
import { launch } from '../mobile/lib.mjs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), Q = arg('q', 'low'), SECS = +arg('secs', '20');
const SPOTS = [
  ['sidewalk-crowd', 12, [-375, 1.7, 406], [-350, 1.5, 385]],
  ['chinatown-street', 18.5, [-392, 3, 420], [-330, 2, 380]],
  ['hdb-voiddeck', 18, [-1866, 1.7, -74], [-1882, 1.4, -94]],
];
const h = await launch('chromium', { exclusive: false, device: Q === 'low' ? undefined : { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 } });
const errs = []; h.page.on('pageerror', e => errs.push(e.message));
for (const [name, t, pos, look] of SPOTS) {
  await h.page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=${t}&q=${Q}&fixedres`, { waitUntil: 'load' });
  await h.page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000 });
  const r = await h.page.evaluate(async ([pos, look, secs]) => {
    const g = __game, V = g.camera.position.constructor;
    g.timeScale = 0;
    document.getElementById('ui').style.display = 'none';
    g.cameraRig.override = { position: new V(...pos), lookAt: new V(...look), snap: true, fov: 62 };
    await new Promise(r => setTimeout(r, 4000));
    let frames = 0, pairs = 0, walkers = 0, left = 0, held = 0;
    const kinds = { same: 0, headon: 0, other: 0 };
    await new Promise(res => {
      const end = performance.now() + secs * 1000;
      const tick = () => {
        const W = g.peds.peds.filter(p => p.state === 'walk' && p.sw && !p.target);
        frames++; walkers += W.length;
        for (const p of W) { if (p.lat < 0) left++; if (p.v !== undefined && p.v < p.speed - 0.05) held++; }
        for (let i = 0; i < W.length; i++) for (let j = i + 1; j < W.length; j++) {
          const a = W[i].pos, b = W[j].pos;
          if (Math.abs(a.x - b.x) < 0.45 && Math.abs(a.z - b.z) < 0.45 && Math.hypot(a.x - b.x, a.z - b.z) < 0.45) {
            pairs++; kinds[W[i].sw !== W[j].sw ? 'other' : W[i].dir === W[j].dir ? 'same' : 'headon']++;
          }
        }
        if (performance.now() < end) requestAnimationFrame(tick); else res();
      };
      requestAnimationFrame(tick);
    });
    return { frames, pairs: pairs / frames, walkers: walkers / frames, left: left / Math.max(1, walkers), held: held / Math.max(1, walkers), kinds };
  }, [pos, look, SECS]);
  console.log(`${name.padEnd(18)} walkers ${r.walkers.toFixed(1).padStart(5)}  overlapping pairs/frame ${r.pairs.toFixed(3)} (same way ${r.kinds.same}, head on ${r.kinds.headon}, across walkways ${r.kinds.other} pair-frames)  keeping left ${(r.left * 100).toFixed(0)}%  held up ${(r.held * 100).toFixed(1)}%  (${r.frames} frames)`);
}
if (errs.length) console.log('page errors:', errs.slice(0, 5));
await h.browser.close();
