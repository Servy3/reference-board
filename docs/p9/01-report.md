# EMBERFALL P9 — Art Direction, Monster Identity & Performance Polish: Report

Date: 2026-12-30 · Base: P8 (`7f82884`) · Register: `docs/assets/ASSET-REGISTER.md`
Pipeline: `scripts/build-assets.py` · Assets: `public/models/` (80 GLB, ~18 MB, all local, all CC0)

## P9.1 — Player character selection ✅

Replaced `id % 4` assignment with a proper selection system:

- **Server-authoritative `cls`:** validated against `CLASSES` (shared/world.js) on join,
  broadcast in every snapshot, changeable mid-session via `setClass` act. Invalid/missing
  falls back to the slot class (legacy clients unaffected). Verified over the wire:
  `barbarian` honored, `witcher` rejected → slot default.
- **Title-screen picker:** four hero cards with a **live 3D turntable preview** (own small
  renderer: idle-animated rig, gameplay weapon attachments, key/rim lighting) and a listed
  equipment panel (weapon, armour, magic school, play-style note). No paid unlocks — all open.
- **Persistence:** choice saved to `localStorage` (`emberfall.class`) and re-sent on reconnect;
  server remains the authority for what peers see.
- **Consistent multiplayer:** `syncPlayers` keys rigs by the server-sent `cls`; a change removes
  the old rig (token-guarded async attach) and swaps models live. FP/TP behaviour unchanged
  (head-mesh hiding is per-rig generic). P7 orbit invariant re-verified (probe6: setClass→rig swap).

## P9.2 — Original monster identity ✅

`dressMonsterRig` adds bone-anchored custom geometry/materials (positions computed in model
space from live bone positions, so dressing follows the skeleton through every animation):

- **Thornback:** six bark-armour plates (bark-texture bump) along the spine with paired thorn
  cones, five pulsing emissive corruption crystals between plates, frill horns, brow ridge,
  heavy jaw plate, amber glowing eyes. Heavy gait is the Triceratops Run/Walk at length-fit 7.2 m.
- **Corrupted Knight:** steel breast- and backplates (`metalness .72`), six pulsing ember cracks
  across the chest, dome pauldrons, helmet crest, ragged dark-red cape (vertex-jittered hem,
  sways with speed), glowing eye sockets, scorched ground ring with pulsing ember rim,
  two-handed greatsword (×1.3) + shield.
- **Hollow Wraith:** true spectral pass — transparent violet-tinted materials (no depth-write),
  tattered open cloak cone hiding the legs, burning violet eyes, four orbiting soul-wisp sprites,
  +0.5 m hover with bob (drops when slain). Spellcast_Shoot attack retained.

## P9.3 — Complete pet collection ✅

Found and integrated a verified CC0 rigged pair — **Vuena "Free Low-Poly Animals"** (CC0-1.0,
licence preserved in `docs/assets/licences/`): **Cat** (19 bones, 12 clips incl.
walk/run/attack/call) and **Owl** (13 bones, 12 clips incl. walk/**fly**/attack/call).
Pipeline prunes + downscales textures 2048→512 (639/589 KB); runtime hides the bundled LOD1
siblings. Hound additionally upgraded from tinted-Wolf proxy to the real Quaternius **Husky** GLB.

Pet commands (pre-existing server system, now fully dressed): **Follow / Stay / Assist** (X cycles),
**Return** (Y recall + revive). Client triggers rigged `attack` on petHit and `call` on recall;
cat/owl idle_alt flourishes every ~9 s; owl uses `fly` above 2.4 m/s. Six of seven pet kinds are
rigged GLBs; **spirit** intentionally remains a glow-sprite wisp (a modelled animal would be wrong).

## P9.4 — World dressing ✅

Placed the previously-unused P8 spares where they belong: market stands flanking the town gate,
Blacksmith + Stable + paddock fences in town, wells (camp/town/north village/Frostmere), pond-side
Mill, gazebo, benches, carts; boss-lair table/chairs/candle, entrance barrels/crates, spike tiles
at thresholds, rubble at ruins and lairs; 150 instanced bushes + 90 flower patches (biome-aware,
rejection-sampled against buildings/roads/water/dungeons). All placements seeded-varied
(rotation/scale) to avoid clone-stamp repetition.

## P9.5 — Performance (measured, then optimised)

Baseline measured via `renderer.info` in the headless probe (same camera/scene before & after):

| Metric | P8 (per-clone) | P9 unchunked instancing | P9 shipped (120 m chunks) |
|---|---|---|---|
| Scene-graph meshes | 4,741 | 3,511 | 3,958 |
| Env objects | 1,496 GLB meshes | 532 InstancedMeshes (world-wide) | 532 InstancedMeshes, 7,580 part-instances |
| Draw calls (probe view) | 308 | 282 | 317 |
| Triangles (probe view) | 317,812 | 1,124,195 (culling off) | 441,878 |
| GPU geometries | 3,201 | 3,220 | 3,207 |

Read honestly: naive instancing (no culling) was **rejected** — tris tripled. The shipped
120 m spatial chunks bound worst-case calls to the 532 instanced meshes regardless of viewpoint,
restore culling at 120 m granularity, and cut scene-graph objects by ~800. At the spawn probe
viewpoint calls are ≈ baseline (317 vs 308) while tris are +39% (coarse chunk granularity vs
per-mesh culling) — a deliberate trade: bounded worst case and cheaper CPU traversal over
wide-view vertex cost. Undergrowth (bushes/flowers) no longer casts shadows. Texture memory is
capped by the pipeline (≤512 px, ~200 KB avg/file worst-case); GPU frame time cannot be measured
in this sandbox (fake GL) and is not claimed.

## P9.6 — Visual acceptance: honest limitation

**No screenshots were captured.** The sandbox still has no working browser (chromium missing
system libraries; conclusive since P6, re-confirmed by policy — not retried, nothing fabricated).
Evidence is numeric, from harness3 probes against the real client: class swap over the wire,
cat/owl clip inventories, dressing piece counts (5 crystals, cape, cracks, 4 wisps, hover 0.43 m),
1,046 GLB placements, 0 load failures. The live preview (:3000) is the place for manual inspection
of all ten acceptance views (characters, monsters, pets, village, forest, dungeon, day/night,
TP/FP, multiplayer models).

## P9.7 — Regression protection ✅ (full suite, all passing)

- harness2 (P7 client): **errors=0** · main harness: **21/21 configs × 180 frames, 0 errors**
- harness3: **P8-RIG errors=0** (probes 4/5/6 green)
- `test/p7-server.mjs` PASS · `test/unit.mjs` PASS · `test/smoke.mjs` PASS
- `test/blood.mjs` PASS · `test/blood-integration.mjs` PASS (0 mismatches)
- Socket probe on live server code: **10/10** incl. 5-player cap; `cls` wire check PASS
- Bundle `index-DJesNul1.js` 800.80 kB (gzip 227.33 kB); `/healthz` OK; models served 200

## Remaining gaps

Spirit pet is a designed non-model wisp; dungeon banners/columns/bed/shelf pieces still in repo
for a second interior pass; trident-thin items (Stegosaurus spare) unspawned; per-chunk tris
trade-off documented above; screenshots pending a real browser environment.
