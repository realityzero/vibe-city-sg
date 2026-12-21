// Shared map rendering for the radar and the full-screen map.
// - `base`: whole-city raster at 0.5 px/m (one pixel per ground.png texel), recoloured mask + buildings + roads.
// - hi-res tiles (TILE_M metres at TILE_PX px) rendered lazily from spatially bucketed vector features, LRU cached.
import { nextTask } from '../core/nextTask.js';
import { ISLAND_FORMAT, BLD } from '../world/islandFormat.js';
export const TILE_M = 256, TILE_PPM = 2, TILE_PX = TILE_M * TILE_PPM;
// hi-res tile cache (512 px canvases, ~1 MB each): fewer on phones, where canvases count against the tab's memory
// tile cache: 40 while the full-screen map is open, 12 otherwise — the radar shows a handful, and driving around used to
// fill all 40 (each a 512 px canvas: 1 MB of GPU-process memory on iOS)
export const MAX_TILES = 40, RADAR_TILES = 12;

export const COLORS = {
  water: [12, 66, 108], pond: [20, 84, 128], land: [27, 22, 50], park: [30, 74, 52], wood: [24, 62, 44], pitch: [40, 92, 58],
  plaza: [46, 39, 74], sidewalk: [41, 35, 66], parking: [38, 32, 62], apron: [34, 29, 58],
  building: '#3b3263', buildingEdge: '#52467f', buildingTall: '#463a78',
};
// road style per class: [fill, casing|null, minPx at base]
const ROAD = {
  0: ['#ffb347', '#6a3a12', 2.6], 1: ['#ffd27a', '#5e4416', 2.4], 2: ['#f6f2ff', '#4a4070', 2.0], 3: ['#e2dbf7', '#463d6a', 1.6],
  4: ['#cbc3e8', '#40375f', 1.3], 5: ['#9d95c0', null, 1.0], 6: ['#8d86b0', null, 0.9], 7: ['#6d6692', null, 0.7],
  8: ['#5a5282', null, 0.8], 9: ['#463f6a', null, 0.5],
};
const ORDER = [9, 8, 7, 6, 5, 4, 3, 2, 1, 0];
// ground class -> colour (classes from the mask in MapData._recolor)
const GROUND_PAL = [COLORS.water, COLORS.pond, COLORS.park, COLORS.wood, COLORS.pitch, COLORS.plaza, COLORS.sidewalk, COLORS.parking, COLORS.apron, COLORS.land];

export class MapData {
  /** @param {object} city parsed city.json  @param {HTMLImageElement|ImageBitmap} ground ground.png */
  /** @param mask optional { data: Uint8Array RGB planes, w, h } — the game's CPU copy of the ground mask, used instead
   * of drawing the image and reading it back when the sizes match */
  constructor(city, ground, mask) {
    this._meta(city);
    this._recolor(ground, mask);
    this._bucket(city);
    this._base();
    this._baseToGPU();
  }
  /** same as the constructor, in slices with the main thread handed back in between (load time on phones) */
  static async build(city, ground, mask) {
    const brk = nextTask, d = Object.create(MapData.prototype);
    d._meta(city); d._recolor(ground, mask); await brk();
    d._bucket(city); await brk();
    await d._base(brk);
    d._baseToGPU();
    return d;
  }
  _meta(city) {
    const m = city.meta;
    this.xmin = m.xmin; this.zmin = m.zmin; this.xmax = m.xmax; this.zmax = m.zmax;
    this.res = m.res || 2;
    this.ppm = 1 / this.res;                       // base canvas px per metre
    this.W = m.w || Math.ceil((m.xmax - m.xmin) * this.ppm);
    this.H = m.h || Math.ceil((m.zmax - m.zmin) * this.ppm);
    this.tilesX = Math.ceil((this.xmax - this.xmin) / TILE_M);
    this.tilesZ = Math.ceil((this.zmax - this.zmin) / TILE_M);
    this.tiles = new Map();                        // key -> canvas (insertion order = LRU)
    this.cap = RADAR_TILES;                        // MAX_TILES while the full map is open (MapView.show/hide)
    this.pending = new Set();
  }
  /** the whole-city raster; with brk (an awaitable yield) it is painted in slices — one go was a ~0.5 s task on a
   * phone during the load, with taps on the loading screen left waiting. It is painted in the page's memory
   * (willReadFrequently): painted on an IOSurface in Safari's GPU process, filling and stroking a canvas this size left
   * ~90 MB of drawing scratch there for good, besides the surface's own 24 MB. Once painted it is copied over whole
   * (_baseToGPU): the radar and the map draw from it every frame. */
  _base(brk) {
    this.base = document.createElement('canvas');
    this.base.width = this.W; this.base.height = this.H;
    const ctx = this.base.getContext('2d', { willReadFrequently: true });
    ctx.putImageData(this._groundPixels(ctx, 0, 0, this.W, this.H), 0, 0);
    ctx.setTransform(this.ppm, 0, 0, this.ppm, -this.xmin * this.ppm, -this.zmin * this.ppm);
    const steps = this._features(ctx, this.buildings, this.roads, this.ppm);
    if (!brk) { for (const _ of steps); return; }
    return (async () => { await brk(); for (const _ of steps) await brk(); })();
  }

