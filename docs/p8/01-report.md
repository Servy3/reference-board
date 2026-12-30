# EMBERFALL P8 — Free Asset Integration & Visual Quality Upgrade: Report

Date: 2026-12-30 · Base: P7 (`a79ed06`) · Register: `docs/assets/ASSET-REGISTER.md`
Pipeline: `scripts/build-assets.py` · Runtime assets: `public/models/` (77 GLB, ~17 MB, all local)

## What was integrated (all CC0, verified per-pack)

| Phase | Result |
|---|---|
| **P8.1 Players** | KayKit Adventurers (Mage/Knight/Rogue/Barbarian) replace procedural humanoids; class by `id % 4`; all needed clips present (Idle/Walk/Run, melee chop, Spellcasting, Jump_Land, Dodge, PickUp, Death_A). Weapons (staff/sword/shield/axe) attached to hand bones. First-person: GLB body visible, head meshes hidden, eye +0.34 m past head. |
| **P8.2 Monsters & pets** | Thornback → Quaternius Triceratops (tint + spine spikes, length-fit 7.2 m); Knight → KayKit Skeleton_Warrior; Wraith → Skeleton_Mage (documented spectral proxy). Pets: Fox, Wolf, Hound (tinted Wolf), Deer, Stag rigged with loco/attack/death clips. Cat & Owl remain procedural (documented gaps, §Register 8). |
| **P8.3 Environment** | Quaternius trees by biome (Birch/Pine vale, Snow variants Frostmere/high, Dead trees Blackroot) on existing spots/colliders; rocks Rock_1–3; village houses House_1–4 + Inn (height-fit, door-facing preserved); Bell_Tower landmark (shard interact visual kept). Procedural versions hidden only on GLB success. |
| **P8.4 Dungeons** | KayKit Dungeon wall segments (dungeonWall), pillar_decorated ruins pillars, torches at entrances, golden chests at boss lairs. Remaining dungeon pieces in repo for a future dressing pass. |
| **P8.5 Materials/lighting** | GLB materials cloned with unified `envMapIntensity 0.55`; tint/emissive hooks per rig (wraith spectral, hound tint, stag glow); cast/receive shadows on all placed statics. |
| **P8.6 Performance** | See below. |

Rejected after investigation: KayKit City Builder (modern era mismatch).
Held as backup: KayKit Medieval Hexagon (CC0; hex-base style clashes).
Kenney mirror cloned, unused this pass.

## Animation compatibility

- KayKit rigs: 41 joints, `handslotr/handslotl/head` bones (three.js strips `.` → `normBoneName` lookups). Clip names keyed after `|`; loco fade-outs scheduled (`rigTickStops`) so locomotion never fights one-shots; held `Death_A` never fades; revive releases held death.
- Quaternius creatures: forward auto-calibrated at attach (`calibForwardYaw`, head-vs-centroid): fox ≈ −0.04 rad, triceratops ≈ 0.06 rad. Scale calibrated from **posed** true bounds (`measureSkinnedBox` over `getVertexPosition`) — neither geometry×node bounds nor `Box3.setFromObject` is reliable across both rig families (Quaternius animals carry ×100 armature scale; geometry bounds ignore skinning).
- Humanoid head-look applies **after** `mixer.update` (quaternion multiply), aim-clamped ±0.65 rad relative to camera yaw — P7 anti-stare-at-camera invariant preserved and probe-verified (360° orbit ⇒ body yaw Δ = 0.00 with GLB rig).

## Verification (headless probes; no browser in sandbox — stated honestly)

- **harness3 (P8 rig/env probe): `P8-RIG errors=0 glbLoaded=412 glbFailed=0 rigsReady=5`** — all rigs attach; rogue 1.62 m w/ 19 clips, knight sword+shield on hand bones, thornback 4 spine spikes, fox 12 actions; FP head hidden; procedural trees hidden post-swap; bell tower keeps exactly shard+pedestal+glow; scene 4741 meshes / 1496 named-GLB environment meshes.
- Main harness: **21/21 configs × 180 frames, 0 errors** (procedural fallback path, since that harness has no fetch stub — GLB load failures degrade gracefully by design).
- harness2 (P7 client): **errors=0** (camera/FP/orbit invariants intact).
- Server: `test/p7-server.mjs` PASS (20 probes), `test/unit.mjs` PASS, `test/smoke.mjs` PASS, `test/blood.mjs` PASS, `test/blood-integration.mjs` PASS (0 mismatches).
- 5-player instance cap and Blood JS fallback untouched; live server serves bundle `index-BtnSXSGM.js` (785 kB, gzip 221 kB), `/healthz` OK, models served 200.
- Bugs caught by probes and fixed: TDZ on `glbCache`/`gltfLoader` (hoisted), bone-name `.` stripping, tree filename mismatches (`PineTree_*`), spot fields (`pine` boolean, not `variant`/`region`).

## Performance before/after

| Metric | P7 | P8 |
|---|---|---|
| Bundle | 670 kB (gzip 188 kB) | 785 kB (gzip 221 kB) |
| Scene meshes (same view) | ~3,020 | ~4,741 graph nodes incl. hidden procedural roots; ~1,496 visible GLB env meshes (trees are per-clone, not instanced) |
| Approx tris (fallback path) | ~605–622 k | unchanged (~600–621 k) |
| Model payload | 0 | 17 MB local (lazy per-URL cached loads; characters ≤1.1 MB each) |

Per-clone trees raise draw calls vs the old 4 instanced meshes; acceptable for
the stylised target and the standard optimisation path is documented
(instancing/LOD for tree archetypes) if profiling on real GPUs demands it.

## Remaining procedural placeholders

Cat & owl pets (no CC0 model found/extracted); understory bushes/flowers
(GLBs in repo, unplaced); village props (Blacksmith/Stable/Mill/stands in repo,
unplaced); dungeon interior dressing pieces in repo; FP arm rig (by design);
Stegosaurus in repo unspawned.

## Screenshots

None — the sandbox has no working browser (chromium missing system libs, apt
egress blocked; conclusive since P6, not retried). Visual evidence is numeric:
harness3 probe output above (attachments, heights, clip inventories, yaw/FP
invariants, scene mesh census). The live preview at :3000 shows the result.
