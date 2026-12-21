# Grand Theft Auto: Vibe City — Singapore

A browser-only, GTA Vice City–style open world set in a real-data recreation of central Singapore.
Tommy Vercetti lands in the Lion City, vibe-codes a startup with an AI pair-programmer, and raises a Series A.

Everything runs in the browser: Three.js (WebGL2) rendering, Rapier physics compiled to WebAssembly,
a Web Worker that builds the city geometry, and Web Audio synthesising all music, radio and sound effects.
No external art or music: everything is generated in code or from OpenStreetMap data. The voice acting — every
character, radio DJ, street bark and announcement, ~12,000 spoken variants — is pre-rendered with Microsoft's neural
voices (Singapore, Indian, Philippine, Hong Kong and US English) and shipped as audio files; nothing is synthesised
at runtime.

## Run it

```bash
npm install
npm run dev          # http://127.0.0.1:5173
```

Production build: `npm run build && npm run preview` (http://127.0.0.1:4173).
Chrome/Edge/Arc on a recent laptop recommended. Built for Apple M1/M2: it paces itself to a steady 60 fps (also on
120 Hz ProMotion screens), starts base M1/M2 GPUs at a lower pixel budget and adapts resolution if frames start to slip.

Useful URL flags: `?q=low|medium|high|ultra` · `?skipTitle&newgame` · `?checkpoint=m4:chase` (start at a mission
checkpoint, see below) · `?mission=1..8` (a mission's start) · `?freeroam=8` (all missions done) · `?t=21.5` (time of
day) · `?rain=1` · `?stats` (fps / draw calls).

Mission select: the title screen's **Mission Select** and the pause menu's **Missions** tab start any story mission, a
checkpoint inside one, a side job or free roam. The story, money and time of day are set as they would be at that
point. Checkpoint runs don't touch your saved game unless you turn on "Save over my game". By URL:

| Mission | Checkpoints |
| --- | --- |
| 1 The Lion City | `m1` cold open · `m1:ken` meet Ken at Lau Pa Sat |
| 2 Vibe Coding | `m2` WeHustle · `m2:code` the vibe-coding minigame |
| 3 Chope! | `m3` Clarke Quay · `m3:rush` the lunch rush, in the Stinger |
| 4 Poached | `m4` Lance calls · `m4:chase` the chase |
| 5 Demo Day | `m5` WeHustle · `m5:drive` the timed drive, in the Infernus |
| 6 The Pitch | `m6` Sands Expo · `m6:pitch` the pitch minigame |
| 7 Street Circuit | `m7` the grid · `m7:lap2` lap 2 |
| 8 Term Sheet | `m8` the SkyPark · `m8:deal` the term sheet |
| Side jobs, free roam | `go_viral` · `getaway` · `freeroam` (story complete) · `freeroam:3` (three missions passed) |

Add `&skipTitle` to go straight in without the press-start screen (play-tests).

Regenerate the map from OpenStreetMap: `node tools/fetch-osm.mjs && node tools/build-city.mjs`.
The rest of the island round the central map (the outer world, `public/data/island/`) comes from OpenStreetMap too:
`node tools/fetch-island.mjs && node --max-old-space-size=4096 tools/build-island.mjs` (77 Overpass cells and their
paving, cached under `tools/cache/island/`; the build needs the central map's caches in `tools/cache/` to leave out
what it already has, and prints the tiles, bytes, buildings and road length, then the deploy size). Map data
© OpenStreetMap contributors (ODbL).

Deploy: a static Vite site that fits Vercel's free Hobby tier. Import the repo (framework Vite, build `npm run build`,
output `dist`) or run `vercel` from the repo root; `.vercelignore` keeps the CLI upload to what the build needs.
`node tools/deploy-size.mjs` prints the upload size and fails past 90% of the Hobby caps (100 MB, 15,000 files).

## The city

