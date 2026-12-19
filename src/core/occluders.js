// Occluders in front of the follow camera — tree trunks, bus shelters, lamp posts, traffic-light poles — are cut away.
// A clean cut: no transparency, no dithering, nothing extra to draw. Only what is right in front of the lens qualifies
// (between the camera and the player, or filling the near field), never what stands as deep as he does. A trunk's bark
// is hidden (Vegetation.cutTrees; the crown stays) and a shelter left out (StreetProps.cutShelters), which works hard by
// a wall too, where the near plane has to stay short of the wall; a pole is cut by pushing the near plane just past it,
// never into the subject or the ground along the bottom of the screen.
import { CELL as TREE_CELL } from '../world/treecolliders.js';

const LAMP_CELL = 100;   // props.lampGrid
const TL_R = 0.35;       // traffic-light pole with its pedestrian head
const LAMP_R = 0.16;
const HOLD = 0.25;       // s a cut stays after its occluder leaves the zone (no flicker at the boundary)
const MAX_TREES = 4;     // Vegetation.cutTrees
const SHELTER_R = 0.9;   // a shelter's back panel (4.8 m along the kerb) tested as three posts this thick

/** occluders cut by index (trees, shelters): each stays cut HOLD s after it leaves the zone; `apply` is handed the
 * list whenever it changes */
class CutSet {
  constructor(max, apply) { this.max = max; this.apply = apply; this.t = new Map(); this.list = []; }
  age(dt) { for (const [i, t] of this.t) if (t > dt) this.t.set(i, t - dt); else this.t.delete(i); }
  add(i) { this.t.set(i, HOLD); }
  clear() { if (this.t.size) { this.t.clear(); this.push(); } }
  push() {
    const list = this.list, n = Math.min(this.max, this.t.size);
    let same = list.length === n;
    if (same) for (const i of this.t.keys()) if (!list.includes(i)) { same = false; break; }
    if (same) return;
    list.length = 0;
    for (const i of this.t.keys()) if (list.length < this.max) list.push(i);
    this.apply(list);
  }
}

export class Occluders {
  constructor(game) {
    this.game = game;
    this.near = 0; this.hold = 0;
    this.trees = new CutSet(MAX_TREES, list => game.veg?.cutTrees(list));
    this.shelters = new CutSet(4, list => game.streetProps?.cutShelters(list));
    this.q = {}; // per-call scratch (no closure or object per frame)
  }