  /** the finished raster moves, in one copy, to a canvas of Safari's GPU process (an IOSurface, 24 MB), and the page's
   * copy goes. Drawn every frame from the page's memory into the (GPU-process) radar, each frame's source rect left a
   * CoreGraphics raster copy of the whole map behind in the GPU process, ~50 MB of them alive at a time (up to 75);
   * from a GPU-process canvas there are none (radar pixels the same: 4 views bit-identical, 3 px off by 1/255 in a 5th,
   * at tile seams). ?pagebase keeps the old way for A/B runs. */
  _baseToGPU() {
    if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('pagebase')) return;
    const c = document.createElement('canvas'); c.width = this.W; c.height = this.H;
    const ctx = c.getContext('2d');
    if (!ctx) return; // (no room for it: keep drawing from the page's copy)
    ctx.drawImage(this.base, 0, 0);
    this.base.width = this.base.height = 0;
    this.base = c;
  }

  // Ground classes per base pixel (index into GROUND_PAL): 1 byte a pixel on the CPU instead of a second whole-city
  // canvas (~25 MB of GPU-process memory on iOS). The base map gets the colours once; tiles rebuild just their small
  // source region from the classes (see _renderTile).
  _recolor(img, mask) {
    const W = this.W, H = this.H, n = W * H, cls = new Uint8Array(n);
    let src, step = 3;
    if (mask && mask.w === W && mask.h === H) src = mask.data; // the game's CPU copy of ground.png: no draw + readback
    else {
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, W, H); src = ctx.getImageData(0, 0, W, H).data; step = 4;
      c.width = c.height = 0;
    }
    for (let i = 0, j = 0; i < n; i++, j += step) {
      const r = src[j], g = src[j + 1], b = src[j + 2];
      cls[i] = r < 64 ? 0 : r < 200 ? 1 : g >= 230 ? 2 : g >= 150 ? 3 : g >= 80 ? 4 : b >= 250 ? 5 : b >= 210 ? 6 : b >= 190 ? 7 : b >= 100 ? 8 : 9;
    }
    this.cls = cls;
    return null;
  }
  /** ImageData of ground colours for base pixels [x0, x0 + w) x [z0, z0 + h) */
  _groundPixels(ctx, x0, z0, w, h) {
    const id = ctx.createImageData(w, h), d = id.data, cls = this.cls, W = this.W;
    for (let y = 0; y < h; y++) for (let x = 0, o = y * w * 4, i = (z0 + y) * W + x0; x < w; x++, o += 4, i++) { const c = GROUND_PAL[cls[i]]; d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 255; }
    return id;
  }

  _bucket(city) {
    const nb = this.tilesX * this.tilesZ;
    this.bB = Array.from({ length: nb }, () => []);
    this.bR = Array.from({ length: nb }, () => []);
    this.buildings = [];
    this.roads = [];
    const add = (arr, buckets, item, p) => {
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (let i = 0; i < p.length; i += 2) { const x = p[i], z = p[i + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z; }
      const pad = item.w ? item.w : 0;
      const tx0 = Math.max(0, Math.floor((x0 - pad - this.xmin) / TILE_M)), tx1 = Math.min(this.tilesX - 1, Math.floor((x1 + pad - this.xmin) / TILE_M));
      const tz0 = Math.max(0, Math.floor((z0 - pad - this.zmin) / TILE_M)), tz1 = Math.min(this.tilesZ - 1, Math.floor((z1 + pad - this.zmin) / TILE_M));
      arr.push(item);
      for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) buckets[tz * this.tilesX + tx].push(item);
    };
    for (const b of city.buildings || []) {
      if (!b.p || b.p.length < 6) continue;
      add(this.buildings, this.bB, { p: b.p, h: b.h || 10, m: b.m || 0 }, b.p);
    }
    // parts and minHeight>0 (sky bridges) drawn after ground-level buildings
    this.buildings.sort((a, b) => (a.m > 0) - (b.m > 0) || a.h - b.h);
    for (const bucket of this.bB) bucket.sort((a, b) => (a.m > 0) - (b.m > 0) || a.h - b.h);
    for (const r of city.roads || []) {
      if (!r.p || r.p.length < 4) continue;
      add(this.roads, this.bR, { p: r.p, c: r.c ?? 5, w: r.w || 6, b: r.b ? 1 : 0, x: r.x ? 1 : 0 }, r.p);
    }
    const order = r => ORDER.indexOf(r.c) + r.b * 20;
    this.roads.sort((a, b) => order(a) - order(b));
    for (const bucket of this.bR) bucket.sort((a, b) => order(a) - order(b));
  }

  /** ctx must already carry a world->pixel transform with uniform scale `ppm` (px per metre). */
  _drawFeatures(ctx, buildings, roads, ppm) { for (const _ of this._features(ctx, buildings, roads, ppm)); }
  /** draws the features, yielding between slices of the work (same calls, same order, whether or not anyone waits) */
  *_features(ctx, buildings, roads, ppm) {
    // buildings
    const bp = new Path2D(), tall = new Path2D();
    let n = 0;
    for (const b of buildings) {
      const path = b.h > 60 ? tall : bp;
      const p = b.p;
      path.moveTo(p[0], p[1]);
      for (let i = 2; i < p.length; i += 2) path.lineTo(p[i], p[i + 1]);
      path.closePath();
      if (++n % 3000 === 0) yield;
    }
    yield;
    ctx.fillStyle = COLORS.building; ctx.fill(bp);
    ctx.fillStyle = COLORS.buildingTall; ctx.fill(tall);
    if (ppm >= 1) {
      ctx.lineWidth = 0.8 / ppm; ctx.strokeStyle = COLORS.buildingEdge; ctx.stroke(bp); ctx.stroke(tall);
    }
    yield;
    // roads: casing pass then fill pass, grouped by style so we only change state per group
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const groups = new Map();
    for (const r of roads) {
      const st = ROAD[r.c] || ROAD[5];
      const wpx = Math.max(r.w * ppm, st[2] * (ppm >= 1 ? 1.5 : 1));
      const key = `${r.c}|${r.b}|${Math.round(wpx * 2)}`;
      let g = groups.get(key);
      if (!g) { g = { st, wpx, c: r.c, b: r.b, path: new Path2D() }; groups.set(key, g); }
      const p = r.p;
      g.path.moveTo(p[0], p[1]);
      for (let i = 2; i < p.length; i += 2) g.path.lineTo(p[i], p[i + 1]);
      if (++n % 4000 === 0) yield;
    }
    yield;
    const list = [...groups.values()].sort((a, b) => (ORDER.indexOf(a.c) + a.b * 20) - (ORDER.indexOf(b.c) + b.b * 20));
    for (const g of list) {
      if (!g.st[1]) continue;
      ctx.strokeStyle = g.b ? '#120d24' : g.st[1];
      ctx.lineWidth = (g.wpx + Math.max(1, ppm * 1.4) * (g.b ? 2 : 1)) / ppm;
      ctx.stroke(g.path);
    }
    yield;
    for (const g of list) {
      ctx.strokeStyle = g.st[0];
      ctx.globalAlpha = g.c >= 8 ? 0.8 : 1;
      ctx.lineWidth = g.wpx / ppm;
      if (g.c === 9 && ppm >= 1) ctx.setLineDash([2.2, 1.6]);
      ctx.stroke(g.path);
      ctx.setLineDash([]);
    }
    ctx.globalAlpha = 1;
  }

  /** Returns a cached hi-res tile canvas or null (and queues it). Call `renderPending(n)` to build queued tiles. */
  tile(tx, tz) {
    if (tx < 0 || tz < 0 || tx >= this.tilesX || tz >= this.tilesZ) return null;
    const k = tz * this.tilesX + tx;
    const t = this.tiles.get(k);
    if (t) { this.tiles.delete(k); this.tiles.set(k, t); return t; }
    this.pending.add(k);
    return null;
  }

  renderPending(maxTiles = 1) {
    let n = 0;
    for (const k of this.pending) {
      this.pending.delete(k);
      if (this.tiles.has(k)) continue;
      this._renderTile(k);
      if (++n >= maxTiles) break;
    }
    return n;
  }

  /** drop the least recently used tiles down to n (their canvases go now) */
  trim(n = RADAR_TILES) {
    while (this.tiles.size > n) { const k = this.tiles.keys().next().value, c = this.tiles.get(k); this.tiles.delete(k); c.width = c.height = 0; }
  }

  _renderTile(k) {
    const tx = k % this.tilesX, tz = (k / this.tilesX) | 0;
    let c;
    if (this.tiles.size >= this.cap) { const oldK = this.tiles.keys().next().value; c = this.tiles.get(oldK); this.tiles.delete(oldK); }
    else { c = document.createElement('canvas'); c.width = TILE_PX; c.height = TILE_PX; }
    const ctx = c.getContext('2d');
    const x0 = this.xmin + tx * TILE_M, z0 = this.zmin + tz * TILE_M;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = `rgb(${COLORS.water})`; ctx.fillRect(0, 0, TILE_PX, TILE_PX);
    ctx.setTransform(TILE_PPM, 0, 0, TILE_PPM, -x0 * TILE_PPM, -z0 * TILE_PPM);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    const sx = (x0 - this.xmin) * this.ppm, sz = (z0 - this.zmin) * this.ppm, sw = TILE_M * this.ppm;
    // the ground for this tile, upscaled with smoothing from its base-resolution source region (1 px margin), clipped
    // to the map like drawImage clips a source rect (destination shrunk to match)
    {
      const ax = Math.max(0, sx - 1), az = Math.max(0, sz - 1), bx = Math.min(this.W, sx + sw + 1), bz = Math.min(this.H, sz + sw + 1);
      if (bx > ax && bz > az) {
        const src = this._srcCanvas || (this._srcCanvas = document.createElement('canvas'));
        if (src.width !== bx - ax || src.height !== bz - az) { src.width = bx - ax; src.height = bz - az; }
        const sctx = src.getContext('2d'); sctx.putImageData(this._groundPixels(sctx, ax, az, bx - ax, bz - az), 0, 0);
        const k = this.res; // metres per base pixel
        ctx.drawImage(src, 0, 0, bx - ax, bz - az, this.xmin + ax * k, this.zmin + az * k, (bx - ax) * k, (bz - az) * k);
      }
    }
    ctx.save();
    ctx.beginPath(); ctx.rect(x0, z0, TILE_M, TILE_M); ctx.clip();
    this._drawFeatures(ctx, this.bB[k], this.bR[k], TILE_PPM);
    ctx.restore();
    this.tiles.set(k, c);
  }

  /** what the map can be panned over: the whole island with its outer world (IslandMap), else the core */
  get extent() { this._wantIsland(); return this.island || this; }
  /** the island's map data (loadIsland: set with the outer world) loads the first time the full map opens or a view
   *  reaches past the core: a phone playing in the core never holds it */
  _wantIsland() {
    const load = this.loadIsland; if (!load) return;
    this.loadIsland = null;
    load().then(m => { this.island = m; }, e => console.warn('island map', e));
  }

  /**
   * Draws the map into ctx for a view centred at world (cx, cz) with `scale` px/m and rotation `rot`
   * (canvas rotate angle; 0 = north up). (ox, oy) is the screen centre. Uses tiles when zoomed in.
   */
  draw(ctx, ox, oy, cx, cz, scale, rot, radiusPx, useTiles = true) {
    ctx.save();
    ctx.translate(ox, oy);
    if (rot) ctx.rotate(rot);
    ctx.scale(scale, scale);
    ctx.translate(-cx, -cz);
    ctx.imageSmoothingEnabled = true;
    const rW = radiusPx / scale;                   // world radius covered (rotation-safe when radiusPx = half-diagonal)
    if (this.loadIsland && (cx - rW < this.xmin || cx + rW > this.xmax || cz - rW < this.zmin || cz + rW > this.zmax)) this._wantIsland();
    // the island round the core, under it
    this.island?.draw(ctx, cx, cz, rW, scale, this);
    // base raster (draw only the visible sub-rectangle)
    const vx0 = Math.max(this.xmin, cx - rW), vx1 = Math.min(this.xmax, cx + rW);
    const vz0 = Math.max(this.zmin, cz - rW), vz1 = Math.min(this.zmax, cz + rW);
    if (vx1 > vx0 && vz1 > vz0) {
      const sx = (vx0 - this.xmin) * this.ppm, sz = (vz0 - this.zmin) * this.ppm;
      const sw = (vx1 - vx0) * this.ppm, sh = (vz1 - vz0) * this.ppm;
      ctx.drawImage(this.base, sx, sz, sw, sh, vx0, vz0, vx1 - vx0, vz1 - vz0);
    }
    if (useTiles && scale > this.ppm * 1.15) {
      const tx0 = Math.floor((vx0 - this.xmin) / TILE_M), tx1 = Math.floor((vx1 - this.xmin - 0.01) / TILE_M);
      const tz0 = Math.floor((vz0 - this.zmin) / TILE_M), tz1 = Math.floor((vz1 - this.zmin - 0.01) / TILE_M);
      // nearest tiles first so the queue fills around the centre
      const ctx0 = Math.floor((cx - this.xmin) / TILE_M), ctz0 = Math.floor((cz - this.zmin) / TILE_M);
      const list = [];
      for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) list.push([tx, tz, Math.abs(tx - ctx0) + Math.abs(tz - ctz0)]);
      list.sort((a, b) => a[2] - b[2]);
      // never request more tiles than the cache can hold (that would thrash); base raster covers the rest
      if (list.length > this.cap - 3) list.length = 0;
      for (const [tx, tz] of list) {
        const t = this.tile(tx, tz);
        if (t) ctx.drawImage(t, this.xmin + tx * TILE_M, this.zmin + tz * TILE_M, TILE_M, TILE_M);
      }
    }
    ctx.restore();
  }
}

