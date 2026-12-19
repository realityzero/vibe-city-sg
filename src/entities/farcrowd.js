// The far crowd: people from the edge of the street crowd's view (entities/pedestrians.js) out to 250 m, so wide shots
// and long streets aren't empty past a hundred metres. A few pixels tall, they need no AI: they walk the vetted
// walkways at their own pace and carry on across the junctions at the ends, drawn as one instanced draw of a
// ~300-triangle body with the street crowd's material and clock (no program of its own, no shadow, no motion vectors:
// a tenth of a pixel a frame out there). Walkers are placed where the camera sees them (one sight ray each) and
// let go once out of the picture, out of range or hidden behind the city. The hand-over is seamless both ways: one
// walking in past the street crowd's view radius becomes one of its people with the same look, pace and step (or, that
// crowd full, turns back), and a street walker going on past the street crowd's keep radius becomes one of these.
import * as THREE from 'three';
import { Crowd, CROWD_ACC, CROWD_ANIM as A, randomLook } from './humanoid/index.js';
import { U } from '../gfx/globals.js';
import { keepLeft } from './walkways.js';

export const OUTER = 250; // m from the camera
const WALK_STRIDE = 1.25, RUN_STRIDE = 3.0; // ground covered per unit of gait cadence by a 1.78 m person (as pedestrians.js)
const _p = new THREE.Vector3(), _d = new THREE.Vector3();
const yawTo = (dx, dz) => Math.atan2(-dx, -dz);

export class FarCrowd {
  constructor(peds, { max }) {
    this.peds = peds; this.game = peds.game; this.max = max;
    this.inner = peds.view; this.outer = OUTER;
    this.crowd = new Crowd(max, { lod: 'far', host: peds.crowd });
    this.crowd.mesh.name = 'farCrowd';
    this.game.scene.add(this.crowd.mesh);
    this.list = [];
    this._o = { x: 0, y: 0, z: 0, yaw: 0, anim: 0, phase: 0, speed: 1, look: undefined };
    this._check = 0; this._frame = 0; // round robin of sight re-tests; which half of the walkers steps this frame
  }

  /** every walker's position (tests count them) */
  each(fn) { for (const w of this.list) fn(w.x, 0, w.z); }

  /** can the camera see a person standing at (x, z)? (in the frustum, not behind the city) */
  _sees(x, z) {
    if (!this.peds.inView(x, 0, z, 1.5)) return false;
    const c = this.game.camera.position; _d.set(x - c.x, 1.3 - c.y, z - c.z); const L = _d.length(); _d.multiplyScalar(1 / L);
    return !this.game.physics.raycast(c, _d, L - 1);
  }

  /** a walker somewhere on the far ring in view (area-uniform); returns the sight rays it cost */
  _spawn() {
    const P = this.peds, V = P.viewer, f = P._fwd, r0 = this.inner, r1 = this.outer;
    const a = Math.atan2(f.y, f.x) + (Math.random() - 0.5) * (P.hfov + 0.2), d0 = Math.sqrt(r0 * r0 + Math.random() * (r1 * r1 - r0 * r0));
    const sn = P.walkways.snap(V.x + Math.cos(a) * d0, V.z + Math.sin(a) * d0, 14);
    if (!sn) return 0;
    const w = sn.w, s = Math.min(w.path.length, Math.max(0, sn.s + (Math.random() - 0.5) * 16));
    let on = 0; for (const o of this.list) if (o.w === w) on++;
    if (on > w.path.length / 12) return 0; // (a walker per 12 m of path at most: no processions)
    w.path.sample(s, _p);
    const d = Math.hypot(_p.x - V.x, _p.z - V.z);
    if (d < r0 || d > r1) return 0;
    if (!this._sees(_p.x, _p.z)) return 1;
    const variant = P.pickVariant(_p.x, _p.z, this.game.sky.time), look = randomLook(Math.floor(Math.random() * 1e6), variant);
    this._add({ variant, look, w, s, dir: Math.random() < 0.5 ? 1 : -1, lat: keepLeft(w), phase: Math.random() * 10, umbrella: false, target: null, ...P.traits(variant, look, true) });
    return 1;
  }

  _add(w) {
    w.slot = -1; w.lag = 0; w.hs = w.look.height / 1.78;
    if (!w.target) this._place(w);
    this.list.push(w);
  }

  /** a street walker gone on past the street crowd's keep radius: one of ours now, if there's room and it's in view */
  take(p) {
    if (this.list.length >= this.max || !p.sw || !this.peds.inView(p.pos.x, 0, p.pos.z, 1.5)) return false;
    this._add({ variant: p.variant, look: p.look, w: p.sw, s: p.s, dir: p.dir, lat: p.lat, speed: p.speed, phase: p.phase, walkAnim: p.walkAnim,
      umbrellaTh: p.umbrellaTh, umbrella: !!p.umbrella, x: p.pos.x, z: p.pos.z, yaw: p.yaw, fx: -Math.sin(p.yaw), fz: -Math.cos(p.yaw), target: p.target ? new THREE.Vector3(p.target.x, 0, p.target.z) : null });
    return true;
  }

