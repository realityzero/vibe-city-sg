// Street furniture around the camera: kopitiam tables and umbrellas, planters, benches, shared bikes, pushcarts, potted
// plants, void-deck stone tables and bicycles, aircon condensers, playgrounds and fitness corners, tents, the squares'
// trees in grates and raised beds, benches, bins, bollards and shelters, a night market's stalls after dark, and the
// hawker centres' stalls, tables, fans and tray returns. The city builder places them (world/worker/streetscape.js);
// each piece's geometry (world/streetpieces.js, a few colour variants per kind) lives once in a BatchedMesh drawn with
// the city's structure material, so all of it is one multi-draw call (and its shadow). Only the pieces near the camera
// are instances, refilled as it moves (like StreetDetail's near pools); playgrounds and fitness corners show from
// further away than a stool.
import * as THREE from 'three';
import { Kit, PIECE, VARIANTS, KINDS, PASAR as STALL, hash } from './streetpieces.js';
import { getSignAtlas, PASAR_FIRST, PASAR_FOOD, SIGN_COLS, SIGN_ROWS } from '../gfx/signAtlas.js';
import { cityColors } from './city.js';
import { U } from '../gfx/globals.js';

const CELL = 64, NEAR = 150, FAR = 420, CAP = 1500;
// (seen from further off: playgrounds, fitness corners, tents, hawker and market stalls, whose lit boards hang from afar)
const BIG = new Set(['playground', 'fitness', 'tent', 'stall', 'pasar'].map(k => KINDS.indexOf(k)));
// the night markets' stalls stand from dusk till late (pedestrians.js gathers shoppers at them, world/scenes.js staffs
// them and queues people up)
const PASAR = KINDS.indexOf('pasar');
export const marketOpen = t => t >= 18.5 && t < 23.5;
/** a market stall's banner (PASAR_FOOD index), -1 for a goods stall; every third food stall's hotplate smokes */
export const stallFood = (x, z, h) => Math.floor(h * STALL.VARIANTS) < STALL.FOOD ? Math.floor(hash(x + 3.1, z - 1.7) * PASAR_FOOD.length) : -1;
const smokes = (x, z) => hash(x - 7.3, z + 2.9) < 1 / 3;

/**
 * The night markets' banners and the dish cards standing on their counters: quads cut from the sign atlas
 * (gfx/signAtlas.js row PASAR_FIRST), one static mesh a market with the durian signs' material type (no program of its
 * own), shown while the markets trade, within the stalls' range
 */