// ---------------------------------------------------------------- the island round the core
// Outer Singapore for the map and radar (public/data/island/map.bin, tools/build-island.mjs): coast, reservoirs, parks
// and woods, and the roads down to local streets, in world metres, all drawn as vectors (no raster: one of the island
// was 6 MB of page memory, and blurred zoomed in). Zoomed out, the main roads; zoomed in, every street in the 1 km
// cells in view. The core's own map covers its rectangle on top.
const ISLAND_CELL = 1000, ISLAND_NEAR = 0.06;
// zoomed in to street level, the buildings of the outer world's 1 km tiles in view (world/islandFormat.js), read from
// the files the world streams (the browser has most of them cached) and drawn as the core's map draws its own
const FOOT_SCALE = 0.25, FOOT_KEEP = 24, BUILT_TONE = 'rgba(59, 50, 99, 0.8)';
const gunzip = async buf => buf[0] === 0x1f && buf[1] === 0x8b ? new Uint8Array(await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()) : buf;
export class IslandMap {
  /** tiles: the outer world's tile index (index.json tiles: key -> [bytes, buildings, road m]) */
  static async load(url, tiles = {}) {
    const raw = new TextDecoder().decode(await gunzip(new Uint8Array(await (await fetch(url)).arrayBuffer())));
    const data = JSON.parse(raw);
    await nextTask();
    return new IslandMap(data, tiles, url.replace(/[^/]*$/, ''));
  }
  constructor(data, tiles = {}, base = '') {
    this.tiles = tiles; this.base = base; this.foot = new Map(); // tile key -> Path2D (null while it loads)
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const r of data.coast) for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]); }
    const pad = 1500;
    this.xmin = x0 - pad; this.xmax = x1 + pad; this.zmin = z0 - pad; this.zmax = z1 + pad;
    // ground shapes with their boxes, in drawing order: land, then green, then water
    const box = rings => { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const r of rings) for (let i = 0; i < r.length; i += 2) { a = Math.min(a, r[i]); c = Math.max(c, r[i]); b = Math.min(b, r[i + 1]); d = Math.max(d, r[i + 1]); } return [a, b, c, d]; };
    const shape = (rings, col) => { const path = new Path2D(); for (const r of rings) { path.moveTo(r[0], r[1]); for (let i = 2; i < r.length; i += 2) path.lineTo(r[i], r[i + 1]); path.closePath(); } return { path, col, box: box(rings) }; };
    this.shapes = [
      ...data.coast.map(r => shape([r], `rgb(${COLORS.land})`)),
      ...data.green.map(g => shape(g.r, `rgb(${g.g === 180 ? COLORS.wood : g.g === 100 ? COLORS.pitch : COLORS.park})`)),
      ...data.water.map(w => shape(w, `rgb(${COLORS.water})`)),
    ];
    // zoomed out: the main roads (to tertiary), thinned to ~20 m, one path a class
    this.main = new Map();
    for (const r of data.roads) {
      if (r.c > 4) continue;
      const p = r.p; let path = this.main.get(r.c); if (!path) this.main.set(r.c, path = new Path2D());
      path.moveTo(p[0], p[1]); let lx = p[0], lz = p[1];
      for (let i = 2; i < p.length; i += 2) if (i === p.length - 2 || Math.abs(p[i] - lx) + Math.abs(p[i + 1] - lz) > 20) { path.lineTo(p[i], p[i + 1]); lx = p[i]; lz = p[i + 1]; }
    }
    // zoomed in: every street, packed (points, offsets, classes) and bucketed by 1 km cell
    const n = data.roads.length, off = this.off = new Uint32Array(n + 1), cls = this.cls = new Uint8Array(n);
    data.roads.forEach((r, i) => { off[i + 1] = off[i] + r.p.length; cls[i] = r.c; });
    const pts = this.pts = new Int32Array(off[n]);
    this.cols = Math.ceil((this.xmax - this.xmin) / ISLAND_CELL);
    const cells = new Map();
    data.roads.forEach((r, k) => {
      pts.set(r.p, off[k]);
      const [a, b, c, d] = box([r.p]);
      for (let i = Math.floor((a - this.xmin) / ISLAND_CELL); i <= Math.floor((c - this.xmin) / ISLAND_CELL); i++)
        for (let j = Math.floor((b - this.zmin) / ISLAND_CELL); j <= Math.floor((d - this.zmin) / ISLAND_CELL); j++) {
          const q = j * this.cols + i; let l = cells.get(q); if (!l) cells.set(q, l = []); l.push(k);
        }
    });
    this.cells = new Map([...cells].map(([q, l]) => [q, Uint32Array.from(l)]));
  }
  /** ctx carries the world transform at `scale` px/m; the view's centre (cx, cz) and world radius rW; nothing when the
   *  view lies inside the core's map (`core`, drawn over it) */
  draw(ctx, cx, cz, rW, scale, core) {
    const vx0 = Math.max(this.xmin, cx - rW), vx1 = Math.min(this.xmax, cx + rW), vz0 = Math.max(this.zmin, cz - rW), vz1 = Math.min(this.zmax, cz + rW);
    if (vx1 <= vx0 || vz1 <= vz0 || (vx0 >= core.xmin && vx1 <= core.xmax && vz0 >= core.zmin && vz1 <= core.zmax)) return;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    // (shapes under a pixel or two left out: zoomed out, most parks)
    const minW = 2 / scale;
    for (const s of this.shapes) {
      const [a, b, c, d] = s.box; if (c < vx0 || a > vx1 || d < vz0 || b > vz1 || (c - a < minW && d - b < minW)) continue;
      ctx.fillStyle = s.col; ctx.fill(s.path, 'evenodd');
    }
    if (scale < ISLAND_NEAR) {
      for (const c of ORDER) { const p = this.main.get(c); if (!p) continue; ctx.lineWidth = ROAD[c][2] * (c <= 1 ? 0.8 : 0.5) / scale; ctx.strokeStyle = ROAD[c][0]; ctx.stroke(p); }
      return;
    }
    // the streets of the cells in view, one path a class (kept while the same cells are in view: the radar draws
    // every frame)
    const i0 = Math.floor((vx0 - this.xmin) / ISLAND_CELL), i1 = Math.floor((vx1 - this.xmin) / ISLAND_CELL), j0 = Math.floor((vz0 - this.zmin) / ISLAND_CELL), j1 = Math.floor((vz1 - this.zmin) / ISLAND_CELL);
    const key = ((i0 * 64 + i1) * 64 + j0) * 64 + j1;
    if (this._key !== key) {
      const seen = new Set(), byClass = new Map(), P = this.pts;
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (const r of this.cells.get(j * this.cols + i) || []) {
        if (seen.has(r)) continue; seen.add(r);
        let path = byClass.get(this.cls[r]); if (!path) byClass.set(this.cls[r], path = new Path2D());
        const o0 = this.off[r], o1 = this.off[r + 1]; path.moveTo(P[o0], P[o0 + 1]); for (let q = o0 + 2; q < o1; q += 2) path.lineTo(P[q], P[q + 1]);
      }
      this._key = key; this._streets = byClass;
    }
    if (scale >= FOOT_SCALE) this._drawFootprints(ctx, vx0, vz0, vx1, vz1, core);
    else {
      // further out, where a building is a pixel or two, the blocks along the streets as a tone (the core's map reads
      // lighter there for its buildings and pavements: without it the core stood out as a pale rectangle)
      ctx.strokeStyle = BUILT_TONE; ctx.lineWidth = 44;
      for (const [c, p] of this._streets) if (c >= 2 && c <= 6) ctx.stroke(p);
    }
    for (const c of ORDER) {
      const p = this._streets.get(c); if (!p) continue;
      ctx.lineWidth = Math.max(ROAD[c][2] * 0.6 / scale, ROAD_W[c]); ctx.strokeStyle = ROAD[c][0]; ctx.globalAlpha = c >= 5 ? 0.75 : 1;
      ctx.stroke(p);
    }
    ctx.globalAlpha = 1;
  }
  _drawFootprints(ctx, vx0, vz0, vx1, vz1, core) {
    const i0 = Math.floor(vx0 / ISLAND_CELL), i1 = Math.floor(vx1 / ISLAND_CELL), j0 = Math.floor(vz0 / ISLAND_CELL), j1 = Math.floor(vz1 / ISLAND_CELL);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > FOOT_KEEP) return; // (a wide screen not zoomed in far enough: more than are kept)
    ctx.fillStyle = COLORS.building; ctx.strokeStyle = COLORS.buildingEdge; ctx.lineWidth = 0.6;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const k = `${i},${j}`; if (!this.tiles[k]?.[1]) continue;
      // (inside the core's rectangle its own map draws them)
      if (i * ISLAND_CELL >= core.xmin && (i + 1) * ISLAND_CELL <= core.xmax && j * ISLAND_CELL >= core.zmin && (j + 1) * ISLAND_CELL <= core.zmax) continue;
      if (!this.foot.has(k)) { this._loadFootprints(k, i, j); continue; }
      const p = this.foot.get(k); if (!p) continue;
      this.foot.delete(k); this.foot.set(k, p); // (most recently drawn last: the first are let go)
      ctx.fill(p); ctx.stroke(p);
    }
  }
  async _loadFootprints(k, i, j) {
    this.foot.set(k, null);
    try {
      const raw = await gunzip(new Uint8Array(await (await fetch(`${this.base}t${i}_${j}.bin`)).arrayBuffer()));
      const H = new Uint32Array(raw.buffer, raw.byteOffset, ISLAND_FORMAT.headWords), dv = new DataView(raw.buffer, raw.byteOffset);
      const n = H[2], V = new Int16Array(raw.buffer, raw.byteOffset + ISLAND_FORMAT.headWords * 4 + n * BLD.bytes, H[3] * 2), ox = i * ISLAND_CELL, oz = j * ISLAND_CELL;
      const path = new Path2D();
      for (let b = 0, v = 0; b < n; b++) {
        const m = dv.getUint16(ISLAND_FORMAT.headWords * 4 + b * BLD.bytes, true);
        path.moveTo(ox + V[v * 2] / 10, oz + V[v * 2 + 1] / 10);
        for (let q = 1; q < m; q++) path.lineTo(ox + V[(v + q) * 2] / 10, oz + V[(v + q) * 2 + 1] / 10);
        path.closePath(); v += m;
      }
      if (this.foot.has(k)) this.foot.set(k, path);
      for (const key of this.foot.keys()) { if (this.foot.size <= FOOT_KEEP) break; this.foot.delete(key); }
    } catch (e) { console.warn('island map buildings', k, e); }
  }
}
// carriageway widths (m) by class, for the island's streets drawn to scale when zoomed in
const ROAD_W = { 0: 14, 1: 12, 2: 13, 3: 9, 4: 8, 5: 7 };

