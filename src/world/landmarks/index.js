// Hand-built procedural Singapore landmarks placed at their true positions (x east, z south, metres).
import * as THREE_NS from 'three';
import { U, triCount, aviationLights, roofCorners, ringOf, centroidOf, pointInRing } from './common.js';
import { TOWER_MAX_H } from '../../core/constants.js';
import { buildMBS } from './mbs.js';
import { buildArtScience } from './artscience.js';
import { buildGardens } from './gardens.js';
import { buildFlyer } from './flyer.js';
import { buildEsplanade } from './esplanade.js';
import { buildMerlion } from './merlion.js';
import { buildHelix } from './helix.js';
import { buildHeritage } from './heritage.js';
import { buildFullerton } from './fullerton.js';
import { buildCollyer } from './collyer.js';
import { buildClarkeQuay } from './clarkequay.js';
import { buildSkyline } from './skyline.js';
import { buildRaffles } from './raffles.js';
import { buildCivic } from './civic.js';
import { nextTask } from '../../core/nextTask.js';

/**
 * Aviation lights for the towers the city draws itself (none a landmark rebuilt or crowns): on the roofs as the city
 * draws them (capped as it caps them), none inside a taller part over them, one per spot where parts share a corner.
 */
function cityTowerLights(city, exclusions, crowned) {
  const skip = new Set(crowned), out = [], rings = new Map();
  const box = r => { let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity; for (const [x, z] of r) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } return [x0, x1, z0, z1]; };
  const inside = (x, z, r, b) => x >= b[0] && x <= b[1] && z >= b[2] && z <= b[3] && pointInRing(x, z, r);
  const exBoxes = exclusions.map(box);
  const tall = city.buildings.filter(b => {
    if (b.h < 150 || skip.has(b.id)) return false;
    const r = ringOf(b), [cx, cz] = centroidOf(r);
    if (exclusions.some((e, i) => inside(cx, cz, e, exBoxes[i]))) return false;
    rings.set(b, [r, box(r)]);
    return true;
  });
  for (const b of tall) {
    const y = Math.min(b.h, TOWER_MAX_H) + 0.6, c = roofCorners(rings.get(b)[0], y);
    for (let i = 0; i < c.length; i += 3) {
      const x = c[i], z = c[i + 2];
      if (tall.some(o => o !== b && o.h > y && (o.m || 0) < y && inside(x, z, ...rings.get(o)))) continue;
      if (out.some((v, k) => k % 3 === 0 && Math.hypot(v - x, out[k + 2] - z) < 8 && Math.abs(out[k + 1] - y) < 25)) continue;
      out.push(x, y, z);
    }
  }
  return out;
}

const BUILDERS = [
  ['mbs', buildMBS],
  ['artscience', buildArtScience],
  ['gardens', buildGardens],
  ['flyer', buildFlyer],
  ['esplanade', buildEsplanade],
  ['merlion', buildMerlion],
  ['helix', buildHelix],
  ['heritage', buildHeritage],
  ['fullerton', buildFullerton],
  ['collyer', buildCollyer],
  ['clarkequay', buildClarkeQuay],
  ['skyline', buildSkyline],
  ['raffles', buildRaffles],
  ['civic', buildCivic],
];

/**
 * @returns {Promise<{group, exclusions, colliders, reflective, update, pois, stats, clearings, paint, crowned, facades, fronts, furniture, woods}>}
 * (clearings: plazas kept free of trees; paint: [OSM building id, wall colour] for buildings the city builder renders;
 * crowned: ids of towers the city builder renders that a landmark tops with its own crown;
 * facades: walls drawn with the city's facade shader, { geometry, records } for City.build; fronts: shopfronts a
 * landmark rebuilt, for the night neon (world/nightglow.js); furniture: street furniture it sets out, [kind, x, z, yaw, h];
 * woods: [x, z, r] discs of planted ground, woods in the ground mask rather than lawn)
 * A builder may also return aviation: points on its towers' roofs, [x, y, z, ...], for the red lights drawn here.
 */
export async function createLandmarks({ THREE = THREE_NS, city, renderer, quality = 'high', isWater = () => false, facade = null } = {}) {
  const group = new THREE.Group(); group.name = 'landmarks';
  const exclusions = [], colliders = [], reflective = [], pois = [], updaters = [], perLandmark = {}, clearings = [], paint = [], crowned = [];
  const facades = [], fronts = [], furniture = [], aviation = [], woods = [];
  const env = { isWater, facade }; // what builders may ask about the site (the ground mask) and the city's facade material
  for (const [name, build] of BUILDERS) {
    // a task boundary between landmarks (awaiting a synchronous builder only queues a microtask, which lets no tap
    // through): the whole set was one ~0.5 s task on a phone
    await nextTask();
    const r = await build(city, quality, renderer, env);
    group.add(r.group);
    exclusions.push(...(r.exclusions || []));
    colliders.push(...(r.colliders || []));
    reflective.push(...(r.reflective || []));
    pois.push(...(r.pois || []));
    clearings.push(...(r.clearings || []));
    paint.push(...(r.paint || []));
    crowned.push(...(r.crowned || []));
    facades.push(...(r.facades || []));
    fronts.push(...(r.fronts || []));
    furniture.push(...(r.furniture || []));
    aviation.push(...(r.aviation || []));
    woods.push(...(r.woods || []));
    if (r.update) updaters.push(r.update);
    let calls = 0; r.group.traverse(o => { if (o.isMesh || o.isPoints) calls++; });
    perLandmark[name] = { tris: triCount(r.group), calls };
  }
  // red aviation lights on every tall roof, the landmarks' and the city's: one draw, at night only
  const lights = aviationLights([...aviation, ...cityTowerLights(city, exclusions, crowned)], quality === 'low');
  group.add(lights);
  updaters.push(() => { lights.visible = U.night.value > 0.02; });
  const stats = { tris: Object.values(perLandmark).reduce((a, b) => a + b.tris, 0), calls: Object.values(perLandmark).reduce((a, b) => a + b.calls, 0), perLandmark };
  console.log('[landmarks]', JSON.stringify(stats));
  return {
    group, exclusions, colliders, reflective, pois, stats, clearings, paint, crowned, facades, fronts, furniture, woods,
    update(dt, env = {}) { for (const u of updaters) u(dt, env); },
  };
}