function marketBanners(F) {
  const stalls = [];
  for (let i = 0; i < F.length / 6; i++) if (F[i * 6] === PASAR) stalls.push(i);
  // markets: stalls within 60 m of the first of each
  const markets = [];
  for (const i of stalls) {
    const x = F[i * 6 + 1], z = F[i * 6 + 3];
    let m = markets.find(m => Math.hypot(m.x - x, m.z - z) < 60);
    if (!m) markets.push(m = { x, z, list: [] });
    m.list.push(i);
  }
  const tex = getSignAtlas(), mat = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.55, roughness: 0.5 });
  const cw = 1 / SIGN_COLS, rh = 1 / SIGN_ROWS;
  return markets.map(m => {
    const pos = [], uv = [], nor = [], idx = [];
    const quad = (x, y, z, yaw, lx0, lx1, y0, y1, lz, u0, u1, v0, v1, tilt = 0) => {
      const c = Math.cos(yaw), s = Math.sin(yaw), b = pos.length / 3, nx = s * Math.cos(tilt), ny = Math.sin(tilt), nz = c * Math.cos(tilt);
      for (const [lx, ly, tu, tv] of [[lx0, y0, u0, v1], [lx1, y0, u1, v1], [lx1, y1, u1, v0], [lx0, y1, u0, v0]]) {
        const lzz = lz - (ly - y0) * Math.tan(tilt);
        pos.push(x + lx * c + lzz * s, y + ly, z - lx * s + lzz * c); nor.push(nx, ny, nz); uv.push(tu, tv);
      }
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    };
    let cx = 0, cz = 0;
    for (const i of m.list) {
      const x = F[i * 6 + 1], y = F[i * 6 + 2], z = F[i * 6 + 3], yaw = F[i * 6 + 4], food = stallFood(x, z, F[i * 6 + 5]);
      cx += x / m.list.length; cz += z / m.list.length;
      if (food < 0) continue;
      const cell = PASAR_FIRST + (food >> 1), u0 = (cell % SIGN_COLS) * cw, v0 = (Math.floor(cell / SIGN_COLS) + (food & 1) * 0.5) * rh;
      const { BOARD_Y: by, BOARD_W: bw, BOARD_H: bh } = STALL;
      quad(x, y, z, yaw, -bw / 2, bw / 2, by - bh / 2, by + bh / 2, 1.52, u0, u0 + cw, v0 + 0.02 * rh, v0 + 0.48 * rh);
      // two cards of the dish (the banner's photo) propped on the counter's front edge
      const pu = u0 + (6 / 512) * cw, pv = v0 + (6 / 128) * rh, pw = (52 / 512) * cw, ph = (52 / 128) * rh;
      for (const lx of [0.25, 0.95]) quad(x, y, z, yaw, lx - 0.15, lx + 0.15, 0.77, 1.07, 1.16, pu, pu + pw, pv, pv + ph, 0.3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = 'marketBanners'; mesh.visible = false; mesh.matrixAutoUpdate = false;
    const smoke = m.list.filter(i => stallFood(F[i * 6 + 1], F[i * 6 + 3], F[i * 6 + 5]) >= 0 && smokes(F[i * 6 + 1], F[i * 6 + 3]))
      .map(i => { const c = Math.cos(F[i * 6 + 4]), s = Math.sin(F[i * 6 + 4]); return new THREE.Vector3(F[i * 6 + 1] + 0.55 * c + 0.62 * s, 1.0, F[i * 6 + 3] - 0.55 * s + 0.62 * c); });
    return { mesh, x: cx, z: cz, smoke };
  });
}
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1), UP = new THREE.Vector3(0, 1, 0);

/** a SIMPLE_LAYOUT writer (sv / tri / vc, like the city builder's Geo) collecting one piece */
class Collector {
  constructor() { this.p = []; this.n = []; this.c = []; this.i = []; this.vc = 0; }
  sv(x, y, z, n, col) { this.p.push(x, y, z); this.n.push(n[0], n[1], n[2]); this.c.push(col[0], col[1], col[2]); return this.vc++; }
  tri(a, b, c) { this.i.push(a, b, c); }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', cityColors(this.c));
    g.setIndex(this.i);
    return g;
  }
}

export class StreetFurniture {
  constructor(game) {
    this.game = game;
    const F = game.city.furniture?.pieces || new Float32Array(0);
    this.F = F; this.n = F.length / 6;
    // every kind's variants: geometry id = first[kind] + variant
    const K = new Kit(), geos = [];
    this.first = KINDS.map(kind => {
      const id = geos.length;
      for (let v = 0; v < VARIANTS[kind]; v++) { const c = new Collector(); PIECE[kind](K.at(c, 0, 0, 0, 0), (v + 0.5) / VARIANTS[kind]); geos.push(c.geometry()); }
      return id;
    });
    const nv = geos.reduce((a, g) => a + g.attributes.position.count, 0), ni = geos.reduce((a, g) => a + g.index.count, 0);
    const mesh = this.mesh = new THREE.BatchedMesh(CAP, nv, ni, game.city.mats.struct);
    mesh.name = 'streetFurniture';
    for (const g of geos) { mesh.addGeometry(g); g.dispose(); }
    for (let i = 0; i < CAP; i++) mesh.setVisibleAt(mesh.addInstance(0), false);
    // no culling, per instance or as a whole: a few hundred small pieces near the camera cost the GPU less than
    // testing each one against the frustum every pass costs the CPU
    mesh.frustumCulled = false; mesh.perObjectFrustumCulled = false; mesh.sortObjects = false;
    mesh.castShadow = true; mesh.receiveShadow = true;
    game.scene.add(mesh);
    // pieces by grid cell
    this.grid = new Map();
    for (let i = 0; i < this.n; i++) {
      const k = Math.floor(F[i * 6 + 1] / CELL) * 100003 + Math.floor(F[i * 6 + 3] / CELL);
      let a = this.grid.get(k); if (!a) this.grid.set(k, a = []); a.push(i);
    }
    this.markets = marketBanners(F);
    for (const m of this.markets) game.scene.add(m.mesh);
    this.smokeT = 0;
    this.live = 0; this.at = new THREE.Vector3(1e9, 0, 0); this._cand = []; this.market = marketOpen(game.sky?.time ?? 12);
    const p = game.player?.position || game.camera.position;
    this.refresh(p.x, p.z);
  }

