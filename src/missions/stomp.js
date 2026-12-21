// Kena Stomp: Singapore's other enforcement, the kaypoh public. A petty act done where people can see it (jaywalking
// across a main road, a durian onto a bus, into a taxi or through the MRT gantry, cutting the queue at a hawker stall,
// a thrown durian left lying on the pavement) is filmed by whoever saw it, an auntie or uncle first, and posted: the
// witness shouts and holds up a phone, a couple more join, and the post pops up as a bystander's clip card (Stomp's
// banner, the offence's own comments; world/bystander.js), then comes back as a text (missions/citytalk.js). Each post
// puts phones on the KAYPOH meter under the licence, a comic heat apart from the police stars; at three the
// authorities have seen the video and an enforcement officer comes for him on foot (NEA, at a jog) or on an e-scooter
// (LTA, on the footpath, yes). If the officer reaches him he writes the summons (the posts' composition fines, or a
// stern warning) and the meter clears; sprint or drive off and he gives up. The meter drains a phone every 45 s.
// Free roam only (Fine City's rule). It notices nothing itself but the hawker queue: the acts are what Fine City
// already tickets ('fined'), the durians' 'litter', and the queues world/scenes.js stages. Nothing new to draw.
import * as THREE from 'three';
import { CROWD_ANIM as A, CROWD_ACC, HAIR } from '../entities/humanoid/index.js';
import { districtAt } from '../ui/districts.js';
import { clearLine } from '../core/visibility.js';

const MAX = 5;               // phones on the meter
const SEND_AT = 3;           // phones that bring an officer
const DRAIN = 45;            // s for a phone to come off the meter, with nothing new posted
const SEEN_R = 24;           // m: who can see it
const SHOT = 9;              // m off he is best filmed from (a phone's zoom; nearer than 3 m, all shirt)
const QUEUE_T = 1.2;         // s stood at a stall's counter, a queue behind him, that is cutting it
const REACT = 0.7, POST = 2; // s after the act: the witness shouts, then the post is up (once any ticket has landed)
const STALE = 20;            // s a post may wait for the column under the cash before it's dropped (the meter counted it)
const REPOST = 20;           // s before the same kind of act is posted again
const SPAWN = [26, 40];      // m from him an officer sets out, out of sight
const REACH = 1.5;           // m: the officer has him
const LOSE = 60;             // m: the officer gives up
const STUCK = 3.5;           // s without closing in (outrun, or a wall in the way): he gives up
const INDOORS = 30;          // m: he follows him in under a hawker centre's roof or a void deck (where he stands is
                             // inside a building's footprint, so it is one people walk into)
const RESEND = 50;           // s after one gave up before the next comes
const pick = a => a[Math.floor(Math.random() * a.length)];
const yawTo = (dx, dz) => Math.atan2(-dx, -dz);
const _p = new THREE.Vector3(), _eye = new THREE.Vector3(), _at = new THREE.Vector3(), NONE = [], BLIP = [{ x: 0, z: 0, type: 'police' }];

