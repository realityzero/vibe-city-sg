// The outer world's tile format, shared by its builder (tools/build-island.mjs) and the tile worker
// (world/worker/islandTile.worker.js). A tile is a 1 km square of world space (x east, z south, the core's metres),
// tile (i, j) covering x in [i, i + 1) km and z in [j, j + 1) km. Each file is gzip of:
//   header      headWords u32: magic, version, buildings, building vertices, road pieces, road vertices, strokes,
//               stroke vertices, ground raster size (0: no ground)
//   buildings   BLD.bytes each: u16 vertices, u16 height dm, u16 base dm, u8 style, u8 levels, u32 seed,
//               u32 wall colour, u32 roof colour (0xffffffff: none)
//   b. vertices i16 x, z in dm from the tile's corner, counter-clockwise outlines
//   road pieces PIECE.bytes each: u16 vertices, u8 class, u8 lanes (forward | backward << 4), u8 flags (1 one-way,
//               2 bridge), u8 junction radius before / after the piece (m * 4), f32 arc length at its start, f32 distance
//               back to the junction before it, f32 on to the one after (1e4: none)
//   r. vertices i16 x, z in dm; then u8 per vertex: junction radius (m * 4, 0: not a junction)
//   strokes     8 bytes each: u16 vertices, u8 paving code (ground.png B), u8 1 = filled area, f32 radius m
//   s. vertices i16 x, z in dm
//   ground      size^2 u8: R class (0 water, 1 pond, 2 land) | G class << 2 (0 none, 1 pitch, 2 woods, 3 park)
// Every section starts on a 4-byte boundary.
export const ISLAND_FORMAT = { magic: 0x31544356, version: 1, headWords: 9 };
export const ISLAND_TILE = 1000;
export const ISLAND_RES = 4;
export const BLD = { bytes: 20 };
export const PIECE = { bytes: 20 };
// far land: per tile, (farCells + 1)^2 corner codes (0 sea, 1..15 land with its green share)
export const MASK = { farCells: 20 };
