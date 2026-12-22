// Local spice on the calendar (Scenes owns it):
//  - "No durians" at every MRT entrance: the station's prohibition sign (no smoking S$1000, no eating or drinking S$500,
//    no flammable goods S$5000 — and no durians, no fine quoted: it is simply not done), lit at night like the MRT logo.
//  - The Hungry Ghost month: from dusk to late a getai at an HDB estate near the camera — a stage of lights with a
//    singer, red plastic chairs with the front row left empty for the spirits, aunties and uncles in the rest, offerings
//    on a folding table, and two metal bins burning joss paper (fire, smoke and embers from the FX pools; spent paper on
//    the ground). One getai at a time, at the nearest estate with a clear 14 m square beside a block.
//  - NDP rehearsal Saturdays (the game starts on one): from 18:45 an RSAF Chinook flies the state flag across Marina
//    Bay, then the Red Lions jump onto the Padang trailing red and white smoke, and fireworks close it over the Float.
// All of it is instanced or merged and shares the crowd's and the street's programs; the people are the crowd's.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mergeStatic } from '../gfx/mergeStatic.js';
import { KINDS } from './streetpieces.js';
import { CROWD_ANIM as A, CROWD_ACC } from '../entities/humanoid/index.js';
import { U } from '../gfx/globals.js';
import { trackInstances } from '../gfx/taa.js';

const rnd = (a, b) => a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];
const yawTo = (dx, dz) => Math.atan2(-dx, -dz);
const ASH = [0.32, 0.3, 0.28], EMBER = [8, 3.5, 0.8], _flame = [6, 2, 0.3]; // (FX colours: emit copies them)
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1), _p = new THREE.Vector3(), _w = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);

function painted(geo, hex) {
  const g = geo.index ? geo.toNonIndexed() : geo, c = new THREE.Color(hex), a = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < a.length; i += 3) { a[i] = c.r; a[i + 1] = c.g; a[i + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.deleteAttribute('uv');
  return g;
}
const at = (geo, x, y, z, rx = 0, ry = 0, rz = 0) => geo.applyMatrix4(_m.compose(_v.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(1, 1, 1)));
const box = (w, h, d, x, y, z, hex, ry = 0) => painted(at(new THREE.BoxGeometry(w, h, d), x, y, z, 0, ry), hex);
const cyl = (r, h, x, y, z, hex, seg = 10) => painted(at(new THREE.CylinderGeometry(r, r, h, seg), x, y, z), hex);
const ellipsoid = (rx, ry, rz, x, y, z, hex) => painted(at(new THREE.SphereGeometry(1, 14, 8).scale(rx, ry, rz), x, y, z), hex);
/** a length `len` from z0 aft of rounded-rectangle section w x h (corner radius r), centred on (x, y) */
function tube(w, h, r, len, x, y, z0, hex) {
  const S = new THREE.Shape(), a = w / 2 - r, b = h / 2 - r;
  S.moveTo(-a, -h / 2); S.lineTo(a, -h / 2); S.quadraticCurveTo(w / 2, -h / 2, w / 2, -b); S.lineTo(w / 2, b); S.quadraticCurveTo(w / 2, h / 2, a, h / 2);
  S.lineTo(-a, h / 2); S.quadraticCurveTo(-w / 2, h / 2, -w / 2, b); S.lineTo(-w / 2, -b); S.quadraticCurveTo(-w / 2, -h / 2, -a, -h / 2);
  return painted(at(new THREE.ExtrudeGeometry(S, { depth: len, bevelEnabled: false, curveSegments: 3 }), x, y, z0), hex);
}
/** the Chinook's tall rear pylon: its side profile (z, y), 2 m wide */
function pylon(hex) {
  const S = new THREE.Shape([[1.8, 3.9], [6.7, 3.9], [6.95, 4.6], [6.9, 6.3], [4.7, 6.4], [3.5, 5.2]].map(([z, y]) => new THREE.Vector2(z, y)));
  return painted(new THREE.ExtrudeGeometry(S, { depth: 2.0, bevelEnabled: false }).rotateY(-Math.PI / 2).translate(1.0, 0, 0), hex);
}
const canvasTex = (w, h, draw) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; };
/** a mesh drawn with the crowd props' instanced program (count 1, or n copies) */
const single = (geo, mat, name, n = 1) => { const m = new THREE.InstancedMesh(geo, mat, n); m.name = name; m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; for (let i = 0; i < n; i++) m.setMatrixAt(i, _m.identity()); return m; };