  /**
   * Cuts this frame's occluders: the trunks' bark and the shelters, and returns the near-plane distance that clears the
   * poles (0: none).
   * @param cam camera position; f unit view direction; look the point looked at (the subject); groundY under the subject;
   *   halfW the subject's half width; behind how far its near side sits in front of `look`; nearField the depth within
   *   which anything thin in view is cut
   */
  update(dt, cam, f, look, groundY, halfW, behind, nearField) {
    const g = this.game, q = this.q, camera = g.camera, vfov = camera.getEffectiveFOV() * Math.PI / 180, aspect = camera.aspect;
    const sx = look.x - cam.x, sz = look.z - cam.z, sL2 = sx * sx + sz * sz;
    const subj = sx * f.x + (look.y - cam.y) * f.y + sz * f.z;
    // the screen's bottom edge looks down at a = pitch + half the vertical FOV: the plane must stay short of where that
    // ray meets the ground, and an upright pole's lowest visible point (its deepest) is where the same ray crosses it
    const beta = vfov * 0.5, a = Math.asin(Math.max(-1, Math.min(1, -f.y))) + beta, H = cam.y - groundY;
    let limit = subj - behind;
    q.short = limit;
    if (a > 0.02 && H > 0) limit = Math.min(limit, H * Math.cos(beta) / Math.sin(a) * 0.9);
    q.cam = cam; q.f = f; q.groundY = groundY; q.sx = sx; q.sz = sz; q.sL2 = sL2; q.a = a; q.tanA = Math.tan(Math.min(a, 1.5));
    q.tanH = Math.tan(beta) * aspect; q.halfW = halfW; q.nearField = nearField; q.limit = limit; q.need = 0;
    this.trees.age(dt); this.shelters.age(dt);
    if (sL2 > 0.01) {
      const x0 = Math.min(cam.x, look.x) - nearField, x1 = Math.max(cam.x, look.x) + nearField;
      const z0 = Math.min(cam.z, look.z) - nearField, z1 = Math.max(cam.z, look.z) + nearField;
      const veg = g.veg, grid = g.treeColliders?.grid;
      if (veg && grid) {
        for (let gx = Math.floor(x0 / TREE_CELL); gx <= Math.floor(x1 / TREE_CELL); gx++)
          for (let gz = Math.floor(z0 / TREE_CELL); gz <= Math.floor(z1 / TREE_CELL); gz++) {
            const c = grid.get(gx * 100003 + gz); if (!c) continue;
            // (drawn trunks are much wider than their colliders: flared bases, leaning, rain trees up to 0.85 m)
            for (const i of c) if (this.inWay(veg.pos[i * 2], veg.pos[i * 2 + 1], Math.min(1, Math.max(0.4, 0.25 + 0.5 * veg.scale[i])))) this.trees.add(i);
          }
      }
      // bus shelters: the back panel with its ad between the lens and the player, or the lens in under the roof
      const S = g.streetProps?.stops;
      if (S) for (let i = 0; i < S.length; i++) {
        const s = S[i];
        if (s.x < x0 - 3 || s.x > x1 + 3 || s.z < z0 - 3 || s.z > z1 + 3) continue;
        const ux = Math.cos(s.yaw), uz = -Math.sin(s.yaw), nx = Math.sin(s.yaw), nz = Math.cos(s.yaw);
        const lx = (cam.x - s.x) * ux + (cam.z - s.z) * uz, lz = (cam.x - s.x) * nx + (cam.z - s.z) * nz;
        if (Math.abs(lx) < 2.9 && lz > -1.4 && lz < 1.3 && cam.y < 3.2) { this.shelters.add(i); continue; }
        const bx = s.x - nx * 0.95, bz = s.z - nz * 0.95;
        for (let k = -1; k <= 1; k++) if (this.inWay(bx + ux * k * 1.9, bz + uz * k * 1.9, SHELTER_R)) { this.shelters.add(i); break; }
      }
      const P = g.props;
      if (P?.lampGrid && limit > 0.6) {
        for (let gx = Math.floor(x0 / LAMP_CELL); gx <= Math.floor(x1 / LAMP_CELL); gx++)
          for (let gz = Math.floor(z0 / LAMP_CELL); gz <= Math.floor(z1 / LAMP_CELL); gz++) {
            const c = P.lampGrid.get(gx * 100003 + gz); if (!c) continue;
            for (const i of c) { const l = P.lamps[i]; if (l.x > x0 && l.x < x1 && l.z > z0 && l.z < z1 && !(l.y > cam.y)) this.test(l.x, l.z, LAMP_R); } // (a deck's lamps: not from under the deck)
          }
        for (const t of P.tlNear) if (t.x > x0 && t.x < x1 && t.z > z0 && t.z < z1) this.test(t.x, t.z, TL_R);
      }
    }
    this.trees.push(); this.shelters.push();
    if (q.need > 0) { this.near = Math.max(q.need, this.hold > 0 ? Math.min(this.near, limit) : 0); this.hold = HOLD; }
    else if ((this.hold -= dt) <= 0 || this.near > limit) this.near = 0;
    return this.near;
  }

  /** nothing cut (a cutscene's shot, the hand-over from one) */
  clear() {
    this.near = 0; this.hold = 0;
    this.trees.clear(); this.shelters.clear();
  }

  // an upright pole of radius r at (x, z) in the way: ahead of the lens and short of the subject, and between the lens
  // and the subject or so close that it fills a slice of the screen
  inWay(x, z, r) {
    const q = this.q, cam = q.cam, f = q.f;
    const dx = x - cam.x, dz = z - cam.z;
    const t = (dx * q.sx + dz * q.sz) / q.sL2;
    if (t <= 0) return false;
    const dEye = dx * f.x + dz * f.z;
    if (dEye + r + 0.12 > q.short) return false;
    const px = dx - q.sx * t, pz = dz - q.sz * t, lat = Math.sqrt(px * px + pz * pz);
    return (t < 1 && lat < r + q.halfW) || (dEye < q.nearField && lat < dEye * q.tanH + r);
  }

  // a pole in the way: raise the cut past it. All of it when the plane can go that far; otherwise as far as it may, as
  // long as that clears it at eye level (only a stump at the screen's foot stays).
  test(x, z, r) {
    if (!this.inWay(x, z, r)) return;
    const q = this.q, cam = q.cam, f = q.f;
    const dx = x - cam.x, dz = z - cam.z, dEye = dx * f.x + dz * f.z;
    const yLow = q.a > 0 ? Math.max(q.groundY, cam.y - Math.hypot(dx, dz) * q.tanA) : cam.y;
    let cut = dEye + (yLow - cam.y) * f.y + r + 0.12;
    if (cut > q.limit) { if (dEye + r + 0.12 > q.limit) return; cut = q.limit; }
    if (cut > q.need) q.need = cut;
  }
}