// ---------------------------------------------------------------- blips
export const BLIP_COLORS = {
  mission: '#ff3fa4', objective: '#ffd23f', enemy: '#ff3d54', police: '#3a8cff', friend: '#2fe6ff', shop: '#59d96b',
  safehouse: '#ffffff', checkpoint: '#ff3d54', vehicle: '#2fe6ff', waypoint: '#ff3fa4', event: '#ffb3e6',
};
export const BLIP_NAMES = {
  mission: 'Mission', objective: 'Objective', checkpoint: 'Checkpoint', friend: 'Contact', enemy: 'Target', police: 'Police',
  vehicle: 'Vehicle', shop: 'Shop / Kopitiam', safehouse: 'Safehouse',
};

/**
 * Draw one blip at screen (x, y). `s` = radius in px. `dy` = blip height minus player height (for ▲/▼).
 * `t` = time in seconds (for flashing).
 */
export function drawBlip(ctx, type, x, y, s, { color, label, dy = 0, t = 0, edge = false } = {}) {
  const col = color || BLIP_COLORS[type] || '#fff';
  ctx.save();
  ctx.translate(x, y);
  ctx.lineJoin = 'round';
  const outline = Math.max(1, s * 0.28);
  const disc = (fill, stroke = '#000', r = s) => { ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = outline; ctx.strokeStyle = stroke; ctx.stroke(); };
  const glyph = (txt, fill = '#fff', k = 1.25) => { ctx.fillStyle = fill; ctx.font = `800 ${s * k}px "Barlow Condensed", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(txt, 0, s * 0.06); };
  const levelShape = (fill) => {
    ctx.beginPath();
    if (dy > 4) { ctx.moveTo(0, -s * 1.05); ctx.lineTo(s * 1.0, s * 0.75); ctx.lineTo(-s * 1.0, s * 0.75); }
    else if (dy < -4) { ctx.moveTo(0, s * 1.05); ctx.lineTo(s * 1.0, -s * 0.75); ctx.lineTo(-s * 1.0, -s * 0.75); }
    else ctx.rect(-s * 0.78, -s * 0.78, s * 1.56, s * 1.56);
    ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = outline; ctx.strokeStyle = '#000'; ctx.stroke();
  };
  switch (type) {
    case 'mission':
      disc(col, '#fff', s * 1.05);
      glyph(label && label.length <= 2 ? label : '!', '#fff', label && label.length === 2 ? 1.0 : 1.35);
      break;
    case 'shop':
      disc(col); glyph(label && label.length <= 2 ? label : '$', '#062a0c');
      break;
    case 'safehouse': {
      ctx.beginPath();
      ctx.moveTo(0, -s * 1.1); ctx.lineTo(s * 1.1, -s * 0.05); ctx.lineTo(s * 0.75, -s * 0.05); ctx.lineTo(s * 0.75, s * 0.95);
      ctx.lineTo(-s * 0.75, s * 0.95); ctx.lineTo(-s * 0.75, -s * 0.05); ctx.lineTo(-s * 1.1, -s * 0.05); ctx.closePath();
      ctx.fillStyle = color || '#ff8fd0'; ctx.fill(); ctx.lineWidth = outline; ctx.strokeStyle = '#000'; ctx.stroke();
      ctx.fillStyle = '#2a0d33'; ctx.fillRect(-s * 0.22, s * 0.3, s * 0.44, s * 0.65);
      break;
    }
    case 'checkpoint': {
      const pulse = 1 + 0.12 * Math.sin(t * 6);
      ctx.beginPath(); ctx.arc(0, 0, s * pulse, 0, Math.PI * 2); ctx.lineWidth = s * 0.55; ctx.strokeStyle = '#000'; ctx.stroke();
      ctx.lineWidth = s * 0.32; ctx.strokeStyle = col; ctx.stroke();
      break;
    }
    case 'vehicle': {
      ctx.beginPath();
      const w = s * 0.85, h = s * 1.3, r = s * 0.35;
      ctx.roundRect(-w, -h * 0.75, w * 2, h * 1.5, r);
      ctx.fillStyle = col; ctx.fill(); ctx.lineWidth = outline; ctx.strokeStyle = '#000'; ctx.stroke();
      ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(-w * 0.6, -h * 0.45, w * 1.2, h * 0.38);
      break;
    }
    case 'police': {
      const on = Math.floor(t * 4) % 2 === 0;
      levelShape(on ? '#ff3d54' : '#3a8cff');
      break;
    }
    case 'event': { // tonight's events (missions/whatson.js): a five-pointed star
      ctx.beginPath();
      for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + k * Math.PI / 5, r = k % 2 ? s * 0.55 : s * 1.25; ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
      ctx.closePath(); ctx.fillStyle = col; ctx.fill(); ctx.lineWidth = outline; ctx.strokeStyle = '#000'; ctx.stroke();
      break;
    }
    case 'waypoint': {
      ctx.beginPath(); ctx.moveTo(0, s * 1.2); ctx.lineTo(s * 0.9, -s * 0.2); ctx.arc(0, -s * 0.45, s * 0.92, 0.25, Math.PI - 0.25, true); ctx.closePath();
      ctx.fillStyle = col; ctx.fill(); ctx.lineWidth = outline; ctx.strokeStyle = '#fff'; ctx.stroke();
      ctx.beginPath(); ctx.arc(0, -s * 0.45, s * 0.32, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
      break;
    }
    default: // objective, enemy, friend + anything custom
      levelShape(col);
      if (label && label.length <= 2) glyph(label, '#000', 1.0);
  }
  if (edge) { ctx.globalAlpha = 0.9; }
  ctx.restore();
}

/** Player arrow; `a` = clockwise screen angle from up. */
export function drawPlayerArrow(ctx, x, y, s, a) {
  ctx.save();
  ctx.translate(x, y); ctx.rotate(a);
  ctx.beginPath();
  ctx.moveTo(0, -s * 1.25); ctx.lineTo(s * 0.9, s * 0.95); ctx.lineTo(0, s * 0.45); ctx.lineTo(-s * 0.9, s * 0.95); ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(2, s * 0.42); ctx.strokeStyle = '#000'; ctx.stroke();
  const g = ctx.createLinearGradient(0, -s, 0, s);
  g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#ffc6e6');
  ctx.fillStyle = g; ctx.fill();
  ctx.restore();
}
