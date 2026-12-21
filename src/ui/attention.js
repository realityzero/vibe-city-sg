// What the HUD shows when several things want the screen at once. Every overlay that competes for the player's eye is
// a row of OVERLAYS: the screen slots it holds while up, its rank, how long it may wait for them, and whether it also
// waits for a calm moment. A slot holds one overlay at a time. One of a higher rank takes it (the one up yields: a
// landing ticket or a note steps aside to come back after, a stub goes); an equal or lower one waits its turn, and once
// its wait runs out it expires (a ticket goes straight to its stub; a clip, a stub or a tip is dropped). The same
// overlay asked for again replaces itself. It runs on the overlays' own events, plus a 4 Hz check while something
// waits or a calm-only overlay is up: nothing per frame.

export const OVERLAYS = {
  // the moment the eye jumps to: CLOSE SHAVE over the road takes it, a ticket landing waits for it
  shave: { slots: ['moment'], rank: 4 },
  // the column under the cash: a bystander's clip card, a ticket landing (after the moment and any card), the ticket's
  // one-line stub once it has landed
  clip: { slots: ['column'], rank: 3, wait: 3000 },
  ticket: { slots: ['moment', 'column'], rank: 2, wait: 8000 },
  stub: { slots: ['column'], rank: 1, wait: 10000 },
  // the district's name flashed as he enters it, where the column's card or ticket comes down over it: the least of
  // them (anything for the column takes it down; a name that can't show within 2.5 s is stale and dropped)
  zone: { slots: ['column'], rank: 0, wait: 2500 },
  // the note card (mission notes and tips). On a touch screen a new objective holds it for its first 4 s: the small
  // screen reads one thing at once
  objective: { slots: ['note'], rank: 2 },
  help: { slots: ['note'], rank: 1, wait: 6000 },
  // a controls tip: only in a calm moment with nothing else up (it holds every slot, so anything that comes up
  // outranks it)
  tip: { slots: ['moment', 'column', 'note'], rank: 0, wait: 20000, calm: true },
};

const clash = (a, b) => OVERLAYS[a].slots.some(s => OVERLAYS[b].slots.includes(s));

export class Attention {
  constructor() {
    this.calm = () => true;  // the game's say: not driving fast, no chase, race or side job under way
    this.hooks = {};         // name -> { show(payload), yield?(payload), expire?(payload) }
    this.up = new Map();     // name -> payload: the overlays on screen
    this.queue = [];         // { name, payload, until }: waiting for their slots
    this.timer = 0;
    this.pumping = false; this.again = false;
  }

  /** show(payload) puts the overlay up; yield(payload) takes it down for a higher rank (or, calm-only, for a moment
   *  that stopped being calm); expire(payload): it waited too long */
  add(name, hooks) { this.hooks[name] = hooks; }

  /** up now if its slots are free or held by lower ranks, else in the queue (a request of the same overlay replaces it) */
  request(name, payload) {
    this.queue = this.queue.filter(q => q.name !== name);
    this.queue.push({ name, payload, until: performance.now() + (OVERLAYS[name].wait || 0) });
    this.pump();
  }

  /** the overlay is finished (its own time is up): its slots go to whoever waits */
  done(name) { if (this.up.delete(name)) this.pump(); }

  isUp(name) { return this.up.has(name); }

  pump() {
    // (a hook may ask for an overlay while this runs: one more pass instead of a nested one)
    if (this.pumping) { this.again = true; return; }
    this.pumping = true;
    do { this.again = false; this.pass(); } while (this.again);
    this.pumping = false;
    clearTimeout(this.timer);
    if (this.queue.length || [...this.up.keys()].some(n => OVERLAYS[n].calm)) this.timer = setTimeout(() => this.pump(), 250);
  }

  pass() {
    const now = performance.now(), calm = this.calm();
    if (!calm) for (const [n, p] of this.up) if (OVERLAYS[n].calm) this.takeDown(n, p);
    // highest rank first, oldest first within a rank
    const order = this.queue.slice().sort((a, b) => OVERLAYS[b.name].rank - OVERLAYS[a.name].rank);
    for (const q of order) {
      if (!this.queue.includes(q)) continue; // (asked for again by a hook meanwhile: the newer one goes next pass)
      const o = OVERLAYS[q.name], held = [...this.up.keys()].filter(n => n !== q.name && clash(n, q.name));
      const wait = (o.calm && !calm) || held.some(n => OVERLAYS[n].rank >= o.rank);
      if (wait && now < q.until) continue;
      this.queue.splice(this.queue.indexOf(q), 1);
      if (wait) { this.hooks[q.name].expire?.(q.payload); continue; }
      for (const n of held) this.takeDown(n, this.up.get(n));
      this.up.set(q.name, q.payload);
      this.hooks[q.name].show(q.payload);
    }
  }

  takeDown(name, payload) { this.up.delete(name); this.hooks[name].yield?.(payload); }
}
