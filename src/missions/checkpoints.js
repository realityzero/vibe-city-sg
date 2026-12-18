// Mission checkpoints: start the game at a story mission (or a phase inside one), a side job or free roam, with the
// world as a playthrough would have left it there: the earlier missions passed, their rewards banked, the startup's
// story state (idea, users, valuation...) from a typical pass, the hour the mission expects, the player in place.
// A jump only ever runs on a fresh session (from the title, or the pause menu reloads into one), so nothing of the old
// world carries over. Refs, as in ?checkpoint=: m4:chase, m4 (its start), 4, poached:chase, go_viral, getaway,
// freeroam (story complete), freeroam:3 (three missions passed).
import { STORY } from './story.js';
import { GO_VIRAL } from './goviral.js';
import { GETAWAY } from './getaway.js';
import { Vehicle } from '../entities/vehicle.js';

// side jobs start at their activity marker (missions/activities.js), the story as of `after` missions passed
const SIDE = [
  { mission: GO_VIRAL, ref: 'go_viral', activity: 'viral', after: 3 },
  { mission: GETAWAY, ref: 'getaway', activity: 'getaway', after: 3 },
];
const pointsOf = m => m.checkpoints || [{ id: 'start', label: 'Start' }];

/** @returns {{ref, kind: 'story'|'side'|'freeroam', done: number, title: string, label: string, mission?, point?, activity?} | null} */
export function findCheckpoint(ref) {
  const [m, p] = String(ref ?? '').trim().toLowerCase().split(':');
  if (m === 'freeroam') {
    const done = p == null ? STORY.length : Math.max(0, Math.min(STORY.length, Math.floor(+p) || 0));
    return { ref: `freeroam:${done}`, kind: 'freeroam', done, title: 'Free roam', label: done === STORY.length ? 'Story complete' : `${done} missions passed` };
  }
  const side = SIDE.find(s => s.ref === m || s.mission.id === m);
  if (side) return { ref: side.ref, kind: 'side', mission: side.mission, activity: side.activity, done: side.after, title: side.mission.title, label: 'Start' };
  const i = STORY.findIndex((x, k) => x.id === m || m === String(k + 1) || m === `m${k + 1}`);
  const point = i >= 0 && pointsOf(STORY[i]).find(c => c.id === (p || 'start'));
  if (!point) return null;
  return { ref: `m${i + 1}:${point.id}`, kind: 'story', mission: STORY[i], point, done: i, title: `${i + 1}. ${STORY[i].title}`, label: point.label };
}

/** what the mission select lists: groups of rows, each row's checkpoints as { ref, label } */
export function checkpointMenu() {
  return [
    { name: 'Story', rows: STORY.map((m, i) => ({ n: i + 1, title: m.title, points: pointsOf(m).map(p => ({ ref: `m${i + 1}:${p.id}`, label: p.label })) })) },
    { name: 'Side jobs', rows: SIDE.map(s => ({ title: s.mission.title, points: [{ ref: s.ref, label: 'Start' }] })) },
    { name: 'Free roam', rows: [{ title: 'Free roam', points: [{ ref: 'freeroam', label: 'Story complete' }] }] },
  ];
}

/** Sets the fresh session's world up for checkpoint cp and starts it. */
export function enterCheckpoint(game, cp) {
  const passed = STORY.slice(0, cp.done);
  const S = structuredClone(Object.assign({}, ...passed.map(m => m.outcome)));
  game.progress.missionsDone = passed.map(m => m.id);
  game.progress.state = game.missions.state = S;
  game.missions.valuation = S.valuation || 0; game.missions.users = S.users || 0;
  game.money = passed.reduce((sum, m) => sum + (m.reward || 0), 0);
  const { point } = cp;
  if (point?.time != null) { game.sky.time = point.time; game.sky.refreshEnv(); }
  const at = point?.at || cp.mission?.giver?.pos || game.activities.list.find(a => a.id === cp.activity)?.pos;
  if (at) place(game, at, point?.ride);
  if (cp.kind === 'freeroam') game.missions.refreshGiver();
  else game.missions.start(cp.mission, point?.id);
}

// on the pavement by `at`, or behind the wheel of a `ride` in the nearest lane
function place(game, at, ride) {
  if (!ride) { const sw = game.roadnet.nearestSidewalk(at.x, at.z, 160); game.relocate(sw ? sw.pos : at, 0); return; }
  const n = game.roadnet.nearestLane(at.x, at.z, 160, l => l.cls <= 5);
  const pos = n ? n.pos.clone() : at.clone(), yaw = n ? Math.atan2(-n.dir.x, -n.dir.z) : 0;
  const v = new Vehicle(game, ride.type, { position: pos, yaw, color: ride.color });
  game.vehicles.push(v);
  game.player.enterVehicleImmediate(v);
  game.relocate(pos, yaw, { exact: true });
  game.cameraRig.yaw = yaw;
}
