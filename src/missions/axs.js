// AXS kiosks: the red-and-white machines by the MRT exits where Singapore pays its bills — here the Fine City counter.
// Walk up to one on foot (it opens when you stand at its screen) to see the cash and the licence, settle a debt the
// cash can't (a Corrective Work Order: three hours picking litter in the orange vest) and, once 24 demerit points have
// suspended the licence, reinstate it: the composition fee and a Basic Theory Test retest. One kiosk per MRT station
// spread over the city (none within 650 m of another), merged into one static mesh per material, with a small collider
// each; blips on the radar (Services lists them, and calls update()).
import * as THREE from 'three';
import { mergeStatic } from '../gfx/mergeStatic.js';
import { SUSPEND_AT } from './finecity.js';

const MAX = 8, SPREAD = 650;       // kiosks, and the least distance between two (m)
const REINSTATE = 500;             // S$: composition + reinstatement fee
const RETEST = 30;                 // S$: what a failed theory test costs
const CWO = { hours: 3, upTo: 1000 }; // a Corrective Work Order writes off this much debt
const USE_R = 0.9, LEAVE_R = 2.6;  // m from the screen: opens there, ready again once the player has walked this far off
const W = 0.74, H = 1.62, D = 0.5; // cabinet

// the Basic Theory Test, as the AXS remembers it: [question, the right answer, the wrong ones]
const BTT = [
  ['A pedestrian is waiting at a zebra crossing. You:', 'Stop and let them cross', ['Sound the horn so they know you are coming', 'Speed up: they will understand']],
  ['Double white lines along the middle of the road mean:', 'No overtaking', ['Overtake twice', 'Free parking, both sides']],
  ['The light ahead turns amber and you can stop safely. You:', 'Stop', ['Go faster: amber means hurry', 'Film it for TikTok']],
  ['A yellow box junction is:', 'Kept clear unless your exit is clear', ['A good place to wait', 'Public art by the LTA']],
  ['You may use the horn:', 'Only to warn of danger', ['When the car in front is slow at a green', 'Near a hospital, to wish the patients well']],
  ['An ERP gantry charges you S$4. The correct response is:', 'Pay, and cry quietly', ['Reverse back under it for a refund', 'Write to the Straits Times Forum']],
];

function faceTextures() {
  const mk = () => { const c = document.createElement('canvas'); c.width = 128; c.height = 256; return [c, c.getContext('2d')]; };
  const [c, g] = mk(), [e, k] = mk();
  // body, the red AXS band, the screen (Traffic Police e-Services), card reader and keypad
  g.fillStyle = '#e9ebee'; g.fillRect(0, 0, 128, 256);
  g.fillStyle = '#d6202a'; g.fillRect(0, 0, 128, 40);
  g.fillStyle = '#fff'; g.font = 'italic 900 30px Arial Black, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('AXS', 64, 21);
  g.fillStyle = '#2a2f36'; g.fillRect(10, 50, 108, 92);
  g.fillStyle = '#0f3b73'; g.fillRect(14, 54, 100, 84);
  g.fillStyle = '#fff'; g.font = 'bold 9px Arial, sans-serif'; g.fillText('TRAFFIC POLICE', 64, 63); g.font = '8px Arial, sans-serif'; g.fillText('e-Services', 64, 73);
  const tiles = [['Pay Fines', '#ffc94a'], ['Licence', '#7fd0ff'], ['CashCard', '#9be37a'], ['Bills', '#ff9ec8']];
  tiles.forEach(([t, col], i) => { const x = 18 + (i % 2) * 48, y = 82 + Math.floor(i / 2) * 26; g.fillStyle = col; g.fillRect(x, y, 44, 22); g.fillStyle = '#0f1b2d'; g.font = 'bold 8px Arial, sans-serif'; g.fillText(t, x + 22, y + 11.5); });
  g.fillStyle = '#3a3f46'; g.fillRect(24, 152, 80, 10); g.fillStyle = '#111'; g.fillRect(30, 156, 68, 2); // card slot
  for (let r = 0; r < 4; r++) for (let q = 0; q < 3; q++) { g.fillStyle = '#c5c9cf'; g.fillRect(40 + q * 17, 170 + r * 14, 14, 11); }
  g.fillStyle = '#9aa0a8'; g.fillRect(20, 232, 88, 12); g.fillStyle = '#444'; g.font = 'bold 7px Arial, sans-serif'; g.fillText('NETS · CashCard · EZ-Link', 64, 238.5);
  // what glows: the logo band and the screen
  k.fillStyle = '#000'; k.fillRect(0, 0, 128, 256);
  k.drawImage(c, 0, 0, 128, 40, 0, 0, 128, 40); k.drawImage(c, 14, 54, 100, 84, 14, 54, 100, 84);
  const tex = cv => { const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t; };
  return [tex(c), tex(e)];
}