// ---------------------------------------------------------------------------------------------- the durian sign
function signTexture() {
  return canvasTex(256, 128, (g, W, H) => {
    g.fillStyle = '#f7f7f4'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#0d5a8a'; g.fillRect(0, 0, W, 16); g.fillStyle = '#fff'; g.font = 'bold 11px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('NOT ALLOWED IN THE STATION', W / 2, 8.5);
    const items = [['$1000', 'smoke'], ['$500', 'cup'], ['$5000', 'flame'], ['', 'durian']];
    items.forEach(([fine, what], i) => {
      const cx = 32 + i * 64, cy = 60, r = 25;
      g.save(); g.translate(cx, cy);
      g.fillStyle = '#222';
      if (what === 'smoke') { g.fillRect(-15, -3, 26, 6); g.fillStyle = '#d4782a'; g.fillRect(11, -3, 4, 6); g.strokeStyle = '#555'; g.lineWidth = 2; g.beginPath(); g.moveTo(15, -6); g.quadraticCurveTo(20, -14, 14, -20); g.stroke(); }
      if (what === 'cup') { g.beginPath(); g.moveTo(-9, -12); g.lineTo(9, -12); g.lineTo(6, 13); g.lineTo(-6, 13); g.closePath(); g.fill(); g.fillRect(-1, -20, 2, 8); }
      if (what === 'flame') { g.fillStyle = '#222'; g.beginPath(); g.moveTo(0, -17); g.bezierCurveTo(12, -4, 9, 14, 0, 14); g.bezierCurveTo(-9, 14, -12, -2, 0, -17); g.fill(); }
      if (what === 'durian') {
        g.fillStyle = '#7d8a2e'; g.beginPath(); g.ellipse(0, 2, 14, 12, 0, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#4f5a1c'; for (let k = 0; k < 18; k++) { const a = k / 18 * Math.PI * 2, x = Math.cos(a) * 13, y = 2 + Math.sin(a) * 11; g.beginPath(); g.moveTo(x - Math.sin(a) * 3, y + Math.cos(a) * 3); g.lineTo(x + Math.cos(a) * 5, y + Math.sin(a) * 5); g.lineTo(x + Math.sin(a) * 3, y - Math.cos(a) * 3); g.fill(); }
        g.fillStyle = '#5a4020'; g.fillRect(-1.5, -15, 3, 6);
      }
      g.strokeStyle = '#d6202a'; g.lineWidth = 5; g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.moveTo(-r * 0.7, -r * 0.7); g.lineTo(r * 0.7, r * 0.7); g.stroke();
      g.restore();
      g.fillStyle = '#d6202a'; g.font = fine ? 'bold 14px Arial, sans-serif' : 'bold 11px Arial, sans-serif'; g.fillText(fine || 'No durians', cx, 104);
    });
  });
}

// ---------------------------------------------------------------------------------------------- the getai
function getaiTexture() {
  return canvasTex(256, 128, (g, W, H) => {
    const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, '#7a0c14'); gr.addColorStop(1, '#c41a24');
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    g.strokeStyle = '#f2c14e'; g.lineWidth = 4; g.strokeRect(5, 5, W - 10, H - 10);
    // clouds and a lotus in gold, the title, the sponsors
    g.fillStyle = 'rgba(242,193,78,.35)'; for (const [x, y, r] of [[34, 30, 14], [52, 26, 10], [210, 34, 13], [228, 28, 9], [40, 100, 11], [222, 100, 12]]) { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); }
    g.fillStyle = '#ffd86b'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = 'bold 40px "PingFang SC", "Heiti SC", "Noto Sans CJK SC", sans-serif'; g.fillText('中元歌台', W / 2, 46);
    g.font = 'italic bold 16px Arial, sans-serif'; g.fillText('7th Month Getai · Tonight 7.30 pm', W / 2, 80, W - 16);
    g.font = '10px Arial, sans-serif'; g.fillStyle = '#ffe9b0'; g.fillText('Sponsored by Ah Huat Trading · Tan Clan Association', W / 2, 104);
  });
}
const GETAI_SONGS = ['♪ 爱拼才会赢… (Hokkien, full volume) ♪', '♪ Ai pia chia e iah! ♪', '♪ (a ballad for the departed, in Teochew) ♪', 'Thank you aunties, uncles! Next song for our special guests in the front row!'];
const BIN_TALK = ['Burn more lah, Ah Gong must have enough to spend.', 'This one paper iPhone, latest model.', 'Don\'t sit in the front row, that one not for us.'];

