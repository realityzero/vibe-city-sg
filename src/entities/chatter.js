// SPF control on the radio during a chase. Every line is a few short clips spoken back to back (playSeq), so the
// whole set stays finite for the offline voice-over (tools/vo/gen-dyn.mjs enumerates it from here): the fixed
// phrases once, the varying ones per value. A road is always its own clip ("on Beach Road."), shared by every line;
// so are the heading, the call sign and the district. The subtitle is the clips joined.
// Slots: {veh} the suspect's vehicle ("in a Stinger" / "on foot"), {dir}, {road}, {pl} call sign, {d} district.
export const CHATTER = {
  start: [['All units, all units: suspect {veh},', 'heading {dir},', 'on {road}.', 'Failed to stop.'],
    ['Control to all stations: suspect failed to stop,', 'on {road}.', 'Heading {dir}.', 'Proceed with caution.']],
  bikes: [['{pl} in pursuit,', 'on {road}.', 'Heading {dir}.', 'Suspect not stopping, over.'],
    ['{pl}: suspect weaving,', 'on {road}.', 'Request backup lah.']],
  cars: [['Patrol cars responding,', 'on {road}.', 'Box him in, don\'t chase him into a hawker centre.'],
    ['Fast Response Car joining,', 'on {road}.', 'ETA one minute, maybe two if got ERP.']],
  heli: [['Air Wing overhead. We have eyes on the suspect.'], ['Police helicopter on station over {d}.', 'Spotlight ready.']],
  roadblock: [['Roadblock up,', 'on {road}.', 'He won\'t get through.'], ['Units setting up a roadblock,', 'on {road}.', 'Nobody gets through, can?']],
  pit: [['Attempting PIT manoeuvre,', 'on {road}.'], ['Going for the rear quarter. Hold on!']],
  box: [['Box him in! Box him in!'], ['Suspect slowing,', 'on {road}.', 'All units close in.']],
  lost: [['Lost visual,', 'on {road}.', 'Set up a search perimeter.'], ['Suspect out of sight in {d}.', 'Search the area, check the void decks.']],
  spotted: [['Visual! Suspect sighted,', 'on {road}.', 'Heading {dir}.'], ['Got him again,', 'on {road}.', 'Moving {dir}.']],
  clear: [['Suspect has left the search area. All units resume patrol.'], ['Negative contact. Stand down. Somebody update the KPI.']],
  suspended: [['Driver\'s licence is suspended, and he is still driving. Wah, steady.']],
};
export const DIRS = ['eastbound', 'westbound', 'southbound', 'northbound'];
export const CALL_SIGNS = ['TP 21', 'TP 34', 'TP 47', 'TP 52', 'TP 68'];       // Traffic Police bikes
export const NO_ROAD = 'the main road', NO_DISTRICT = 'the city';
/** "in a Stinger" / "in an Infernus" / "in an SPF Patrol Car" / "on foot" */
export const vehPhrase = name => name ? `in ${/^(?:[AEIOU]|S[A-Z]{2})/.test(name) ? 'an' : 'a'} ${name}` : 'on foot';

/** one line of a kind (r in [0, 1) picks which): the clips to play and, joined, the subtitle */
export function chatterLine(kind, r, s) {
  const tpl = CHATTER[kind][Math.floor(r * CHATTER[kind].length)];
  return tpl.map(c => c.replace(/\{(\w+)\}/g, (_, k) => k === 'veh' ? vehPhrase(s.veh) : k === 'road' ? (s.road || NO_ROAD) : k === 'd' ? (s.d || NO_DISTRICT) : s[k]));
}

/** every clip any line can play, for the voice-over generator: roads (lane-graph names), vehicle names, districts */
export function chatterClips(roads, vehicles, districts) {
  const out = new Set(), vals = { veh: [null, ...vehicles], road: [NO_ROAD, ...roads], d: [NO_DISTRICT, ...districts], dir: DIRS, pl: CALL_SIGNS };
  for (const lines of Object.values(CHATTER)) for (const tpl of lines) for (const c of tpl) {
    const slot = /\{(\w+)\}/.exec(c)?.[1];
    if (!slot) { out.add(c); continue; }
    for (const v of vals[slot]) out.add(c.replace(`{${slot}}`, slot === 'veh' ? vehPhrase(v) : v));
  }
  return [...out];
}