// The offences: `on` the game event that is the act and `test` which of those count; `heat` the phones it puts on the
// meter; `fine` the officer's composition fine for it (S$0: ticketed on the spot already); `by` who sends the officer;
// `say` what the witness shouts; `comments` the post's; `post` its headline ({d}: where), for the texts.
export const OFFENCES = {
  jaywalk: {
    on: 'fined', test: e => e.what === 'Jaywalking', what: 'Jaywalking', heat: 1, fine: 0, by: 'lta', tag: '#jaywalkersg',
    say: ['Eh! The traffic light is right there!', 'Walao, cross like that! Wait kena langgar!', 'Green man also cannot wait ah?'],
    comments: ['overhead bridge 20 steps only leh', 'wait kena langgar then know', 'LTA pls see this', 'my ah ma cross more carefully', 'jaywalking speedrun any%'],
    post: 'Man jaywalks across a main road in {d}, cars all jam brake',
  },
  durian: {
    on: 'fined', test: e => /^Durian/.test(e.what), what: 'Durian on public transport', heat: 2, fine: 0, by: 'lta', tag: '#durianonboard',
    say: ['Eh! Durian cannot bring on board one!', 'Walao, the smell! Everybody can smell!', 'Got sign you know! No durians!'],
    comments: ['the smell come out of my phone', 'king of fruits, not king of buses', 'the sign got picture somemore', 'Musang King or Musang Kena?', 'whole carriage evacuate liao'],
    post: 'Durian smuggler kena caught in {d}, whole bus can smell',
  },
  queue: {
    on: 'queueCut', what: 'Cutting the queue', heat: 2, fine: 0, by: 'nea', tag: '#queuecutter',
    say: ['Eh! Got queue one! Go back!', 'Wah, cut queue ah? I wait since eleven!', 'Excuse me! I queue forty minutes already!'],
    comments: ['the audacity', 'auntie queue since 11, he come 12 cut', 'in SG the queue is sacred', 'this one cannot forgive', 'go back behind lah'],
    post: 'Man cuts the queue at a hawker stall in {d}, aunties not happy',
  },
  litter: {
    on: 'litter', what: 'Littering', heat: 1, fine: 300, by: 'nea', tag: '#litterbug',
    say: ['Eh! Pick up your rubbish!', 'Aiyoh, throw durian on the floor somemore!', 'Got bin right there leh!'],
    comments: ['bin is five steps away', 'NEA where are you', 'Corrective Work Order for him', 'durian also must go in the bin ok', 'this is why the cleaners suffer'],
    post: 'Man leaves a whole durian lying on the pavement in {d}, NEA alerted',
  },
};
// who reads the posts and comes for him: `ride` an e-scooter (the street-life director's) or on foot, at `speed` m/s
// (his sprint is 7.4); his uniform; what he says setting off, once he's running, writing it up, and giving up (bark
// kind 'officer', in the police's voice or a woman's: never a traffic cop's "Step out of the car!" under it)
const AGENCY = {
  nea: {
    name: 'NEA', speed: 4.6, ride: false, top: 0x1f8a5e, bottom: 0x1d2126, acc: 0xeeeeea, worn: CROWD_ACC.cap | CROWD_ACC.lanyard,
    call: ['Excuse me! NEA! Stop there please!', 'Sir! NEA! I saw your video!'],
    run: ['Sir, don\'t run! Running also must pay!', 'Wah, still run ah?'],
    caught: ['Sir, your IC please. You are on Stomp, you know or not?', 'This one I must write, sir. Very viral.'],
    lost: ['Aiyah, run so fast for what!', 'Never mind. Next time I catch you ah!'],
  },
  lta: {
    name: 'LTA', speed: 6, ride: true, top: 0xc9df2c, bottom: 0x22252b, acc: 0x22252b, worn: CROWD_ACC.cap,
    call: ['Sir! LTA! Please stop there!', 'Sir! LTA enforcement! Saw your video!'],
    run: ['Sir! Don\'t run! I got scooter!', 'Wah, faster than my scooter ah?'],
    caught: ['Sir, IC please. Your video got many views, you know?', 'Sir, the video very clear. I must write.'],
    lost: ['Aiyah, battery low already!', 'Never mind, I got your face on Stomp!'],
  },
};
// the walkers, as an e-scooter comes down their footpath; and who sees everything
const PMD_YELL = 'Eh! Scooter cannot ride on the footpath! Oh, LTA ah.';
const KAYPOH = new Set(['auntie', 'uncle']);
const HANDLES = ['@kaypoh.auntie', '@stomp.sg.watch', '@hdb.auntie88', '@ahma.sees.all', '@uncle.see.liao', '@cc.groupchat'];

