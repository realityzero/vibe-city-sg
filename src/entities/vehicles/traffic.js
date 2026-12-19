// Instanced renderer for AI traffic: one InstancedMesh per vehicle type (low LOD body incl. lights,
// glass and decals) + one InstancedMesh per wheel style shared by all types, and far stand-ins (a painted box with a
// glasshouse and lamps, scaled to the type: two draws for every far car). Per-instance paint colour and light state live
// in instanced attributes read by the uber material.
import * as THREE from 'three';
import { getTypeAssets, poolTexture } from './model.js';
import { withLampField } from '../../gfx/lampfield.js';
import { VEHICLE_SPECS } from './specs.js';
import { createVehicleMaterial, packLights, vehicleTime, setDecalParams } from './material.js';
import { buildWheelLow, wheelAtlas } from './wheels.js';
import { PartBuilder, box } from './geom.js';
import { trackBodies, motionBounds } from '../../gfx/taa.js';

const _m = new THREE.Matrix4(), _w = new THREE.Matrix4(), _l = new THREE.Matrix4(), _b = new THREE.Matrix4();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const _v = new THREE.Vector3(), _s = new THREE.Vector3();
const ONE = new THREE.Vector3(1, 1, 1), NONE = new THREE.Vector3(), X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0);
const COLLAPSED = new THREE.Matrix4().makeScale(0, 0, 0);
const _c = new THREE.Color();
const lightArr = [0, 0, 0, 0];
const MOTION_MAX = 768; // cars and wheels whose motion vectors one frame draws (the rest reproject like the static world)

// Far stand-ins, 1 m long / wide / tall (front at -z, origin on the ground), scaled per instance to the type's size:
// a car (body, glasshouse, roof, lamps; bikes and vans too: a few pixels at that range) and a double-decker. Each
// stands on four wheel blocks with the dark underbody set back between them (a solid black skirt read as a box on the
// road, not a vehicle).
function farWheels(pb, M, x, z, r, w, l) {
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) pb.add(box(w, 2 * r, l), 'black', { matrix: M.makeTranslation(sx * x, r, sz * z) });
}
function farCar() {
  const pb = new PartBuilder(null), M = new THREE.Matrix4();
  farWheels(pb, M, 0.42, 0.29, 0.23, 0.13, 0.14);
  pb.add(box(0.76, 0.12, 0.8), 'black', { matrix: M.makeTranslation(0, 0.16, 0) });
  pb.add(box(1, 0.36, 1), 'paint', { matrix: M.makeTranslation(0, 0.4, 0) });
  pb.add(box(0.84, 0.3, 0.5), 'glass', { matrix: M.makeTranslation(0, 0.73, 0.04) });
  pb.add(box(0.8, 0.08, 0.42), 'paint', { matrix: M.makeTranslation(0, 0.92, 0.05) });
  for (const x of [-0.3, 0.3]) {
    pb.add(box(0.22, 0.07, 0.02), 'head', { matrix: M.makeTranslation(x, 0.47, -0.505) });
    pb.add(box(0.22, 0.07, 0.02), 'tail', { matrix: M.makeTranslation(x, 0.5, 0.505) });
  }
  return pb.build();
}
function farBus() {
  const pb = new PartBuilder(null), M = new THREE.Matrix4();
  farWheels(pb, M, 0.4, 0.254, 0.115, 0.13, 0.09);
  pb.add(box(0.8, 0.05, 0.85), 'black', { matrix: M.makeTranslation(0, 0.075, 0) });
  pb.add(box(1, 0.9, 1), 'paint', { matrix: M.makeTranslation(0, 0.55, 0) });
  for (const [y, h] of [[0.43, 0.14], [0.77, 0.16]]) pb.add(box(1.01, h, 0.96), 'glass', { matrix: M.makeTranslation(0, y, 0.01) });
  pb.add(box(0.9, 0.5, 0.02), 'glass', { matrix: M.makeTranslation(0, 0.62, -0.505) });
  for (const x of [-0.34, 0.34]) {
    pb.add(box(0.14, 0.04, 0.02), 'head', { matrix: M.makeTranslation(x, 0.16, -0.505) });
    pb.add(box(0.1, 0.06, 0.02), 'tail', { matrix: M.makeTranslation(x, 0.2, 0.505) });
  }
  return pb.build();
}

function shareGeometry(src) {
  const g = new THREE.BufferGeometry();
  for (const k in src.attributes) g.setAttribute(k, src.attributes[k]);
  g.setIndex(src.index);
  g.boundingBox = src.boundingBox; g.boundingSphere = src.boundingSphere;
  return g;
}

