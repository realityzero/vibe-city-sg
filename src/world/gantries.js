// LTA's overhead road hardware: ERP gantries (slim dark-grey portals with a sensor box over each lane, the blue ERP
// plate and the amber rate display) at the CBD cordon and on the expressways into town, and the green expressway
// direction boards on gantries before the expressways' splits. Every face is a cell of one shared atlas, so the
// sign faces of the whole city are one draw and the steel is another (mergeStatic).
import * as THREE from 'three';
import { mergeStatic } from '../gfx/mergeStatic.js';
import { U } from '../gfx/globals.js';

// the CBD cordon (charged on the way in), each at the longest at-grade stretch of the road
const ERP_CORDON = ['Shenton Way', 'Robinson Road', 'Cecil Street', 'Anson Road', 'Bras Basah Road', 'Eu Tong Sen Street', 'Raffles Avenue', 'Esplanade Drive', 'Bayfront Avenue', 'Fullerton Road', 'Stamford Road', 'New Bridge Road', 'Victoria Street', 'Nicoll Highway', 'Marina Boulevard'];
// expressway gantries towards the city: [road, near x, near z, heading (x east, z south)]
const ERP_XWAY = [
  ['Ayer Rajah Expressway', -600, 1590, [1, 0]],
  ['Central Expressway', -1460, 380, [1, -1]],
  ['East Coast Parkway', 1410, -300, [0, 1]],
  ['Marina Coastal Expressway', 200, 1500, [1, 0]],
];
const RATES = [1, 2, 3, 4]; // S$, one LED cell each

// the board for traffic heading along each vector: [heading, route code, destinations]
const BOARDS = {
  'Ayer Rajah Expressway': [[[1, 0], 'AYE', 'City · MCE'], [[-1, 0], 'AYE', 'Jurong · Tuas']],
  'Central Expressway': [[[1, -1], 'CTE', 'Ang Mo Kio · Seletar Expy'], [[-1, 1], 'CTE', 'Outram · AYE']],
  'East Coast Parkway': [[[1, -1], 'ECP', 'Changi Airport · Marine Parade'], [[-1, 1], 'ECP', 'Marina Bay · MCE']],
  'Marina Coastal Expressway': [[[1, 0], 'MCE', 'Changi · ECP'], [[-1, 0], 'MCE', 'Tuas · AYE']],
  'Nicoll Highway': [[[1, -1], '', 'Kallang · Stadium'], [[-1, 1], '', 'City Hall · Bras Basah']],
};
const BOARD_LIST = Object.entries(BOARDS).flatMap(([road, b]) => b.map(([h, code, text]) => ({ road, h, code, text })));
const SIGN_BEFORE = 140, SIGN_SPACING = 500; // m before a split; least distance between two boards