- ~6 km × 4.2 km of central Singapore built from live OSM data: 8,500 real buildings with real heights and
  roof shapes, 15,000 road segments with lanes, bridges and flyovers, the coastline, Marina Bay, the Singapore
  River, parks and 60,000 trees.
- Round it, the rest of Singapore, drivable end to end: 117,000 more OSM buildings and 4,500 km of roads, streamed in
  1 km tiles around you with the same facades, roads and ground, the coast and the far land to the horizon, and the
  whole island on the map (`?noisland` turns it off).
- Hand-modelled landmarks: Marina Bay Sands and the SkyPark (with the Spectra lasers), ArtScience Museum,
  Gardens by the Bay Supertrees (nightly light show with music) and domes, Singapore Flyer (rideable),
  Esplanade, the Merlion, Helix Bridge, CapitaSpring, Guoco Tower, Oasia, PARKROYAL Pickering,
  Pinnacle@Duxton, Marina One, Old Supreme Court, Victoria Theatre, St Andrew's, Sultan Mosque, Lau Pa Sat,
  Fullerton, Raffles Hotel, Clarke Quay, Chinatown temples, Marina Barrage and more.
- Procedural facades with interior-mapped rooms, HDB colour accents, shophouse shutters, glowing shop signs,
  Chinatown lantern strings, bus shelters, street lamps, working traffic lights, ERP gantries.
- Real time of day (sunset ~19:00), tropical thunderstorms with wet roads, planar water reflections.
- Tropical sky: fair-weather cumulus with sun-lit tops and self-shadowed bases, high cirrus, humid horizon haze,
  towering cumulus on the horizon through the afternoon, an orange-grey light-pollution dome and city-lit clouds at
  night. Storms bring multi-stroke lightning (forked bolts
  on the horizon, clouds lighting up) with thunder delayed by the strike's distance.
- Photographic finish: physically-based bloom (no threshold halos), split toning and fine film grain, eye
  adaptation that won't blow a daytime sky out to white, and opens up in the golden hour.
- City-scale lighting: a height map of the whole city (rendered once at load) gives every street and tree far-field
  sun shadows out to ~1 km and darkens narrow street canyons; altitude-aware haze clears as you climb; ambient
  occlusion grounds cars, kerbs and columns. Water reflections are sunlit and blur with the chop; in the rain, roads
  reflect the street (lamp heads, windows and tail lights streak across the wet asphalt).
- Buildings by use: shophouses and HDB void decks get shops (a void deck's row facing the street: provision shop,
  medical hall, minimart, salon and a Singapore Pools outlet with its queue, longest before a draw); hospitals, offices,
  hotels and condos get lit lobbies; any other long wall facing a street gets a shop every ~12 m with backlit ad panels
  between; HDB blocks have aircon units; offices empty out at night floor by floor. Footprints that OSM drew over the kerb are
  pushed back so no wall stands in the road.
- Night landmarks: Marina Bay Sands as a hotel at night (scattered warm rooms), Supertrees as dark steel lattices with
  LED points (colour waves during Garden Rhapsody), an underlit ArtScience lotus, Spectra lasers over the bay at 20:00
  and 21:00.
- 60,000 trees of nine Singapore species (rain trees arching over avenues, flame of the forest, tembusu, palms…) with
  pre-rendered impostors far away; fallen blossoms under flowering trees; trunks you can actually crash into.
- Left-hand traffic with lane changes at junctions, signals and car-following; pedestrians on the sidewalks who keep
  left, fall in behind or pass someone slower, flee, get knocked over (then complain in Singlish) and wave down taxis.

## Driving

Fixed 60 Hz physics with interpolated rendering (no judder at any frame rate), a low centre of mass, speed-sensitive
steering with a grip budget and yaw-stability assist, ramped pedals, real brake force, a stable motorbike balance
controller, and a smooth chase camera. Respawns, MRT rides and Claudia's teleports always land you somewhere you can
walk out of.

