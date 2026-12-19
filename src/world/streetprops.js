// Street dressing: Chinatown red lantern strings across the shophouse streets, bus shelters at every OSM bus stop
// (with glowing ad panels at night), all instanced.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { U } from '../gfx/globals.js';
import { mergeStatic } from '../gfx/mergeStatic.js';
import { FILTER } from '../physics/physics.js';
import { DISTRICTS } from '../ui/districts.js';
import { cityColors } from './city.js';

const CHINATOWN = /^(Pagoda Street|Temple Street|Smith Street|Trengganu Street|Sago Street|Mosque Street|Erskine Road|Club Street|Ann Siang Road|Keong Saik Road|Bukit Pasoh Road)$/;
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(1, 1, 1), _p = new THREE.Vector3();

// instances kept only between r0 and `radius` from the camera (refilled when the camera has moved); several meshes
// can share one set (same transforms)
class NearSet {
  constructor(meshes, radius, r0 = 0) { this.meshes = meshes; this.radius = radius; this.r0 = r0; this.x = []; this.z = []; this.m = []; this.at = new THREE.Vector3(1e9, 0, 0); this.left = null; for (const im of meshes) { im.count = 0; im.frustumCulled = false; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); } }
  add(x, z, m) { this.x.push(x); this.z.push(z); this.m.push(m.toArray(new Float32Array(16))); }
  /** leaves these items out (indices in the order added; none: null) from the next refresh on */
  leaveOut(list) { this.left = list?.length ? new Set(list) : null; this.at.set(1e9, 0, 0); }
  refresh(cam) {
    if (Math.hypot(cam.x - this.at.x, cam.z - this.at.z) < 25) return;
    this.at.copy(cam);
    const R2 = this.radius * this.radius, r2 = this.r0 * this.r0; let n = 0;
    const arrs = this.meshes.map(im => im.instanceMatrix.array);
    for (let i = 0; i < this.x.length; i++) { const d2 = (this.x[i] - cam.x) ** 2 + (this.z[i] - cam.z) ** 2; if (d2 < R2 && d2 >= r2 && !this.left?.has(i)) { for (const a of arrs) a.set(this.m[i], n * 16); n++; } }
    for (const im of this.meshes) { im.count = n; const a = im.instanceMatrix; a.clearUpdateRanges(); a.addUpdateRange(0, Math.max(16, n * 16)); a.needsUpdate = true; }
  }
}