// ---- atlas: 1024 x 1024; direction boards in two columns of 512 x 192 (BOARD_LIST order), then a strip of 64 px: the
// ERP plate (160), the rate displays (176 each) and a patch of sensor-box grey. The plates are drawn at their cells'
// proportions (PLATE_H tall), the rate as big as the panel takes it: from the lane it reads at a glance
const AW = 1024, BW = 512, BH = 192, STRIP = 960, ERP_W = 160, RATE_W = 176, PLATE_H = 0.9;
const ERP_CELL = [0, STRIP, ERP_W, 64], GREY_CELL = [ERP_W + RATES.length * RATE_W + 8, STRIP + 8, 48, 48];
const boardCell = k => [(k % 2) * BW, Math.floor(k / 2) * BH, BW, BH];
const rateCell = k => [ERP_W + k * RATE_W, STRIP, RATE_W, 64];
function atlas() {
  const c = document.createElement('canvas'); c.width = c.height = AW; const g = c.getContext('2d', { willReadFrequently: true });
  BOARD_LIST.forEach(({ code, text }, k) => {
    const [x0, y0] = boardCell(k);
    g.fillStyle = '#0b6b3a'; g.fillRect(x0, y0, BW, BH);
    g.strokeStyle = '#fff'; g.lineWidth = 5; g.strokeRect(x0 + 9, y0 + 9, BW - 18, BH - 18);
    let x = x0 + 30;
    g.textBaseline = 'middle';
    if (code) { g.fillStyle = '#fff'; g.fillRect(x0 + 28, y0 + BH / 2 - 36, 118, 72); g.fillStyle = '#0b6b3a'; g.font = 'bold 50px Arial, Helvetica, sans-serif'; g.textAlign = 'center'; g.fillText(code, x0 + 87, y0 + BH / 2 + 2); x = x0 + 166; }
    g.fillStyle = '#fff'; g.textAlign = 'left'; g.font = 'bold 36px Arial, Helvetica, sans-serif';
    const parts = text.split(' · ');
    parts.forEach((t, i) => g.fillText(t, x, y0 + BH / 2 + (i - (parts.length - 1) / 2) * 46, x0 + BW - 64 - x));
    g.font = 'bold 46px Arial, Helvetica, sans-serif'; g.fillText('↑', x0 + BW - 54, y0 + BH - 44);
  });
  { // the ERP plate: white letters on LTA blue
    const [x0, y0, w, h] = ERP_CELL;
    g.fillStyle = '#1452a3'; g.fillRect(x0, y0, w, h); g.strokeStyle = '#fff'; g.lineWidth = 3; g.strokeRect(x0 + 5, y0 + 5, w - 10, h - 10);
    g.fillStyle = '#fff'; g.font = 'bold 46px Arial, Helvetica, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('ERP', x0 + w / 2, y0 + h / 2 + 2, w - 24);
  }
  RATES.forEach((r, k) => { // the rate in amber LED dots on black
    const [x0, y0, w, h] = rateCell(k);
    g.fillStyle = '#121212'; g.fillRect(x0, y0, w, h);
    g.fillStyle = '#ffb21e'; g.font = 'bold 52px "Courier New", monospace'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(`$${r}.00`, x0 + w / 2, y0 + h / 2 + 2, w - 12);
  });
  { const [x0, y0, w, h] = GREY_CELL; g.fillStyle = '#2b2f33'; g.fillRect(x0 - 8, y0 - 8, w + 16, h + 16); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
/** a plane w x h facing +z whose uvs cover atlas cell [x, y, w, h] (canvas pixels, y down) */
function face(w, h, [cx, cy, cw, ch]) {
  const q = new THREE.PlaneGeometry(w, h), uv = q.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (cx + uv.getX(i) * cw) / AW, 1 - (cy + (1 - uv.getY(i)) * ch) / AW);
  return q;
}
/** a box whose every face samples the atlas's grey patch (the sensor boxes: same material as the faces, same draw) */
function greyBox(w, h, d) {
  const b = new THREE.BoxGeometry(w, h, d), uv = b.attributes.uv, [cx, cy, cw, ch] = GREY_CELL;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (cx + 0.5 * cw) / AW, 1 - (cy + 0.5 * ch) / AW);
  return b;
}