export class KenaStomp {
  constructor(game) {
    this.game = game;
    this.heat = 0;            // phones on the meter (0..MAX)
    this.record = [];         // offences posted since the last summons
    this.posts = 0;           // posts ever (tests/scratch/stomp.mjs)
    this.drainT = 0; this.queueT = 0; this.scanT = 0; this.sendT = 0;
    this.last = new Map();    // offence -> time it was last posted
    this.beats = [];          // acts being reacted to, oldest first: { row, id, poster, shouter, crowd, pos, t, said }
    this.officer = null;      // { p, agency, state: 'come' | 'write' | 'go', t, best (closest yet), stuckT, ob (traffic waits), open (he may go in), ... }
    this.told = false; this.toldOfficer = false;
    for (const [id, row] of Object.entries(OFFENCES)) game.events.on(row.on, e => { if (!row.test || row.test(e)) this.commit(id, e?.pos ?? game.player.position, e?.crowd); });
  }

  /** the agency of an officer on his way (for the HUD: "NEA coming") */
  get coming() { return this.officer?.state === 'come' ? this.officer.agency.name : null; }

  /** an act in public: if someone saw it, it's posted (phones on the meter, the witness reacts shortly) */
  commit(id, pos, crowd) {
    const g = this.game, row = OFFENCES[id], now = performance.now() / 1000;
    if (!g.fines.free() || now - (this.last.get(id) ?? -1e9) < REPOST) return;
    // (a queue's own: the one he cut in front of shouts, and someone off to the side with a clear view posts it)
    const poster = this.witness(pos, crowd) ?? crowd?.[crowd.length - 1], shouter = crowd?.[0] ?? poster;
    if (!poster) return; // (nobody saw: nobody posts)
    this.last.set(id, now);
    this.heat = Math.min(MAX, this.heat + row.heat); this.drainT = 0;
    this.record.push(id); this.posts++;
    this.beats.push({ row, id, poster, shouter, crowd: crowd || null, pos: pos.clone(), t: 0, said: false });
    g.events.emit('kenaStomp', { id, heat: this.heat });
  }

  /** who saw it from a phone's distance off `pos`, the aunties and uncles first, one with nothing solid (a wall, a
   *  stall, a pillar) between their eyes and it if there is one (else the likeliest all the same: someone always sees,
   *  and the still finds its own clear phone); not someone running or down, nor a diner, nor one of `not` (a queue:
   *  they stand in each other's shot) */
  witness(pos, not) {
    const g = this.game, near = [];
    for (const p of g.peds.peds) {
      if (p.script || p.sitting || p.state === 'knocked' || p.state === 'flee' || p.state === 'dive' || not?.includes(p)) continue;
      const d = Math.hypot(p.pos.x - pos.x, p.pos.z - pos.z);
      if (d > 3 && d < SEEN_R) near.push([Math.abs(d - SHOT) - (KAYPOH.has(p.variant) ? 6 : 0), p]);
    }
    near.sort((a, b) => a[0] - b[0]);
    _at.set(pos.x, pos.y + 1, pos.z);
    for (const [, p] of near.slice(0, 24)) if (clearLine(g, _eye.set(p.pos.x, p.pos.y + 1.5, p.pos.z), _at)) return p;
    return near[0]?.[1] ?? null;
  }

  update(dt) {
    const g = this.game, P = g.player;
    if (this.beats.length) this.react(dt);
    if (this.officer) this.updateOfficer(dt);
    this.sendT -= dt;
    if (this.heat > 0 && !this.officer && (this.drainT += dt) >= DRAIN) { this.heat--; this.drainT = 0; if (!this.heat) this.record.length = 0; }
    if ((this.scanT -= dt) > 0) return;
    this.scanT = 0.25;
    if (!g.fines.free() || P.vehicle || P.state !== 'foot') { this.queueT = 0; return; }
    // stood at a stall's counter in front of its queue: cutting it
    const q = P.speed < 1 && g.scenes?.seating?.queueAt(P.position.x, P.position.z);
    if (!q) this.queueT = 0;
    else if ((this.queueT += 0.25) >= QUEUE_T) { this.queueT = -99; g.events.emit('queueCut', { pos: P.position, crowd: q }); }
    if (this.heat >= SEND_AT && !this.officer && this.sendT <= 0 && !this.beats.length) this.send();
  }

