# EMBERFALL — Asset Register (P8)

Permanent record of every third-party asset investigated or integrated.
Licence texts are preserved under `docs/assets/licences/`.
Runtime assets live locally in `public/models/` (77 GLB, ~17 MB) — no CDN/runtime deps.
Pipeline: `scripts/build-assets.py` (parse/prune/downscale ≤512px/validate; glTF→GLB inline conversion).

**Licence policy honoured:** every pack verified CC0-1.0 individually before use.
No CC-BY-NC, no unclear-ownership assets, no purchases. Attribution not required
under CC0; creators credited here voluntarily.

## 1. KayKit — Adventurers Character Pack 1.0 (CC0)

Creator: Kay Lousberg (kaylousberg.com) · Source: https://github.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0
Licence file: `docs/assets/licences/KayKit-Adventurers-LICENSE.txt` (CC0, verified in-pack)

| Asset | Category | Original → Destination | Rigged | Animations | Integrated |
|---|---|---|---|---|---|
| Mage | Player class (id%4=0) + showcase hero | GLB → `public/models/characters/mage.glb` (pruned 3505→1060 KB) | Yes (41 joints, handslots) | 19 kept (Idle/Walk/Run/Spellcasting/2H_Melee_Attack_Chop/Jump_Land/Dodge/PickUp…) | ✅ P8.1 |
| Knight | Player class (id%4=1) + guards | GLB → `characters/knight.glb` | Yes | 19 kept | ✅ P8.1 |
| Rogue | Player class (id%4=2) + camp NPC | GLB → `characters/rogue.glb` + `rogue_hooded.glb` | Yes | 19 kept | ✅ P8.1 |
| Barbarian | Player class (id%4=3) | GLB → `characters/barbarian.glb` | Yes | 19 kept | ✅ P8.1 |
| sword_1handed / sword_2handed / axe_2handed / shield_round / staff / wand | Weapons | glTF+bin+png → inlined GLB `public/models/weapons/*.glb` (22–37 KB) | No | — | ✅ attached to hand bones (`WEAPON_ATTACH`) |

## 2. KayKit — Skeletons Character Pack 1.0 (CC0)

Creator: Kay Lousberg · Source: https://github.com/KayKit-Game-Assets/KayKit-Character-Pack-Skeletons-1.0
Licence file: `docs/assets/licences/KayKit-Skeletons-LICENSE.txt` (CC0, verified in-pack)

| Asset | Category | Destination | Rigged | Animations | Integrated |
|---|---|---|---|---|---|
| Skeleton_Warrior | Monster (knight) + showcase | `characters/skeleton_warrior.glb` (4749→898 KB) | Yes | 12 kept (Idle/Walking_A/Running_A/1H_Melee_Attack_Chop/Death_A…) | ✅ P8.2 |
| Skeleton_Mage | Monster (wraith proxy, tint+emissive) | `characters/skeleton_mage.glb` (4649→784 KB) | Yes | 11 kept (Spellcast_Shoot…) | ✅ P8.2 (documented proxy — no free ghost rig found) |

## 3. Quaternius — Ultimate Animated Animals / Dinosaurs (CC0-1.0)

Creator: Quaternius (quaternius.com) · Via https://github.com/trebeljahr/quaternius-showcase (models CC0-1.0 per `LICENSES.md`, preserved at `docs/assets/licences/Quaternius-LICENSES.md`)
Source packs: `ultimateanimatedanimals` (CC0), `animateddinosaurs` (CC0)

| Asset | Category | Destination | Rigged | Animations | Integrated |
|---|---|---|---|---|---|
| Fox | Pet | `creatures/Fox.glb` (~600 KB) | Yes | 12 (Idle/Walk/Gallop/Attack/Death…) | ✅ P8.2 |
| Wolf | Pet; Hound (tint proxy) | `creatures/Wolf.glb` | Yes | 12–13 | ✅ P8.2 |
| Deer / Stag | Ambient/pet wildlife | `creatures/Deer.glb`, `Stag.glb` | Yes | 12–13 | ✅ P8.2 (where pet kinds spawn) |
| Triceratops | Monster (thornback + tint + spine spikes) | `creatures/Triceratops.glb` | Yes | 6 (Idle/Walk/Run/Attack/Death/Jump) | ✅ P8.2 — real model, NOT an enlarged animal |
| Stegosaurus | (spare creature) | `creatures/Stegosaurus.glb` | Yes | 6 | 📦 in repo, not spawned (candidate for future monster) |

Forward calibration: quadruped/dino forward inferred at runtime (`calibForwardYaw`:
head bone vs bone-centroid); fox verified fwd≈0, triceratops fwd≈0.06 rad.

## 4. Quaternius — Ultimate Nature Pack (CC0-1.0)

Source: `ultimatenature` · Destination `public/models/nature/` (21 GLB, copied)