// ---------------------------------------------------------------- placement
/** point at arc length s along an edge's polyline: [x, z, y, tx, tz] (y: deck height, 0 on the ground) */
function along(e, s) {
  const p = e.p, n = p.length / 2;
  for (let i = 0; i + 1 < n; i++) {
    const ax = p[i * 2], az = p[i * 2 + 1], bx = p[i * 2 + 2], bz = p[i * 2 + 3], L = Math.hypot(bx - ax, bz - az);
    if (s <= L || i + 2 === n) {
      const f = L ? Math.min(1, Math.max(0, s / L)) : 0, y = e.y ? e.y[i] + (e.y[i + 1] - e.y[i]) * f : 0;
      return [ax + (bx - ax) * f, az + (bz - az) * f, y, (bx - ax) / (L || 1), (bz - az) / (L || 1)];
    }
    s -= L;
  }
}
/** arc length of the point of edge e nearest (x, z), and its distance */
function nearestOn(e, x, z) {
  const p = e.p; let best = Infinity, at = 0, s0 = 0;
  for (let i = 0; i + 3 < p.length; i += 2) {
    const ax = p[i], az = p[i + 1], vx = p[i + 2] - ax, vz = p[i + 3] - az, L2 = vx * vx + vz * vz, L = Math.sqrt(L2);
    const t = L2 ? Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / L2)) : 0, d = Math.hypot(ax + vx * t - x, az + vz * t - z);
    if (d < best) { best = d; at = s0 + t * L; }
    s0 += L;
  }
  return [at, best];
}
const site = (kind, e, s, extra) => { const [x, z, y, dx, dz] = along(e, s); return { kind, name: e.n, x, y, z, dx, dz, hw: e.hw, lanes: e.lf + e.lb, up: !!e.y, ...extra }; };

/**
 * Where the gantries stand, from the road network's edges (roadnet: p, y, a, b, lf, lb, c, n, len, hw):
 * [{ kind: 'erp' | 'sign', name, x, y, z, dx, dz (direction of travel), hw, lanes, up (on a deck), rate | board }]
 */
export function placeGantries(edges) {
  const out = [];
  let k = 0; // (rates dealt in turn: the same city every load)
  for (const name of ERP_CORDON) {
    const es = edges.filter(e => e.n === name && e.len > 60 && !e.y).sort((a, b) => b.len - a.len);
    if (es.length) out.push(site('erp', es[0], es[0].len / 2, { rate: RATES[k++ % RATES.length] }));
  }
  for (const [name, x, z, [hx, hz]] of ERP_XWAY) {
    let best = null;
    for (const e of edges) {
      if (e.n !== name || e.lb) continue;
      const [s, d] = nearestOn(e, x, z), [, , , tx, tz] = along(e, s);
      if (tx * hx + tz * hz > 0 && (!best || d < best.d)) best = { e, s, d };
    }
    if (best && best.d < 120) out.push(site('erp', best.e, Math.min(Math.max(best.s, 15), best.e.len - 15), { rate: RATES[k++ % RATES.length] }));
  }
  // a board SIGN_BEFORE m ahead of every split of an expressway carriageway (one-way ways: traffic runs a -> b) into
  // two or more ways on, back along the way in (across the short ways OSM breaks it into), none within SIGN_SPACING of
  // another; the board is the route carried on (the lowest class, the most lanes)
  const outOf = new Map(), into = new Map(), push = (m, k, e) => (m.get(k) || m.set(k, []).get(k)).push(e);
  for (const e of edges) { push(outOf, e.a, e); push(into, e.b, e); if (e.lb) { push(outOf, e.b, e); push(into, e.a, e); } }
  const signs = [];
  for (const [node, outs] of outOf) {
    const ins = into.get(node) || [];
    if (outs.length < 2 || ins.length !== 1 || ins[0].lb) continue;
    const main = outs.reduce((m, e) => (e.c < m.c || (e.c === m.c && e.lf + e.lb > m.lf + m.lb) ? e : m)), boards = BOARDS[main.n];
    if (!boards || main.c > 1) continue;
    let e = ins[0], need = SIGN_BEFORE;
    while (e.len < need + 15) {
      const back = into.get(e.a) || [];
      if (back.length !== 1 || back[0].lb || (outOf.get(e.a) || []).length !== 1) break;
      need -= e.len; e = back[0];
    }
    const s = site('sign', e, Math.max(15, e.len - need));
    if (signs.some(o => Math.hypot(o.x - s.x, o.z - s.z) < SIGN_SPACING)) continue;
    let bi = 0, bd = -Infinity;
    boards.forEach(([[hx, hz]], i) => { const d = (s.dx * hx + s.dz * hz) / Math.hypot(hx, hz); if (d > bd) { bd = d; bi = i; } });
    s.name = main.n; s.board = BOARD_LIST.findIndex(b => b.road === main.n && b.h === boards[bi][0]);
    signs.push(s);
  }
  return out.concat(signs);
}