  // each witness turns to him, phone up, and shouts, and a couple more film; then the posts go up one at a time
  react(dt) {
    const g = this.game, att = g.ui.attention;
    for (const B of this.beats) {
      B.t += dt;
      if (B.said || B.t < REACT) continue;
      B.said = true;
      const p = B.poster, s = B.shouter;
      if (!g.peds.peds.includes(p)) continue;
      this.film(p, 10);
      for (const q of B.crowd ? B.crowd.slice(0, 3) : this.near(p)) this.film(q, 8);
      g.bark('kaypoh', s.pos, 0.4, { text: pick(B.row.say), voice: s.variant === 'auntie' || s.look?.fem ? 'auntie' : 'uncle' });
      if (!this.told) { this.told = true; g.ui.help('<b>Kena Stomp!</b> Someone filmed that and posted it. Three phones on the <b>Kaypoh</b> meter and the authorities come for you.', 7000); }
    }
    const B = this.beats[0], p = B.poster;
    if (B.t > STALE || !g.peds.peds.includes(p)) { this.beats.shift(); return; }
    // (any ticket first, the act's own included: the post comes once its slip has landed and gone)
    if (B.t < POST || att.isUp('ticket') || att.isUp('stub')) return;
    this.beats.shift();
    const row = B.row, d = districtAt(B.pos.x, B.pos.z) || 'town', n = 1 + (B.crowd ? Math.min(2, B.crowd.length - 1) : 2);
    g.hype.clip(6000 + n * (3000 + Math.random() * 5000), { kind: B.id, tag: row.tag, pos: B.pos, count: n, by: p, handle: pick(HANDLES), comments: row.comments, feed: 'stomp' });
    g.cityTalk.remember('stomp', { post: row.post.replace('{d}', d) }, d);
  }

  /** up to two walkers near p who stop and film too */
  near(p) {
    const out = [];
    for (const q of this.game.peds.peds) {
      if (q === p || q.script || q.pose || q.state !== 'walk' || Math.abs(q.pos.x - p.pos.x) > 12 || Math.abs(q.pos.z - p.pos.z) > 12) continue;
      out.push(q); if (out.length === 2) break;
    }
    return out;
  }

  /** p holds a phone up at him for t s (one of the posed, a queuer, turns and films where they stand) */
  film(p, t) {
    const P = this.game.player.position;
    if (p.pose) { p.poseAnim = A.film; p.yaw = yawTo(P.x - p.pos.x, P.z - p.pos.z); return; }
    this.game.peds.detach(p);
    p.film = { x: P.x, z: P.z, follow: true, delay: 0.1, back: p.state, yaw: p.yaw }; p.state = 'film'; p.t = t;
  }