export class AxsKiosks {
  constructor(game) {
    this.game = game;
    this.list = [];
    this.busy = false;
    const W2 = game.peds?.walkways, near = [];
    // one by an MRT station's entrance, the stations taken in a fixed order (by name) and spread out
    const stations = [...(game.ambient?.stations || [])].sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const st of stations) {
      if (this.list.length >= MAX || near.some(p => Math.hypot(p.x - st.pos.x, p.z - st.pos.z) < SPREAD)) continue;
      const k = this.spot(st, W2);
      if (k) { this.list.push(k); near.push(st.pos); }
    }
    if (!this.list.length) return;
    const [map, glow] = faceTextures();
    this.faceMat = new THREE.MeshStandardMaterial({ map, emissive: 0xffffff, emissiveMap: glow, emissiveIntensity: 0.35, roughness: 0.45 });
    const body = new THREE.MeshStandardMaterial({ color: 0xdfe2e6, roughness: 0.5, metalness: 0.15 });
    const red = new THREE.MeshStandardMaterial({ color: 0xc8161f, roughness: 0.4, metalness: 0.1 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x2b2f35, roughness: 0.7 });
    const box = (w, h, d, mat, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; return m; };
    const roots = [];
    for (const k of this.list) {
      const g = new THREE.Group(); g.position.set(k.x, 0, k.z); g.rotation.y = k.yaw;
      g.add(box(W + 0.04, 0.07, D + 0.06, dark, 0, 0.035, 0), box(W, H, D, body, 0, H / 2 + 0.07, 0), box(W + 0.08, 0.1, D + 0.16, red, 0, H + 0.12, 0.04));
      for (const s of [-1, 1]) g.add(box(0.035, H, D + 0.02, red, s * (W / 2 + 0.017), H / 2 + 0.07, 0));
      const face = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.08, H - 0.12), this.faceMat); face.position.set(0, H / 2 + 0.07, D / 2 + 0.004); face.receiveShadow = true; g.add(face);
      game.scene.add(g); roots.push(g);
      game.physics.addStatic({ type: 'box', half: [W / 2 + 0.04, (H + 0.17) / 2, D / 2 + 0.04], center: [k.x, (H + 0.17) / 2, k.z], yaw: k.yaw });
    }
    mergeStatic(game.scene, roots, 'axsKiosks');
  }

  /** a place by station st for a kiosk: on the pavement a few metres along from the entrance, set back off the walking
   *  line towards the buildings, its screen to the street — { x, z, yaw, fx, fz (where you stand to use it) } or null */
  spot(st, walk) {
    const g = this.game, sw = g.roadnet.nearestSidewalk(st.pos.x, st.pos.z, 40);
    if (!sw || !walk) return null;
    const tx = sw.toRoad.x, tz = sw.toRoad.z, ax = sw.dir.x, az = sw.dir.z;
    for (const along of [5, -5, 7, -7, 9.5, -9.5]) for (const back of [1.5, 1.1]) {
      const x = sw.pos.x + ax * along - tx * back, z = sw.pos.z + az * along - tz * back, fx = x + tx * (D / 2 + 0.55), fz = z + tz * (D / 2 + 0.55);
      if (Math.hypot(x - st.pos.x, z - st.pos.z) < 4 || !walk.standable(x, z) || !walk.standable(fx, fz)) continue;
      return { x, z, yaw: Math.atan2(tx, tz), fx, fz, ready: true };
    }
    return null;
  }

  /** (the radar shows the near ones, the map all of them) */
  blips() { return this.list.map(k => ({ x: k.x, z: k.z, type: 'shop', label: 'AXS kiosk' })); }

  update() {
    const g = this.game, P = g.player;
    if (this.faceMat) this.faceMat.emissiveIntensity = 0.35 + g.U.night.value * 1.1;
    if (this.busy) return;
    const usable = P.state === 'foot' && !P.vehicle && P.controlsEnabled && !g.missions.active && !g.activities?.busy && P.speed < 2.5;
    for (const k of this.list) {
      const d = Math.hypot(P.position.x - k.fx, P.position.z - k.fz);
      if (d > LEAVE_R) k.ready = true;
      else if (k.ready && usable && d < USE_R && Math.abs(P.position.y) < 1.5) { k.ready = false; this.use(k); return; }
    }
  }

  /** the kiosk's menu: the account as it stands, and what can be done about it */
  async use(k) {
    const g = this.game, F = g.fines, L = F.licence;
    this.busy = true;
    g.input.unlock();
    try {
      g.audio?.sfx?.('ui_select');
      const cash = Math.round(g.money), debt = cash < 0;
      const head = `<b>AXS</b> · Traffic Police e-Services<br><small>Balance <span style="color:${debt ? 'var(--red)' : 'var(--money)'}">${debt ? '−' : ''}S$${Math.abs(cash).toLocaleString('en-SG')}</span>`
        + ` · Licence ${L.suspended ? '<span style="color:var(--red)">SUSPENDED</span>' : 'valid'} · ${L.points} demerit point${L.points === 1 ? '' : 's'}</small>`;
      const opts = [], acts = [];
      if (debt) { opts.push({ label: `Settle the debt: Corrective Work Order · ${CWO.hours} h picking litter (writes off up to S$${CWO.upTo.toLocaleString('en-SG')})` }); acts.push('cwo'); }
      if (L.suspended) { opts.push({ label: `Reinstate licence · S$${REINSTATE} composition + Basic Theory Test retest` }); acts.push('reinstate'); }
      opts.push({ label: debt || L.suspended ? 'Leave' : L.points ? `Leave (${SUSPEND_AT - L.points} points to go. Drive nicely lah.)` : 'Leave (no fines on record. Suspicious.)' }); acts.push('leave');
      const act = acts[await g.ui.choice(head, opts)];
      if (act === 'cwo') await this.workOrder();
      else if (act === 'reinstate') await this.reinstate();
    } finally { g.input.lock(); this.busy = false; }
  }

  /** a Corrective Work Order: the orange vest, a void deck's litter, three hours; the neighbours film it */
  async workOrder() {
    const g = this.game, P = g.player;
    P.controlsEnabled = false;
    await g.ui.fade(true, 600);
    g.ui.subtitle('<i>Corrective Work Order</i> · three hours of litter at a void deck, in the orange vest.', { duration: 2600 });
    await new Promise(r => setTimeout(r, 2200));
    const off = Math.min(CWO.upTo, -Math.round(g.money));
    g.money += off;
    g.sky.time = (g.sky.time + CWO.hours) % 24; g.sky.refreshEnv();
    await g.ui.fade(false, 800);
    P.controlsEnabled = true;
    g.audio?.sfx?.('cash_register');
    g.ui.floater(`+S$${off.toLocaleString('en-US')}`, 'gain');
    g.ui.toast(`S$${off.toLocaleString('en-SG')} of fines worked off. The aunties at the void deck filmed the orange vest.`);
    g.hype?.clip(9000 + Math.random() * 6000, { kind: 'hit', tag: '#cwo', count: 6 });
  }

  /** pay the composition, sit the retest: two questions of the Basic Theory Test, both right to pass */
  async reinstate() {
    const g = this.game, F = g.fines;
    if (g.money < REINSTATE) { g.ui.toast(`Insufficient balance: S$${REINSTATE} needed. AXS accepts NETS, not vibes.`); return; }
    const qs = BTT.slice().sort(() => Math.random() - 0.5).slice(0, 2);
    for (let i = 0; i < qs.length; i++) {
      const [q, right, wrong] = qs[i], opts = [right, ...wrong].sort(() => Math.random() - 0.5);
      const pick = await g.ui.choice(`<b>Basic Theory Test</b> · question ${i + 1} of ${qs.length}<br>${q}`, opts.map(label => ({ label })));
      if (opts[pick] !== right) {
        g.money -= RETEST;
        g.audio?.sfx?.('mission_failed', { volume: 0.6 });
        g.ui.floater(`−S$${RETEST}`);
        g.ui.toast(`Wrong. The answer is "${right}". Retest fee S$${RETEST}: study the handbook and come back lah.`);
        return;
      }
    }
    g.money -= REINSTATE;
    F.reinstate();
    g.audio?.sfx?.('stamp');
    g.ui.floater(`−S$${REINSTATE}`);
    g.ui.splash('LICENCE REINSTATED', '#ffc94a');
    g.ui.toast('Points back to zero. The cameras are still watching.');
  }
}