  /** instance the pieces around (x, z): small ones within NEAR, playgrounds and fitness corners within FAR */
  refresh(x, z) {
    const F = this.F, C = this._cand, mesh = this.mesh; C.length = 0;
    for (let gx = Math.floor((x - FAR) / CELL); gx <= Math.floor((x + FAR) / CELL); gx++)
      for (let gz = Math.floor((z - FAR) / CELL); gz <= Math.floor((z + FAR) / CELL); gz++) {
        const a = this.grid.get(gx * 100003 + gz); if (!a) continue;
        for (const i of a) {
          const d2 = (F[i * 6 + 1] - x) ** 2 + (F[i * 6 + 3] - z) ** 2, r = BIG.has(F[i * 6]) ? FAR : NEAR;
          if (d2 < r * r && (F[i * 6] !== PASAR || this.market)) C.push(i, d2);
        }
      }
    // (more than the pool holds: nearest first)
    let order = null;
    if (C.length / 2 > CAP) { order = []; for (let k = 0; k < C.length; k += 2) order.push(k); order.sort((a, b) => C[a + 1] - C[b + 1]); }
    const n = Math.min(CAP, C.length / 2);
    for (let s = 0; s < n; s++) {
      const i = C[order ? order[s] : s * 2], o = i * 6, kind = F[o];
      _q.setFromAxisAngle(UP, F[o + 4]); _m.compose(_p.set(F[o + 1], F[o + 2], F[o + 3]), _q, _s);
      mesh.setGeometryIdAt(s, this.first[kind] + Math.min(VARIANTS[KINDS[kind]] - 1, Math.floor(F[o + 5] * VARIANTS[KINDS[kind]])));
      mesh.setMatrixAt(s, _m);
      if (s >= this.live) mesh.setVisibleAt(s, true);
    }
    for (let s = n; s < this.live; s++) mesh.setVisibleAt(s, false);
    this.live = n; this.at.set(x, 0, z);
    for (const m of this.markets) m.mesh.visible = this.market && Math.hypot(m.x - x, m.z - z) < FAR - 20;
  }

  update() {
    const c = this.game.camera.position, market = marketOpen(this.game.sky.time);
    if (market !== this.market) { this.market = market; this.refresh(c.x, c.z); }
    else if (Math.hypot(c.x - this.at.x, c.z - this.at.z) > 25) this.refresh(c.x, c.z);
    // smoke off every third food stall's hotplate, at the market the camera is at
    const fx = this.game.fx, now = U.time.value;
    if (!market || !fx || now < this.smokeT) return;
    this.smokeT = now + 0.12;
    for (const m of this.markets) if (m.smoke.length && Math.hypot(m.x - c.x, m.z - c.z) < 120) fx.grillSmoke(m.smoke[Math.floor(Math.random() * m.smoke.length)]);
  }
}