// ---------------------------------------------------------------------------------------------- NDP
function flagTexture() {
  return canvasTex(192, 128, (g, W, H) => {
    g.fillStyle = '#ef3340'; g.fillRect(0, 0, W, H / 2); g.fillStyle = '#ffffff'; g.fillRect(0, H / 2, W, H / 2);
    // the crescent and the five stars in a circle, in the canton
    g.fillStyle = '#fff'; g.beginPath(); g.arc(38, 32, 21, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#ef3340'; g.beginPath(); g.arc(46, 32, 19, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#fff';
    for (let k = 0; k < 5; k++) {
      const a = -Math.PI / 2 + k * Math.PI * 2 / 5, cx = 52 + Math.cos(a) * 9, cy = 32 + Math.sin(a) * 9;
      g.beginPath(); for (let j = 0; j < 10; j++) { const r = j % 2 ? 1.6 : 3.8, b = -Math.PI / 2 + j * Math.PI / 5; g[j ? 'lineTo' : 'moveTo'](cx + Math.cos(b) * r, cy + Math.sin(b) * r); } g.fill();
    }
  });
}
/** a spinning rotor seen as a disc: clear at the hub, faint across the blades' sweep, a darker band at the tips */
function rotorDiscTexture() {
  return canvasTex(128, 128, (g, W) => {
    const r = W / 2, gr = g.createRadialGradient(r, r, 0, r, r, r);
    for (const [t, a] of [[0, 0], [0.06, 0], [0.12, 0.2], [0.8, 0.16], [0.9, 0.3], [0.96, 0.34], [0.985, 0.1], [1, 0]]) gr.addColorStop(t, `rgba(24,26,24,${a})`);
    g.fillStyle = gr; g.fillRect(0, 0, W, W);
  });
}
const FLAG_W = 16, FLAG_H = 10.7, FLAG_NX = 12, FLAG_NY = 8;
const ROTORS = [[0, -6.3, 5.5, 1], [1, 5.9, 6.85, -1]]; // the Chinook's hubs: [instance, z, y, spin]
const NDP_AT = 18.75;                                                     // hour the rehearsal starts (Saturdays)
const SHOW = { jump: 22, fireworks: 92, end: 125 };                        // s into it: the Red Lions jump, fireworks, done
const BAY = new THREE.Vector3(1120, 0, -260);                             // the Float @ Marina Bay (fireworks over the water)
const PADANG = new THREE.Vector3(395, 0, -480);                            // where the Red Lions land

export class LocalSpice {
  constructor(game) {
    this.game = game;
    this.vc = game.peds.life.critters.mat; // (the crowd props' vertex-colour material: one program for all of these)
    this.day = 0; this.lastT = game.sky.time;
    this.buildSigns();
    this.buildGetai();
    this.buildNdp();
  }

  /** the day of the week: 0 = Saturday, the day the game starts (an evening with an NDP rehearsal) */
  get weekday() { return this.day % 7; }

  // ------------------------------------------------------------------------------------------ durian signs
  buildSigns() {
    const g = this.game, stations = g.ambient?.stations || [];
    if (!stations.length) return;
    const tex = signTexture();
    this.signMat = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.25, roughness: 0.5 });
    const post = new THREE.MeshStandardMaterial({ color: 0x9aa1a7, roughness: 0.4, metalness: 0.6 });
    const roots = [];
    for (const st of stations) {
      if (!st.kiosk) continue;
      const grp = new THREE.Group(); grp.position.copy(st.kiosk); grp.rotation.y = st.yaw;
      // left of the way in, opposite the MRT logo's pole, facing the street
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.7, 6), post); p.position.set(-2.55, 0.85, 1.27); // (up to the panel's foot) p.castShadow = true; grp.add(p);
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.52, 0.03), post); back.position.set(-2.55, 1.95, 1.27); back.castShadow = true; grp.add(back);
      for (const side of [1, -1]) {
        const face = new THREE.Mesh(new THREE.PlaneGeometry(0.94, 0.47), this.signMat);
        face.position.set(-2.55, 1.95, 1.27 + side * 0.017); if (side < 0) face.rotation.y = Math.PI; grp.add(face);
      }
      g.scene.add(grp); roots.push(grp);
    }
    mergeStatic(g.scene, roots, 'durianSigns');
  }

  // ------------------------------------------------------------------------------------------ the getai
  buildGetai() {
    const g = this.game, vc = this.vc;
    // stage (local: the audience towards +z), the frame and the speakers
    const red = 0xb3202a, wood = 0x4a3426, steel = 0x8b9096, dark = 0x17181a;
    const parts = [
      box(9, 1.1, 5.4, 0, 0.55, 0, red), box(9.1, 0.06, 5.5, 0, 1.13, 0, wood),
      box(1.4, 0.18, 0.5, 0, 0.09, 3.0, 0x6d6d6d), box(1.4, 0.18, 0.4, 0, 0.27, 2.85, 0x6d6d6d), box(1.4, 0.18, 0.3, 0, 0.45, 2.75, 0x6d6d6d), // steps
      box(9.2, 0.18, 0.18, 0, 6.5, -2.5, steel), box(9.2, 0.18, 0.18, 0, 6.5, 2.6, steel),
      box(0.18, 0.18, 5.2, -4.6, 6.5, 0.05, steel), box(0.18, 0.18, 5.2, 4.6, 6.5, 0.05, steel),
    ];
    for (const x of [-4.6, 4.6]) for (const z of [-2.5, 2.6]) parts.push(box(0.18, 6.5, 0.18, x, 3.25, z, steel));
    for (const x of [-5.4, 5.4]) parts.push(box(1.0, 1.6, 0.9, x, 0.8, 1.8, dark), box(0.9, 1.3, 0.8, x, 2.25, 1.8, dark), box(0.5, 0.5, 0.02, x, 2.3, 2.21, 0x3a3a3a), box(0.6, 0.6, 0.02, x, 1.0, 2.26, 0x3a3a3a));
    // the offerings table in front: oranges, buns, incense
    parts.push(box(1.8, 0.05, 0.75, 0, 0.78, 4.6, 0xc41e2a), box(1.7, 0.74, 0.04, 0, 0.39, 4.97, 0xc41e2a));
    for (const x of [-0.5, -0.25, 0, 0.25, 0.5]) parts.push(painted(at(new THREE.SphereGeometry(0.09, 8, 6), x, 0.89, 4.5), 0xf0901e));
    for (const x of [-0.7, 0.7]) parts.push(painted(at(new THREE.SphereGeometry(0.1, 8, 6), x, 0.88, 4.6), 0xf4e6d0), cyl(0.08, 0.12, x * 0.4, 0.86, 4.75, 0x8a6a3a, 8), cyl(0.006, 0.4, x * 0.4, 1.1, 4.75, 0xc8442a, 3));
    // red plastic stools: 4 rows of 8 (the front row stays empty: it's for the guests nobody sees)
    this.seats = [];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 8; c++) { const x = (c - 3.5) * 1.0, z = 6.2 + r * 1.15; this.seats.push([x, z, r]); parts.push(box(0.38, 0.42, 0.38, x, 0.21, z, 0xd8242c), box(0.42, 0.03, 0.42, x, 0.435, z, 0xe33b3b)); }
    // the joss paper bins (a perforated drum on legs), at the audience's side
    this.bins = [[-6.8, 5.6], [-6.8, 8.2]];
    for (const [x, z] of this.bins) { parts.push(cyl(0.36, 0.8, x, 0.55, z, 0x5b4636, 12), cyl(0.37, 0.04, x, 0.95, z, 0x3d2f24, 12)); for (const k of [0, 2.1, 4.2]) parts.push(box(0.04, 0.16, 0.04, x + Math.cos(k) * 0.3, 0.08, z + Math.sin(k) * 0.3, 0x2a2a2a)); }
    // spent joss paper on the ground round them
    for (let k = 0; k < 26; k++) { const [x, z] = this.bins[k % 2], a = Math.random() * 6.28, r = 0.5 + Math.random() * 1.6; parts.push(painted(at(new THREE.PlaneGeometry(0.16, 0.11), x + Math.cos(a) * r, 0.015, z + Math.sin(a) * r, -Math.PI / 2, 0, Math.random() * 3), pick([0xd9b648, 0xc9a43c, 0xb32a2a, 0xd9b648]))); }
    const stage = single(mergeGeometries(parts), vc, 'getai');
    // the backdrop (lit at night) and the bulbs along the frame (two sets that blink in turn)
    const tex = getaiTexture();
    this.getaiMat = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.4, roughness: 0.6 });
    const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(8.8, 4.4), this.getaiMat); backdrop.position.set(0, 3.4, -2.42); backdrop.receiveShadow = true;
    const backing = single(box(9, 4.6, 0.12, 0, 3.4, -2.5, 0x2a0a0c), vc, 'getaiBacking');
    const bulb = new THREE.SphereGeometry(0.09, 6, 4);
    this.bulbMats = [0xfff0c8, 0xff5fbf].map(c => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 2 }));
    const bulbs = this.bulbMats.map((m, k) => {
      const spots = []; for (let i = 0; i < 46; i++) { const f = i / 46 * 2 * (9.2 + 5.1); spots.push(f < 9.2 ? [-4.6 + f, 2.6] : f < 14.3 ? [4.6, 2.6 - (f - 9.2)] : f < 23.5 ? [4.6 - (f - 14.3), -2.5] : [-4.6, -2.5 + (f - 23.5)]); }
      const mine = spots.filter((_, i) => i % 2 === k), im = new THREE.InstancedMesh(bulb, m, mine.length);
      mine.forEach(([x, z], i) => im.setMatrixAt(i, _m.makeTranslation(x, 6.36, z))); im.frustumCulled = false; im.name = 'getaiBulbs';
      return im;
    });
    this.getai = new THREE.Group(); this.getai.add(stage, backing, backdrop, ...bulbs); this.getai.visible = false; this.getai.name = 'getai';
    g.scene.add(this.getai);
    this.site = null; this.sites = new Map(); this.siteT = 0; this.people = []; this.binT = 0; this.sayT = 0;
    // HDB estates: void-deck chess tables and playgrounds the city builder laid out
    const F = g.city.furniture?.pieces || new Float32Array(0), kinds = new Set([KINDS.indexOf('stoneTable'), KINDS.indexOf('playground')]);
    this.estates = [];
    for (let i = 0; i < F.length / 6; i++) if (kinds.has(F[i * 6]) && !this.estates.some(e => Math.abs(e[0] - F[i * 6 + 1]) < 60 && Math.abs(e[1] - F[i * 6 + 3]) < 60)) this.estates.push([F[i * 6 + 1], F[i * 6 + 3]]);
  }

  /** a clear 14 m square for the stage and its chairs by estate e (the stage's back to the blocks), or null */
  findSite(e) {
    const g = this.game, W = g.peds.walkways;
    const ok = (x, z) => !g.city.isWater(x, z) && !g.safe.insideBuilding(x, z, 0.8) && !W.onRoad(x, z, 1.2) && !g.treeColliders?.trunkNear(x, z, 1.2);
    for (let r = 8; r <= 32; r += 8) for (let k = 0; k < 8; k++) {
      const a = k / 8 * Math.PI * 2 + r, cx = e[0] + Math.cos(a) * r, cz = e[1] + Math.sin(a) * r;
      for (const yaw of [a, a + Math.PI]) {
        const c = Math.cos(yaw), s = Math.sin(yaw);
        let clear = true;
        for (let i = -3; i <= 3 && clear; i++) for (let j = -1; j <= 6 && clear; j++) { const lx = i * 2.3, lz = j * 2.1 - 1.5; clear = ok(cx + lx * c + lz * s, cz - lx * s + lz * c); }
        if (clear) return { x: cx, z: cz, yaw };
      }
    }
    return null;
  }

  updateGetai(dt) {
    const g = this.game, t = g.sky.time, V = g.peds.viewer, on = t >= 19.5 || t < 0.5;
    if ((this.siteT -= dt) <= 0) {
      this.siteT = 1;
      // the nearest estate within reach that has room (looked for once per estate), while nobody sees it go up
      let best = null, bd = 230, look = true; // (one new estate looked at a second: it takes a few ms)
      if (on) for (const e of this.estates) {
        const d = Math.hypot(e[0] - V.x, e[1] - V.z);
        if (d >= bd) continue;
        if (!this.sites.has(e)) { if (!look) continue; look = false; this.sites.set(e, this.findSite(e)); }
        if (this.sites.get(e)) { best = this.sites.get(e); bd = d; }
      }
      if (best !== this.site && (!this.site || !this.seen(this.site)) && (!best || !this.seen(best))) this.place(best);
    }
    if (!this.site) return;
    const night = U.night.value, blink = Math.floor(U.time.value * 2.2) % 2;
    this.getaiMat.emissiveIntensity = 0.3 + night * 0.45; // (lit, not blown out: the bulbs do the glare)
    this.bulbMats[0].emissiveIntensity = 1.2 + night * (blink ? 4 : 1.5); this.bulbMats[1].emissiveIntensity = 1.2 + night * (blink ? 1.5 : 4);
    const S = this.site, d = Math.hypot(S.x - V.x, S.z - V.z);
    if (d > 140) return;
    // joss paper burning: flames, smoke and embers out of the bins
    const fx = g.fx;
    if (fx && (this.binT -= dt) <= 0) {
      this.binT = 0.07;
      const c = Math.cos(S.yaw), s = Math.sin(S.yaw);
      for (const [lx, lz] of this.bins) {
        _p.set(S.x + lx * c + lz * s, 1.0, S.z - lx * s + lz * c);
        // tongues of flame licking up out of the drum's mouth (small, quick, from across it), not one glowing ball
        for (let k = 0; k < 3; k++) { _w.set(_p.x + rnd(-0.22, 0.22), 0.98, _p.z + rnd(-0.22, 0.22)); _v.set(rnd(-0.15, 0.15), rnd(1.6, 2.8), rnd(-0.15, 0.15)); _flame[1] = 1.6 + Math.random() * 1.2; fx.fire.emit(_w, _v, _flame, rnd(0.22, 0.4), rnd(0.18, 0.3), 0.3, 0.9); }
        if (Math.random() < 0.5) { _v.set(rnd(-0.4, 0.4), rnd(1.2, 2), rnd(-0.4, 0.4)); fx.smoke.emit(_p, _v, ASH, rnd(2.5, 4), 0.6, 1.4, 0.3); }
        if (Math.random() < 0.6) { _v.set(rnd(-0.8, 0.8), rnd(2, 4), rnd(-0.8, 0.8)); fx.spark.emit(_p, _v, EMBER, rnd(0.6, 1.2), 0.05, 0.1, 1); }
      }
    }
    if ((this.sayT -= dt) <= 0 && this.people.length) {
      this.sayT = rnd(6, 10);
      const singer = this.people[0];
      if (Math.random() < 0.7) g.bark?.('admire', _p.set(singer.pos.x, 1.1, singer.pos.z), 1, { text: pick(GETAI_SONGS), voice: 'auntie' });
      else if (this.people[1]) g.bark?.('admire', this.people[1].pos, 1, { text: pick(BIN_TALK), voice: 'auntie' });
      if (Math.random() < 0.4) g.audio?.sfx?.('applause', { position: _p.set(S.x, 1, S.z), volume: 0.5 });
      if (singer.anim !== undefined) singer.anim = pick([A.wave, A.cheer, A.talk]);
    }
  }

  seen(S) { const P = this.game.peds; return Math.hypot(S.x - P.viewer.x, S.z - P.viewer.z) < P.view * 1.6 && P.inView(S.x, 1, S.z, 8); }

  /** set the getai up at site S (or take it down: null): the stage, the singer, the audience, the uncle at the bins */
  place(S) {
    const g = this.game, P = g.peds;
    for (const p of this.people) P.remove(p);
    this.people = [];
    this.site = S; this.getai.visible = !!S;
    // the stage, the chairs and the bins take over the car park: nobody parks among the red stools
    g.traffic?.parking.keepClear('getai', S && { x: S.x, z: S.z, yaw: S.yaw, x0: -7.5, x1: 7.5, z0: -4, z1: 13.5 });
    if (!S) return;
    this.getai.position.set(S.x, 0, S.z); this.getai.rotation.y = S.yaw; this.getai.updateMatrixWorld(true);
    const c = Math.cos(S.yaw), s = Math.sin(S.yaw), w = (lx, lz) => [S.x + lx * c + lz * s, S.z - lx * s + lz * c];
    const face = (lx, lz, tx, tz) => { const [x, z] = w(lx, lz), [qx, qz] = w(tx, tz); return yawTo(qx - x, qz - z); };
    // the singer in sequins, centre stage, facing the chairs
    const [sx, sz] = w(0, 0.8), singer = P.addScripted('female', sx, sz, face(0, 0.8, 0, 8), A.wave);
    if (singer) { singer.pos.y = 1.16; const C = singer.look.colors; C.top = C.bottom = pick([0xd4a017, 0xe0218a, 0xc0c0c8]); singer.look.pants = 2; singer.look.pattern = 0; singer.umbrellaTh = 2; this.people.push(singer); }
    // an auntie feeding the bins
    const [bx, bz] = w(this.bins[0][0] + 0.8, this.bins[0][1] + 0.6), auntie = P.addScripted('auntie', bx, bz, face(this.bins[0][0] + 0.8, this.bins[0][1] + 0.6, this.bins[0][0], this.bins[0][1]), A.idle);
    if (auntie) { auntie.look.acc &= ~CROWD_ACC.trolley; auntie.umbrellaTh = 2; this.people.push(auntie); }
    // the audience in rows 2-4, sitting; a few standing at the back
    for (const [lx, lz, row] of this.seats) {
      if (row === 0 || Math.random() > 0.6) continue;
      const [x, z] = w(lx, lz), p = P.addPose({ x, z, yaw: face(lx, lz, lx, 0), anim: 'sit', variant: Math.random() < 0.55 ? 'auntie' : 'uncle' });
      if (p) { p.look.acc &= ~CROWD_ACC.trolley; this.people.push(p); }
    }
    for (let k = 0; k < 4; k++) { const lx = rnd(-4, 4), lz = 11.6 + rnd(0, 1.2), [x, z] = w(lx, lz), p = P.addPose({ x, z, yaw: face(lx, lz, 0, 0), anim: pick(['clap', 'film', 'idle_phone', 'idle']), variant: pick(['uncle', 'auntie', 'male']) }); if (p) this.people.push(p); }
  }

  // ------------------------------------------------------------------------------------------ NDP rehearsal
  buildNdp() {
    const g = this.game, vc = this.vc, olive = 0x4b5443, dark = 0x363b31, glass = 0x1f2a30, tyre = 0x1c1c1c;
    // the RSAF CH-47 Chinook (forward -z): a long fuselage of rounded section with a bulbous cockpit, the low front pylon
    // over the cockpit and the tall rear one with an engine either side of it, sponsons along the lower sides, four
    // fixed wheels, the cabin's row of windows; the flag's cable from the cargo hook
    const nacelle = x => painted(at(new THREE.CylinderGeometry(0.5, 0.42, 3.0, 10), x, 5.0, 5.0, Math.PI / 2), dark);
    const wheel = (x, y, z) => painted(at(new THREE.CylinderGeometry(0.45, 0.45, 0.3, 12), x, y, z, 0, 0, Math.PI / 2), tyre);
    const parts = [
      tube(3.6, 3.3, 0.8, 13.0, 0, 2.35, -6.3, olive),
      ellipsoid(1.8, 1.65, 2.0, 0, 2.35, -6.3, olive),                                              // the cockpit
      painted(at(new THREE.BoxGeometry(2.3, 0.72, 0.1), 0, 3.08, -7.82, 0.8), glass),                // windscreen
      tube(1.5, 1.0, 0.4, 2.2, 0, 4.4, -7.0, olive), ellipsoid(0.75, 0.5, 0.9, 0, 4.4, -7.0, olive), // front pylon
      pylon(olive), nacelle(1.45), nacelle(-1.45),                                                  // rear pylon, engines
      cyl(0.22, 0.7, 0, 5.15, -6.3, dark, 8), cyl(0.24, 0.6, 0, 6.5, 5.9, dark, 8),                 // rotor masts
      tube(0.9, 1.1, 0.4, 7.4, 2.2, 1.3, -2.4, dark), tube(0.9, 1.1, 0.4, 7.4, -2.2, 1.3, -2.4, dark), // sponsons
      painted(at(new THREE.BoxGeometry(3.0, 0.2, 2.0), 0, 0.85, 6.0, -0.3), dark),                  // the ramp
      box(0.15, 0.7, 0.15, 1.1, 0.4, -4.2, dark), box(0.15, 0.7, 0.15, -1.1, 0.4, -4.2, dark), wheel(1.1, 0.1, -4.2), wheel(-1.1, 0.1, -4.2),
      box(0.15, 0.6, 0.15, 2.2, 0.5, 3.6, dark), box(0.15, 0.6, 0.15, -2.2, 0.5, 3.6, dark), wheel(2.2, 0.2, 3.6), wheel(-2.2, 0.2, 3.6),
      box(0.12, 22.3, 0.12, 0, -10.45, 0.4, 0x2a2a2a), // the flag's cable
      box(0.5, 0.5, 0.5, 0, -21.6, 0.4, 0x2a2a2a),     // its weight
    ];
    for (const x of [-1.66, 1.66]) parts.push(box(0.08, 0.6, 1.0, x, 3.0, -6.6, glass));
    for (let k = 0; k < 6; k++) for (const x of [-1.81, 1.81]) parts.push(box(0.06, 0.4, 0.4, x, 2.9, -4.0 + k * 1.6, glass));
    const body = mergeGeometries(parts);
    const blades = mergeGeometries([cyl(0.35, 0.3, 0, 0, 0, dark, 8), ...[0, 1, 2].map(k => painted(at(new THREE.BoxGeometry(0.6, 0.06, 9.0), Math.sin(k * 2.094) * 4.7, 0, Math.cos(k * 2.094) * 4.7, 0, k * 2.094, 0), 0x1d1f1d))]);
    this.heli = single(body, vc, 'chinook'); this.rotors = single(blades, vc, 'chinookRotors', 2);
    // each rotor's blur: a faint disc, darker at the tips (the traffic's headlight pools' program: an instanced, coloured,
    // textured basic material)
    const disc = new THREE.CircleGeometry(9.2, 40).rotateX(-Math.PI / 2);
    this.discs = new THREE.InstancedMesh(mergeGeometries([disc, disc.clone().rotateX(Math.PI)]), new THREE.MeshBasicMaterial({ map: rotorDiscTexture(), transparent: true, depthWrite: false }), 2);
    for (let i = 0; i < 2; i++) this.discs.setColorAt(i, new THREE.Color(1, 1, 1));
    this.discs.name = 'chinookDiscs'; this.discs.frustumCulled = false;
    // the state flag on the cable: front and back faces, waving as it streams behind
    const tex = flagTexture();
    this.flagMat = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.12, roughness: 0.8 });
    const n = (FLAG_NX + 1) * (FLAG_NY + 1), pos = new Float32Array(n * 2 * 3), nor = new Float32Array(n * 2 * 3), uv = new Float32Array(n * 2 * 2), idx = [];
    for (let f = 0; f < 2; f++) for (let j = 0; j <= FLAG_NY; j++) for (let i = 0; i <= FLAG_NX; i++) { const k = f * n + j * (FLAG_NX + 1) + i; uv[k * 2] = i / FLAG_NX; uv[k * 2 + 1] = 1 - j / FLAG_NY; }
    for (let f = 0; f < 2; f++) for (let j = 0; j < FLAG_NY; j++) for (let i = 0; i < FLAG_NX; i++) {
      const a = f * n + j * (FLAG_NX + 1) + i, b = a + 1, c = a + FLAG_NX + 1, d = c + 1;
      if (f === 0) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
    }
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage)); fg.setAttribute('normal', new THREE.BufferAttribute(nor, 3).setUsage(THREE.DynamicDrawUsage)); fg.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); fg.setIndex(idx);
    fg.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 30);
    this.flag = new THREE.Mesh(fg, this.flagMat); this.flag.frustumCulled = false; this.flag.castShadow = true; this.flag.name = 'ndpFlag';
    // the Red Lions' canopies (ram-air, red and white cells)
    const cells = [];
    for (let k = 0; k < 7; k++) { const a = (k - 3) * 0.16; cells.push(painted(at(new THREE.BoxGeometry(0.42, 0.22, 1.25), Math.sin(a) * 2.6, Math.cos(a) * 2.6 - 2.6 + 3.9, 0, 0, 0, -a), k % 2 ? 0xf2f2f2 : 0xd71c24)); }
    for (const s of [-1, 1]) cells.push(painted(at(new THREE.CylinderGeometry(0.006, 0.006, 2.3, 3), s * 0.55, 2.7, 0, 0, 0, s * 0.42), 0x999999));
    this.canopies = single(mergeGeometries(cells), vc, 'redLionCanopies', 6);
    // temporal AA's motion vectors (gfx/taa.js): the Chinook in a box that takes in the flag streaming below it (the
    // flag moves with the helicopter's yaw and place, its wave is slow beside 32 m/s), each rotor in a box of its own,
    // spinning, drawn after the helicopter's so a blade takes its own motion where the boxes overlap
    const flagBox = new THREE.Box3(new THREE.Vector3(-1, -9.5 - FLAG_H, 0.4), new THREE.Vector3(1, -8.9, 0.4 + FLAG_W)).applyMatrix4(_m.makeRotationX(-0.05));
    body.computeBoundingBox(); blades.computeBoundingBox();
    trackInstances(this.heli, body.boundingBox.clone().union(flagBox).expandByScalar(0.3));
    this.rotors.renderOrder = 1;
    trackInstances(this.rotors, blades.boundingBox.clone().expandByScalar(0.08));
    // its navigation lights, red to port and green to starboard on the sponsons' noses, a white strobe on the aft pylon
    // and a red beacon under the belly (what the street sees): at dusk the olive airframe is a dark shape against the
    // sky, the lights what the eye finds. Unlit spheres (the airliners' strobes' program; no light objects), held at a
    // few pixels however far off (updateNdp); the red and green kept under ~2.5 so tone mapping leaves them red and green,
    // not amber and white
    this.navLights = new THREE.Group(); this.navLights.name = 'chinookNavLights';
    for (const [x, y, z, r, g, b] of [[-2.7, 1.6, -2.2, 2.4, 0.03, 0.02], [2.7, 1.6, -2.2, 0.03, 2.2, 0.45], [0, 6.42, 6.7, 8, 8, 8], [0, 0.6, 1.2, 2.8, 0.04, 0.03]]) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b) }));
      m.position.set(x, y, z); this.navLights.add(m);
    }
    this.ndp = new THREE.Group(); this.ndp.add(this.heli, this.rotors, this.discs, this.flag, this.canopies, this.navLights); this.ndp.visible = false; this.ndp.name = 'ndp';
    g.scene.add(this.ndp);
    this.jumpers = []; this.fwT = 0; this.rot = 0;
    // the flypast's line: east to west across the bay, over the Float, on past the Padang
    this.path = [new THREE.Vector3(2200, 95, -150), new THREE.Vector3(BAY.x, 85, BAY.z), new THREE.Vector3(PADANG.x, 90, PADANG.z - 40), new THREE.Vector3(-700, 110, -700)];
  }

  /** the show runs on its own clock once the evening reaches it (s since it began: SHOW) */
  updateNdp(dt) {
    const g = this.game, t = g.sky.time;
    if (!this.ndp.visible) {
      if (this.weekday !== 0 || t < NDP_AT || t > NDP_AT + 0.15 || this.ndpDay === this.day || g.missions?.active) return;
      this.ndpDay = this.day; this.ndp.visible = true; this.showT = 0;
      g.ui?.toast?.('<b>NDP rehearsal</b> tonight over Marina Bay and the Padang. Look up!');
    }
    const run = (this.showT += dt);
    if (run > SHOW.end || g.missions?.active) { this.endNdp(); return; }
    // the Chinook along its line at 32 m/s, the flag streaming behind it
    const k = this.at(run * 32);
    this.heli.visible = this.rotors.visible = this.discs.visible = this.flag.visible = this.navLights.visible = !!k;
    if (k) {
      const { p, yaw } = k;
      this.heli.setMatrixAt(0, _m.compose(p, _q.setFromEuler(_e.set(0.05, yaw, 0, 'YXZ')), _s.set(1, 1, 1))); this.heli.instanceMatrix.needsUpdate = true;
      const L = this.navLights, grow = Math.max(1, p.distanceTo(g.camera.position) / 45);
      L.position.copy(p); L.quaternion.copy(_q);
      for (const m of L.children) m.scale.setScalar(grow);
      L.children[2].visible = run % 1.3 < 0.08; L.children[3].visible = (run + 0.5) % 1 < 0.2; // (the strobe's flash, the beacon's)
      this.rot += dt * 22;
      for (const [i, z, y, dir] of ROTORS) { _v.set(0, y, z).applyEuler(_e.set(0.05, yaw, 0, 'YXZ')).add(p); _m.compose(_v, _q.setFromEuler(_e.set(0.05, yaw + this.rot * dir, 0, 'YXZ')), _s); this.rotors.setMatrixAt(i, _m); this.discs.setMatrixAt(i, _m); }
      this.rotors.instanceMatrix.needsUpdate = this.discs.instanceMatrix.needsUpdate = true;
      this.waveFlag(p, yaw);
      // its twin rotors thudding overhead (the helicopter engine sound, placed on it)
      const snd = this._snd ||= { rpm: 1, throttle: 0.75, speed: 32, position: null }; snd.position = p;
      (this.rotorSound ||= g.audio?.createEngine?.({ type: 'heli' }))?.update(snd);
    } else if (this.rotorSound) { this.rotorSound.dispose(); this.rotorSound = null; }
    this.updateJumpers(dt, run);
    // fireworks over the Float to close the rehearsal
    if (run >= SHOW.fireworks && g.ambient?.fw && (this.fwT -= dt) <= 0) { this.fwT = rnd(0.25, 0.6); g.ambient.fw.launch(_w.set(BAY.x + rnd(-120, 120), rnd(110, 190), BAY.z + rnd(-80, 80))); }
  }

  /** the flypast's place `d` m along its line (and its heading), or null once past the end */
  at(d) {
    for (let i = 0; i < this.path.length - 1; i++) {
      const a = this.path[i], b = this.path[i + 1], L = a.distanceTo(b);
      if (d <= L) return { p: _p.lerpVectors(a, b, d / L), yaw: yawTo(b.x - a.x, b.z - a.z) };
      d -= L;
    }
    return null;
  }

  /** the flag below the helicopter: its hoist on the cable, the fly streaming aft in a travelling wave */
  waveFlag(p, yaw) {
    const A2 = this.flag.geometry.attributes, P = A2.position.array, N = A2.normal.array, n = (FLAG_NX + 1) * (FLAG_NY + 1), T = U.time.value;
    const c = Math.cos(yaw), s = Math.sin(yaw), bx = s, bz = c; // (aft, in the world)
    const top = p.y - 9.5;
    for (let j = 0; j <= FLAG_NY; j++) for (let i = 0; i <= FLAG_NX; i++) {
      const u = i / FLAG_NX, v = j / FLAG_NY, ph = u * 7 - T * 5.5 + v * 0.8, amp = 0.9 * u, wv = Math.sin(ph) * amp, slope = Math.cos(ph) * amp * 7 / FLAG_W;
      const along = u * FLAG_W * (1 - 0.04 * u), side = wv, x = p.x + 0.4 * bx + bx * along + c * side, y = top - v * FLAG_H + u * u * 0.6, z = p.z + 0.4 * bz + bz * along - s * side;
      const nx = c - bx * slope, nz = -s - bz * slope, nl = Math.hypot(nx, nz) || 1;
      for (let f = 0; f < 2; f++) { const k = (f * n + j * (FLAG_NX + 1) + i) * 3, sg = f ? -1 : 1; P[k] = x; P[k + 1] = y; P[k + 2] = z; N[k] = sg * nx / nl; N[k + 1] = 0; N[k + 2] = sg * nz / nl; }
    }
    A2.position.needsUpdate = true; A2.normal.needsUpdate = true;
  }

  /** the Red Lions: out at 600 m over the Padang, canopies open, spiralling down in a stack, red and white smoke */
  updateJumpers(dt, run) {
    const g = this.game, P = g.peds;
    if (run >= SHOW.jump && !this.jumpers.length && !this.jumped) {
      this.jumped = true;
      for (let k = 0; k < 6; k++) {
        const p = P.addScripted('male', PADANG.x, PADANG.z, 0, A.cheer);
        if (!p) continue;
        const C = p.look.colors; C.top = C.bottom = 0xc8161f; C.shoes = 0x111111; C.acc = 0xf2f2f2; p.look.acc = CROWD_ACC.cap; p.look.pattern = 0; p.look.sleeve = 2; p.look.pants = 1; p.umbrellaTh = 2;
        this.jumpers.push({ p, h: 380 + k * 32, a: k * 1.05, r: 55 - k * 3, smoke: k % 2 ? [0.85, 0.85, 0.85] : [0.75, 0.08, 0.1], landed: 0 });
      }
    }
    let n = 0;
    for (const J of this.jumpers) {
      const p = J.p;
      if (J.h > 0) { J.h = Math.max(0, J.h - dt * 8); J.a += dt * 0.35; J.r = Math.max(0, J.r - dt * 0.85); }
      else J.landed += dt;
      const flare = J.h < 4 ? J.h / 4 : 1;
      p.pos.set(PADANG.x + Math.cos(J.a) * J.r * flare, J.h, PADANG.z + Math.sin(J.a) * J.r * flare);
      p.yaw = J.a + Math.PI; p.anim = J.h > 0 ? A.cheer : A.wave;
      if (J.h > 0) {
        this.canopies.setMatrixAt(n++, _m.compose(_v.set(p.pos.x, p.pos.y + 1.2, p.pos.z), _q.setFromAxisAngle(_up, p.yaw), _s));
        if (g.fx && Math.random() < dt * 14) g.fx.smoke.emit(_w.set(p.pos.x, p.pos.y, p.pos.z), _v.set(0, -0.5, 0), J.smoke, 5, 1.2, 1.6, 0.55);
      }
    }
    this.canopies.count = n; this.canopies.visible = n > 0; if (n) this.canopies.instanceMatrix.needsUpdate = true;
  }

  endNdp() {
    const P = this.game.peds;
    for (const J of this.jumpers) P.remove(J.p);
    this.jumpers = []; this.jumped = false;
    this.ndp.visible = false;
    this.rotorSound?.dispose(); this.rotorSound = null;
  }

  update(dt) {
    const t = this.game.sky.time;
    if (t < this.lastT - 6) this.day++; // (the clock went round midnight, or a mission moved it on to the next morning)
    this.lastT = t;
    if (this.signMat) this.signMat.emissiveIntensity = 0.25 + U.night.value * 1.2;
    this.updateGetai(dt);
    this.updateNdp(dt);
  }
}
