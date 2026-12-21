# Grand Theft Auto: Vibe City (Singapore) — architecture & conventions

Browser-only open-world game. Tommy Vercetti lands in Singapore, vibe-codes a startup and raises a Series A.
Three.js r186 (WebGL2) + Rapier3D (WASM physics) + Web Workers + Web Audio. Vite dev server, vanilla ES modules (no TS).

## Run
```
npm run dev            # http://127.0.0.1:5173  (main game: index.html)
npm run data           # regenerate public/data/* (fetch-osm uses tools/cache when present, build-city, building-uses)
```
Dev/test pages live in `dev/*.html` (served by the same Vite server, e.g. http://127.0.0.1:5173/dev/landmarks.html).
Headless screenshots: `node tests/shot.mjs <url> <out.png>` (Playwright chromium; see tests/).

## World conventions (IMPORTANT)
- Units: metres, seconds, radians. **x = east, z = south, y = up. North is -z.**
- Projection from OSM: `x = (lon - 103.849) * 111292.0`, `z = -(lat - 1.287) * 110574` (see public/data/city.json `meta`).
- World extents: the detailed core ≈ x ∈ [-3005, 3005], z ∈ [-2101, 2101]; the outer world (below) the rest of the
  island, ≈ x ∈ [-27000, 27000], z ∈ [-21000, 15000].
- Ground (land) at y = 0. Water surface (Marina Bay, river, sea) at **y = -1.4** (`WATER_LEVEL` in src/core/constants.js).
- Singapore drives on the **left**.
- Game time: hours 0..24 (`env.time`), 1 real second ≈ 1 game minute in free roam.

## Data (public/data)
- `city.json` — `{meta, buildings[], roads[], graph{nodes,edges}, trees[], rail[], pois[]}`
  - building: `{id, p:[x0,z0,x1,z1,...] outer ring, ho?:[[...]] holes, h:height, m?:minHeight, s:style, l:levels, c?:wallColor int, rc?:roofColor int, r?:roofShape, rh?:roofHeight, n?:name, hn?:HDB block number (OSM addr:housenumber, e.g. "119B"), pt?:1 if building:part}`
    (a `building:part` takes its outline's HDB / condo class: `tools/build-city.mjs`)
  - style ids: glass 0, office 1, resi 2, hdb 3, shophouse 4, lowrise 5, civic 6, parking 7, canopy 8, industrial 9, station 10
  - road: `{p:[...], c:class(0 motorway..5 residential,7 service,8 pedestrian,9 footway), w:width, lf?, lb? lanes fwd/back, o?:oneway, b?:bridge, y?:[elev per vertex], cv?:covered, n?:name, x?:crossing}`
  - bridge decks (`tools/bridge-decks.mjs`): spans that meet are one structure whatever their OSM `layer`; each wants a
    deck height (a named bridge's real one — Benjamin Sheares 27 m, Merdeka, Esplanade, Bayfront, the Helix; 6.8 m a
    layer over a road; else a low arch over the river, a canal or a drain) and comes down only at the structure's free
    ends. Ground ways leaving a span mid-way (slip roads, stairs, short gaps between spans) and the approaches of flyovers
    too short to climb (through an interchange's junctions if need be, never the road crossed) are lifted and split (the
    raised part becomes a bridge way). Grades ≤ 6 % on roads (stair-steep on footbridges), 40 m sag curves, rounded
    crests. The build fails (`validateBridges`) on a deck that dips to the ground between raised spans, steps where two
    meet, or climbs steeper than its grade.
- `ground.png` — 2 m/px RGBA mask over the bbox. R: 255 land / 128 pond / 0 water. G: vegetation (255 park/grass, 180 woods, 100 pitch). B: paving (255 plaza, 220 sidewalk, 200 parking, 150 building apron).
  A: signed distance (+-3 m) from the texel's centre to the edge of its ground class, measured on the vector geometry the
  raster came from (`tools/ground-sdf.mjs`; within two texels of a class edge R, G and B are rewritten to the class
  the geometry has at the texel centre, and a sliver with no neighbour of its class takes its neighbours', so class
  and distance agree): the ground shader interpolates it into crisp sub-texel class edges, with
  kerbs, edging courses and the quays' granite coping along them; seawalls follow the same contour. Read it with
  `world/groundmask.js` (a canvas premultiplies colour by alpha: the class codes would come back rounded);
  `City.waterEdge(x, z)` is the drawn waterline as a distance (shore shelf, landmark sites).

## Outer Singapore (the island round the core)
The core (`city.json`, built whole at load) is the central 6 x 4.2 km. The rest of the island is a lighter layer
streamed by 1 km tile around the player (`world/island.js`), built without touching how the core is built or loaded:
- **Data** (`tools/fetch-island.mjs` -> `tools/build-island.mjs` -> `public/data/island/`, format in
  `world/islandFormat.js`): 77 Overpass cells of 0.05 deg (and a second query each for the paving: service roads,
  footpaths, car parks), then per 1 km tile (gzip) the buildings (outline, height, style, OSM colours), road pieces
  (class, lanes, one-way, bridge, distances to the junctions before and after), paving strokes and areas, and the
  ground classes at 4 m (land / pond / water from the coastline and water areas, park / woods / pitch). What the
  core draws is left out by OSM id (its own query's ways: `tools/cache/buildings.json`, `roads.json`), so an outer
  road starts at the node the core's way ends at: the carriageways meet. Johor and Batam are left out
  (coast rings that close in Singapore's box; features near its land). `far.bin` is every tile's land at 50 m;
  `map.bin` the coast, water, green and roads for the map. 10.5 MB, 1016 files.
- **Runtime**: a module worker (`worker/islandTile.worker.js`, started when there is a tile to build and ended after
  10 s idle: its heap is not held while playing in the core) turns a tile into the core's vertex layouts (walls
  with a facade record each, flat roofs, road ribbons with junction fades, ground quads less the core's rectangle, a
  height field and the buildings' collider triangles in quarters); the main thread uploads it GPU-only (`toGeometry`: arrays
  released after upload) with the core's materials (twins of walls / roofs / roads: same programs, a per-tile record
  texture) and one step a frame of fetch / show / street / one collider (`_advance`). The street: lamp posts every
  34 m along carriageways (`props.js` draws a tile's set with the core's: `addLamps` / `removeLamps`), the tile's
  street-light map (R8 at 4 m, as `props.js` LightMap; the tile's facade, road and ground materials read it in place of
  the core's: same programs, their own uniforms), and trees along streets and in parks and woods (`vegetation.js`
  `addTrees` / `removeTrees`: indices reused, trunks solid through `treecolliders.js`; phones plant half the park and
  woods trees). The core's lamp map gives no light past its edge (clamped, it ran out in streaks). Tiles within `radius` of the camera load,
  nearest first; past `radius + keep` they go (geometry, textures, materials and colliders freed). Everywhere else
  the far land (one BatchedMesh, an instance per tile, hidden where the tile is drawn in full) keeps the island's
  shape to the horizon. `settle(x, z)` waits for the ground round a spot (the load, `?pos`, teleports), the
  streaming pinned there meanwhile.
- **Physics**: each tile adds a Rapier height field (land 0, ponds, deep water, land under every carriageway) and
  its buildings as four trimeshes (a quarter's tree builds in a frame); the core's boundary walls are off (`addGround(..., { walls: false })`), and the core's
  procedural outskirts (filler estates past its edge) are skipped (their random draws still run: the core is
  unchanged). Seaways' sea floor spans the island. `city.isWater` past the core asks the loaded tiles (their mask's
  water and ponds, a bit a 4 m texel): the coast out there is water to the player, boats and people.
- **Map**: `ui/mapRender.js` `IslandMap` draws the island under the core's map as vectors (coast, water and green as
  Path2Ds culled by box; zoomed out the main roads, zoomed in every street of the 1 km cells in view, packed in typed
  arrays; loaded the first time a view reaches past the core); the map pans and zooms out over the whole island,
  titled Singapore. From 0.25 px/m the buildings of the tiles in view (read from the tile files, 24 kept); further out a
  built-up tone along the streets, so the core does not stand out as a pale rectangle.
- Not out there yet: traffic (it drives the core's lane graph, `roadnet.js`; the tiles carry road pieces, not lanes and
  their junction links) and flyovers (the tiles' roads lie flat: their data flags a bridge but carries no layer or
  height, so interchanges cross at grade).
- Off with `?noisland`. Phones (Low) get all of it with a smaller ring (radius 900 m, kept to 1200 m), and no tiles
  during the load (they stream in once playing, off the load's memory peak). Measured with `tests/mobile/iphone.mjs --at x,z` (the play checks out in the outer
  world), `tests/scratch/islandtour.mjs` (12 far places and back: buffers, textures and heap return to where they
  were), `tests/scratch/island.mjs` (drives out across the core's edge: the car stays on the road; frame times and the
  island's longest steps), `tests/scratch/islandwater.mjs` (isWater against the tiles round a coast; a swim off it)
  and `tests/scratch/islandshots.mjs` (`--q low --vp 844x390`: the phone).

## Shared runtime contracts
- `src/gfx/globals.js` exports shared uniform objects (`U.time`, `U.night` 0..1, `U.rain` 0..1, `U.wet`, `U.sunDir`, `U.wind`) — any custom shader may reference them; the engine updates them every frame.
- Everything that animates exposes `update(dt, env)` where `env = { time (hours), night (0 day..1 night), rain (0..1), camera, playerPos (THREE.Vector3) }`.
- Materials: physically based (`MeshStandardMaterial`/`MeshPhysicalMaterial`). `scene.environment` is a PMREM of the procedural sky, so metal/glass reflect automatically. Night lights = emissive (bloom picks up values > 1 via emissiveIntensity). Use `U.night` to fade emissive.
- Performance budget (target: Apple M1/M2 integrated GPU, 60 fps): merge static geometry (`BufferGeometryUtils.mergeGeometries`), instance repeated parts, share materials, avoid per-frame allocations. Whole frame (shadow + reflection + main) ≈ 600 draw calls, ~3M triangles.

## Frame-time hygiene (no hitches)
- `Game.warmUp()` runs behind the title screen: prebuilds every traffic/hero vehicle asset, sets the final environment map, compiles every program with `compileAsync` **while a render target is bound** (output colour space is part of the program key), uploads all geometry in batches through an ortho camera, then renders one real frame with every optional post pass on and every shadow caster unculled (so depth-material variants exist). `node tests/scratch/newprogs.mjs` must report **0** programs compiled after warm-up — anything created later (missions, cheats) should reuse existing material types.
- Create materials/meshes at load and toggle `visible`; never add/remove lights at runtime (light count is in every lit program's key — `fx.flash` and `wanted.spot` are permanent, intensity-animated). Shadow type is `PCFShadowMap` (r186 silently swaps `PCFSoftShadowMap`, recompiling everything).
- Transparent `DoubleSide` materials get `forceSinglePass` (three.js otherwise flips `side` and bumps `material.version` twice per draw → a full program lookup every frame).
- A material drawn both batched or instanced and plain switches program at every draw that changes between the two, and three re-derives the program's parameters each time (megabytes of garbage a second): plain meshes beside a batch or a near pool get their own copy (`twinMaterial` for patched materials: same programs). The shadow pass draws every caster without a depth material of its own with one shared `MeshDepthMaterial`: batched, instanced and skinned casters get theirs (`depthTwin`, given in warm-up; same programs). `tests/scratch/matflip.mjs` lists offenders.
- No layout reads in per-frame UI (`ResizeObserver`-cached sizes; `restartClass()` instead of the `offsetWidth` reflow trick). Dynamic resolution resizes at most every few seconds (median frame time, hysteresis, back-off) because each resize reallocates every post target.
- No texture uploads in steady play beyond what changes every frame (the player's bones): ANGLE on Apple GPUs
  (Safari) writes a texture the GPU may still be reading — sampled earlier in the frame or by a frame in flight — only
  after flushing and waiting for the GPU (`waitUntilCompleted` in the GPU process). three re-uploads a BatchedMesh's
  draw -> instance list before every pass; the city batches (identity matrices, no colours) keep their first one, and
  flush there instead (a commit, no wait): a frame committed as one command buffer left ~40 MB more driver memory in
  the GPU process. The player's bone matrices rotate through three textures. `tests/mobile/uploads.mjs` lists the
  uploads per frame with their callers.
- Instanced pools upload only their live prefix (`addUpdateRange`); particle pools hide themselves when empty. Line-of-sight BVHs are built for mission locations during warm-up and the rest in idle time while menus are up.
- Tools: `tests/hitch.mjs` (start flow + clicks/pause/map with long-task attribution), `tests/profspikes.mjs` (busy spans in a CPU profile), `tests/scratch/newprogs.mjs`, `tests/scratch/matflip.mjs` (materials forcing per-draw program switches), `dev/sky.html` (sky look-dev bench).

## Frame pacing, resolution and GPU budget
- `Game.loop()` paces ticks to a 60 Hz deadline: on 120/144 Hz displays the in-between rAF callbacks are skipped (an
  M1/M2 can't draw the city at 120; steady 60 beats uneven 70-90). Each 60 Hz slot that passes without a tick counts as
  *missed*; `Renderer.trackFrame()` steps resolution down after two one-second windows with >5% missed slots (unless the
  CPU is the limit) and probes back up with backoff — down to 0.75 of the preset's pixel ratio, then the water's
  mirror of the city goes (`onShed`), and only then lower. `gpuBegin/gpuEnd` time reflection + render with
  `EXT_disjoint_timer_query_webgl2` (a headroom hint; it includes CPU-submission gaps). iOS Low Power Mode (rAF at
  30 Hz) is assumed only when half the slots stay missed, with callbacks ~33 ms apart, all the way down to 0.75: a GPU
  taking 17-33 ms a frame looks the same after one step (it used to lock itself at 30 Hz). `tests/mobile/pacing.mjs`
  emulates both; `framerate.mjs` measures the frame rate end to end (fresh browser per run, median and range).
- Base M1 / M2 GPUs (`Renderer.detectGpu()`) start with a lower pixel ratio cap (1.0 / 1.15); the user's resolution
  scale (`setResolutionPreference`) multiplies it.
- The sky draws **after** the opaque city (`renderOrder 0.5`; the Sky shader sits on the far plane) — drawn first, its
  cloud raymarch ran for every pixel. The water reflection renders only when an occlusion query says water was on screen
  last frame, or roads are wet (then it mirrors about the street plane, `REFL.road`); the city swaps to cheap facade
  materials for it (`city.setReflectionMaterials`). Every light is also on `REFLECT_LAYER` (one light state for all
  passes: no 0-light program variants, sunlit reflections, stable shadow-depth program keys). On Low the reflection is
  *lite* (`reflections: 'lite'`): quarter resolution, water only, built from one camera pose over 8 frames (an eighth
  of the mirrored city each — dealt per pose by triangles in its frustum, the city batches as two halves of alternate
  chunks) into a back buffer swapped in when complete, and smeared into vertical streaks by the water shader — the bay
  at night mirrors the lit city for ~0.2-0.3 ms a frame on an M2 instead of ~1.3 ms. `tests/scratch/waterab.mjs` (A/B cost), `reflcheck.mjs` (per-slice cost),
  `watermotion.mjs` (contact sheets of the water in motion).
- One `scene.updateMatrixWorld()` per frame; renders inside the frame run with `matrixWorldAutoUpdate = false`.
- The ground plane is cut into 24 m cells: all-land cells use a shader without `discard` (so early depth rejection skips
  it under roads, pavements and buildings — `discard` disables early-Z on Apple GPUs), cells touching water use the
  discarding shore variant, pure-water cells are dropped; ground draws after the other opaques (`renderOrder 0.4`).
- City walls/roofs/roads/footways/structures are one `BatchedMesh` per category (multi-draw, per-chunk culling); near-only
  detail (piers, five-foot-way floors, laundry poles) lives in `wallsNear`/`structNear` within 520 m.
- **Height field** (`gfx/heightfield.js`): the static city rendered once from straight above into a 2.5 m/px height
  texture at load. City materials (`patch()` in materials.js) ray-march it toward the sun beyond the shadow map's box
  (far-field shadows to ~0.9 km) and sample it for street-canyon sky occlusion; tree impostors take the sun term per
  vertex, the water its far-field sun shadow (no hard-edged shadow-map box on the bay). A wall's ray starts 3.6 m out,
  clear of its own building's 2.5 m texels (the raster's staircase came back as saw-teeth of self-shadow on facades),
  with a wider penumbra. `?nohf` disables it.
- **Sun shadow map** (`sky.js`, `gfx/shadowfit.js`, `gfx/shadowfilter.js`): the map serves the circle of `shadowRadius`
  round the player, the height field beyond it. Its box is a fixed square (0.62 of that radius: ~1.6x the texel
  density of a box centred on the player), fitted each frame to what the camera sees of the circle and snapped to
  whole texels, so edges don't crawl as the view moves; where it can't reach (far corners of a wide view, tall
  facades) the height field shades (`hfMapOut()`); a camera above 20 m adds its own height to the levels the box is
  fitted to, so the facades it looks across at keep map shadows. PCF is a rotated 4-tap tent — three's taps turn by
  per-pixel noise, a fixed dot pattern without TAA — and fades out across the box's edge band. Depth bias is 4 cm in
  world units (scaled to the map's 1.4 km depth range; -0.0004 was 0.56 m, so feet, stools and tyres shadowed nothing
  next to them) and the normal offset 1.5 texels, which the ground, roads and footways — receivers that cast nothing —
  don't take (`RECEIVER_SHADOW_VERTEX`): it lifted their lookup off the ground and shadows began a hand's width from
  whatever stood there. Tree impostors read the map on the cards they cast with (down the sun-facing card's centre
  line, no lower than the top card): read on the camera-facing card, half of every far crown lay behind its own
  caster, split from the lit half by a hard seam. `tests/scratch/shadowab.mjs` shoots views per bias variant in one page.
- **Contact shadows** (`world/contactshadows.js`): a soft dark blob under every person, car and piece of street
  furniture near the camera (45 / 75 / 50 m), one instanced draw on the traffic headlight pools' program, stronger at
  night. The sky light that can't get under them: it grounds them where the sun's map doesn't (night, rain, beyond
  its box).
- **Height fog** (`gfx/heightfog.js`) replaces three's fog chunks: exp² fog whose density thins with altitude. Its
  colour is the haze: `SkySystem.captureHaze()` renders the sky at 6.5° in 8 directions into an 8x1 target with each
  env refresh and reads it back asynchronously; the sky shader blends its lowest band into the same colour, so the
  sea plane and the farthest towers dissolve into the horizon at every time of day.
- The grade aims at a humid tropical postcard by day and Singapore's light-polluted night. Day: a soft blue dome
  paling to the bright, faintly warm white of the haze low down, over a light blue-grey haze (`skyGain` dims
  Preetham's white-paper horizon), towering cumulus standing on the horizon from early afternoon to dusk (`uTowers`:
  billowing columns drawn in azimuth-elevation space in the cloud shader), a warm split grade. Golden hour
  (~17:30-19:15) and dusk live in the sky shader (an apricot-to-peach dome held bright until sunset, gold-lit cumulus,
  sun-side glow and glare, Belt of Venus, a deep blue twilight dome over a salmon band after sunset; the environment
  capture adds a gold flare toward the low sun, so glass facing it glows), `SkySystem.update` (sun colour temperature,
  peach fill and warm bounce, a little more haze) and `FilmGradeEffect` (`uGolden` warms the white balance of sunlit
  warm tones, `uNight` a rose-warm neon grade over near-neutral shadows). Night: the urban sky glow (an orange-grey
  dome over the skyline, a blue-grey zenith, sodium-lit cloud bases) is also the haze colour, so towers stand in it.
  Night light is emissive only, no lights: `world/nightglow.js` (shop light pools on the pavements and neon on the
  shop fronts — framed signboards, blade signs, eave lines — instanced near the camera, thick in the nightlife
  quarters), street-lamp coronas (`Props`), and the baked street-light map (street lamps, lane and plaza lights),
  which lights roads, pavements, people, cars, the facades' lower floors and tree crowns (these at a fraction, their
  green turned olive: `LAMP_GAIN` in `lampfield.js`; lawns turn olive under the lamps too); facades also take the shop
  light from under their five-foot-ways, fading up the wall, while the upper storeys see only the sky glow.
- Budget at High, 1800x1125 on an M2: ~5-8 ms GPU for reflection + main render, 450-580 draw calls (incl. shadow and
  reflection passes), 2.5-3.3M triangles. `node tests/perf.mjs` drives Claudia's autopilot route Tanjong Pagar -> Marina
  Bay; `tests/gpuframe.mjs` measures per-feature render cost (interleaved A/B), `tests/gpuprof.mjs` per-draw GPU time,
  `tests/cpuprof.mjs` the hottest functions and per-system cost inside `Game.tick`.

## Phones (iPhone 12 / iOS Safari): memory and touch
iOS kills a Safari tab whose footprint passes roughly 1.5 GB on a 4 GB phone (less under pressure) — the symptom is a
reload a few seconds into the load. What counts: the WebContent process (JS heap, typed arrays, WASM, **Web Worker
threads**) plus what the GPU process allocates for the tab (textures, vertex buffers, IOSurfaces: 2D canvases and
composited layers at device scale, ~12 MB per full-screen layer on an iPhone 12). JavaScriptCore lets garbage pile up
for a while, so allocation *churn* during the load matters as well as what stays alive.
- **City worker** (`cityBuilder.worker.js`): growable typed buffers start small (every chunk owns ~40) and grow / trim
  with `ArrayBuffer.transfer` (old memory released at once, not at the next GC); vertices go through the positional
  writers (`wv/sv/rv/dv`, `p1..p4`) — no object or array literal, spread or string key per vertex; normals are packed
  as they are written (no float copy of them during the build), colours too: normalized 16-bit RGBA, 8 bytes a vertex
  instead of 12 (roofs reach 1.15, so they leave halved and the roof materials' colour is 2). Geometry drawn with the
  city's materials on the main thread packs its colours the same way (`cityColors`; kerbs RGBA too): a 3-component
  colour is another variant of every one of their programs. Its output is
  checked bit-identical with `tests/mobile/workerhash.mjs`; `tests/mobile/workermem.mjs` / `workerallocs.mjs` measure it.
- **Road network** (`world/roadnet.js`): every lane, sidewalk and junction-connector point lives in one packed
  `PathStore` (doubles; a `Path` is an offset + count into it), built with scalar math — no array per point or typed
  array per path. `tests/mobile/roadnethash.mjs` fingerprints everything it builds (bit-identical refactors) and
  reports the build's allocations.
- Static textures go to the GPU as the world is built (`Game.uploadTextures` after the city and after the height-field
  bake), not in the warm-up, so their sources are freed ~20 load steps sooner (~125 MB off the load's plateau);
  textures only a patched shader samples are found through `patchedUniforms()`. `tests/mobile/texstate.mjs` checks a
  change of upload order leaves every texture (format, sampler state, texels) as it was.
- Static textures drop their canvases / bitmaps after upload (`gfx/texrelease.js`); static geometry drops its arrays
  (`gfx/geomrelease.js`) and stores unit normals as normalized `Int8x4` (also the worker's output). Vehicle atlases go
  to the GPU at half size on Low (`setAtlasGpuScale`) — what a ~630 px wide phone render samples anyway.
- Arrays nothing reads again are freed on the spot with `freeNow` (`ArrayBuffer.transfer(0)`), not left for a garbage
  collector that runs late while the load is busy: the builder's chunks once copied into the batches, the physics
  meshes once Rapier has them, the city's attributes and data-texture sources once uploaded.
- Texture-source canvases are painted with `willReadFrequently`: Safari keeps those in the page's memory (freed when
  emptied) instead of as IOSurfaces in the GPU process, where WebKit's surface pool holds released ones for a while —
  ~60 MB of them were still there at the hand-over to play, the tab's peak. Canvases on screen (radar, map) stay
  accelerated; the radar's whole-city base map (3005x2101), which they draw from every frame, is painted in page memory
  too (filled and stroked on an IOSurface, it left ~90 MB of the GPU process's drawing scratch behind for good: "owned
  unmapped" in `footprint`; `tests/scratch/gputrace.mjs` traces it), then copied whole into a plain canvas (one 24 MB
  IOSurface) and freed: drawn every frame from page memory into the radar, the GPU process kept a CoreGraphics raster
  copy of the map per frame's source rect, 50-80 MB of "CG raster data" alive at a time.
- What a WebGL allocation costs in the GPU process (ANGLE on Metal; `tests/mobile/wkalloc.mjs`, `gpumem.mjs`): buffers
  over 16 KB round up to 16 KB pages; deleted vertex buffers and render-target attachments are not given back (a later
  render target of the same size reuses the memory), sampled textures are; each draw in one command buffer holds
  ~4.6 KB until later frames run (20,000 draws without a flush: +90 MB for a moment). About 100 MB of IOAccelerator
  memory in play is not any live GL object.
- Convolution reverbs exist only while something plays through them (`LazyReverb`): WebKit keeps ~7 MB per second of
  stereo impulse response per `ConvolverNode`, playing or not.
- The loading screen's art, sky included, is its one full-screen layer (the Ken Burns zoom always covers the screen);
  the texts over it have small layers of their own and nothing paints under the art, so the UI's full-screen layer
  has no backing store while it shows (with backgrounds under the art, the hand-over to play — the tab's peak — held
  ~30 MB more IOSurface). `footprint -v -p <GPU pid>` lists every IOSurface with its size and kind (layer, canvas).
  In play the HUD root (`.vc-root`, over the composited WebGL canvas) is composited too; every HUD and effects
  widget is a layer of its own (`will-change: transform`, theme.css), so the root paints nothing and has no backing
  store: painted into it, a few small widgets kept two screen-sized surfaces (~23 MB) alive.
- Nothing 3D is drawn under the opaque loading screen. The warm-up upload pass keeps the lights in (no 0-light twin of
  every program; each program is ~0.6 MB on iOS) and renders the shadow map once on its first batch (WebKit rejects
  draws that sample a never-rendered shadow map).
- Loading runs in task-sized slices so taps on the splash / title / loading screen are answered: `await nextTask()`
  (`core/nextTask.js`, a MessageChannel task boundary — nested `setTimeout(0)` is clamped to 4 ms, ~1 s over a load)
  between steps and inside the heavy ones. `await someSyncFunction()` only queues a microtask and lets no input through.
- Static props scattered over the city (MRT kiosks, ERP / expressway gantries) are merged per material into one mesh
  each (`gfx/mergeStatic.js`): ~120 fewer draw calls a frame. Transparent parts stay separate (sorted per mesh).
- Hero vehicles (player, parked, mission, police) are a *rig* (`vehicles/model.js` `heroRig`, `material.js` `RIG_PARS`):
  per type, one body geometry that also holds the moving parts (pop-up lamps, rotor blades) and one wheel geometry
  drawn once per wheel by an instanced draw. A `part` vertex attribute picks a matrix from the car's `uPart[]`, mirrored
  from the wheel / lid / rotor Object3Ds before each render (they stay the API: `wheels`, `wheelPivots`, `rotors`); a
  custom depth material moves the same parts in the shadow pass. Lamps were already per-vertex light channels switched
  by the per-car `uLights`. A car is body + wheels + glass (3 draws, ~12 before); `tests/scratch/vehdraws.mjs` counts
  them, `heroshots.mjs` diffs posed close-ups against another build, `heroprogs.mjs` checks for post-warm-up programs.
- Static geometry normals: 8-bit normalized; facades 16-bit (glass mirrors the sky) and packed so each wall keeps its
  `wallId` bin (the facade shader seeds weathering from the wall's orientation). `?f32normals` for A/B.
- Cutscene line of sight (`core/visibility.js`) uses the physics world plus *sight-only* colliders the city builder
  emits for what nothing collides with (pitched roofs, gables, arcade / void-deck ceilings, covered walkways):
  `FILTER.sightRay` sees them, driving and walking don't.
- Radar tiles: 12 cached during play, 40 while the full-screen map is open (trimmed when it closes).
- Image on a phone: Low renders at 0.8 x CSS pixels (iPhone 12 landscape ~675x312) and post-processes at that size;
  `gfx/taa.js`, the last pass, draws the canvas at 1.5 x CSS pixels (1266x585) by temporal upsampling: the projection
  is jittered (Halton 2,3, 32 phases), and a history at the canvas resolution is reprojected from the nearest depth in
  the 3x3 and the two camera poses (fetched with Keys' cubic: Catmull-Rom in a still view, sharper as the view moves
  and every frame resamples it), clipped to the new frame's 3x3 neighbourhood (YCoCg, sqrt-encoded display colour).
  The static world keeps the samples' whole range: a variance box clipped every edge a little each frame of a pan and
  softened it. A still view adds a margin, or thin road markings and lit windows mottle, and it fades out only by 10
  rendered px a frame, as a pan misses that detail the same way. Reactive pixels and movers in motion get a variance
  box, or a mover's silhouette trails. The history is blended with the new samples, each weighted by how close it
  fell to the canvas pixel (up to 1/8, 1/3 in fast motion; a pixel the history barely knows, uncovered or after a
  cut, averages its first samples in at full weight), so a still or slow view
  converges to the canvas resolution's detail; in motion the weights widen to most of a rendered pixel (an
  anti-aliased spatial upscale, not so soft that the history resampled from it keeps a blur), and further where there
  is no history (narrower, the uncovered and the first frame after a cut showed blocks a rendered pixel wide). The
  canvas gets the history sharpened (FSR 1 RCAS), never fed back.
  Bloom and tone mapping see the jittered frame. The facade shader filters window grids, signboards and block numbers
  for the canvas pixel, not the rendered one (`U.pixelFoot`: `PIXEL_FOOT` in the AA helpers of `gfx/shaderlib.js`,
  the sign atlas gradients): the upscaler gathers the jittered samples into it. Whatever moves on its own has motion
  vectors (`trackMotion`): each mover drawn in the frame that moved draws its motion since last frame into an RG8
  target at the internal resolution, kept to what the frame's depth buffer shows. Rigid movers draw a box: the traffic
  and bumboats in one instanced draw (`trackBodies`; each car keeps last frame's matrix, 64 B), each traffic wheel in
  a box of its own around its rim in the same draw (the spokes reproject through their spin; in the car's box a
  spinning rim smeared into brush strokes), the duck and dragon boats likewise (`trackInstances`), the NDP Chinook
  with its flag in one box and each rotor in its own, hero vehicles one each (`trackRigid`); each pixel whose surface
  (from the depth buffer) lies in the box moves through the box's two poses — exact for a rigid body, 36 vertices an
  object (redrawing the cars' geometry instead cost twice the GPU time on busy streets, in 2-3x the draws). The
  crowd draws a body-wide box per person too (`CROWD_MOTION`, from last frame's place and heading; the limbs' own
  motion, under a pixel for 99.8% of crowd pixels, is left to the clip; the far crowd moves a tenth of a pixel a frame
  and has none). Hero people, up close, draw their geometry through last frame's bones (`trackSkinned`). Their pixels
  are reprojected along the motion and accumulate like the static world (sharp edges, no stair-steps); the history's
  alpha remembers where a mover stood (its top bit; the rest, the weight of samples the pixel has gathered),
  so the static world refuses the history it left (no trail) and a mover takes only history a mover left (nothing
  fades in like a ghost). What stands still draws nothing (the camera's reprojection is exact for it). What no motion
  vector describes takes alpha out of the frame it is drawn into (the rain its coverage, blended out of the alpha;
  the water writes 7/8, the rest of the frame stays 1): those pixels are reactive, with no still margin, a tight box
  and at least half the new frame, so falling rain stays streaks and the ripples don't smear into an oil painting
  (additive light, which lifts the alpha over 1, is left out). Four small
  programs, compiled with the first frame (the warm-up). Memory: two RGBA8 histories (~3 MB each) and the RG8 motion
  target (~0.4 MB; the composer needs no stencil); the canvas has no depth buffer. `tests/scratch/motionvec.mjs`
  shows the motion target, `motioncost.mjs` times it. `?notaa` (FXAA and a spatial upscale) and `?noupscale` (canvas at the internal resolution) for A/B;
  `tests/scratch/phoneimgshots.mjs` (stills of variants on the same frame), `taascore.mjs` (the phone image in motion
  scored against the converged still view: pans, a dolly, a followed and a passing car with its trail; `--ghost` water
  and rain; shader variants interleaved), `taacost.mjs` (the pass's cost, the view still and moving),
  `taamotion.mjs` (consecutive frames stepped at 1/60 s: crawl and ghosting), `passcost.mjs` / `phoneimgab.mjs`
  (cost). Wide phones see no more across than a 16:9 screen while playing (`camera.zoom` from `CameraRig`; FOVs stay
  vertical — read `camera.getEffectiveFOV()`), which frees the draws that pay for the extra pixels; shots that frame a
  subject (`cameraRig.override`: cutscenes, photo mode, test views) keep the vertical FOV they were framed with and
  see wider instead, easing back into the cap as play resumes. Geometry thinner than a pixel is
  pre-filtered rather than left to alias: a ribbon at least a pixel wide with opacity = true coverage (Flyer spokes),
  coverage-anti-aliased lines (MBS lasers), alpha blending to the mip-averaged coverage (Supertree lattice), an average
  normal + wider roughness once facets are a few pixels big (Esplanade shades), and in opaque near detail (HDB
  laundry) a collapse: each vertex's normal holds the way to the point it shrinks to as it goes under a pixel (a pole
  onto its centre line, a shirt to its hook), its colour greying out first so a far shirt isn't a dead pixel, and the
  piece is shaded by its face (`createStructMaterial`). Window
  grids are box-filtered per axis (landmark `facadeMaterial`): a frame narrower than a pixel fades to its share of the
  cell, so far floors stay calm bands. Offices light by the tenant (`shaderlib.js` TENANCY, city and landmark towers
  alike): whole floors, filtered to their block's share and only then the building's, so a far tower keeps lighter
  and darker blocks, and a dark floor keeps a corridor glow that rises as floors near a pixel (no zebra stripes on a
  phone); MBS's hotel rooms light at a high occupancy drifting by stacks of floors and blur into its bands.
  Leaves go under a pixel too: on Low a near tree keeps its impostor as a dark shell inside its crown, set back from
  the viewer (`Vegetation.crownShell`), so the gaps between its leaf cards show the crown's shaded inside, not sky or
  street, and across the near/impostor hand-over its leaves erode away over a whole impostor rather than a half-eroded
  one (the leaf confetti seen from above). Denser leaf mips (a mip bias, an alpha gain) were tried instead: near leaves
  went soft and the hand-over's eroded leaves grew into bigger flakes. Bloom is composited from its quarter-resolution
  chain through a cubic B-spline (4 bilinear taps): one bilinear tap drew a creased square round every small light.
  While the view holds still the glow is averaged over frames (`BLOOM_HOLD`): a light a pixel or two big flickers in
  the bloom as the jitter moves it over the pixel grid, and the TAA printed that flicker as a lattice of squares round
  it (the Flyer's rim at night). A non-finite texel in last frame's glow counts as no history (NaN * 0 is NaN: mixed in
  at any share, one bad frame's blurred NaN stayed on screen as a flat dark block). Atlases magnified past a couple of displayed pixels a texel (shop interiors and signboards, the night markets'
  banners) are reconstructed rather than bilinear-filtered, which prints the texel grid on them (`textureMag`,
  `gfx/shaderlib.js`: Catmull-Rom clamped to its taps, a B-spline further in; five taps where magnified, one elsewhere).
  A shop's interior artwork magnified past ~4 displayed pixels a texel gives way to its cell out of focus (the cell's
  mean colour graded down its height, mip 7 of the interior atlas).
- Touch: the splash answers `pointerup`/`click`/`keydown` (iOS unlocks audio only in those), eats the ghost click that
  follows, and creates the AudioContext synchronously in the gesture. Small touch controls get their own layers so the
  full-screen overlay has no backing store.
- Harness (`tests/mobile/`, WebKit = Safari's engine, iPhone 12 profile): `iphone.mjs` (cold start with real taps:
  splash, title, loading, intro, stick, look, JUMP; memory per phase and load step, the GPU process by allocator —
  IOAccelerator, IOSurface, owned unmapped; `--pressure` sends WebKit's low-memory signal every second as iOS does
  near the limit), `loadsteps.mjs` (live memory per load step, `--cats` for GPU-process
  categories), `longtasks.mjs` / `cpuwindow.mjs` (load tasks at 1.6x CPU throttle ≈ A14), `visual.mjs` (PSNR A/B of
  fixed views against a variant or another build), `gpusplit.mjs` (frame cost by subsystem at phone settings),
  `gpubuffers.mjs`, `drawcalls.mjs`, `textures.mjs`, `programs.mjs`, `uilayers.mjs`, `census.mjs`, `allocs.mjs`,
  `workermem.mjs` / `workerallocs.mjs` / `workerhash.mjs`, `roadnethash.mjs`, `steptimes.mjs` (load time at 1.6x),
  `wkattr.mjs`, `turns.mjs` / `trafficcpu.mjs` (AI traffic).

## Physics, driving and placement
- Physics steps at a fixed 60 Hz. Bodies are drawn at `lerp(previous, current, alpha)` (`PoseInterp` in physics.js,
  captured in `onPostStep`), so motion is smooth at any refresh rate; Tommy is seated after the vehicles sync. Vehicle
  controls are *stored* by `setDriverControls()` (player, AI, autopilot) and applied per fixed step in
  `Physics.beforeWorldStep`, after every controller callback has run; AI (`PathDriver`) steers from the simulated body,
  not the interpolated root. With `follow` (Claudia's autopilot) it keeps 3 m + 1.2 s behind the traffic car on its
  route ahead.
- `Physics.stepWorld` runs Rapier's pipeline without `World.step`'s re-wrapping of every body and collider in JS after
  each step (it is there for the pieces soft bodies tear off; there are none): ~6 MB/s less garbage in play.
- `Vehicle`: centre of mass ~0.45 m up, steering lock limited by a lateral-acceleration budget and slower at speed,
  ramped pedals (brake wins over throttle; reverse after a short stop), brakes as impulses (force × h), yaw-rate assist,
  inertia-normalised bike balance, support-faded downforce. Parked cars may sleep; input or impacts wake them.
  `tests/drivefeel.mjs [60|120|var] [car]` measures judder (car velocity jerk, camera-relative shake, seat offset).
- **AI traffic** (`entities/traffic.js`) moves on the lane graph (progress `s` along lanes / junction connectors, IDM
  car-following with per-driver temperament) but is drawn as a kinematic bicycle: the rear axle rolls along its heading,
  the front wheels steer by pure pursuit of the route ahead, so the heading only changes as the car rolls; `s` is kept
  at the body's projection. Speed is planned for the bends ahead (`Path.bends()`: comfortable lateral acceleration,
  gentle braking before the corner), indicators blink before and through turns, bodies roll / dive / squat on a spring
  (`TrafficRenderer.setTransform` tilt: body only, wheels stay down). Junctions: amber commits a car that can't stop
  smoothly; crossings resolve first come, first through (nobody in a junction waits for a car still to come in, so
  nobody waits in a circle), merges in turn by distance to the merge, like a zip. Cars keep to their lane
  (`Traffic._keep`): where a road carries on, the lane graph links every lane to every lane, so a car takes the lanes
  nearest its own place across the carriageway, and where roads split or merge the lanes nearest where its lane ends.
  Where OSM draws a dual carriageway's two ways closer together than their width (~230 lanes, e.g. the ECP by
  Sheares), the inner lanes of both run over each other and across the other deck's kerb; traffic keeps off such a
  lane (`_squeezed`) where its road has another, and nothing appears on it.
  The leader search (`leaderGap`) follows the car's route through the next two junctions — lanes inside a big junction
  are a few metres long — and sees cars heading into the same lane (two lanes into one) and, where OSM's ways join or
  part at a shallow angle so that the lanes of both roads overlap for some metres before / after the junction
  (`_joins` / `_splits`, found per lane the first time it's needed), the cars on the other road's lane as if on its own.
  Spawns (`_canSpawn`) count those too, and never come within 25 m of the player. `holdWay(steps)` / `release()` keep a
  run of road clear (Ah Beng's drag race): nobody appears on it, cars ahead on it are let go out of sight or move over a
  lane, and traffic whose way crosses or joins it waits at the line. Beyond 140 / 200 m from the camera a car is driven
  every 2nd / 3rd frame. Traffic lives around the **camera** (`Traffic.viewer`, like the crowd) and is spent where it
  looks: the quota (`target` x an hourly curve: rush hours full, a lull after midnight) appears in view beyond 170 m or
  behind a building (one sight test a tick), out of view on lanes that run into the picture (so the lights in front of
  the camera keep their queues), or near the camera; cars out of sight whose way doesn't lead into the picture are let
  go first. A camera cut or `Game.relocate` fills the new view at once, with queues at red lights and buses standing at
  their stops. Spawns are tried per lane-metre (a road gets traffic by its lanes and length), weighted by class (big
  roads carry it) and towards the foreground (half the weight 120 m out); expressways flow in platoons.
  Past `farFrom` (110 m on Low, 220 m on High) from the camera and 100 m from the player a car is a **far stand-in**: no
  physics body, drawn as a painted box with a glasshouse and lamps on four wheel blocks, scaled to its type (two
  instanced draws for all of them, sharing the wheels' material); it still drives the lane graph. Buses (kerb lanes) pull up at the StreetProps
  shelters on their lane, indicate in and out, and stand 8-18 s. Parked cars (`world/parking.js`): along one kerb of the
  service roads and reversed into the bays of open car parks, found per 120 m cell and kept; the nearest are Traffic
  cars in state `parked` (no AI, solid near the player, stolen with `take`, knocked loose with `wreck`). The city
  draws ground-level roads 5-8 cm above the ground that lanes and physics stand on (`roadSurface(cls)`, major roads on
  top): AI and parked cars ride that surface and a driven car's body is drawn lifted onto it; an AI body rolls and
  pitches only as far as its wheel arches leave the tyres (`tiltRoom`). `tests/scratch/vehlineup.mjs` shoots every
  road vehicle, AI and hero model, side-on, from the front and low.
  `tests/mobile/carcount.mjs` counts the cars (and boats) visible in the gallery's road / water views, and any cars
  inside each other (the player's included). `tests/mobile/turns.mjs` measures it (yaw rate, lateral acceleration,
  jerk, turn speeds, off-line distance, overlapping cars, red-light runs, stuck cars; `--strip` films a left and a right
  turn from above); `tests/scratch/overlaps.mjs` classifies every overlapping pair (same lane, merge, roads alongside,
  junction conflict, fresh spawn...) and lists who long-waiting cars wait for;
  `tests/mobile/trafficcpu.mjs` times `Traffic.update` at phone settings.
- **Boats** (`world/boats.js`): 22 river taxis loop the Singapore River (to starboard of its middle, turning at
  Robertson Quay) and Marina Bay, six more and a DUCKtours amphibious bus circle an inner bay loop, eight lie at the
  Clarke Quay and Boat Quay steps (berths found along the bank at load, fixed colliders), two dragon-boat crews train
  inside the inner loop by day, the Spectra show's barge lies off the Event Plaza after dark (lit in the lasers' colours
  at 20:00 and 21:00: one draw shared with the dragon boats, which are home by then; each comes or goes out of the
  picture), and ships lie at anchor in the strait. Loops are Catmull-Rom through the channel middle with bend speeds;
  boats keep their distance, stop for the player's craft or a swimmer (and nudge it aside after 5 s), are kinematic
  bodies, and push an additive wake.
  `tests/scratch/boatroutes.mjs` checks every loop sample and anchorage against the water mask and sails the fleet.
- The follow camera uses frame-rate independent smoothing, a softer vertical follow and a fast-but-not-instant pull-in.
  Its collision sweeps a ball, not a ray, back along the boom against the city, the landmarks, the sight blockers and
  the vehicles one can take (`FILTER.cameraBoom`; not traffic, see below), and the near plane never reaches past the
  free room round the lens, so it can't cut into a wall beside the boom; pulled in to the subject's head (a wall at
  their back), the player is hidden. A boom pinned short (under 60% for 0.4 s) while the player stands and nobody
  steers the view swings round to whichever heading ±20° / ±40° has the most room (`CameraRig.swingRound`, one ball
  cast a frame). Occluders between it and the player (`core/occluders.js`, from the tree / lamp grids and the bus
  stops): a trunk's bark is collapsed in the tree shader (`Vegetation.cutTrees`, up to four; the crown stays) and a bus
  shelter left out (`StreetProps.cutShelters`), which works hard by a wall too, where the near plane must stay short of
  the wall; lamp posts and traffic-light poles are cut by pushing the near plane just past them — never into the
  subject or the ground at the screen's foot. Traffic is hidden instead of swept: a car whose box comes within 1.2 m of
  the lens, or within 3 m and between the lens and the subject seen from above (`Traffic.lens`, run once the camera
  has moved). As colliders on the boom, a car parked behind pressed the lens into the player's back and one queued
  behind the player's car cramped the view down over it; under the boom, they filled the bottom of the view. A
  pedestrian the lens is pressed into (people aren't in the sweep) is hidden too. Cutscene shots show everything. On
  phone-sized screens the chase view sits further back and higher. Cutscene overrides can `track(camera, dt)`
  (run after the world moved, so a tracking shot stays locked to the interpolated car); `blendFrom()` eases a
  cutscene's last shot into the follow view.
- Driving juice (`world/juice.js`): near misses (boxes on the ground plane followed through the pass) pay cash and hype
  with a popup and a FOV kick; sparks from the contact point of every player scrape (`Vehicle.onImpact` hook, Rapier
  pair manifold); 0.3 s slow motion on big crashes; view-space Kopi Gao speed lines. Pooled, created at load.
- What the street films becomes views (`Hype.clip` -> event `'views'`; `Hype.reach` multiplies them). Now and then — always
  for a Go Viral creator — the clip pops up as a vertical phone video (`world/bystander.js`): one still per clip, the
  scene through a phone-shaped camera at the filmer's eye into a 180x320 half-float target on the frame after the event
  (same program keys as the composer's: a target bound), graded to 8 bits and read back with
  `readRenderTargetPixelsAsync` (no stall) into the card's canvas; the card animates in CSS. ~2 ms main thread and ~90
  draw calls on that one frame at phone settings (`tests/scratch/clipcost.mjs`).
- The city remembers (`missions/citytalk.js`): big fines, viral clips, Ah Beng races, crashing into the Merlion (or
  another landmark), river jumps, arrests and the side jobs come back 8-25 s later as a news bulletin on the car radio
  (voiced by one newsreader on every station through the radio chain, the music dipped under it; a subtitle in the
  station's colour) or a text from a contact — templates per event and district. The bulletin is clips played back to
  back (`playSeq` with `radio`), the district in its own sentence, figures rounded, so the voice-over set is finite.
- Fine City (`missions/finecity.js`): a fine comes off the cash at once, into debt if need be (`addMoney` pays a debt
  back first; the hospital only takes what there is). Demerit points live on `progress.licence` (saved; the HUD's
  meter under the cash, hidden at 0); at `SUSPEND_AT` (24) the licence is suspended and an enforcement camera within
  32 m of the player at the wheel gives a wanted star. Story missions and the autopilot never fine (`free()`); the cold
  open's speed trap is a warning letter; under `enforce` (the Getaway) the points are the job's business. AXS kiosks
  (`missions/axs.js`, one by an MRT entrance every 650 m, merged static, a collider each, Services lists and updates
  them) open on walking up to the screen: a Corrective Work Order writes off debt (3 h skip), reinstatement costs the
  composition and two Basic Theory Test questions. `tests/scratch/finecity.mjs` plays debt → suspension → star →
  kiosk.
- Police (`entities/wanted.js`): stars bring units (`FORCE`: Traffic Police motorcycles `bike_police` at one star,
  patrol cars from two, at most 4 on a phone, 6 elsewhere), spawned out of view 110-260 m off on a lane heading his
  way. Beyond 45 m (or out of sight) a unit drives an A* lane-graph route to where he is going (lanes and junction
  connectors, replanned every ~2 s, one unit a frame) with PathDriver's `follow` gap behind traffic; each unit is a
  `traffic.obstacles` entry, and `Traffic.yieldTo` moves the car ahead over a lane for the siren. Close and in sight
  it steers straight at him: a PIT (line up on his rear quarter, turn in) when alongside at speed, a box-in (front,
  back, sides) once he slows below 4 m/s. At 3+ stars the Air Wing and, every ~24 s, a roadblock (patrol cars angled
  across every lane 180-280 m along his road, officers at the kerb, placed out of view; traffic queues at it). One
  line of sight is tested a frame; out of everyone's sight for 4 s (after a 12 s grace on each new star) the search
  starts: the area (`Wanted.area`, 60 + 25 per star m round the last sighting) flashes on the radar, the stars blink,
  units comb it; out of it for 4 + 2 per star s and the stars clear. SPF control's chatter is voiced and subtitled
  (`entities/chatter.js`: clips per road of the lane graph, heading, vehicle and district, through a radio band). `tests/scratch/chase.mjs` drives a chase with Claudia at the wheel.
- Side jobs (`missions/goviral.js`, `getaway.js`) run through the mission framework with `side: true` (replayable,
  counted in `progress.side`, not in the story): Go Viral (1M views in 3 minutes, the REC pill as the objective bar,
  three creators' set pieces) and the Fine City Getaway (Raffles Quay to SGH with zero fines: `FineCity.enforce`, slow
  `zones`, ERP gantries as violations). `tests/scratch/goviral.mjs`, `getaway.mjs [--fail]` play them end to end.
- Mission checkpoints (`missions/checkpoints.js`): start the game at any story mission, a phase inside one, a side job
  or free roam. Each story mission lists its `checkpoints` in play order (`id`, `label`, optional `time` of day, `at`
  where the player stands, `ride` the vehicle they sit in) and an `outcome`, the story state a typical pass leaves.
  A checkpoint's world is the earlier missions passed, their `reward`s banked and their `outcome`s merged into
  `missions.state` (idea, users, valuation, pitch). The run resumed there skips the phases before it: mission code
  guards each skippable phase with `ctx.plays('<checkpoint id>')`. Jumps only start fresh sessions: from the title's
  Mission Select, or the pause menu's Missions tab, which reloads into one (`sessionStorage` `vc-jump`), so no old
  state leaks in. A checkpoint run is a sandbox (`Game.sandbox`: `save()` does nothing) unless the player turns on
  "Save over my game". URLs: `?checkpoint=m4:chase` (also `m4`, `4`, `poached:chase`, `go_viral`, `getaway`,
  `freeroam`, `freeroam:3`); `?mission=N` and `?freeroam=N` are the same thing. Add `skipTitle` to skip the press-start
  gate (automation). `tests/scratch/checkpoints.mjs --url ...` starts every checkpoint on the phone profile.
- Mission 4's set piece (`story.js` `footChase`): rammed off the road, the scout bails out with the laptop and runs
  along the pavements (the walkway graph, always the way on that leads furthest from Tommy, straight across at street
  crossings while traffic waits), knocking walkers aside; a marker rides over him. Caught within 1.7 m on foot (3.2 m
  by car), he goes down and drops the laptop; past 90 m he's gone. `?checkpoint=m4:foot` starts it.
- New game: mission 1 opens cold (`missions/coldopen.js`): sunset on the Esplanade Drive bridge, a tracking shot of the
  Infernus, a radio ident and the title card, then the camera blends into the chase view and the car cruises on until
  the player touches the controls. Time holds at sunset until Ken: once the sun stops casting shadows every lit
  program swaps for its shadowless twin (~40 compiles — the same hitch free roam has at dusk). A retry starts at the
  capsule hotel as before.
  Small props have no colliders; trees get solid trunks near the player from a pool of static cylinders
  (`world/treecolliders.js`, group `PROP`: cars and Tommy hit them, wheel rays and the camera ray don't).
- Every long-distance move of the player goes through `Game.relocate()` -> `SafeSpots.find()` (`world/safespot.js`):
  outside ground-level building footprints (holes count as inside), on land, the occupant's real shape overlapping
  nothing, and — for pedestrians — connected to a sidewalk by a swept flood fill. Respawns, MRT, Claudia, mission
  teleports. `relocate` also resets per-position state (traffic/ped recentering, exposure, GPS, stunts).
- `node tests/scratch/relocate.mjs` checks every MRT/Claudia/respawn destination.
- The physics ground is a conservative 4 m height field, so along shorelines it sits up to ~4 m behind the drawn
  waterline. Vehicles live with that (boat exits use `Boat.shoreSpot()`, moorings `Spawns.findBerth()`, which keeps
  every starting boat within boarding reach of a solid quay — `tests/scratch/boats.mjs` boards each one). Characters
  also collide with a flat **shore shelf** (`Physics.addShoreShelf`, group `SHORE`, a trimesh of 1 m drawn-land squares
  over the sloping cells, by `City.waterEdge`), so on foot the quay edge is exactly where it is drawn.
- Seawalls (city builder) stand on that drawn waterline, the zero contour of the water class's edge distance: a face,
  a pale granite coping lipping over it (the ground draws the coping's top), and along the bay, river and canal
  promenades a slim steel railing (`City.railings`, a `StreetDetail` near pool) that is seen but not collided with —
  swimmers still climb out over the edge. The bay's floating pontoons (`city.json` `pontoons`, drawn by
  `landmarks/collyer.js`) are pale concrete floats with a timber deck at `PONTOON_DECK` and a rubber fender under its
  edge; the bigger ones take the same railing round the deck, open mid-way along the longest side for a gangway.
- **Swimming** (`Player.updateSwim`): below `WATER_LEVEL - 0.6` Tommy floats on a damped spring (treading water /
  front crawl anims), is kept inside the drawn water (the land sheet overhangs the bank), and `findLedge()` down-rays
  for dry level ground within reach (railings up to ~1.6 m above the water are vaulted, walls are not) to play the
  `climb_out` haul. Boats can be left anywhere (over the side when no quay is alongside) and boarded from the water.
  `tests/scratch/swim.mjs` walks in, swims and climbs out at 8 shores; `swim2.mjs` covers a 14 m fall, a boat
  bail-out/re-board and a car off a quay.
- **Input** (`core/input.js`): keys, mouse (pointer lock, with click-and-drag look whenever the lock isn't held —
  drag deltas come from cursor positions, `movementX` is unreliable unlocked), gamepad, and an analog `stick`. Left
  click while captured is the `Attack` action (`Player.updatePunch`: a jab that knocks down the ped in front; a
  witnessed crime). `#ui` must stay `pointer-events: none` all the way down except `.vc-interactive` panels —
  a stray `#ui > * { pointer-events: auto }` once swallowed every click meant for the canvas, so the mouse never
  got captured and the camera couldn't be turned.
- **Touch** (`ui/touch.js`, `touch.css`): on for touch-first devices, at the first touch, or with `?touch`
  (`?notouch` off); a real mouse moving turns it off. Buttons dispatch synthetic `KeyboardEvent`s, so every key
  listener (Input, pause, map, Claudia, Kopi boost, subtitle skip) works unchanged; the floating stick writes
  `Input.stick` (walk / steer + pedals), a one-finger drag adds to `Input.mouse.dx/dy`, a pinch to `mouse.wheel`
  (camera `zoom`). `.vc-touchmode` moves the radar top-left and the bottom-right HUD flashes and phone out of the
  thumbs' way. `tests/scratch/touch.mjs [WxH]` drives it with real CDP multi-touch on an emulated phone/tablet.
- Post: the composer only draws to the screen from the last pass *added*, so `Renderer.outPass` (FXAA on sqrt luma,
  after SMAA) is the output whenever SMAA is off — without it the Low preset rendered black. Low has no film grain.
- Flyover and viaduct parapets carry troughs of bougainvillea (`StreetDetail.buildViaductPlanters`, a near pool of
  2.4 m bays on every raised carriageway deck over 4 m up).
- Footbridges (`StreetDetail.buildBridges`) pick, per end, the stair direction whose flight and foot are clear of
  walls, tree trunks and traffic lanes, and leave gaps in the deck parapet at the landings.
  `tests/scratch/bridgewalk.mjs` walks over every bridge, `bridgeexits.mjs` checks each stair foot floods out to a sidewalk.

## Streetscape (furniture, HDB estates, hawker centres)
- The city builder places street furniture (`world/worker/streetscape.js`, hash-seeded, after the trees): kopitiam
  tables and umbrellas near food and shopfronts, planters, benches, shared bikes, pushcarts, potted plants by
  five-foot-way piers and wares in front of the shops, condensers on shophouse back walls, stone (xiangqi) tables,
  bicycles and benches in HDB void decks, a playground and fitness corner per estate precinct (its blocks by 150 m
  cell) and now and then a wake's or a
  wedding's tent. Squares of ~400 m² and more of plaza or forecourt paving get a tree every 13 m (rain tree, angsana
  or tembusu, in a grate or a raised granite bed) at least 3.5 m in from the edge, paired benches and bins under some,
  planters between, a shared-bike rack at the edge, a shelter in the larger ones, bollards along the kerb where they
  meet a carriageway, and in some of the largest a night market (laid out before the trees: two rows of stalls shoulder
  to shoulder across a 3 m aisle, shown 18:30-23:30 by `StreetFurniture`). Three in four stalls sell food under a
  sign-atlas banner (Ramly burger, apam balik, takoyaki, Turkish ice cream, lok lok, mala: `PASAR_FOOD`) with cards of
  the dish on the counter, one static mesh a market with the durian signs' material type; every third one's hotplate
  smokes (the FX smoke pool); the rest sell T-shirts and phone cases. `Seating` puts a stallholder behind each counter
  and two or three customers along its front. A stall's bulbs hang from its valance and on a string out to the
  aisle's middle, and light its canopy, cloth and wares: their vertex colours are 2n + albedo, which the structure
  material reads as self-lit faces (no lights, no program of its own; furniture colours stay float for it: n over 4 is
  a lamp, which fades as it goes under a pixel), and `NightGlow` lays a warm pool round each stall while the market
  trades. Smaller squares and building aprons (~130-420 m²) get a tree in a raised bed near the middle, bollards along
  the kerb and two or three of a shared-bike rack, the blue recycling bin, a delivery rider's parked bicycle or a bench
  by their edge. Estates get mature trees on a jittered ~12 m
  grid over the greens between the blocks and a covered linkway from each block to its bus stop or the road. Landmarks
  set out pieces on their own ground (Clarke Quay's bar terraces, Merlion Park's rain trees in raised beds and
  benches). It keeps clear of buildings, carriageways and their sidewalk lines (hw + 4 m), footway lines (2.4 m),
  trees and landmark clearings. The pieces (`world/streetpieces.js`) are one `BatchedMesh` with the city's structure
  material, instanced within 150 m of the camera (420 m for playgrounds, tents and hawker stalls): one draw call plus
  its shadow. Linkways are chunk `structNear` geometry.
- LTA kit (`world/streetdetail.js`, `world/props.js`, `world/streetprops.js`): yellow boxes on most signalised
  crossroads of four-lane roads and wider (the road shader's lookup texture), open U-drains down the unpaved verges of
  the estates' roads (one instanced 9 m length with a grating, its depth painted into its walls' colours), a countdown
  of the green man's seconds under every pedestrian head (the street signs' atlas material), bus shelters with a lit
  service guide beside the ad (one texture, one draw) and the stop plate on the pole; ERP and expressway gantries,
  blue street-name and direction signs, lamps and signals as before.
- `TreeColliders.trunkNear` also answers for furniture (people walk round it); sturdy pieces get low colliders.
- Low halls holding a food centre (OSM name or POI) are built as hawker centres: open halls (columns round the outline,
  a ceiling of tube lights, a tiled floor: facade flag 6) under deep eaves, a hipped lower roof and a raised middle
  that breathes through a louvred clerestory, with back-to-back rows of stalls, fixed tables packed at 2.2 m (a
  quarter choped with tissue packets), fans, tray returns and the cleaners' trolleys inside (`worker/hawkerhall.js`
  lays them out; they're street furniture), umbrella tables, bicycles and a pushcart out front. A stall's fittings
  follow its food (`stallVariant`: chicken and duck rice hang their roasts, the drinks stalls have fridges and urns);
  one stall a centre has the long queue and one or two more a short one. Maxwell is the cream market hall of 1928,
  taller under a zinc roof, its famous stall Tian Tian. Each stall's lightbox, photo menus and NEA sticker are
  near-detail facade quads (style 15) sampling the sign atlas's food pool (`gfx/signAtlas.js`), lit while it trades. Long shophouse walls are rows of
  ~5.5 m units, each its own shop: its pastel (stepping through a warm/cool cycle, so no two neighbours match), 2-3
  window bays, arched or square, its own cornice, its board, the trade behind the board (`SIGN_TRADE` picks one of
  thirteen interiors: kopitiam, provision shop, medical hall, salon, bar, textiles, a bank's or office's front hall
  — the lift lobby is the towers' — ...) and its hours; ~8% stand empty
  behind a roller shutter. Separately mapped units get a palette colour their neighbours don't have. Signboards come
  from district pools (`SIGN_POOLS`: Clarke Quay / Boat Quay bars and F&B, Chinatown trades, Kampong Glam and Little
  India, the CBD): the city builder deals each shop wall a run through its pool (`signCode` in the facade record's
  third float) whose boards clash least with those already dealt within six units, and Clarke Quay's godowns deal
  theirs round each block. Shophouses let as hotels or offices still trade at street level. A terrace's gable roof is
  split on the same grid, a roof per unit with a plastered firewall between (0.45 m proud, closed over the street); its
  front pitch rises ~5 m back from the eaves at 25-29° and the rest of the plot falls back gently, so a row's ridges
  line up whatever the plots' depths. Relief: the eaves cornice is a real box 0.3 m proud along the front and any side
  on a street (near detail, `wallsNear`; its face carries the wall's record, so the shader's crown is painted on it;
  ends capped unless the next unit's cornice carries on; the night eave neon hangs on its face). In the shader the
  upper windows sit 0.2 m back (the shutters slide in their openings with the view, the jambs and head show as faces of
  their own), the pilasters stand 0.12 m proud (their sides turn to the light), and a street front's arched windows
  have glazed fanlights with radiating bars.
- HDB blocks: gables (facade flag 5: a slab's ends, a point block's one narrowest broad face; its other faces are
  flats' windows) colour-blocked under an accent band carrying the block's number in fat signwriting (OSM `hn`, else
  invented); up close a common-corridor face (flag 4) is a recess 1.8 m deep behind its parapet, ray-cast in the
  shader (doors and grilled gates, kitchen windows, shoe racks, the ceiling's tubes, potted plants over the coping); tall blocks have wider bays with a windowless shelter column every third bay;
  lift motor rooms over the lift cores and the water tank on the middle one (flag 7) crown the roof. On about half the
  blocks with a void deck, its straight side best facing a street is a row of ~5.5 m shops (the back wall's record
  carries the row in place of the block number: the unit of its Singapore Pools outlet and the row's turn through
  provision shop, medical hall, minimart and salon), each its interior behind a shopfront under its board on the
  fascia (the Pools' and the minimarts' boards are in the interior atlas), lit while it trades; the outlet's door goes
  to `city.furniture.outlets`, where `Seating` queues people (a line down the deck before a draw).
- Street frontage: a run of wall 25 m or more facing a street within 12 m (towers, condos, low-rise and civic blocks
  of unknown, retail, health, resi, office or hotel use) is marked in its record (aF2.w + 4096); where its ground floor
  has nothing else (no lobby, no shops) the facade shader gives it a shop unit in every ~12 m (board, interior and hours
  as a shop wall's, the boards a run through the district's pool) and a backlit ad panel where two meet. A shop wall that
  isn't a shophouse's (low-rise blocks, the foot of offices under 60 m) is shop units in the same way, each its trade
  behind one shopfront under its board; open shops are half as bright again by day (seen from the sunlit street they
  read as black shutters).
- Chinatown's lantern strings (`world/streetprops.js`) are strung only where rays from the street find a facade on
  both sides, and never through a street tree's crown. Every building outline (and each landmark footprint) is stamped
  into the builder's occupancy grid before trees are planted, so no crown grows through a roof.

## Street life (pedestrians)
- The crowd lives around the **camera** (`Pedestrians.viewer`), not the player, and is spent where it looks: walkers
  are placed in the view cone (or just beside it), only where they can't be seen popping in (out of the frustum,
  beyond `popDist`, or behind a building by a ray) and recycled as soon as they're out of sight beyond that ring.
  Density per m² of view is the same on every preset (80 people / 75 m on Low, 150 / ~100 m on High); a camera cut
  or `Game.relocate` fills the new view at once. Scenes (`world/scenes.js`) also activate around the camera.
- District x hour: on top of the hourly curve, 2.5x the people in Chinatown and the quays at night and in Raffles
  Place / the CBD at lunch (1.5x at the commutes, 1.6x Kampong Glam and Bugis at night), 2x within 120 m of a food
  centre or an MRT exit at meal times, 1.8x within 160 m of an estate's playground at the commutes (07-09, 17-21)
  (`RUSH`, `ESTATE_RUSH`, `_boost`). The street crowd takes at most 2x of it
  (its people cost CPU), the far crowd all of it; paths take more walkers in a rush.
- **Far crowd** (`entities/farcrowd.js`): from the street crowd's view radius out to 250 m, the same people per m² on
  every preset (180 on High, ~200 on Low, whose ring starts nearer),
  walking the vetted walkways with no AI (one instanced draw of a ~300-triangle body with the crowd's material and
  clock: no program of its own, no shadow, marked moving for TAA), placed where the camera sees them (a sight ray each)
  and let go once out of the picture or hidden (one re-test a frame). A walker coming in past the view radius becomes
  one of the street crowd (same look, pace and step) if it has room, else turns back; a street walker going out past
  its keep radius becomes a far one. Walkways are vetted out to that range (nearest first, same budget).
- `entities/walkways.js`: what's walkable — road sidewalks plus OSM footways / pedestrian streets, each line vetted
  lazily around the viewer (~0.35 ms a frame) with the parts inside buildings, in water or on a carriageway cut
  away (a divided road's sidewalk line runs down the other carriageway). Open paving (ground mask B ≥ 220, off the carriageway) gets
  strollers and groups; `standable()` is the check for anyone placed off a line. Everyone walks on the left of their
  walk (`keepLeft`), so people going opposite ways pass on opposite halves; each frame `Pedestrians._giveWay` sorts the
  walkers of each walkway along it: one closing on someone slower in its lane steps out to pass on their right (if
  the path is wide enough and nobody comes the other way there) or falls in behind, a metre back, at their pace.
- People: district/hour mix (office crowds by day, nightlife districts at night, delivery riders at meal times,
  joggers on park/waterfront paths at dawn and dusk), own pace and habits (window shopping, phone, tourist photos),
  gatherings at hotspots (shopfronts, hawker centres, bars, MRT exits, bus-stop benches, tourist photo groups at
  landmarks), umbrellas per person as rain passes. Crowd props are instanced pieces toggled by `look.acc` bits
  (umbrella / trolley pose the right arm in the shader); phone screens are emissive (`uNight`).
- Reactions: dive / run out of the player's car path with a bark; crashes, explosions (`events 'explosion'`),
  stunts and hits get filmed — event `'filmed' { count, pos, kind }` for anything that wants "filmed by N people".
- `world/streetlife.js`: the director stages one small scene every 20-40 s in view 25-60 m ahead (otters on a
  promenade, junglefowl crossing — traffic waits —, a jaywalking delivery rider, two uncles arguing with onlookers
  filming, NS boys booked out at an MRT exit, an e-scooter rider weaving down the pavement — walkers jump aside —, the
  karung guni uncle pushing his cart and sounding his horn), recruiting people already there or bringing newcomers in
  from out of sight; critters, scooters and carts are instanced (`Prop`: one draw each, only while out). The 4 pm
  storm (`Weather.downpour`, most afternoons 15:30-16:30) takes over: people with no
  umbrella to open run for cover (a sight-only ceiling above, else the wall), a kerb floods (one alpha-mapped sheet)
  and splashes whoever stands by it when the player drives through. The afternoon goes dark with it (`sky.js`: grey
  fill and haze, fog x12, exposure down; `renderer.js` lowers the eye-adaptation ceiling and the saturation, so the
  auto exposure can't lift it back to daylight); the rain streaks are never under 1.5 px wide, and the same draw ends
  in 12 far rain sheets that veil the city 30-70 m out; it opens with a lightning strike.
  `tests/scratch/spicelife.mjs` frames all of it.
- `world/spice.js` (owned by Scenes): "no durians" signs at every MRT entrance (merged static, lit at night); the
  Hungry Ghost getai, nightly from 19:30 at the nearest HDB estate (void-deck tables, playgrounds) with a clear 14 m
  square — one assembly moved there while nobody sees it: stage, lit backdrop, two blinking bulb sets, stools with the
  front row empty, posed audience, a singer, joss paper burning in two bins from the FX pools; NDP rehearsal Saturdays
  (`day % 7 === 0`, counting midnights) from 18:45 on its own clock: a Chinook flying a cloth-simulated state flag
  across the bay, six Red Lions (crowd people under instanced canopies, smoke trails) onto the Padang, fireworks.
  Everything shares the crowd props' vertex-colour material or the signs' map + emissiveMap program.
  `tests/scratch/spicefest.mjs` frames each of them.
- Seating (`world/scenes.js`): posed members of the crowd at the builder's tables around the camera (diners at hawker
  centres and kopitiams by the hour, uncles over one more kopi between meals, uncles over the void-deck xiangqi boards,
  the old folk on the void-deck benches and aunties back from market chatting there with their trolleys, toddlers on
  the playgrounds in the morning and children after school, wakes and weddings), the hawker behind each trading stall,
  a queue at each centre's famous one and at each void-deck Singapore Pools outlet; within a budget (70 people on the phone), filled out of
  sight ahead of the camera and let go once behind it. Looks are never repeated within 30 m (same variant, print and
  colours) and a footpath gets at most a walker per 15 m of it at spawn, so sparse estates send out no processions.
- `node tests/scratch/pedcount.mjs --url ...` counts visible people per gallery view and the crowd's CPU per frame;
  `tests/scratch/crowdgap.mjs` counts walkers whose bodies overlap, `tests/scratch/deckshops.mjs` frames a void deck's
  shops and its Pools queue.

## Voice-over
- Every spoken line is a pre-rendered take in `public/vo/` (mp3 + `manifest.json`), rendered OFFLINE with Microsoft
  Edge's neural voices (`tools/vo/*`, see `tools/vo/README.md`). The game never calls a TTS service at runtime — a
  deployed build serves static files only; asset URLs follow `import.meta.env.BASE_URL`.
- A line is found by `voKey(role, text)` (`src/audio/vokey.js`): the speaker's role (`src/audio/cast.js` —
  `SPEAKER_ROLE`, `VOICE_CAST`, `DJ_BY_STATION`; every story character has a distinct voice) + the subtitle text.
  Lines built from runtime values are made finite in `src/missions/vodyn.js` (numbers spoken rounded, the exact figure
  stays on screen; long lines split so only the varying sentence is rendered per value; Claudia's places/vehicles and
  the kopi order vocabulary enumerated) — `node tools/vo/coverage.mjs` must report 0 missing.
- `src/audio/vo.js` plays takes through Web Audio: dialogue bus (music ducks), phone earpiece filter for callers,
  positional street barks, radio DJ/ads through the broadcast EQ in the radio chain. Mission/phone subtitles last as
  long as the recording; Enter stops the audio. A line without a take is subtitle-only (`window.__voMissing` in dev);
  `speechSynthesis` exists only behind `?ttsfallback`.
- Checks: `tests/scratch/vocheck.mjs` (playback, skip, fallback), `tests/scratch/vodyn.mjs` (minigame/Claudia lines).

## Test browser etiquette
All test scripts import `chromium` from `tests/lib/browser.mjs`, which rations headless browsers on this 8 GB machine
(2 shared slots; `exclusive: true` for frame-time measurements takes both, and new shared launches queue behind a
waiting exclusive one). Run frame-rate tests only exclusively.

## Module map
```
src/main.js                 entry → Game
src/game.js                 orchestrator: loading, main loop, wiring, pause/map, death/arrest, save
src/core/                   input, events, settings/save, camera rig, photo mode, visibility (BVH line-of-sight)
src/gfx/                    renderer + post (AO, auto-exposure, bloom, ACES, Vibe Vision), city materials/shaders
src/world/                  city (worker-built chunks), island.js (outer Singapore, streamed tiles), sky/sun/moon, water reflections, weather, vegetation,
                            road network (lanes/signals/routing), props, street props, markers, fx, spawns, ambient life,
                            street-life director (staged micro-scenes)
src/world/landmarks/        hand-built procedural landmarks (MBS, Flyer, Supertrees, Esplanade, Merlion, CBD towers, civic)
src/physics/                Rapier world wrapper (heightfield ground, trimesh city, fixed step, contact forces)
src/entities/               player, Vehicle (ray-cast car/bike), Boat (buoyancy), Aircraft (heli/drone), traffic AI,
                            pedestrians (+ walkways), wanted/police (+ air wing), PathDriver AI, Claudia autopilot
src/entities/humanoid/      procedural humans (Tommy, NPCs) + instanced crowd
src/entities/vehicles/      procedural vehicle/boat/aircraft models + instanced traffic renderer
src/audio/                  procedural radio stations, engines, SFX, ambience; voice-over playback (vo.js, voice.js,
                            cast.js, vokey.js) for the pre-rendered takes in public/vo
src/ui/                     HUD, radar, map, menus, dialogue, phone, stunt/taxi/photo overlays; spice.js: Fine City
                            ticket, cash floaters, filming view counter (a job's objective bar), bystander clip card,
                            one-line objective, drag-race lights
src/ui/minigames/           vibe-coding IDE, pitch, negotiation, kopi, chope rampage, Singlish quiz
src/missions/               mission framework (manager.js), story (8 missions), side activities, taxi, stunts,
                            cheats, services (respray/save/food/Claudia texts), claudia.js ("/" prompt),
                            firstdrive.js (mission 1's staged beats), finecity.js (cameras, fines, the licence),
                            axs.js (AXS kiosks), dragrace.js
                            (Ah Beng at night red lights), side jobs goviral.js / getaway.js, citytalk.js (the radio
                            and texts mention what you did), whatson.js (Claudia's 18:00 text of the evening's timed
                            events, starred on the radar), checkpoints.js (start at any mission / phase)
tools/vo/                   offline voice-over pipeline (Edge neural TTS -> public/vo), coverage check
tests/                      play.mjs (scripted play-tests), regress.sh (all missions), look.mjs (look-dev views),
                            perf.mjs, soak.mjs, montage.mjs, missions/*.json
```
Test servers: `npm run dev` (5173, HMR) for development; `npx vite --config vite.test.config.js` (5174, no HMR) for
headless tests so edits don't reload pages mid-run.
