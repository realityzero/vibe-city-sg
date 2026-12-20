// Free-roam extras: hidden kaya toasts (collectibles) and ERP gantries that charge you for driving under them (event
// 'erp' with the gantry: { name, x, z, price }).
import * as THREE from 'three';
import { Pickup } from '../world/markers.js';

export class Extras {
  constructor(game) {
    this.game = game;
    // ---- kaya toasts: deterministic spots on sidewalks across the map
    let seed = 20261022; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const sws = game.roadnet.sidewalks;
    this.kaya = [];
    const M = game.city.meta;
    for (let i = 0; this.kaya.length < 24 && i < 500; i++) {
      const sw = sws[Math.floor(rnd() * sws.length)];
      const p = sw.path.sample(rnd() * sw.path.length, new THREE.Vector3());
      if (p.x < M.xmin + 200 || p.x > M.xmax - 200 || p.z < M.zmin + 200 || p.z > M.zmax - 200) continue;
      if (this.kaya.some(k => k.pos.distanceTo(p) < 250)) continue;
      this.kaya.push({ id: this.kaya.length, pos: p.clone() });
    }
    this.kayaTotal = this.kaya.length;
    this.pickups = new Map();
    // (one made at load, hidden, so the toasts' programs compile in the warm-up and not when the first one shows up)
    new Pickup(game.scene, new THREE.Vector3(0, -50, 0)).group.visible = false;
    // ---- ERP gantries (built with the street props: world/gantries.js)
    this.gantries = game.streetProps.gantries.erp.map(G => ({ name: G.name, x: G.x, y: G.y, z: G.z, dx: G.dx, dz: G.dz, hw: G.hw + 1, price: G.rate, side: 0, cool: 0 }));
  }

  update(dt) {
    const g = this.game, P = g.player.position;
    // kaya toasts: show only near the player
    for (const k of this.kaya) {
      if (g.progress.kaya.includes(k.id)) continue;
      const d = k.pos.distanceTo(P);
      let pk = this.pickups.get(k.id);
      if (d < 140 && !pk) { pk = new Pickup(g.scene, k.pos); this.pickups.set(k.id, pk); }
      else if (d > 170 && pk) { pk.dispose(); this.pickups.delete(k.id); pk = null; }
      if (pk) {
        pk.update(dt);
        if (Math.hypot(P.x - k.pos.x, P.z - k.pos.z) < 1.6 && Math.abs(P.y - k.pos.y) < 2.5) {
          g.progress.kaya.push(k.id); pk.dispose(); this.pickups.delete(k.id);
          g.addMoney(100); g.audio?.sfx?.('pickup');
          const n = g.progress.kaya.length;
          g.ui.splash(`KAYA TOAST ${n}/${this.kayaTotal}`, '#9dff5a');
          if (n === this.kayaTotal) { g.addMoney(10000); g.ui.help('All kaya toasts found! Uncle at the kopitiam is proud of you. <b>+S$10,000</b>'); }
          g.save();
        }
      }
    }
    // ERP: detect crossing the gantry line while driving
    const v = g.player.vehicle;
    for (const G of this.gantries) {
      G.cool -= dt;
      const rx = P.x - G.x, rz = P.z - G.z;
      const along = rx * G.dx + rz * G.dz, lat = Math.abs(rx * -G.dz + rz * G.dx);
      const side = Math.abs(P.y - G.y) < 4 ? Math.sign(along) : 0; // (not the road under a viaduct's gantry)
      if (v && lat < G.hw + 1 && Math.abs(along) < 8 && G.side && side !== G.side && G.cool <= 0) {
        G.cool = 10;
        g.money -= G.price; // (into debt if need be: the gantry doesn't care)
        g.progress.stats.erp += G.price;
        g.audio?.sfx?.('erp_beep');
        g.fines.erp(G.price);
        g.events.emit('erp', G);
      }
      G.side = Math.abs(along) < 30 && lat < G.hw + 4 ? side : 0;
    }
  }
}
