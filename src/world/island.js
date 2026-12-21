// Outer Singapore: the rest of the island around the detailed core, streamed by 1 km tile (world/islandFormat.js,
// built by tools/build-island.mjs). Tiles within a radius of the player are fetched and built by a worker
// (worker/islandTile.worker.js) into GPU-only geometry drawn with the core's own facade, roof, road and ground
// programs, plus a ground height field and a building mesh in the physics world; tiles left behind are freed again.
// Every other tile shows as its coarse land in one batched mesh, so the island keeps its shape to the horizon.
import * as THREE from 'three';
import { twinMaterial, createGroundMaterial, FACADE_REC_W } from '../gfx/materials.js';
import { toGeometry, cullChunksKeepList, disposeArray, emptyIndex } from './city.js';
import { FILTER } from '../physics/physics.js';
import { ISLAND_TILE, ISLAND_RES } from './islandFormat.js';

const T = ISLAND_TILE;
const BASE = '/data/island/';

/** a tile's lifecycle: wanted -> loading (in the worker) -> built (geometry back) -> shown (meshes in the scene) ->
 *  solid (colliders in the physics world); dropping it from any state frees what it holds */
const STATE = { loading: 1, built: 2, shown: 3, solid: 4 };

/** the ground mask's water and ponds (R under 160, as city.isWater) as one bit a texel: kept while the tile is loaded
 *  (the mask itself goes to the GPU) */
function waterBits(mask, n) {
  const bits = new Uint8Array(Math.ceil(n * n / 8));
  for (let k = 0; k < n * n; k++) if (mask[k * 4] < 160) bits[k >> 3] |= 1 << (k & 7);
  return { bits, n };
}

export class Island {
  /** radius: tiles whose square comes within this many metres of the player are loaded; kept until radius + keep;
   *  thin: the share of park and woods trees planted */
  constructor(game, { radius = 2200, keep = 600, thin = 1 } = {}) {
    this.game = game; this.radius = radius; this.keep = keep; this.thin = thin;
    this.group = new THREE.Group(); this.group.name = 'island';
    game.scene.add(this.group);
    this.tiles = new Map(); // key -> tile
    this.index = null;
    this._id = 0; this._pending = new Map(); this._at = new THREE.Vector2(1e9, 1e9); this._t = 0;
    this.stats = { loaded: 0, freed: 0 };
  }

  /** the tile index and the far land (no colliders yet: init runs while the city builds) */
  async init() {
    this.index = await (await fetch(BASE + 'index.json')).json();
    this.core = this.index.core;
    const C = this.game.city.mats;
    this.mats = { roofs: twinMaterial(C.roofs), roads: twinMaterial(C.roads) };
    this._noLight = this._lightUniforms(new THREE.DataTexture(new Uint8Array(1), 1, 1, THREE.RedFormat), 0, 0);
    const far = await this._ask({ type: 'far', url: new URL(BASE + 'far.bin', location.href).href, core: this.core });
    this._createFar(far.tiles);
    this.worker.terminate(); this.worker = null; // (no tiles until the city is built: its heap stays off the load's peak)
    this._createWarm();
    const ks = Object.keys(this.index.tiles).map(k => k.split(',').map(Number));
    this.bounds = { xmin: Math.min(...ks.map(k => k[0])) * T, xmax: (Math.max(...ks.map(k => k[0])) + 1) * T, zmin: Math.min(...ks.map(k => k[1])) * T, zmax: (Math.max(...ks.map(k => k[1])) + 1) * T };
  }

  /** a job for the worker, started when there is work and let go once idle a while (a worker thread's heap counts
   *  against a phone tab's memory: playing in the core, none is kept) */
  _ask(msg) {
    if (!this.worker) {
      this.worker = new Worker(new URL('./worker/islandTile.worker.js', import.meta.url), { type: 'module' });
      this.worker.onmessage = e => { const p = this._pending.get(e.data.id); if (!p) return; this._pending.delete(e.data.id); if (e.data.type === 'error') p.reject(new Error(e.data.message)); else p.resolve(e.data); };
    }
    this._lastAsk = performance.now();
    const id = ++this._id; return new Promise((resolve, reject) => { this._pending.set(id, { resolve, reject }); this.worker.postMessage({ ...msg, id }); });
  }
  _idle() { if (this.worker && !this._pending.size && performance.now() - this._lastAsk > 10000) { this.worker.terminate(); this.worker = null; } }

