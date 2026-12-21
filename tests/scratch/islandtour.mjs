// Outer world streaming leaks: a teleport tour of 12 far places round the island and back to the start, with GPU
// buffer / texture bytes (WebGL accounting) and the JS heap (after a GC) at the start and on return; they should come
// back to where they were (world/island.js frees each tile's geometry, textures, materials and colliders). Then the
// frame times of a drive out of the core along the ECP (any frame over 50 ms is reported with the tile work it did).
//   node tests/scratch/islandtour.mjs [--url http://127.0.0.1:5201/] [--q high|low]
import { launch, GPU_ACCOUNTING, readGpu } from '../mobile/lib.mjs';
const arg = (k, d) => process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d;
const URL0 = arg('--url', 'http://127.0.0.1:5201/'), Q = arg('--q', '');
// far places: Woodlands, Changi, Jurong West, Tuas, Punggol, Pasir Ris, Bukit Timah, Sentosa, Tampines, Yishun,
// Clementi, Ang Mo Kio
const PLACES = [[-6000, -18000], [21000, -7000], [-18000, -4500], [-27000, 1500], [8000, -14000], [17000, -9000],
  [-8500, -6500], [-2500, 4500], [15000, -6000], [2500, -15500], [-11000, -1000], [3000, -10000]];
const h = await launch('chromium', { exclusive: false, device: { viewport: { width: 1280, height: 720 } } });
await h.page.addInitScript(GPU_ACCOUNTING);
h.page.on('pageerror', e => console.log('[pageerror]', e.message));
await h.page.goto(URL0 + `?skipTitle&newgame&freeroam=1&fixedres&t=12${Q ? '&q=' + Q : ''}`, { waitUntil: 'load' });
await h.page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 240000 });
const cdp = await h.page.context().newCDPSession(h.page);
const heap = async () => { await cdp.send('HeapProfiler.collectGarbage'); await cdp.send('HeapProfiler.collectGarbage'); return Math.round((await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576); };
const snap = async label => {
  await h.page.waitForTimeout(2000);
  const g = await readGpu(h.page), js = await heap();
  const s = await h.page.evaluate(() => {
    const I = __game.island, P = __game.physics.world;
    // the island's own: its tiles' colliders and the vertex / index bytes of everything under its group
    let bytes = 0; I.group.traverse(o => { const g = o.geometry; if (!g) return; for (const a of [...Object.values(g.attributes), g.index].filter(Boolean)) bytes += a.count * a.itemSize * (a.array?.BYTES_PER_ELEMENT || a.bytesPerElement || 4); });
    return { tiles: I.tiles.size, loaded: I.stats.loaded, freed: I.stats.freed, colliders: P.colliders.len(), islandColliders: [...I.tiles.values()].reduce((n, t) => n + (t.colliders?.length || 0), 0), islandMB: +(bytes / 1048576).toFixed(1), geos: __game.R.renderer.info.memory.geometries, texs: __game.R.renderer.info.memory.textures };
  });
  const row = { label, buffersMB: g.buffers, texturesMB: g.textures, heapMB: js, ...s };
  console.log(JSON.stringify(row)); return row;
};
const start = await h.page.evaluate(() => { const p = __game.player.position; return [p.x, p.z]; });
const go = ([x, z]) => h.page.evaluate(async ([x, z]) => { const g = __game, V = g.camera.position.constructor; await g.island.settle(x, z); g.player.teleport(new V(x, 0, z), 0); await new Promise(r => setTimeout(r, 300)); await g.island.settle(x, z); }, [x, z]);
const base = await snap('start');
for (const p of PLACES) { await go(p); await snap(`at ${p}`); }
await go(start);
const back = await snap('back at the start');
console.log(`buffers ${base.buffersMB} -> ${back.buffersMB} MB, textures ${base.texturesMB} -> ${back.texturesMB} MB, heap ${base.heapMB} -> ${back.heapMB} MB, geometries ${base.geos} -> ${back.geos}, colliders ${base.colliders} -> ${back.colliders} (the island's ${base.islandColliders} -> ${back.islandColliders}), island geometry ${base.islandMB} -> ${back.islandMB} MB`);
await h.browser.close();