Tommy can swim: fall off a quay, dive off a bridge, bail out of a boat mid-bay or sink a car and he surfaces and
treads water. **WASD** front crawl, **Shift** faster, swim into a low edge (or **Space** at one) to haul himself out,
**F** next to a boat to climb aboard. Every footbridge has stairs down on both ends that open onto the street.

## Story (8 missions)

1. **The Lion City** — sunset over the bay at the wheel of an Infernus; meet Ken Rosenberg at Lau Pa Sat.
2. **Vibe Coding** — pick a startup (ChopeChain, Kopi.ai, DurianDash) and vibe-code it with Claudia, the AI.
3. **Chope!** — Lance Vance's growth hack: hit four hawker centres before the lunch rush ends.
4. **Poached** — chase down the Why Combinator scout who stole the laptop.
5. **Demo Day** — race across town in the Infernus to the Marina Bay Sands Expo.
6. **The Pitch** — pitch Priya (Merlion Ventures), Chad (Sandhill) and Auntie Mei.
7. **Street Circuit** — two laps of the Marina Bay street circuit against Kyle and friends.
8. **Term Sheet** — negotiate with Temasick Holdings on the SkyPark. Fireworks.

## Free roam

- **Rides:** helicopters (rooftop helipad near Raffles Place), speedboats, jet skis, a river bumboat, delivery
  bikes, and anything you can carjack. MRT entrances work as fast travel (S$1.80, tap your EZ-Link).
- **Side jobs (green markers):** Snatch taxi duty (press **T** in any taxi, with a Singlish quiz for tips),
  DurianDash drone deliveries, pitch-deck courier, "ship a feature" vibe-coding sessions, Kopi Uncle and
  Chope Rampage hawker minigames, and a Singapore Flyer ride.
- **Collectibles & stunts:** 24 hidden kaya toasts, unique stunt jumps across the river (slow-mo replay).
- **City services:** Chope 'n' Spray respray garages (clears your wanted level), hawker stalls that heal,
  the capsule-hotel safehouse to save and sleep.
- **Law:** stars only come from crimes the police actually witness — a patrol car or the Air Wing with a line of
  sight, or one of the red-light/enforcement cameras on poles at busy junctions. One star brings the Traffic Police on
  motorcycles, two the patrol cars, three the Air Wing (searchlight at night) and roadblocks across the road ahead.
  Units drive the road network to you (traffic pulls over for the siren), then PIT your rear quarter or box you in
  when you slow. Break their line of sight and the stars blink while a search area flashes on the radar: get out of
  it and stay out to lose them. SPF control's radio chatter is voiced (road names and all). Busted = S$500 fine.
