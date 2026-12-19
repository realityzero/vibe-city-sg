// Contact shadows: a soft dark blob on the ground under each person, car and piece of street furniture near the
// camera, all in one instanced draw. The sun's shadow map grounds them only by day and inside its box; at night, under
// an overcast sky and further off nothing did, and people and cars seemed to hover over the street. The blob is the
// light the sky can't get under them (ambient occlusion), so it stays in sunlight too, a little lighter.
// It reuses the traffic headlight pools' program (MeshBasicMaterial, the same radial map, instance colours): black,
// alpha-blended, so it darkens whatever lies under it — pavement, road, a lamp's pool at night.
import * as THREE from 'three';
import { U } from '../gfx/globals.js';
import { poolTexture } from '../entities/vehicles/model.js';
import { KINDS, VARIANTS } from './streetpieces.js';

const CAP = 384;
const PEOPLE = 45, CARS = 75, FURNITURE = 50; // metres from the camera; blobs shrink away over the last quarter
// pieces that stand on the ground with their bulk near it (not canopies, fans, mats, stalls or tents)
const PIECES = new Set(['kopitiam', 'planter', 'bench', 'bikes', 'cart', 'pot', 'stoneTable', 'goods', 'barTable', 'hawkerTable', 'cycles', 'trays', 'condenser'].map(k => KINDS.indexOf(k)));
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _e = new THREE.Euler(), _b = new THREE.Box3();
const UP = new THREE.Vector3(0, 1, 0);

export class ContactShadows {
  constructor(game) {
    this.game = game;
    const g = new THREE.PlaneGeometry(1, 1); g.rotateX(-Math.PI / 2); // (normals kept: they are in the program's key)
    this.material = new THREE.MeshBasicMaterial({ color: 0x000000, map: poolTexture(), transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const mesh = this.mesh = new THREE.InstancedMesh(g, this.material, CAP);
    mesh.setColorAt(0, new THREE.Color(1, 1, 1)); // (instance colours: the headlight pools' program, no program of its own)
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0; mesh.frustumCulled = false; mesh.renderOrder = 1; mesh.name = 'contactShadows';
    game.scene.add(mesh);
    // furniture: what each geometry of the street furniture's batch covers on the ground (x, z extents and centre), or
    // null for the kinds that get no blob
    const F = game.streetFurniture;
    this.pieceSize = [];
    if (F) KINDS.forEach((kind, k) => {
      for (let v = 0; v < VARIANTS[kind]; v++) {
        const id = F.first[k] + v; if (!PIECES.has(k)) { this.pieceSize[id] = null; continue; }
        F.mesh.getBoundingBoxAt(id, _b); this.pieceSize[id] = [_b.max.x - _b.min.x, _b.max.z - _b.min.z, (_b.min.x + _b.max.x) / 2, (_b.min.z + _b.max.z) / 2];
      }
    });
    this.furniture = []; this.furnitureAt = new THREE.Vector3(NaN, 0, 0); // [x, y, z, yaw, w, l] of the pieces near the camera
    this.n = 0;
  }

  _add(x, y, z, yaw, w, l, fade) {
    if (this.n >= CAP || fade <= 0) return;
    _q.setFromAxisAngle(UP, yaw); _m.compose(_p.set(x, y, z), _q, _s.set(w * fade, 1, l * fade));
    this.mesh.setMatrixAt(this.n++, _m);
  }

  _gatherFurniture() {
    const F = this.game.streetFurniture, out = this.furniture; out.length = 0;
    for (let i = 0; i < F.live; i++) {
      const size = this.pieceSize[F.mesh.getGeometryIdAt(i)]; if (!size) continue;
      F.mesh.getMatrixAt(i, _m); _e.setFromRotationMatrix(_m, 'YXZ');
      const c = Math.cos(_e.y), s = Math.sin(_e.y), x = _m.elements[12] + size[2] * c + size[3] * s, z = _m.elements[14] - size[2] * s + size[3] * c;
      out.push(x, _m.elements[13], z, _e.y, size[0] * 1.15, size[1] * 1.15);
    }
  }

  update() {
    const g = this.game, cam = g.camera.position, fadeAt = (d2, r) => 1 - THREE.MathUtils.smoothstep(Math.sqrt(d2), r * 0.75, r);
    this.n = 0;
    // the sky's share of the light: by day the sun's own shadow does most of the grounding
    this.material.opacity = THREE.MathUtils.lerp(0.42, 0.6, U.night.value);
    // people (the crowd, the player on foot): about a shoulder's width
    const crowd = g.peds?.crowd;
    if (crowd) {
      const p = crowd.aPose.array, R2 = PEOPLE * PEOPLE;
      for (let i = 0; i < crowd.count; i++) {
        const x = p[i * 4], y = p[i * 4 + 1], z = p[i * 4 + 2], d2 = (x - cam.x) ** 2 + (z - cam.z) ** 2;
        if (d2 < R2) this._add(x, y + 0.035, z, 0, 0.95, 0.95, fadeAt(d2, PEOPLE));
      }
    }
    const pl = g.player;
    if (pl && !pl.vehicle && pl.root.visible) { const P = pl.position, d2 = (P.x - cam.x) ** 2 + (P.z - cam.z) ** 2; this._add(P.x, P.y + 0.035, P.z, 0, 0.95, 0.95, fadeAt(d2, PEOPLE)); }
    // cars: their footprint and a little more (the dark under the sills reaches past the body)
    const R2 = CARS * CARS;
    for (const c of g.traffic?.cars || []) {
      if (c.far || c.state === 'wreck' || c.lensHidden) continue;
      const d2 = (c.pos.x - cam.x) ** 2 + (c.pos.z - cam.z) ** 2;
      if (d2 < R2) this._add(c.pos.x, c.pos.y + 0.012, c.pos.z, c.yaw, c.spec.width * 1.2, c.spec.length * 1.08, fadeAt(d2, CARS));
    }
    for (const v of g.vehicles) {
      const m = v.model; if (!m || m.kind !== 'car' || !v.root.visible) continue;
      const P = v.root.position, d2 = (P.x - cam.x) ** 2 + (P.z - cam.z) ** 2; if (d2 >= R2) continue;
      _e.setFromQuaternion(v.root.quaternion, 'YXZ');
      this._add(P.x, P.y + 0.012, P.z, _e.y, m.dims.width * 1.2, m.dims.length * 1.08, fadeAt(d2, CARS)); // (on the drawn road: Vehicle.sync)
    }
    // street furniture: the pieces the furniture has instanced near the camera, gathered when it refreshes them
    const F = g.streetFurniture;
    if (F) {
      if (!this.furnitureAt.equals(F.at)) { this._gatherFurniture(); this.furnitureAt.copy(F.at); } // (it refreshed them)
      const f = this.furniture, R2 = FURNITURE * FURNITURE;
      for (let i = 0; i < f.length; i += 6) {
        const d2 = (f[i] - cam.x) ** 2 + (f[i + 2] - cam.z) ** 2;
        if (d2 < R2) this._add(f[i], f[i + 1] + 0.035, f[i + 2], f[i + 3], f[i + 4], f[i + 5], fadeAt(d2, FURNITURE));
      }
    }
    const im = this.mesh.instanceMatrix;
    this.mesh.count = this.n;
    im.clearUpdateRanges(); im.addUpdateRange(0, Math.max(1, this.n) * 16); im.needsUpdate = true;
  }
}