class InstancePool {
  constructor(scene, geometry, material, max, { castShadow = true, receiveShadow = true } = {}) {
    this.max = max;
    this.geometry = shareGeometry(geometry);
    this.paint = new THREE.InstancedBufferAttribute(new Float32Array(max * 3).fill(1), 3);
    this.lights = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
    this.paint.setUsage(THREE.DynamicDrawUsage); this.lights.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('iPaint', this.paint);
    this.geometry.setAttribute('iLights', this.lights);
    this.mesh = new THREE.InstancedMesh(this.geometry, material, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = castShadow; this.mesh.receiveShadow = receiveShadow;
    this.owners = new Array(max);       // slot -> owner record
    this.count = 0;
    this.dirty = false;
    scene.add(this.mesh);
  }
  place(slot, m) {
    this.mesh.setMatrixAt(slot, m);
    this.dirty = true;
  }
  alloc(owner) {
    if (this.count >= this.max) return -1;
    const s = this.count++;
    this.owners[s] = owner;
    this.mesh.count = this.count;
    return s;
  }
  /** swap-remove; returns the owner that moved into `slot` (or null) */
  free(slot) {
    const last = --this.count;
    let moved = null;
    if (slot !== last) {
      this.mesh.getMatrixAt(last, _m); this.place(slot, _m);
      for (let i = 0; i < 3; i++) this.paint.array[slot * 3 + i] = this.paint.array[last * 3 + i];
      for (let i = 0; i < 4; i++) this.lights.array[slot * 4 + i] = this.lights.array[last * 4 + i];
      moved = this.owners[last];
      this.owners[slot] = moved;
    }
    this.owners[last] = undefined;
    this.mesh.count = this.count;
    this.dirty = true;
    return moved;
  }
  flush() {
    if (!this.dirty) return;
    // upload only the live prefix (pools are sized for the worst case; most slots are empty)
    const n = Math.max(1, this.count);
    for (const a of [this.mesh.instanceMatrix, this.paint, this.lights]) { a.clearUpdateRanges(); a.addUpdateRange(0, n * a.itemSize); a.needsUpdate = true; }
    this.dirty = false;
  }
  dispose() { this.mesh.removeFromParent(); this.geometry.dispose(); }
}

export class TrafficRenderer {
  constructor(scene, { maxPerType = 64, maxWheels = null, maxFar = 160, castShadow = true } = {}) {
    this.scene = scene;
    this.maxPerType = maxPerType;
    this.castShadow = castShadow;
    this.types = new Map();
    this.cars = new Map();
    this.nextId = 1;
    const wa = wheelAtlas().texture();
    const wmat = withLampField(createVehicleMaterial(wa, { instanced: true }));
    const wMax = maxWheels ?? maxPerType * 24;
    this.wheelPools = {
      alloy: new InstancePool(scene, buildWheelLow({ rimRatio: 0.64 }), wmat, wMax, { castShadow: false }),
      steel: new InstancePool(scene, buildWheelLow({ rimRatio: 0.6, steel: true }), wmat, Math.ceil(wMax / 3), { castShadow: false }),
    };
    // far stand-ins share the wheels' material (white atlas texel, no livery decals): no program of their own
    this.farPools = {
      car: new InstancePool(scene, farCar(), wmat, maxFar, { castShadow: false }),
      bus: new InstancePool(scene, farBus(), wmat, Math.ceil(maxFar / 8), { castShadow: false }),
    };
    // headlight pools on the road ahead of the nearest cars at night (no real lights: one additive instanced draw)
    const pg = new THREE.PlaneGeometry(6.5, 13); pg.rotateX(-Math.PI / 2);
    this.poolMax = 12;
    this.pools = new THREE.InstancedMesh(pg, new THREE.MeshBasicMaterial({ map: poolTexture(), transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), this.poolMax);
    this.pools.setColorAt(0, _c.setRGB(1, 1, 1)); // creates instanceColor (per-pool fade) before the program is compiled
    this.pools.count = 0; this.pools.frustumCulled = false; this.pools.renderOrder = 3; this.pools.name = 'trafficHeadPools';
    scene.add(this.pools);
    this.frame = 0; this._lit = [];
    // temporal AA's motion vectors (gfx/taa.js): every car that moved this frame, each in its type's box, then every
    // wheel in a box of its own around its rim, so the spokes reproject through their spin (in the car's box they
    // would take the car's motion alone, and a spinning rim smears); the wheels are drawn last and win where the boxes
    // overlap. The box stays inside the tyre's circle: the arch and the road around it keep the car's motion. Each
    // car and wheel keeps its own last matrix. (The wheels' pool is never culled: it is drawn in every frame the
    // traffic is.)
    const far = { car: motionBounds(this.farPools.car.geometry.boundingBox), bus: motionBounds(this.farPools.bus.geometry.boundingBox) };
    const rim = new THREE.Box3(new THREE.Vector3(-0.6, -0.72, -0.72), new THREE.Vector3(0.6, 0.72, 0.72));
    const each = (f, g) => {
      for (const car of this.cars.values()) f(car, car.pool.mesh.instanceMatrix.array, car.slot * 16);
      for (const car of this.cars.values()) for (const w of car.wheels) g(w, w.pool.mesh.instanceMatrix.array, w.slot * 16);
    };
    const last = (o, a, i) => (o.last ??= a.slice(i, i + 16));
    const keep = () => { const k = (o, a, i) => (o.last ??= new Float32Array(16)).set(a.subarray(i, i + 16)); each(k, k); };
    trackBodies(this.wheelPools.alloy.mesh, MOTION_MAX, {
      commit: keep, restart: keep,
      fill: add => each(
        (car, a, o) => add(a, o, last(car, a, o), 0, car.far ? far[car.type === 'bus' ? 'bus' : 'car'] : car.T.motionBox),
        (w, a, o) => add(a, o, last(w, a, o), 0, rim)),
    });
  }

  _type(type) {
    let T = this.types.get(type);
    if (T) return T;
    const A = getTypeAssets(type, 'low');
    const mat = withLampField(createVehicleMaterial(A.texture, { instanced: true }));
    setDecalParams(mat, A.decal, A.atlas);
    T = { A, pool: new InstancePool(this.scene, A.geometry, mat, this.maxPerType, { castShadow: this.castShadow }), spec: VEHICLE_SPECS[type], motionBox: motionBounds(A.geometry.boundingBox) };
    T.wheelStyle = (A.wheelStyle?.style === 'steel') ? 'steel' : 'alloy';
    this.types.set(type, T);
    return T;
  }

  /** Adds a car — or its far stand-in (`far`); `pool: false` for craft that throw no headlight pool on the road.
   * Returns an id (or -1 if the pool is full). */
  add(type, color, { far = false, pool = true } = {}) {
    const T = this._type(type);
    const body = far ? this.farPools[type === 'bus' ? 'bus' : 'car'] : T.pool;
    const car = { id: this.nextId++, type, T, pool: body, far, lightPool: pool && !far, scale: far ? new THREE.Vector3(T.spec.width, T.spec.height, T.spec.length) : ONE, slot: -1, wheels: [], m: new THREE.Matrix4(), headOn: -1 };
    car.slot = body.alloc(car);
    if (car.slot < 0) return -1;
    const col = color ?? T.A.design?.bodyColor ?? T.spec.colours[Math.floor(Math.random() * T.spec.colours.length)];
    this.setColor(car, col);
    const wp = this.wheelPools[T.wheelStyle];
    if (!far) for (let i = 0; i < T.A.wheels.length; i++) {
      const rec = { car, i, pool: wp, slot: -1 };
      rec.slot = wp.alloc(rec);
      if (rec.slot >= 0) car.wheels.push(rec);
    }
    // park far away until the first setTransform
    _m.makeTranslation(0, -1000, 0);
    body.place(car.slot, _m);
    for (const w of car.wheels) w.pool.place(w.slot, _m);
    this.cars.set(car.id, car);
    return car.id;
  }

  /** A hidden car is drawn collapsed to a point (body, wheels, headlight pool): at once, and by every setTransform
   * after (flush() before the frame is drawn). Shown again, it is drawn by its next setTransform. */
  setHidden(id, hidden) {
    const car = this.cars.get(id);
    if (!car || car.hidden === hidden) return;
    car.hidden = hidden;
    if (!hidden) return;
    car.pool.place(car.slot, COLLAPSED);
    for (const w of car.wheels) w.pool.place(w.slot, COLLAPSED);
  }

  setColor(carOrId, color) {
    const car = typeof carOrId === 'number' ? this.cars.get(carOrId) : carOrId;
    if (!car) return;
    _c.set(color);
    const a = car.pool.paint.array;
    a[car.slot * 3] = _c.r; a[car.slot * 3 + 1] = _c.g; a[car.slot * 3 + 2] = _c.b;
    car.pool.dirty = true;
  }

  remove(id) {
    const car = this.cars.get(id);
    if (!car) return;
    const moved = car.pool.free(car.slot);
    if (moved) moved.slot = car.slot;
    for (const w of car.wheels) { const mv = w.pool.free(w.slot); if (mv) mv.slot = w.slot; }
    this.cars.delete(id);
  }

  /**
   * position/quaternion: world transform of the car origin (ground centre between axles).
   * wheelSpin: accumulated wheel rotation in radians (rolling forward = decreasing).
   * steer: front wheel steer angle (radians, + = left). lights: { head, brake, siren, indicatorL, indicatorR, reverse, taxiSign }.
   * tilt: optional body-only rotation in car space (roll / pitch on the suspension, about a point 0.5 m up — roughly
   * the roll centre); the wheels stay on the road.
   */
  setTransform(id, position, quaternion, wheelSpin = 0, steer = 0, lights = null, tilt = null) {
    const car = this.cars.get(id);
    if (!car) return;
    const A = car.T.A, P = car.pool;
    _m.compose(position, quaternion, car.hidden ? NONE : car.scale);
    if (tilt && !car.far) {
      const e = _l.makeRotationFromQuaternion(tilt).elements, h = 0.5;
      e[12] = -e[4] * h; e[13] = h - e[5] * h; e[14] = -e[6] * h; // rotate about (0, h, 0): t = p - R p
      P.place(car.slot, _b.multiplyMatrices(_m, _l));
    } else P.place(car.slot, _m);
    if (lights) {
      packLights(lights, lightArr);
      P.lights.array.set(lightArr, car.slot * 4);
      if (lights.head && car.lightPool) { car.m.copy(_m); car.headOn = this.frame; }
    }
    P.dirty = true;
    for (const w of car.wheels) {
      const ws = A.wheels[w.i];
      const r = ws.r ?? A.wheelR, width = ws.w ?? A.wheelW;
      _q.setFromAxisAngle(Y, ws.steer ? steer : 0);
      _q2.setFromAxisAngle(X, wheelSpin);
      _q.multiply(_q2);
      if (ws.x < 0 || ws.left) { _q3.setFromAxisAngle(Y, Math.PI); _q.multiply(_q3); }
      _l.compose(_v.set(ws.x, ws.y, ws.z), _q, _s.set(width, r, r));
      _w.multiplyMatrices(_m, _l);
      w.pool.place(w.slot, _w);
    }
  }

  update() {
    vehicleTime.value = performance.now() / 1000;
    this.flush();
    this._updatePools();
    this.frame++;
  }

  /** uploads the instances placed since the last flush */
  flush() {
    for (const T of this.types.values()) T.pool.flush();
    for (const p of Object.values(this.wheelPools)) p.flush();
    for (const p of Object.values(this.farPools)) p.flush();
  }

  // the nearest cars with headlights on this frame get a light pool on the road ahead of them, fading out by 110 m
  _updatePools() {
    const cam = globalThis.__game?.camera?.position, L = this._lit; L.length = 0;
    if (cam) for (const car of this.cars.values()) {
      if (car.headOn !== this.frame) continue;
      const e = car.m.elements, d = Math.hypot(e[12] - cam.x, e[14] - cam.z);
      if (d < 110) L.push(d, car);
    }
    const n = Math.min(this.poolMax, L.length / 2);
    if (n < L.length / 2) { const idx = []; for (let i = 0; i < L.length; i += 2) idx.push(i); idx.sort((a, b) => L[a] - L[b]); const S = idx.slice(0, n).flatMap(i => [L[i], L[i + 1]]); L.length = 0; L.push(...S); }
    for (let k = 0; k < n; k++) {
      const d = L[k * 2], car = L[k * 2 + 1];
      _l.makeTranslation(0, 0.05, (car.T.A.headlights?.[0]?.z ?? -2) - 6.5); // (cars ride on the drawn road surface)
      _w.multiplyMatrices(car.m, _l);
      this.pools.setMatrixAt(k, _w);
      const f = 1 - THREE.MathUtils.smoothstep(d, 70, 110);
      this.pools.setColorAt(k, _c.setRGB(f, f, f));
    }
    if (n || this.pools.count) {
      this.pools.count = n;
      this.pools.instanceMatrix.needsUpdate = true; if (this.pools.instanceColor) this.pools.instanceColor.needsUpdate = true;
    }
  }

  get count() { return this.cars.size; }
  /** Physics-facing dims for a type (same as getModelForPhysics). */
  getModelForPhysics(type) { const s = VEHICLE_SPECS[type]; return { length: s.length, width: s.width, height: s.height, wheelBase: s.wheelBase, track: s.track, wheelRadius: s.wheelRadius, mass: s.mass }; }

  dispose() {
    for (const T of this.types.values()) T.pool.dispose();
    for (const p of Object.values(this.wheelPools)) p.dispose();
    for (const p of Object.values(this.farPools)) p.dispose();
    this.types.clear(); this.cars.clear();
  }
}
