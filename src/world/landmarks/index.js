// Hand-built procedural Singapore landmarks placed at their true positions (x east, z south, metres).
import * as THREE_NS from 'three';
import { triCount } from './common.js';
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
 * @returns {Promise<{group, exclusions, colliders, reflective, update, pois, stats, clearings, paint, crowned, facades, fronts, furniture}>}
 * (clearings: plazas kept free of trees; paint: [OSM building id, wall colour] for buildings the city builder renders;
 * crowned: ids of towers the city builder renders that a landmark tops with its own crown;
 * facades: walls drawn with the city's facade shader, { geometry, records } for City.build; fronts: shopfronts a
 * landmark rebuilt, for the night neon (world/nightglow.js); furniture: street furniture it sets out, [kind, x, z, yaw, h])
 */
export async function createLandmarks({ THREE = THREE_NS, city, renderer, quality = 'high', isWater = () => false, facade = null } = {}) {
  const group = new THREE.Group(); group.name = 'landmarks';
  const exclusions = [], colliders = [], reflective = [], pois = [], updaters = [], perLandmark = {}, clearings = [], paint = [], crowned = [];
  const facades = [], fronts = [], furniture = [];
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
    if (r.update) updaters.push(r.update);
    let calls = 0; r.group.traverse(o => { if (o.isMesh || o.isPoints) calls++; });
    perLandmark[name] = { tris: triCount(r.group), calls };
  }
  const stats = { tris: Object.values(perLandmark).reduce((a, b) => a + b.tris, 0), calls: Object.values(perLandmark).reduce((a, b) => a + b.calls, 0), perLandmark };
  console.log('[landmarks]', JSON.stringify(stats));
  return {
    group, exclusions, colliders, reflective, pois, stats, clearings, paint, crowned, facades, fronts, furniture,
    update(dt, env = {}) { for (const u of updaters) u(dt, env); },
  };
}