// ---------------------------------------------------------------- the gantries
export class Gantries {
  constructor(game) {
    this.game = game;
    this.list = placeGantries(game.roadnet.edges);
    /** the ERP gantries (missions/extras.js charges the player driving under one) */
    this.erp = this.list.filter(G => G.kind === 'erp');
    const steel = new THREE.MeshStandardMaterial({ color: 0x4f565c, metalness: 0.6, roughness: 0.45 });
    this.faceMat = new THREE.MeshStandardMaterial({ map: atlas(), roughness: 0.6, emissive: 0xffffff, emissiveIntensity: 0 });
    this.faceMat.emissiveMap = this.faceMat.map;
    const groups = this.list.map(G => {
      const grp = new THREE.Group(); grp.position.set(G.x, G.y, G.z); grp.rotation.y = Math.atan2(-G.dx, -G.dz);
      // local -z is the direction of travel, +z faces the oncoming traffic; posts on the kerb, or on the parapet of a deck
      const px = G.up ? G.hw - 0.15 : G.hw + 0.5;
      const add = (geo, mat, x, y, z, ry = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.y = ry; m.castShadow = mat === steel; grp.add(m); };
      if (G.kind === 'erp') {
        const top = 5.9;
        for (const sx of [-1, 1]) add(new THREE.BoxGeometry(0.32, top + 0.3, 0.32), steel, sx * px, (top + 0.3) / 2, 0);
        add(new THREE.BoxGeometry(px * 2 + 0.4, 0.42, 0.42), steel, 0, top, 0);
        // a sensor box over the middle of each lane, and the plate and the rate display on the beam (both faces)
        const lw = (G.hw * 2 - 0.6) / G.lanes;
        for (let i = 0; i < G.lanes; i++) add(greyBox(0.42, 0.34, 0.5), this.faceMat, -G.hw + 0.3 + lw * (i + 0.5), top - 0.38, 0);
        for (const side of [1, -1]) {
          const eW = PLATE_H * ERP_W / 64, rW = PLATE_H * RATE_W / 64;
          // (hung just proud of the sensor boxes, which stand out of the beam's faces)
          add(face(eW, PLATE_H, ERP_CELL), this.faceMat, -(eW / 2 + 0.1) * side, top + 0.1, 0.27 * side, side < 0 ? Math.PI : 0);
          add(face(rW, PLATE_H, rateCell(RATES.indexOf(G.rate))), this.faceMat, (rW / 2 + 0.1) * side, top + 0.1, 0.27 * side, side < 0 ? Math.PI : 0);
        }
      } else {
        const w = Math.min(G.hw * 1.5, 8.8), h = w * BH / BW, y = 5.4 + h / 2, postH = y + h / 2 + 0.2;
        for (const sx of [-1, 1]) add(new THREE.BoxGeometry(0.38, postH, 0.38), steel, sx * px, postH / 2, 0);
        for (const dy of [-0.55, 0.55]) add(new THREE.BoxGeometry(px * 2 + 0.5, 0.24, 0.3), steel, 0, y + dy * h * 0.8, 0);
        add(new THREE.BoxGeometry(w + 0.1, h + 0.1, 0.08), steel, 0, y, 0.2); // the board's aluminium back
        add(face(w, h, boardCell(G.board)), this.faceMat, 0, y, 0.25);
      }
      return grp;
    });
    for (const g of groups) game.scene.add(g);
    mergeStatic(game.scene, groups, 'gantries');
    for (const g of groups) if (!g.children.length) game.scene.remove(g);
  }

  // (retroreflective sheeting: a face against the light still reads by day, and the headlamps light it up at night)
  update() { this.faceMat.emissiveIntensity = 0.22 + U.night.value * 0.35; }
}
