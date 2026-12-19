// How lived-in the gallery's views are: per view (staged as tests/mobile/gallery.mjs stages it) the people in sight
// (< 80 m and 80-260 m, not hidden behind the city), the diners and stallholders the seating has placed against its
// budget, the boats in the picture (under way and moored), the street furniture instanced and the frame's draw calls
// and triangles.
//   node tests/scratch/livedin.mjs [--url http://127.0.0.1:4173/] [--q low|high] [--only playground,merlion-wide]
//                                  [--out dir (screenshots)]
import { launch } from '../mobile/lib.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), Q = arg('q', 'low'), ONLY = arg('only', ''), OUT = arg('out', '');
if (OUT) fs.mkdirSync(OUT, { recursive: true });
// [name, time, camera, look-at] as in tests/mobile/gallery.mjs
const VIEWS = [
  ['merlion-wide', 17.2, [720, 22, 120], [600, 6, 10]],
  ['marina-bay-golden', 18.9, [640, 14, 70], [1290, 70, 380]],
  ['esplanade-bay', 17.5, [860, 22, -150], [700, 15, -310]],
  ['raffles-skyline-day', 9.5, [1010, 24, 250], [300, 95, 360]],
  ['clarke-quay-river', 20.5, [-520, 8, -300], [-460, 4, -380]],
  ['supertrees-day', 10.5, [1760, 24, 668], [1600, 30, 500]],
  ['supertrees-grove', 21.3, [1745, 6, 650], [1600, 38, 500]],
  ['flyer', 9.5, [1400, 28, -70], [1572, 75, -266]],
  ['hdb-voiddeck', 11, [-1866, 1.7, -74], [-1882, 1.4, -94]],
  ['playground', 11, [-1866.7, 4.2, 83.2], [-1849.5, 0.8, 61.7]],
  ['hawker-centre', 11, [-2580, 3, 814], [-2559, 2.5, 790]],
  ['hawker-maxwell', 11, [-434, 3, 731], [-470, 2.5, 748]],
  ['sidewalk-crowd', 12, [-375, 1.7, 406], [-350, 1.5, 385]],
  ['bridge-ayer-rajah', 12, [-490, 70, 1670], [-559, 7, 1593]],
  ['cbd-street', 13, [272, 3, 488], [310, 8, 538]],
];
const h = await launch('chromium', { exclusive: false, device: Q === 'low' ? undefined : { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 } });
const errs = []; h.page.on('pageerror', e => errs.push(e.message));
let loadedT = null;
for (const [name, t, pos, look] of VIEWS.filter(v => !ONLY || ONLY.split(',').includes(v[0])).sort((a, b) => a[1] - b[1])) {
  if (loadedT !== t) {
    await h.page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=${t}&q=${Q}&fixedres`, { waitUntil: 'load' });
    await h.page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000 });
    await h.page.evaluate(() => { __game.timeScale = 0; });
    await h.page.waitForTimeout(3000); loadedT = t;
  }
  await h.page.evaluate(([pos, look]) => {
    const g = __game, V = g.camera.position.constructor;
    document.getElementById('ui').style.display = 'none';
    const at = new V(look[0] + (pos[0] - look[0]) * 0.25, 0, look[2] + (pos[2] - look[2]) * 0.25);
    g.player.teleport(g.safe.find(at) || at, 0);
    g.cameraRig.override = { position: new V(...pos), lookAt: new V(...look), snap: true, fov: 62 };
  }, [pos, look]);
  await h.page.waitForTimeout(3500);
  const r = await h.page.evaluate(() => {
    const g = __game, cam = g.camera, T = cam.position.constructor, info = g.R.renderer.info.render;
    const inFrame = (x, y, z) => { const v = new T(x, y, z).project(cam); return v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1; };
    const sight = (x, y, z, d) => { const dir = new T(x - cam.position.x, y - cam.position.y, z - cam.position.z), L = dir.length(); return !g.physics.raycast(cam.position, dir.multiplyScalar(1 / L), L - d); };
    let near = 0, far = 0;
    const person = (x, y, z) => { const d = cam.position.distanceTo(new T(x, y, z)); if (d > 260 || !inFrame(x, y + 1, z) || !sight(x, y + 1.2, z, 0.8)) return; if (d > 80) far++; else near++; };
    for (const p of g.peds.peds) person(p.pos.x, p.pos.y, p.pos.z);
    g.peds.far.each((x, y, z) => person(x, y, z));
    const S = g.scenes.seating, B = g.boats;
    let moving = 0, moored = 0;
    const boat = (x, z) => { const d = Math.hypot(x - cam.position.x, z - cam.position.z); return d < 900 && inFrame(x, 1.5, z) && sight(x, 1.5, z, 6); };
    if (B) { for (const b of B.list) if ((b.kind !== 'dragon' || B.dragonMesh.visible) && boat(b.pos.x, b.pos.z)) moving++; for (const m of B.moored) if (boat(m.x, m.z)) moored++; }
    const sf = g.streetFurniture || g.furniture || null;
    return { near, far, seated: S.placed, budget: S.budget, tables: S.active.size, moving, moored, furniture: sf?.live ?? '-', calls: info.calls, tris: info.triangles };
  });
  const pad = (v, n) => String(v).padStart(n);
  console.log(`${name.padEnd(20)} people <80 m ${pad(r.near, 3)}  80-260 m ${pad(r.far, 3)} · seated ${pad(r.seated, 3)}/${r.budget} at ${pad(r.tables, 3)} · boats ${r.moving} + ${r.moored} moored · furniture ${pad(r.furniture, 4)} · ${r.calls} calls ${Math.round(r.tris / 1000)}k tris`);
  if (OUT) await h.page.screenshot({ path: `${OUT}/${Q}-${name}.png` });
}
if (errs.length) console.log('page errors:', errs.slice(0, 5));
await h.browser.close();