  // ---------------------------------------------------------------- the officer
  /** an officer of whoever the latest post concerns sets out from a footpath out of sight, 26-40 m off, with a clear
   *  way to him (he goes straight for him) */
  send() {
    const g = this.game, peds = g.peds, P = g.player.position, f = peds._fwd;
    const agency = AGENCY[OFFENCES[this.record[this.record.length - 1]].by], inside = g.safe.insideBuilding(P.x, P.z, 0.25);
    for (let k = 0; k < 16; k++) {
      // ahead round a corner if it can be, else from behind the camera
      const a = Math.atan2(f.y, f.x) + (k < 8 ? (Math.random() - 0.5) * 2.4 : Math.PI + (Math.random() - 0.5) * 2.4), r = SPAWN[0] + Math.random() * (SPAWN[1] - SPAWN[0]);
      const sn = peds.walkways.snap(P.x + Math.cos(a) * r, P.z + Math.sin(a) * r, 10);
      if (!sn) continue;
      sn.w.path.sample(sn.s, _p);
      const x = _p.x, z = _p.z;
      if (!peds.freeSpot(x, z) || !peds.unseen(x, z, Math.hypot(x - P.x, z - P.z)) || !this.clearWay(x, z, inside)) continue;
      const fem = Math.random() < 0.3, p = peds.addScripted(fem ? 'female' : 'male', x, z, yawTo(P.x - x, P.z - z), agency.ride ? A.idle : A.run);
      if (!p) return;
      dress(p, agency);
      this.officer = { p, agency, voice: fem ? 'female' : 'police', state: 'come', t: 0, best: 1e9, stuckT: 0, ob: { x, z, r: 0.5 }, yelled: false, ran: false, wrote: false, open: false, scanT: 0 };
      g.bark('officer', p.pos, 0, { text: pick(agency.call), voice: this.officer.voice });
      if (!this.toldOfficer) {
        this.toldOfficer = true;
        g.ui.hint(`An <b>${agency.name}</b> officer saw the video and is coming with a summons. Hold <b>Shift</b> to sprint away, or take it.`, `An <b>${agency.name}</b> officer saw the video and is coming with a summons. Hold <b>RUN</b> to get away, or take it.`, 7000, { urgent: true });
      }
      return;
    }
    this.sendT = 3; // (nowhere out of sight to come from: look again shortly)
  }

  /** nothing solid or wet on the straight way from (x, z) to him; the last INDOORS m may be under the roof he is under */
  clearWay(x, z, inside) {
    const g = this.game, P = g.player.position, L = Math.hypot(P.x - x, P.z - z);
    for (let s = 1.5; s < L; s += 1.5) {
      const qx = x + (P.x - x) * s / L, qz = z + (P.z - z) * s / L;
      if (g.city.isWater(qx, qz) || (!(inside && L - s < INDOORS) && g.safe.insideBuilding(qx, qz, 0.25))) return false;
    }
    return true;
  }

  updateOfficer(dt) {
    const g = this.game, O = this.officer, p = O.p, ag = O.agency, P = g.player, peds = g.peds;
    if (!peds.peds.includes(p)) { this.officer = null; return; }
    O.t += dt;
    const dx = P.position.x - p.pos.x, dz = P.position.z - p.pos.z, d = Math.hypot(dx, dz) || 1;
    if (O.state === 'come') {
      if (P.vehicle || P.state === 'dead' || !g.fines.free()) return this.giveUp(false);
      if (d < REACH) { O.state = 'write'; O.t = 0; p.yaw = yawTo(dx, dz); p.anim = A.talk; p.cadence = 0; g.bark('officer', p.pos, 0, { text: pick(ag.caught), voice: O.voice }); return; }
      if (d < O.best - 0.4) { O.best = d; O.stuckT = 0; } else if ((O.stuckT += dt) > STUCK || d > LOSE) return this.giveUp(true);
      if (!O.ran && O.stuckT > 1.2) { O.ran = true; g.bark('officer', p.pos, 0, { text: pick(ag.run), voice: O.voice }); }
      const step = Math.min(d - REACH * 0.7, ag.speed * dt), sx = dx / d * step, sz = dz / d * step;
      if ((O.scanT -= dt) <= 0) { O.scanT = 0.25; O.open = d < INDOORS && g.safe.insideBuilding(P.position.x, P.position.z, 0.25); }
      if (!O.open) peds.tryMove(p, sx, sz);
      else if (!g.city.isWater(p.pos.x + sx, p.pos.z + sz)) { p.pos.x += sx; p.pos.z += sz; } // (in under the roof: the hall's footprint doesn't stop him)
      // (cadence counts walking strides: a run's are 2.4 times as long)
      p.yaw = yawTo(dx, dz); p.anim = ag.ride ? A.idle : A.run; p.cadence = ag.ride ? 0 : ag.speed / 2.4;
      O.ob.x = p.pos.x; O.ob.z = p.pos.z; g.traffic.obstacles?.push(O.ob); // (the traffic stops for him)
      if (ag.ride && !O.yelled && O.t > 2) {
        // a walker he scoots past has words for him
        for (const q of peds.peds) if (!q.script && !q.pose && q.state === 'walk' && Math.abs(q.pos.x - p.pos.x) < 3 && Math.abs(q.pos.z - p.pos.z) < 3) { O.yelled = true; g.bark('nearmiss', q.pos, 0.5, { text: PMD_YELL }); break; }
      }
    } else if (O.state === 'write') {
      p.yaw = yawTo(dx, dz);
      if (O.t > 1 && !O.wrote) { O.wrote = true; this.summons(ag); }
      if (O.t > 4) this.leave();
    } else if (O.t > 25 || g.peds.life.gone(p.pos.x, p.pos.z)) { peds.remove(p); this.officer = null; return; }
    else if (ag.ride) {
      // off down the road, away from him
      peds.tryMove(p, -dx / d * ag.speed * dt, -dz / d * ag.speed * dt); p.yaw = yawTo(-dx, -dz);
    }
    if (ag.ride) { p.pos.y = 0.15; g.peds.life.scooters.put(p.pos.x, 0, p.pos.z, p.yaw); }
  }