| Assets | Integrated |
|---|---|
| BirchTree_1/2, BirchTree_Autumn_1, PineTree_1/2 | ✅ trees by biome (vale birch/pine) |
| BirchTree_Snow_1/2, PineTree_Snow_1 | ✅ Frostmere/high ground |
| BirchTree_Dead_1/2, BirchTree_Dead_Snow_1 | ✅ Blackroot dead woods |
| Rock_1/2/3, Rock_Moss_1/2 | ✅ rocks (Rock_1–3); moss variants in repo |
| Bush_1/2, Bush_Snow_1, BushBerries_1, Flowers | 📦 in repo, not yet placed (procedural understory remains) |

Tree placement reuses existing tree-spot/collider data; procedural instanced
trees are hidden only after ≥50% of GLB placements succeed (graceful fallback).

## 5. Quaternius — Medieval Village Pack (CC0-1.0)

Source: `medievalvillage` · Destination `public/models/village/` (16 GLB, copied, true-metre static)

| Assets | Integrated |
|---|---|
| House_1–4 | ✅ `house` buildings (cycled), height-fit 5.4 m, door π-rotated to match procedural facing |
| Inn | ✅ `hall` + some `towerHouse` (7.0–7.2 m) |
| Bell_Tower | ✅ mission landmark at (−12,−40), 13.5 m; procedural tower hidden except Bell Shard crystal/pedestal/glow (finale interact visual kept) |
| Blacksmith, Stable, Mill, MarketStand_1/2, Well, Cart, Bench_1, Fence, Gazebo | 📦 in repo, not yet placed (future village dressing pass) |

## 6. KayKit — Dungeon Remastered 1.0 (CC0)

Creator: Kay Lousberg · Source: https://github.com/KayKit-Game-Assets/KayKit-Dungeon-Remastered-1.0
Licence file: `docs/assets/licences/KayKit-Dungeon-LICENSE.txt` (CC0, verified in-pack)
Destination `public/models/dungeon/` (21 GLB; `*.gltf.glb` renamed to `*.glb` by pipeline)

| Assets | Integrated |
|---|---|
| wall (4×4×1 m) | ✅ dungeonWall segments along wall axis |
| pillar_decorated | ✅ ruins pillars (3.6 m) |
| torch | ✅ dungeon entrances (flanking) |
| chest_gold | ✅ boss lairs |
| pillar, column, chest, table_long, chair, barrel_small/large, crates_stacked, candle_lit, rubble_large/half, banner_red(+patternA), floor_tile_big_spikes, coin_stack_small, bed_floor, shelf_small_candles | 📦 in repo, not yet placed (interior dressing pass) |

## 7. Investigated, NOT integrated

| Pack | Licence | Verdict |
|---|---|---|
| KayKit City Builder Bits 1.0 | CC0 | ❌ modern vehicles/traffic lights — wrong era for Emberfall |
| KayKit Medieval Hexagon Pack 1.0 | CC0 (`docs/assets/licences/KayKit-MedievalHexagon-LICENSE.txt`) | 📦 investigated; hex-base style clashes with free-standing Quaternius village — held as backup |
| Kenney packs (kenney.nl mirror `shorepine/kenney`) | CC0 per kit | 📦 cloned for reference; not needed this pass (Quaternius/KayKit covered all categories). `3d/cube-pets` remains the candidate for a Cat model |
| User-listed sources (polyhaven, ambientcg, poly.pizza, opengameart, kaylousberg.com direct) | — | Sandbox egress reaches GitHub/npm/PyPI only; GitHub mirrors of the same CC0 packs were used instead |

## 8. Known gaps (documented, never faked)

- **Owl pet:** no suitable free CC0 owl rig found in any investigated pack — procedural owl remains.
- **Cat pet:** no CC0 cat model extracted (Hound uses tinted Wolf; Husky unextracted; Kenney cube-pets unchecked) — procedural cat remains.
- **Wraith:** no free ghost rig found; skeleton_mage with spectral tint/emissive is the documented proxy.
- **Swim/Crouch clips:** none of the chosen rigs ship them; game uses Interact/PickUp + procedural overlay (unchanged P7 behaviour).
- **Screenshots:** sandbox has no browser (chromium lacking libs, apt egress blocked) — visual verification is numeric via headless probes (`/tmp/shot/harness3.mjs`); honestly noted, not fabricated.

## 9. Integration notes

- Rig core in `src/main.js`: `loadGLB` cache, `attachRig` (SkeletonUtils clone,
  posed-bounds auto-scale via `measureSkinnedBox`, `prepRigMaterials`
  envMapIntensity 0.55 + tint/emissive, weapons to hand bones, triceratops spine spikes).
- Bone names: three.js strips `.` (`hand.r`→`handr`) — lookups use `normBoneName`.
- Animation state machine: loco fades with scheduled stops (`rigTickStops`);
  held Death never fades; head look applied after mixer, aim-clamped ±0.65 rad.
- FP mode: GLB body stays visible, head meshes hidden, eye pushed +0.34 m.
- Fallback: procedural rigs stay underneath and are hidden only on GLB success.
- Static placement: `placeGLB` (rotated-center ground alignment) for trees/rocks/houses/walls/pillars/torches/chests/bell tower.