  /** where w is on its walk, facing along it */
  _place(w) {
    w.w.path.sample(w.s, _p, _d);
    const fx = _d.x * w.dir, fz = _d.z * w.dir;
    w.x = _p.x - fz * w.lat; w.z = _p.z + fx * w.lat; w.fx = fx; w.fz = fz; w.yaw = yawTo(fx, fz);
  }

  /** the walk ran out: on along the next one (straight across the junction to it, for sidewalks), else back */
  _atEnd(w) {
    const walk = w.w, end = w.s > 0 ? walk.ends[1] : walk.ends[0];
    w.s = Math.max(0, Math.min(walk.path.length, w.s));
    const nx = this.peds.walkways.next(walk, end[0], end[1]);
    if (!nx) { w.dir = -w.dir; return; }
    w.w = nx.w; w.s = nx.s; w.dir = nx.dir; w.lat = keepLeft(nx.w);
    nx.w.path.sample(w.s, _p, _d);
    (w.target ||= new THREE.Vector3()).set(_p.x - _d.z * w.dir * w.lat, 0, _p.z + _d.x * w.dir * w.lat);
  }

  /** move everyone, hand over at the edges, top up towards `target` walkers in view */
  update(dt, target) {
    const P = this.peds, V = P.viewer, L = this.list, crowd = this.crowd, o = this._o, rain = U.rain.value;
    // top up (all at once at a camera cut), sight rays rationed
    for (let k = 0, n = P.seeding ? 80 : 3, rays = P.seeding ? 40 : 1; k < n && rays > 0 && L.length < target; k++) rays -= this._spawn();
    // every other frame a walker is looked at again: hidden behind the city now, it's let go (nobody sees it go)
    const odd = (this._frame = (this._frame + 1) & 1);
    if (odd && L.length && !this._sees(L[this._check = (this._check + 1) % L.length].x, L[this._check].z)) L.splice(this._check, 1);
    let n = 0, kept = 0;
    for (let i = 0; i < L.length; i++) {
      const w = L[i];
      // (half of them stepped a frame, by two frames' worth: a 4 cm step is less than a pixel that far out)
      if (((i + odd) & 1) === 0) {
        w.lag += dt;
      } else if (w.target) {
        const dx = w.target.x - w.x, dz = w.target.z - w.z, l = Math.hypot(dx, dz), step = w.speed * (dt + w.lag); w.lag = 0;
        if (l <= step) { w.target = null; this._place(w); }
        else { w.fx = dx / l; w.fz = dz / l; w.x += w.fx * step; w.z += w.fz * step; w.yaw = yawTo(w.fx, w.fz); }
      } else {
        w.s += w.dir * w.speed * (dt + w.lag); w.lag = 0;
        if (w.s < 0 || w.s > w.w.path.length) this._atEnd(w);
        if (!w.target) this._place(w);
      }
      const vx = w.x - V.x, vz = w.z - V.z, d = Math.hypot(vx, vz);
      if (d > this.outer + 15 || !P.inView(w.x, 0, w.z, 1.5)) { w.slot = -1; continue; }
      // umbrellas up and down with the rain, each at their own threshold (as in the street crowd)
      const umb = rain > w.umbrellaTh;
      if (umb !== w.umbrella && (umb || rain < w.umbrellaTh * 0.6)) {
        w.umbrella = umb; w.slot = -1;
        if (umb) { w.look.acc |= CROWD_ACC.umbrella; w.look.colors.acc2 = w.look.umbrellaColor; } else w.look.acc &= ~CROWD_ACC.umbrella;
      }
      const anim = w.walkAnim === A.walk_phone && w.umbrella ? A.walk : w.walkAnim;
      o.x = w.x; o.z = w.z; o.yaw = w.yaw; o.anim = anim; o.phase = w.phase; o.speed = w.speed / ((anim === A.run ? RUN_STRIDE : WALK_STRIDE) * w.hs);
      o.look = undefined; if (w.slot !== n) { o.look = w.look; w.slot = n; }
      crowd.set(n++, o);
      // come in past the street crowd's view: drawn here this frame, one of its people from the next (or, that crowd
      // full, back the way it came)
      if (d < this.inner && vx * w.fx + vz * w.fz < 0) {
        if (P.adopt(w)) continue;
        if (!w.target) w.dir = -w.dir;
      }
      L[kept++] = w;
    }
    L.length = kept;
    crowd.setCount(n);
    crowd.sync();
  }
}