  /** the posts in one summons: each offence that carries a fine is charged it (the title names the one, or counts
   *  them), the rest are warned, fined ones listed first; a stern warning if none carries a fine. The meter clears */
  summons(ag) {
    const g = this.game, count = {};
    for (const id of this.record) count[id] = (count[id] || 0) + 1;
    const rows = Object.keys(count).map(id => ({ ...OFFENCES[id], n: count[id] })).sort((a, b) => b.fine - a.fine), fined = rows.filter(r => r.fine);
    const name = r => `${r.what}${r.n > 1 ? ` ×${r.n}` : ''}`, amount = fined.reduce((s, r) => s + r.fine * r.n, 0);
    const title = !fined.length ? 'Kena Stomp' : fined.length === 1 ? name(fined[0]) : `${fined.length} offences`;
    const list = rows.map(r => !amount ? name(r) : r.fine ? `${name(r)} <b>S$${r.fine * r.n}</b>` : `${name(r)}: warned`).join(' · ');
    const detail = `${list} · as seen on <b>Stomp</b>${amount ? '' : '. Don\'t let me see you again ah.'}`;
    g.fines.charge(title, amount, detail, { by: ag.name, warning: !amount, stamp: amount ? 'Stomped' : null });
    this.heat = 0; this.record.length = 0; this.drainT = 0;
  }

  giveUp(outrun) {
    const O = this.officer;
    if (outrun) this.game.bark('officer', O.p.pos, 0, { text: pick(O.agency.lost), voice: O.voice });
    this.sendT = RESEND;
    this.leave();
  }

  /** done with him: on foot he walks off to the nearest footpath (one of the crowd again), a rider scoots away */
  leave() {
    const O = this.officer, peds = this.game.peds;
    O.state = 'go'; O.t = 0;
    if (O.agency.ride) { O.p.anim = A.idle; O.p.cadence = 0; return; }
    O.p.cadence = 0; peds.release(O.p); this.officer = null;
  }

  /** the officer on the radar while he comes */
  blips() {
    const O = this.officer;
    if (O?.state !== 'come') return NONE;
    BLIP[0].x = O.p.pos.x; BLIP[0].z = O.p.pos.z; return BLIP;
  }
}

// an enforcement officer's uniform: the agency's shirt (NEA's green, LTA's hi-vis) tucked into dark trousers, a cap
// (and NEA's lanyard), black shoes
function dress(p, ag) {
  const L = p.look, C = L.colors;
  C.top = ag.top; C.bottom = ag.bottom; C.acc = ag.acc; C.shoes = 0x121212; C.hair = HAIR.black;
  L.acc = ag.worn; L.pattern = 0; L.sleeve = 1; L.pants = 1; L.tucked = true;
  p.umbrellaTh = 2;
  return p;
}