  _createFar(tiles) {
    let v = 0, i = 0;
    for (const t of tiles) { v += t.geo.attributes.position.array.length / 3; i += t.geo.index.length; }
    const bm = new THREE.BatchedMesh(tiles.length, v, i, this.game.city.mats.struct);
    bm.name = 'island_far'; bm.frustumCulled = false; bm.onBeforeRender = cullChunksKeepList; bm.receiveShadow = true;
    this.farInst = new Map();
    for (const t of tiles) this.farInst.set(`${t.i},${t.j}`, bm.addInstance(bm.addGeometry(toGeometry(t.geo, false))));
    bm.computeBoundingBox(); bm.computeBoundingSphere();
    for (const a of Object.values(bm.geometry.attributes)) a.onUpload(disposeArray);
    bm.geometry.index.onUpload(emptyIndex);
    this.far = bm; this.group.add(bm);
  }

  /** one hidden triangle per material the tiles draw with: warm-up compiles every program before play */
  _createWarm() {
    const tri = (attrs) => {
      const g = new THREE.BufferGeometry();
      for (const [k, [a, n, norm]] of Object.entries(attrs)) g.setAttribute(k, new THREE.BufferAttribute(a, n, !!norm));
      g.setIndex([0, 1, 2]); return g;
    };
    const P = new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]), N8 = new Int8Array([0, 127, 0, 0, 0, 127, 0, 0, 0, 127, 0, 0]), N16 = new Int16Array(12).fill(0).map((_, k) => k % 4 === 1 ? 32767 : 0);
    const C = new Uint16Array(12).fill(65535), F4 = new Float32Array(12), F2 = new Float32Array(6), F1 = new Float32Array(3);
    const recTex = this._recordTexture(new Float32Array(8));
    const meshes = [
      new THREE.Mesh(tri({ position: [P, 3], normal: [N16, 4, 1], color: [C, 4, 1], aWall: [F2, 2], aRec: [F1, 1] }), this._wallMaterial(recTex, this._noLight)),
      new THREE.Mesh(tri({ position: [P, 3], normal: [N8, 4, 1], color: [C, 4, 1], aRoof: [F4, 4] }), this.mats.roofs),
      new THREE.Mesh(tri({ position: [P, 3], normal: [N8, 4, 1], aRoad: [F4, 4], aLanes: [F4, 4], aJunc: [F4, 4] }), this.mats.roads),
    ];
    for (const m of meshes) { m.visible = false; m.castShadow = m.material !== this.mats.roads; m.receiveShadow = true; m.frustumCulled = false; this.group.add(m); }
  }

  _recordTexture(recs) {
    const texels = recs.length / 4, h = Math.max(1, Math.ceil(texels / FACADE_REC_W)), data = new Float32Array(FACADE_REC_W * h * 4);
    data.set(recs);
    const t = new THREE.DataTexture(data, FACADE_REC_W, h, THREE.RGBAFormat, THREE.FloatType);
    t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.flipY = false; t.needsUpdate = true;
    t.userData.releaseSource = true; t.name = 'islandFacadeRecords';
    return t;
  }

  /** the facade material reading this tile's records: the city's plain-mesh facade program, another record table */
  _wallMaterial(recTex, light) {
    const m = twinMaterial(this.game.city.mats.walls), compile = m.onBeforeCompile, rec = { value: recTex };
    m.onBeforeCompile = (shader, r) => { compile(shader, r); shader.uniforms.uRec = rec; Object.assign(shader.uniforms, light); };
    return m;
  }

  /** a tile's street-light map (worker: its lamps' pools at the ground mask's 4 m) as the uniforms the facade, road
   *  and ground programs read the core's by (materials.js STREET) */
  _lightUniforms(tex, ox, oz) {
    tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = true; tex.flipY = false;
    tex.colorSpace = THREE.NoColorSpace; tex.unpackAlignment = 1; // (rows of 250 bytes)
    tex.needsUpdate = true; tex.userData.releaseSource = true; tex.name = 'islandLamps';
    return { uLamp: { value: tex }, uLampOrigin: { value: new THREE.Vector2(ox, oz) }, uLampSize: { value: new THREE.Vector2(T, T) } };
  }
  /** m drawn with the tile's street light instead of the core's (its own uniforms: the same program) */
  _litBy(m, light) {
    const compile = m.onBeforeCompile;
    m.onBeforeCompile = (shader, r) => { compile.call(m, shader, r); Object.assign(shader.uniforms, light); };
    return m;
  }

  /** stream tiles round the focus (the player, or the camera when free): cheap when the focus hasn't moved */
  update(focus, dt = 0) {
    if (!this.index) return;
    if (this._pin) focus = this._pin; // (settling round a spot the player is about to be moved to)
    this._t += dt;
    if (Math.hypot(this._at.x - focus.x, this._at.y - focus.z) > 40 || this._t > 1) {
      this._at.set(focus.x, focus.z); this._t = 0;
      this._plan(focus.x, focus.z);
    }
    this._advance();
  }

  _dist(i, j, x, z) { const dx = Math.max(i * T - x, 0, x - (i + 1) * T), dz = Math.max(j * T - z, 0, z - (j + 1) * T); return Math.hypot(dx, dz); }

  _plan(x, z) {
    const R = this.radius, r = Math.ceil(R / T) + 1, ci = Math.floor(x / T), cj = Math.floor(z / T);
    this._want = [];
    for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) {
      const k = `${i},${j}`; if (!this.index.tiles[k]) continue;
      const d = this._dist(i, j, x, z); if (d < R && !this.tiles.has(k)) this._want.push({ k, i, j, d });
    }
    this._want.sort((a, b) => a.d - b.d);
    for (const [k, t] of this.tiles) if (this._dist(t.i, t.j, x, z) > R + this.keep) this._drop(k);
  }

  /** one step of work a frame: start a fetch, show a built tile, or make a shown one solid */
  _advance() {
    for (const t of this.tiles.values()) if (t.state === STATE.shown) { this._solidify(t); return; }
    for (const t of this.tiles.values()) if (t.state === STATE.built) { this._show(t); return; }
    if (this._loading || !this._want?.length) { this._idle(); return; }
    const w = this._want.shift();
    const t = { key: w.k, i: w.i, j: w.j, state: STATE.loading };
    this.tiles.set(w.k, t); this._loading = t;
    this._ask({ type: 'tile', url: new URL(`${BASE}t${w.i}_${w.j}.bin`, location.href).href, i: w.i, j: w.j, core: this.core, thin: this.thin })
      .then(m => { if (this.tiles.get(t.key) === t) { t.msg = m; t.state = STATE.built; } }, e => { console.warn('island tile', t.key, e); this.tiles.delete(t.key); })
      .finally(() => { if (this._loading === t) this._loading = null; });
  }

  _show(t) {
    const m = t.msg, meshes = [], ox = t.i * T, oz = t.j * T;
    const add = (geo, mat, { shadow = true, order } = {}) => {
      if (!geo) return null;
      const mesh = new THREE.Mesh(toGeometry(geo), mat);
      mesh.matrixAutoUpdate = false; mesh.receiveShadow = true; mesh.castShadow = shadow;
      if (order !== undefined) mesh.renderOrder = order;
      this.group.add(mesh); meshes.push(mesh); return mesh;
    };
    const S = m.street, light = S ? this._lightUniforms(new THREE.DataTexture(S.light, m.ground.size, m.ground.size, THREE.RedFormat), ox, oz) : this._noLight;
    t.lightTex = S && light.uLamp.value;
    if (m.walls) { t.recTex = this._recordTexture(m.records); t.wallMat = this._wallMaterial(t.recTex, light); add(m.walls, t.wallMat); }
    add(m.roofs, this.mats.roofs);
    t.roadMat = this._litBy(twinMaterial(this.mats.roads), light);
    add(m.roads, t.roadMat, { shadow: false });
    if (m.ground) {
      const g = m.ground;
      t.water = waterBits(g.mask, g.size);
      const tex = new THREE.DataTexture(g.mask, g.size, g.size, THREE.RGBAFormat, THREE.UnsignedByteType);
      tex.flipY = false; tex.colorSpace = THREE.NoColorSpace; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = true; tex.anisotropy = 8; tex.needsUpdate = true; tex.userData.releaseSource = true; tex.name = 'islandGround';
      t.groundTex = tex;
      const meta = { xmin: ox, zmin: oz, w: g.size, h: g.size, res: T / g.size };
      t.groundMats = [createGroundMaterial(tex, meta, { shore: false }), createGroundMaterial(tex, meta, { shore: true })].map(gm => this._litBy(gm, light));
      add(g.land, t.groundMats[0], { shadow: false, order: 0.4 });
      add(g.shore, t.groundMats[1], { shadow: false, order: 0.4 });
    }
    t.meshes = meshes; t.state = STATE.shown;
    const fi = this.farInst.get(t.key); if (fi !== undefined) this.far.setVisibleAt(fi, false);
    this.stats.loaded++;
  }

  /** one step a call: the tile's lamp posts (world/props.js draws them with the core's) and trees (world/vegetation.js,
   *  solid as the core's), then the colliders: the ground's height field, the buildings a quarter of the tile at a time */
  _solidify(t) {
    const P = this.game.physics, m = t.msg, G = this.game, S = m.street;
    if (S) {
      if (S.lamps.length) { G.props?.addLamps(t.key, S.lamps); t.lamps = true; }
      if (S.trees.length && G.veg) { t.trees = G.veg.addTrees(S.trees); G.treeColliders?.addTrees(t.trees); }
      m.street = null;
      return;
    }
    t.colliders ??= [];
    if (m.heights) {
      const { heights, n } = m.heights, R = P.R;
      const c = P.world.createCollider(R.ColliderDesc.heightfield(n, n, heights, { x: T, y: 1, z: T })
        .setTranslation(t.i * T + T / 2, 0, t.j * T + T / 2).setFriction(1.0).setCollisionGroups(FILTER.static));
      c._shape = null; t.colliders.push(c); m.heights = null;
      return;
    }
    const s = m.solid.pop();
    if (s) t.colliders.push(P.addTrimesh(s.vertices, s.indices));
    if (!m.solid.length) { t.msg = null; t.state = STATE.solid; }
  }

  _drop(k) {
    const t = this.tiles.get(k); if (!t) return;
    this.tiles.delete(k);
    for (const mesh of t.meshes || []) { this.group.remove(mesh); mesh.geometry.dispose(); }
    t.recTex?.dispose(); t.wallMat?.dispose(); t.groundTex?.dispose(); for (const m of t.groundMats || []) m.dispose();
    t.lightTex?.dispose(); t.roadMat?.dispose();
    const G = this.game;
    if (t.lamps) G.props?.removeLamps(k);
    if (t.trees) { G.treeColliders?.removeTrees(t.trees); G.veg.removeTrees(t.trees); }
    for (const c of t.colliders || []) this.game.physics.world.removeCollider(c, false);
    const fi = this.farInst.get(k); if (fi !== undefined && t.state >= STATE.shown) this.far.setVisibleAt(fi, true);
    this.stats.freed++;
  }

  /** open water or a pond at (x, z) in a loaded tile (city.isWater past the core's edge); unloaded tiles are land */
  isWater(x, z) {
    const ti = Math.floor(x / T), tj = Math.floor(z / T), w = this.tiles.get(`${ti},${tj}`)?.water; if (!w) return false;
    const k = Math.floor((z - tj * T) / ISLAND_RES) * w.n + Math.floor((x - ti * T) / ISLAND_RES);
    return (w.bits[k >> 3] >> (k & 7) & 1) === 1;
  }

  /** resolves once every tile wanted round (x, z) is solid (a teleport, the load: the ground is there to land on);
   *  meanwhile the frame loop's update streams round (x, z) too, not round where the player still is */
  async settle(x, z, maxMs = 15000) {
    const t0 = performance.now(), pin = this._pin = { x, z };
    this._at.set(x, z); this._plan(x, z);
    try {
      while (performance.now() - t0 < maxMs) {
        this._advance();
        const busy = this._loading || this._want.length || [...this.tiles.values()].some(t => t.state !== STATE.solid);
        if (!busy) return true;
        await new Promise(r => setTimeout(r, 0));
      }
      return false;
    } finally { if (this._pin === pin) this._pin = null; }
  }
}