function colorGeo(geo, hex) {
  const g = geo.index ? geo.toNonIndexed() : geo; const c = new THREE.Color(hex);
  const a = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < a.length; i += 3) { a[i] = c.r; a[i + 1] = c.g; a[i + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.deleteAttribute('uv'); return g;
}
// a bus shelter's two lit panels side by side: the ad (256 x 512) and the LTA service guide beside it (128 x 512): the
// operators' bar, the stop's code, its services, each with a number box and the stops it serves on a route line
const AD_W = 256, GUIDE_W = 128;
function adTexture() {
  const W = AD_W + GUIDE_W, c = document.createElement('canvas'); c.width = W; c.height = 512; const g = c.getContext('2d', { willReadFrequently: true });
  const ads = [['#ff3fa4', 'KOPI.AI', 'knows your order\nbefore you do'], ['#2fe6ff', 'CHOPECHAIN', 'tissue packets\nare over'], ['#ffd23f', 'DURIANDASH', '15 min. by drone.\nsorry neighbours'], ['#7dff6a', 'WEHUSTLE', 'hot desks\ncold brew'], ['#ff6a3d', 'SNATCH', 'rides. food.\nvibes.']];
  const [col, title, sub] = ads[Math.floor(Math.random() * ads.length)];
  const gr = g.createLinearGradient(0, 0, 0, 512); gr.addColorStop(0, '#120822'); gr.addColorStop(1, col); g.fillStyle = gr; g.fillRect(0, 0, AD_W, 512);
  g.fillStyle = '#fff'; g.font = 'bold 40px Arial'; g.textAlign = 'center'; g.fillText(title, 128, 120);
  g.font = '22px Arial'; sub.split('\n').forEach((l, i) => g.fillText(l, 128, 170 + i * 30));
  g.strokeStyle = col; g.lineWidth = 8; g.strokeRect(8, 8, 240, 496);
  const x0 = AD_W;
  g.fillStyle = '#f4f4f0'; g.fillRect(x0, 0, GUIDE_W, 512);
  g.fillStyle = '#5b2a86'; g.fillRect(x0, 0, GUIDE_W / 2, 34); g.fillStyle = '#d42e12'; g.fillRect(x0 + GUIDE_W / 2, 0, GUIDE_W / 2, 34);
  g.fillStyle = '#fff'; g.font = 'bold 13px Arial'; g.fillText('SBS', x0 + 32, 22); g.fillText('SMRT', x0 + 96, 22);
  g.fillStyle = '#1c1c1c'; g.font = 'bold 15px Arial'; g.fillText('STOP 07319', x0 + 64, 56);
  ['2', '12', '33', '51', '61', '124', '147', '961'].forEach((n, i) => {
    const y = 72 + i * 52;
    g.fillStyle = i % 3 === 2 ? '#d42e12' : '#5b2a86'; g.fillRect(x0 + 6, y, 44, 30);
    g.fillStyle = '#fff'; g.font = 'bold 18px Arial'; g.fillText(n, x0 + 28, y + 22);
    g.fillStyle = '#9a9a96'; g.fillRect(x0 + 58, y + 14, 62, 3);
    for (let k = 0; k < 4; k++) { g.fillStyle = '#1c1c1c'; g.beginPath(); g.arc(x0 + 60 + k * 19, y + 15, 3.5, 0, 7); g.fill(); g.fillRect(x0 + 56 + k * 19, y + 24, 12, 3); }
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// expressway direction signs (green, white text, route shields)
const XWAY = {
  'Ayer Rajah Expressway': [['AYE', 'Jurong · Tuas · Keppel'], ['AYE', 'City · Marina Coastal Expy']],
  'Central Expressway': [['CTE', 'Ang Mo Kio · Seletar Expy'], ['CTE', 'Chinatown · Outram']],
  'East Coast Parkway': [['ECP', 'Changi Airport · Marine Parade'], ['ECP', 'City · Marina Bay']],
  'Marina Coastal Expressway': [['MCE', 'Tuas · Keppel Viaduct'], ['MCE', 'Changi · ECP']],
  'Nicoll Highway': [['', 'Kallang · Stadium'], ['', 'City Hall · Bras Basah']],
  'Kallang Paya Lebar Expressway': [['KPE', 'Tampines · Paya Lebar'], ['KPE', 'City · ECP']],
};
function signTexture(code, text) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 192; const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#0b6b3a'; g.fillRect(0, 0, 512, 192);
  g.strokeStyle = '#fff'; g.lineWidth = 6; g.strokeRect(8, 8, 496, 176);
  let x = 30;
  if (code) { g.fillStyle = '#fff'; g.fillRect(28, 46, 120, 70); g.fillStyle = '#0b6b3a'; g.font = 'bold 54px Arial'; g.textAlign = 'center'; g.fillText(code, 88, 102); x = 170; }
  g.fillStyle = '#fff'; g.textAlign = 'left'; g.font = 'bold 36px Arial';
  const parts = text.split(' · ');
  parts.forEach((t, i) => g.fillText(t, x, 70 + i * 46));
  g.font = 'bold 44px Arial'; g.fillText('↑', 470, 160);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

export class StreetProps {
  constructor(game) {
    this.game = game;
    this.signMats = [];
    this.meshes = [];
    const scene = game.scene, data = game.city.data;
    // ---------------- lantern strings: tied facade to facade across the street (a span with no wall within reach on
    // either side is left out), clear of the street trees' crowns
    const lanterns = [], wire = [];
    const P = game.physics, veg = game.veg, tc = game.treeColliders;
    const treeNear = (x, z, r) => {
      if (!tc || !veg) return false;
      for (let gx = Math.floor((x - r) / 40); gx <= Math.floor((x + r) / 40); gx++) for (let gz = Math.floor((z - r) / 40); gz <= Math.floor((z + r) / 40); gz++)
        for (const i of tc.grid.get(gx * 100003 + gz) || []) if (Math.hypot(veg.pos[i * 2] - x, veg.pos[i * 2 + 1] - z) < r) return true;
      return false;
    };
    // a string from (x0, z0) to (x1, z1) at height y: lanterns every ~1.5 m on a sagging wire, a light pool under
    // every third one in the street-light map — faint: paper lanterns light little, and the strings' pools overlap into
    // one even field (at a street lamp's strength they lit a whole lantern street, walls and all, like day)
    const LM = game.props?.light;
    const hang = (x0, z0, x1, z1, y) => {
      const span = Math.hypot(x1 - x0, z1 - z0), n = Math.max(3, Math.round(span / 1.5)), sag = Math.min(0.9, span * 0.06);
      for (let k = 1; k < n; k++) if (treeNear(x0 + (x1 - x0) * k / n, z0 + (z1 - z0) * k / n, 3.5)) return false;
      for (let k = 0; k <= n; k++) {
        const t = k / n, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t, h = y - Math.sin(t * Math.PI) * sag;
        wire.push(x, h, z);
        if (k > 0 && k < n) { lanterns.push(x, h - 0.45, z); if (LM && k % 3 === 0) LM.add(x, z, 5.5, 0.08); }
      }
      wire.push(NaN, NaN, NaN); // (end of a string)
      return true;
    };
    const Y = 6.6;
    for (const r of data.roads) {
      if (!r.n || !CHINATOWN.test(r.n) || r.b) continue;
      const pts = []; for (let i = 0; i < r.p.length; i += 2) pts.push([r.p[i], r.p[i + 1]]);
      const reach = r.w / 2 + 6;
      let acc = 4;
      for (let i = 0; i < pts.length - 1; i++) {
        const [ax, az] = pts[i], [bx, bz] = pts[i + 1]; const dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz); if (L < 1) continue;
        const rx = -dz / L, rz = dx / L;
        for (; acc < L; acc += 7.5) {
          const f = acc / L, cx = ax + dx * f, cz = az + dz * f;
          const hr = P.raycast({ x: cx, y: Y, z: cz }, { x: rx, y: 0, z: rz }, reach, FILTER.static), hl = P.raycast({ x: cx, y: Y, z: cz }, { x: -rx, y: 0, z: -rz }, reach, FILTER.static);
          if (!hr || !hl) continue;
          const a = -hl.toi + 0.05, b = hr.toi - 0.05;
          hang(cx + rx * a, cz + rz * a, cx + rx * b, cz + rz * b, Y);
        }
        acc -= L;
      }
    }
    const poles = this._squareLanterns(game, hang);
    if (lanterns.length) {
      const body = new THREE.SphereGeometry(0.32, 8, 6); body.scale(1, 1.18, 1);
      const capT = new THREE.CylinderGeometry(0.16, 0.2, 0.08, 8, 1, true); capT.translate(0, 0.38, 0);
      const capB = capT.clone(); capB.translate(0, -0.76, 0);
      const tassel = new THREE.CylinderGeometry(0.03, 0.06, 0.35, 4, 1, true); tassel.translate(0, -0.6, 0);
      // two groups: the paper (lit from inside) and the gold caps and tassel (lit only from outside). Both materials are
      // plain vertex-coloured standard ones: one shared program, the emissive is a uniform
      const trim = mergeGeometries([colorGeo(capT, 0xd8a52a), colorGeo(capB, 0xd8a52a), colorGeo(tassel, 0xffcf40)]);
      const geo = mergeGeometries([colorGeo(body, 0xd4141a), trim], true);
      this.lanternMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, emissive: 0xff0805, emissiveIntensity: 0.12 });
      const trimMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 });
      const im = new THREE.InstancedMesh(geo, [this.lanternMat, trimMat], lanterns.length / 3);
      // far lanterns (a few pixels): a plain low-poly red ball with the gold rim colour baked in
      const farGeo = colorGeo(new THREE.SphereGeometry(0.34, 5, 4).scale(1, 1.18, 1), 0xd4141a);
      const imFar = new THREE.InstancedMesh(farGeo, this.lanternMat, lanterns.length / 3);
      this.lanternSet = new NearSet([im], 110); this.lanternFar = new NearSet([imFar], 420, 110);
      for (let i = 0; i < lanterns.length / 3; i++) { _q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), i * 0.7); _p.set(lanterns[i * 3], lanterns[i * 3 + 1], lanterns[i * 3 + 2]); _m.compose(_p, _q, _s); this.lanternSet.add(_p.x, _p.z, _m); this.lanternFar.add(_p.x, _p.z, _m); }
      imFar.castShadow = false; imFar.receiveShadow = true; scene.add(imFar); this.meshes.push(imFar);
      im.castShadow = false; im.receiveShadow = true;
      scene.add(im);
      // the wire: a 4 cm triangular tube (a 1 px line vanished on a phone), in the city's structure material
      const pos = [], nor = [], col = [], c = new THREE.Color(0x2a1a10), w = 0.02;
      const side = [[0, w * 1.6], [-w * 1.4, -w * 0.8], [w * 1.4, -w * 0.8]];
      for (let i = 0; i + 5 < wire.length; i += 3) {
        const x0 = wire[i], y0 = wire[i + 1], z0 = wire[i + 2], x1 = wire[i + 3], y1 = wire[i + 4], z1 = wire[i + 5];
        if (x0 !== x0 || x1 !== x1) continue;
        const L = Math.hypot(x1 - x0, z1 - z0) || 1, hx = -(z1 - z0) / L, hz = (x1 - x0) / L; // horizontal, across the wire
        for (let k = 0; k < 3; k++) {
          const [u0, v0] = side[k], [u1, v1] = side[(k + 1) % 3], nu = (u0 + u1) / 2, nv = (v0 + v1) / 2, nl = Math.hypot(nu, nv);
          const q = (x, y, z, u, v) => { pos.push(x + hx * u, y + v, z + hz * u); nor.push(hx * nu / nl, nv / nl, hz * nu / nl); col.push(c.r, c.g, c.b); };
          q(x0, y0, z0, u0, v0); q(x1, y1, z1, u0, v0); q(x1, y1, z1, u1, v1);
          q(x0, y0, z0, u0, v0); q(x1, y1, z1, u1, v1); q(x0, y0, z0, u1, v1);
        }
      }
      // the squares' lantern poles: a slim dark post with a cross-arm at the wire (in the wire's mesh)
      const pc = new THREE.Color(0x3a2a20);
      for (const [x, z, yaw] of poles) {
        for (const g of [new THREE.CylinderGeometry(0.06, 0.08, 6.6, 6, 1, true).translate(0, 3.3, 0), new THREE.BoxGeometry(0.8, 0.07, 0.07).translate(0, 6.25, 0)]) {
          g.rotateY(yaw).translate(x, 0, z);
          const gn = g.toNonIndexed(), gp = gn.attributes.position.array, gnn = gn.attributes.normal.array;
          for (let i = 0; i < gp.length; i++) { pos.push(gp[i]); nor.push(gnn[i]); }
          for (let i = 0; i < gp.length / 3; i++) col.push(pc.r, pc.g, pc.b);
        }
      }
      const lg = new THREE.BufferGeometry();
      lg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); lg.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); lg.setAttribute('color', cityColors(col));
      const ls = new THREE.Mesh(lg, game.city.mats.structPlain);
      ls.receiveShadow = true; ls.name = 'lanternWire';
      scene.add(ls);
      this.lanterns = { im, ls, n: lanterns.length / 3 }; this.meshes.push(im, ls);
    }
    // ---------------- bus shelters
    const stops = data.pois.filter(p => p.k === 'bus_stop');
    const placed = [];
    for (const st of stops) {
      const sw = game.roadnet.nearestSidewalk(st.x, st.z, 30);
      if (!sw || sw.dist > 12) continue;
      const yaw = Math.atan2(-sw.dir.x, -sw.dir.z);
      // shelter faces the road
      const facing = Math.atan2(sw.toRoad.x, sw.toRoad.z);
      placed.push({ x: sw.pos.x, z: sw.pos.z, yaw: facing, name: st.n });
    }
    this.stops = placed;
    if (placed.length) {
      const parts = [];
      const roof = new THREE.BoxGeometry(5.2, 0.12, 2.0); roof.translate(0, 2.75, -0.2); parts.push(colorGeo(roof, 0x6d7478));
      const fascia = new THREE.BoxGeometry(5.3, 0.32, 0.06); fascia.translate(0, 2.7, 0.82); parts.push(colorGeo(fascia, 0x2e3438));
      for (const x of [-2.4, 2.4]) { const post = new THREE.CylinderGeometry(0.06, 0.06, 2.75, 6); post.translate(x, 1.375, -0.9); parts.push(colorGeo(post, 0x3d4246)); }
      const back = new THREE.BoxGeometry(4.8, 1.9, 0.04); back.translate(0, 1.25, -0.95); parts.push(colorGeo(back, 0x9fb3bd));
      const bench = new THREE.BoxGeometry(3.2, 0.08, 0.45); bench.translate(-0.4, 0.48, -0.65); parts.push(colorGeo(bench, 0x8a6a4a));
      const sign = new THREE.BoxGeometry(0.5, 0.7, 0.05); sign.translate(2.3, 3.2, 0.7); parts.push(colorGeo(sign, 0xf2f2ee));
      const band = new THREE.BoxGeometry(0.52, 0.16, 0.06); band.translate(2.3, 3.47, 0.7); parts.push(colorGeo(band, 0x1a5e3a));
      const pole = new THREE.CylinderGeometry(0.04, 0.04, 3.2, 5); pole.translate(2.3, 1.6, 0.7); parts.push(colorGeo(pole, 0x5a5f63));
      const geo = mergeGeometries(parts);
      const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.3 });
      const im = new THREE.InstancedMesh(geo, mat, placed.length);
      // the ad at one end of the back, the service guide at the other (one texture: see adTexture)
      const panel = (w, h, x, u0, u1) => { const q = new THREE.PlaneGeometry(w, h).translate(x, 1.25, -0.92), uv = q.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, u0 + uv.getX(i) * (u1 - u0)); return q; };
      const adGeo = mergeGeometries([panel(1.1, 1.75, 1.75, 0, AD_W / (AD_W + GUIDE_W)), panel(0.62, 1.7, -1.95, AD_W / (AD_W + GUIDE_W), 1)]);
      this.adMat = new THREE.MeshStandardMaterial({ map: adTexture(), emissive: 0xffffff, emissiveMap: null, emissiveIntensity: 0, roughness: 0.3 });
      this.adMat.emissiveMap = this.adMat.map;
      const ads = new THREE.InstancedMesh(adGeo, this.adMat, placed.length);
      this.shelterSet = new NearSet([im, ads], 600);
      placed.forEach(s => { _q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), s.yaw); _p.set(s.x, 0, s.z); this.shelterSet.add(s.x, s.z, _m.compose(_p, _q, _s)); });
      im.castShadow = true; im.receiveShadow = true;
      scene.add(im, ads);
      this.meshes.push(im, ads);
    }
    this.addGantries();
  }
  /**
   * Lanterns over Chinatown's open squares (the plaza class of the ground mask, off the streets): the square's cells
   * on a 3 m grid, grouped by flood fill; across each square ~300 m² or more, parallel strings every 7.5 m along its
   * long axis and a second set across it, run edge to edge, tied to a facade where one is within reach and to a slim
   * pole where none is. Returns the poles [x, z, yaw].
   */
  _squareLanterns(game, hang) {
    const city = game.city, P = game.physics, data = city.data, poles = [], G = 3, Y = 6.2;
    const ct = DISTRICTS.filter(d => d.name === 'Chinatown').map(d => d.poly);
    if (!ct.length) return poles;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const poly of ct) for (const [x, z] of poly) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
    const W = Math.ceil((x1 - x0) / G), H = Math.ceil((z1 - z0) / G), cell = new Uint8Array(W * H);
    const inCt = (x, z) => ct.some(poly => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, zi] = poly[i], [xj, zj] = poly[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; });
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const x = x0 + (i + 0.5) * G, z = z0 + (j + 0.5) * G;
      if (city.maskAt(x, z, 2) >= 250 && city.maskAt(x, z) > 160 && inCt(x, z)) cell[j * W + i] = 1;
    }
    // (streets keep their own strings: no square cell within a road's half width + 2 m)
    for (const r of data.roads) {
      if (r.b || r.c > 8) continue;
      for (let k = 0; k + 3 < r.p.length; k += 2) {
        const ax = r.p[k], az = r.p[k + 1], bx = r.p[k + 2], bz = r.p[k + 3], hw = r.w / 2 + 2;
        if (Math.max(ax, bx) < x0 - hw || Math.min(ax, bx) > x1 + hw || Math.max(az, bz) < z0 - hw || Math.min(az, bz) > z1 + hw) continue;
        const L = Math.hypot(bx - ax, bz - az);
        for (let t = 0; t <= L; t += G / 2) {
          const x = ax + (bx - ax) * t / (L || 1), z = az + (bz - az) * t / (L || 1);
          for (let j = Math.floor((z - hw - z0) / G); j <= Math.floor((z + hw - z0) / G); j++) for (let i = Math.floor((x - hw - x0) / G); i <= Math.floor((x + hw - x0) / G); i++)
            if (i >= 0 && j >= 0 && i < W && j < H && Math.hypot(x0 + (i + 0.5) * G - x, z0 + (j + 0.5) * G - z) < hw) cell[j * W + i] = 0;
        }
      }
    }
    const at = (x, z) => { const i = Math.floor((x - x0) / G), j = Math.floor((z - z0) / G); return i >= 0 && j >= 0 && i < W && j < H && cell[j * W + i] === 1; };
    const seen = new Uint8Array(W * H), stack = [];
    for (let s = 0; s < W * H; s++) {
      if (cell[s] !== 1 || seen[s]) continue;
      const sq = []; stack.push(s); seen[s] = 1;
      while (stack.length) {
        const c = stack.pop(), i = c % W, j = (c / W) | 0; sq.push(x0 + (i + 0.5) * G, z0 + (j + 0.5) * G);
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const a = i + di, b = j + dj, k = b * W + a; if (a >= 0 && b >= 0 && a < W && b < H && cell[k] === 1 && !seen[k]) { seen[k] = 1; stack.push(k); } }
      }
      if (sq.length / 2 * G * G < 300) continue;
      // the square's axes (principal directions of its cells)
      let cx = 0, cz = 0; const n = sq.length / 2;
      for (let k = 0; k < sq.length; k += 2) { cx += sq[k]; cz += sq[k + 1]; }
      cx /= n; cz /= n;
      let sxx = 0, szz = 0, sxz = 0;
      for (let k = 0; k < sq.length; k += 2) { const dx = sq[k] - cx, dz = sq[k + 1] - cz; sxx += dx * dx; szz += dz * dz; sxz += dx * dz; }
      const th = 0.5 * Math.atan2(2 * sxz, sxx - szz);
      for (const [ux, uz] of [[Math.cos(th), Math.sin(th)], [-Math.sin(th), Math.cos(th)]]) {
        const vx = -uz, vz = ux;
        let vmin = Infinity, vmax = -Infinity, umin = Infinity, umax = -Infinity;
        for (let k = 0; k < sq.length; k += 2) { const dx = sq[k] - cx, dz = sq[k + 1] - cz, u = dx * ux + dz * uz, v = dx * vx + dz * vz; umin = Math.min(umin, u); umax = Math.max(umax, u); vmin = Math.min(vmin, v); vmax = Math.max(vmax, v); }
        for (let v = vmin + 3.75; v < vmax - 2; v += 7.5) {
          // runs of the square along the line
          let run = null;
          for (let u = umin - G; u <= umax + G; u += 1.5) {
            const x = cx + ux * u + vx * v, z = cz + uz * u + vz * v, inside = at(x, z);
            if (inside && run === null) run = u;
            if (!inside && run !== null) {
              if (u - run > 9) {
                // each end: tied to a facade within 6 m beyond the square's edge, else a pole at the edge
                const end = (u0, dir) => {
                  const ex = cx + ux * u0 + vx * v, ez = cz + uz * u0 + vz * v;
                  const hit = P.raycast({ x: ex, y: Y, z: ez }, { x: ux * dir, y: 0, z: uz * dir }, 6, FILTER.static);
                  if (hit) return [ex + ux * dir * (hit.toi - 0.05), ez + uz * dir * (hit.toi - 0.05), null];
                  return [ex, ez, [ex, ez, Math.atan2(vx, vz)]];
                };
                const [ax, az, pa] = end(run, -1), [bx, bz, pb] = end(u - 1.5, 1);
                if (hang(ax, az, bx, bz, Y)) { if (pa) poles.push(pa); if (pb) poles.push(pb); }
              }
              run = null;
            }
          }
        }
      }
    }
    return poles;
  }

  addGantries() {
    const g = this.game, scene = g.scene;
    const steel = new THREE.MeshStandardMaterial({ color: 0x8f969c, metalness: 0.7, roughness: 0.45 });
    const placed = [];
    for (const e of g.roadnet.edges) {
      const signs = XWAY[e.n]; if (!signs || e.len < 260 || e.c > 2) continue;
      if (placed.some(p => Math.hypot(p[0] - e.p[0], p[1] - e.p[1]) < 650)) continue;
      const k = Math.floor(e.p.length / 4) * 2; if (k + 3 >= e.p.length) continue;
      const x = e.p[k], z = e.p[k + 1], dx = e.p[k + 2] - x, dz = e.p[k + 3] - z, L = Math.hypot(dx, dz); if (L < 1) continue;
      const y0 = e.y ? e.y[k / 2] : 0;
      const yaw = Math.atan2(-dx / L, -dz / L);
      const hw = e.hw + 0.8;
      const grp = new THREE.Group(); grp.position.set(x, y0, z); grp.rotation.y = yaw;
      for (const sx of [-1, 1]) { const post = new THREE.Mesh(new THREE.BoxGeometry(0.4, 7.2, 0.4), steel); post.position.set(sx * hw, 3.6, 0); grp.add(post); }
      const beam = new THREE.Mesh(new THREE.BoxGeometry(hw * 2 + 0.6, 0.5, 0.5), steel); beam.position.y = 6.9; grp.add(beam);
      const [code, text] = signs[e.lf >= e.lb ? 0 : 1];
      const mat = new THREE.MeshStandardMaterial({ map: signTexture(code, text), roughness: 0.6, emissive: 0xffffff, emissiveIntensity: 0 });
      mat.emissiveMap = mat.map; this.signMats.push(mat);
      const w = Math.min(hw * 1.6, 9), sign = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 0.375), mat);
      sign.position.set(0, 6.9, 0.28); sign.rotation.y = 0; grp.add(sign);
      // the sign faces oncoming traffic (towards +z in the gantry frame = behind the direction of travel)
      grp.traverse(o => { if (o.isMesh) o.castShadow = true; });
      scene.add(grp);
      this.meshes.push(grp);
      placed.push([x, z]);
    }
    mergeStatic(scene, this.meshes.filter(m => m.isGroup), 'xwayGantries'); // steel in one draw; each sign has its own texture
  }

  /** bus shelters (indices in `stops`) the follow camera is pressed against: left out (core/occluders.js) */
  cutShelters(list) { this.shelterSet?.leaveOut(list); }

  update() {
    const cam = this.game.camera.position;
    this.lanternSet?.refresh(cam); this.lanternFar?.refresh(cam); this.shelterSet?.refresh(cam);
    if (this.lanterns) this.lanterns.ls.visible = this.lanterns.im.count + this.lanternFar.meshes[0].count > 0;
    const n = U.night.value;
    for (const m of this.signMats) m.emissiveIntensity = 0.05 + n * 0.5;
    // lit from inside after dusk, in a red with no green in it: the filmic curve turns any bright red orange (and past
    // ~1.0 at night's exposure, peach), so the paper sits at the top of red instead, brighter than anything round it
    if (this.lanternMat) this.lanternMat.emissiveIntensity = 0.12 + n * 0.6;
    if (this.adMat) this.adMat.emissiveIntensity = 0.25 + n * 1.4;
  }
}