- **Fine City:** speed and red-light cameras, hospital horns and jaywalking cost money (into debt if you're broke)
  and demerit points (the licence meter under your cash). 24 points suspend your licence: every enforcement camera
  that sees you driving then calls the police. AXS kiosks by the MRT exits reinstate it (composition fee and a
  Basic Theory Test retest) or work off a debt with a Corrective Work Order.
- **Durians:** take one off a shop's fruit display (or a night-market stall) by walking up to it, up to three, and
  **G** (THROW on a phone) lobs it at whoever is in front: they go down, a green stink cloud clears the street and
  the phones come out (#durianattack). Assault with a durian is a crime if the police see it, and the MRT gantry, the
  bus captain and the taxi uncle all have a fine for carrying one.
- **Toughness:** Tommy has 150 health; a burning car gives you six seconds to bail before it blows, and the blast
  hurts less the further away you are. Cars differ in durability — bikes and sports cars give out first, SUVs,
  police cars, lorries and buses take a beating.
- **Ambience:** seven generative radio stations, bumboats on the river, airliners overhead, Supertree light show
  with music (19:45 & 20:45), Spectra lasers, fireworks over Marina Bay every night at 21:00, thunderstorms.
- **Living city:** Satay Street — Boon Tat Street beside Lau Pa Sat closes to cars every night from 19:00 and fills
  with tables, smoking grills and diners; tourists photographing the Merlion; office lunch crowds at Raffles Place;
  crowds for the Supertree show; district-appropriate pedestrians (aunties in Chinatown, suits in the CBD); the
  estates busy at the commutes, children on the playgrounds after school, the old folk on the void-deck benches, aunties
  back from market chatting over their trolleys, uncles over one more kopi all afternoon.
  E-scooter riders zipping down the pavements (walkers scatter), the karung guni uncle with his cart and horn,
  "no durians" signs at every MRT entrance, a Hungry Ghost getai at an HDB estate every night (the front row left
  empty for the spirits, joss paper burning in the bins), and NDP rehearsal Saturdays: a Chinook flying the flag
  over Marina Bay, the Red Lions dropping onto the Padang, fireworks over the Float.
- **Hype economy:** stunts go viral and raise your startup's valuation; arrests and crashes make the news.
  Near misses at speed (a car or a pedestrian within a metre) pay cash — chain them for a multiplier.
  **B** in a car = Kopi Gao boost (caffeine nitro).
- **Extras:** photo mode (**`**) with film filters, a rainbow after tropical storms, and Claudia texting you
  commentary on your life choices.

**Vibe-code the city:** press **/** and type to Claudia, your AI pair-programmer: *make it rain*, *sunset*,
*spawn a helicopter*, *3 taxis*, *take me to the Merlion*, *drive me to Lau Pa Sat* (autopilot), *fireworks*,
*durians*, *low gravity*, *synthwave mode*, *more traffic*. Press **Y** in a car for Claudia Autopilot to your waypoint.

## Controls

| On foot | | Driving | | Flying | |
|---|---|---|---|---|---|
| WASD | move | W / S | throttle / brake | Space / Shift | climb / descend |
| Mouse | look (click to lock) | A / D | steer | W / S | forward / back |
| Shift | sprint | Space | handbrake | A / D | turn |
| Space | jump | Q / E | radio station | Q / E | strafe |
| F | enter / jack vehicle | H | horn / siren | F | exit |

M map (right-click: waypoint) · Esc pause · ` photo mode · / prompt Claudia · Y autopilot · T taxi duty ·
Enter skip dialogue · V / mouse wheel camera distance · C look back · left click (mouse captured) punch · G throw a durian.
Mouse look captures the mouse on click; where the browser won't allow that, click-and-drag looks around.

**Phones and tablets** (landscape) get on-screen controls: a floating move stick under the left thumb (it also
steers), drag anywhere else to look, pinch to zoom, and context buttons on the right — JUMP / RUN / PUNCH / ENTER (and THROW with a durian
in hand) on foot, GAS / BRAKE / DRIFT / EXIT / HORN / RADIO / KOPI in a car, UP / DOWN in the air, CLIMB / BOARD in the water.
Tap the radar for the map (long-press sets a waypoint); the top bar has pause (and skip while someone talks), and the
pause menu has camera view, Claudia and fullscreen.
The radar moves to the top-left so nothing the thumbs use covers it. Touch-first devices start on the Low preset.

## Cheats (type them while playing)

ASPIRINE · PRECIOUSPROTECTION · LEAVEMEALONE · FINECITY · SHIOK · CHOPPER · JETSKI · DURIANRAIN · SEAWAYS ·
COMEFLYWITHME · ALOVELYDAY · CATSANDDOGS · HAZESEASON · LIFEISPASSINGMEBY · BIGBANG · GREENLIGHT ·
KIASUDRIVERS · STILLLIKEDRESSINGUP · KACHING · NIGHTOWL · VICEVISION

## Credits

Map data © OpenStreetMap contributors, ODbL. Fonts under the SIL Open Font License (see `public/fonts`).
A fan-made parody; not affiliated with Rockstar Games. All companies and characters are fictional.
See `ARCHITECTURE.md` for the code layout.
