// City geometry bytes on the GPU by category (vertex + index buffers: walls, roofs, the near-detail meshes) and the
// city builder's triangle counts by tag, for A/B of facade geometry against another build.
//   node tests/scratch/facbudget.mjs http://127.0.0.1:5201/ [more urls]
import { launch } from '../mobile/lib.mjs';
for (const url of process.argv.slice(2).filter(a => a.startsWith('http'))) {
  const h = await launch('chromium', { exclusive: false });
  await h.page.goto(url + '?skipTitle&newgame&freeroam=8&q=low', { waitUntil: 'load' });
  await h.page.waitForFunction(() => window.__game?.worldReady, null, { timeout: 300000 });
  const r = await h.page.evaluate(() => {
    const g = __game, bytes = {}, seen = new Set();
    const add = (k, geo) => {
      for (const a of [...Object.values(geo.attributes), geo.index].filter(Boolean)) {
        if (seen.has(a)) continue; seen.add(a);
        const bpe = a.array?.BYTES_PER_ELEMENT || a.bytesPerElement || 4;
        bytes[k] = (bytes[k] || 0) + a.count * a.itemSize * bpe;
      }
    };
    for (const [k, bm] of Object.entries(g.city.batches || {})) add(k, bm.geometry);
    for (const c of g.city.chunks) for (const k of ['wallsNear', 'structNear']) if (c.meshes[k]) add(k, c.meshes[k].geometry);
    return { bytes, tc: g.city.stats.tc, mem: g.city.stats.mem };
  });
  console.log('==', url);
  console.log('GPU MB:', Object.entries(r.bytes).map(([k, b]) => `${k} ${(b / 1048576).toFixed(2)}`).join(' | '), '| total', (Object.values(r.bytes).reduce((a, b) => a + b, 0) / 1048576).toFixed(2));
  console.log('build mem (MB):', JSON.stringify(r.mem));
  const pick = Object.entries(r.tc).filter(([k]) => /terrace|cornice|r\.main|w\.main|gable|pillar|ffw|recess|w\.parapet/.test(k));
  console.log('tris (k):', pick.map(([k, v]) => `${k} ${(v / 1000).toFixed(1)}`).join(' | '));
  await h.browser.close();
}
