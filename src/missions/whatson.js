// What's on tonight: the city's timed spice (world/scenes.js, world/spice.js, missions/dragrace.js) runs on the clock
// and the calendar, and nobody would find it without being told. At 18:00 in free roam Claudia texts the evening's
// list, and each event that has a place gets a star on the radar (at its rim when far) until it's over.
const inWindow = (t, a, b) => (a <= b ? t >= a && t < b : t >= a || t < b);

// the evening's events: the radar label, the line in the text, the hour its star goes (they all show from FROM), where it
// is (null: no one place) and, for one that isn't every night, whether it's on tonight
const EVENTS = [
  { id: 'ndp', label: 'NDP rehearsal', line: '6.45pm NDP rehearsal: the flag over the bay, Red Lions onto the Padang',
    until: 20, tonight: g => g.scenes?.spice?.weekday === 0, at: () => ({ x: 395, z: -480 }) },
  { id: 'satay', label: 'Satay Street', line: '7pm Satay Street by Lau Pa Sat',
    until: 2, at: g => g.scenes?.list.find(s => s.id === 'satay')?.c },
  { id: 'getai', label: 'Getai', line: '7.30pm getai at a void deck near you (front row is for the spirits)',
    until: 0.5, at: g => g.scenes?.spice?.site },
  { id: 'rhapsody', label: 'Garden Rhapsody', line: '7.45 and 8.45pm Garden Rhapsody',
    until: 21.1, at: g => g.landmarks?.pois?.find(p => p.id === 'supertrees') },
  { id: 'dragrace', line: 'After 8pm Ah Beng waits at red lights: flash your lights at him', until: 4.5, at: () => null },
];
const FROM = 18, SEND_BY = 22.5;

export class WhatsOn {
  constructor(game) {
    this.game = game;
    this.sentDay = -1;   // the spice calendar's day the list last went out
    this.tonight = [];   // the events on the list
  }

  /** once a second: send the list at six, and let each star go once its event is over */
  update(talk) {
    const g = this.game, t = g.sky.time, day = g.scenes?.spice?.day ?? 0;
    this.tonight = this.tonight.filter(e => inWindow(t, FROM, e.until));
    if (this.sentDay === day || t < FROM || t >= SEND_BY) return;
    if (g.missions.active || g.activities?.busy || g.ui._sub || g.cameraRig.override || g.player.state === 'dead' || g.audio?.voice?.busy()) return;
    this.sentDay = day;
    this.tonight = EVENTS.filter(e => (!e.tonight || e.tonight(g)) && inWindow(t, FROM, e.until));
    if (!this.tonight.length) return;
    talk.lastT = talk.t; // (no city talk right on top of it)
    g.audio?.sfx?.('text_message');
    g.ui.phone.text('Claudia (AI)', `<b>What's on tonight</b> (starred on your radar)<br>${this.tonight.map(e => e.line).join('<br>')}`, 12000);
  }

  /** a star at each of tonight's events that has a place (the getai's once it's up) */
  blips() {
    const out = [];
    for (const e of this.tonight) { const p = e.at(this.game); if (p) out.push({ x: p.x, z: p.z, type: 'event', label: e.label }); }
    return out;
  }
}
