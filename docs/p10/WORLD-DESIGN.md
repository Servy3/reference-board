# EMBERFALL P10 — Kingdom Reconstruction: Geographical Design

Status: **implemented in Phase 1** (this document is the plan `shared/world.js` was rebuilt to).
Frame: 560 m × 560 m, x/z ∈ [-272, 272], north = −z. All gameplay systems (server authority,
spawns, AI homes, pet homes, nodes, dungeons, guards) were re-laid onto this geography;
exported world-data shapes are unchanged so no system logic was rewritten.

## Design intent

One connected kingdom, not disconnected dioramas: a navigable road network, a river system
that explains the lakes, elevation that reads from the saddle (playable centre) to massifs
at the rim, and region pads that guarantee flat, buildable ground at every settlement.
The old map's scatter of unrelated blobs is replaced by a capital-centric geography:
the Royal Heartlands sit on a terrace above a river valley; every road leads somewhere.

## Regions (west → east, south → north)

| Region | Centre | Terrain | Settlements / landmarks |
|---|---|---|---|
| **Royal Heartlands** | (20, 10) meadow basin | Gentle rolling, river valley carving SE→NW | **Velhaven, the Crown City** on a terrace at (85,−35): castle hall + twin towers, Bellspire cathedral, market beside the south gate, inn, residential ring, full stone wall circuit with gate gap. Mirrorwater Pond (48,54) on the river. Emberfall Survivor Camp (0,82) south meadow (starting area, unchanged for spawn safety). |
| **Ancient Forest (Thornwood)** | (−95, 25) | Dense old-growth floor, giant-tree clearings | Shrine of the First Tree (−122,−8) hidden village + pillar ring; **Gloomfen Grotto** dungeon in the shrine roots; deer/wolf/fox habitat. |
| Ashwick | (−45,−60) | Hill village | Abandoned bell village (ruined tower house), campfire, hound habitat. |
| Ruins of the Hollow Bell | (−68,−78) | Broken upland | Quest-crystal ruins, pillars, owl habitat. |
| **Blackroot** | (−195,−40) | Corrupted dead forest | Hollow Den dungeon (unchanged), dead-tree stands, cat habitat. |
| **Frostmere** | (185,−185) | Snowfield + frozen lake (222,−158) | Cabin village, warlord territory, ice crystals. |
| **Sunken Vale** | (−185,175) | Flooded basin, three pools | Stilt-house village, mire ecology, venom creatures (Phase 3). |
| **Forgotten Highlands** | (185,165) mountain massif | Cliffs, lake (168,140), waterfall | Mountain village; river source. |
| **Hollow Lands** | (−170,−185) | Haunted uplands | Ruined pillars, wraith territory. |
| **Ancient Kingdom** | (0,−218) plateau | Buried-city ruins | Ruined hall + pillar ring; **Bell Crypt** dungeon (unchanged layout). |

## Hydrology

One river: Highlands lake (168,140) → falls at (168,≈150) → valley carve through (128,84),
(104,62) → Mirrorwater Pond (48,54) → drains west past the camp. The carve is analytic in
`heightAt` (gaussian depression along the polyline), so terrain, water level and placement
all agree. Sunken Vale pools and the frozen lake remain separate basins.

## Roads (client ribbons + tree rejection both consume `ROADS`)

Camp → Pond → Capital gate; Camp → Ashwick → Forest → Shrine; Ashwick → Ruins → Blackroot;
Capital → Frostmere (NE climb); Capital → Highlands (SE climb along the river); Forest → Vale;
Ashwick → Ancient Kingdom (north track). Roads double as the "wilds boundary" for vegetation
density, so routes read as cleared paths through growth.

## Elevation rules

- Pads (smoothstep-blended plateaus/basins) flatten every settlement, dungeon interior and
  water body; slopes between pads are the exploration challenge.
- Rim ring rises beyond R≈190 (distant peaks), boosted NE (Frostmere) and SE (Highlands).
- Snow line: `inSnow` = z<−82 belt, NE reach, or altitude > 13 — Frostmere sits on it.

## What deliberately did NOT move

Camp + spawn slots, Mirrorwater Pond, Bell Crypt + Hollow Den dungeon layouts (traps, gates,
treasure, boss homes), and the mission-critical quest-crystal ruins — proven gameplay geometry
that tests and player muscle-memory depend on. Everything else was re-laid.

## Phase hooks

- Phase 3 (monsters) fills the habitat slots this layout reserves (forest spider/wasp dens,
  vale venom pools, highlands apex territory, hollow-lands undead).
- Phase 5 (environment) dresses capital districts, shrine, and the new Grotto interior.
- The in-game world map (Phase 7) renders these region centres + roads directly from data.

## Phase 1 verification (measured, this rebuild)

- Build: `index-dqTCInKR.js` 802.82 kB (gzip 227.99 kB).
- Scene stats at spawn (harness PROBE5): **308 draw calls / 428,351 tris /
  4,083 geometries / 54 programs** (P9 shipped: 317 / 441,878 / 3,207 / 54) —
  new geography costs nothing measurable at spawn; full multi-viewpoint perf
  pass belongs to Phase 8 (headless tri counts are not GPU proof).
- Regression: unit / p7-server / smoke / blood / blood-integration PASS;
  harness2 `P7-CLIENT errors=0`; main harness 21 configs × 180 frames
  `errors=0`; socket probe (5-player cap, orientation channels) PASS.
- Mission chain preserved end-to-end on new geography (Ashwick arrival →
  ruins crystals → Thornwood guardian → Ashwick captain → Bell Shard at the
  Ashwick tower); monster quest tags moved from hardcoded home-`x` matching
  to explicit `quest` fields on `MONSTER_HOME` entries.
- Known Phase-5 dressing debt carried forward: Highlands falls ribbon,
  region-signage/lamp dressing in the capital districts, grotto interior
  dressing beyond the shared dungeon prop set.
