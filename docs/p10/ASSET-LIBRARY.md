# EMBERFALL P10 — Asset Library Catalogue

P10.8 record. Columns per asset: source · licence · rig · animations · FK/IK · status.
**Status key:** `integrated` = shipped in `public/models/` and used in-game ·
`candidate-verified` = inspected locally, rigged+animated confirmed, not yet integrated ·
`candidate-unverified` = licence/rig/animation not yet fully verified — **do not integrate** ·
`rejected` = inspected and unsuitable (reason recorded).
Rule (P10): CC0 preferred; CC-BY only with fulfilled attribution; **no NC / unclear licences**.
An asset is "integrated" only when it ships and is used — never merely downloaded.

## Integrated (P8/P9 baseline carried into P10)

| Asset | Source | Licence | Rig | Animations | Status |
|---|---|---|---|---|---|
| KayKit Adventurers (mage/knight/rogue/barbarian/assassin/paladin/necromancer…) | KayKit packs (P8) | CC0 | Humanoid, calibrated (P8 `RIG_CFG`) | Full clip sets per class | integrated — playable heroes |
| KayKit Skeletons (warrior/mage) | KayKit Character Pack: Skeletons | CC0 | Humanoid | Walk/attack/cast/death… | integrated — undead base |
| KayKit Dungeon + Medieval Hexagon Village/Nature | KayKit packs (P8) | CC0 | — (props) | — | integrated — buildings/props/trees (instanced) |
| Quaternius animals (Fox/Wolf/Deer/Stag/Husky/Stegosaurus/Triceratops) | Quaternius Ultimate/Animals (P8/P9) | CC0 | Quadruped | Idle/walk/run… | integrated — pets + wildlife |
| Vuena Cat / Owl | github.com/Vuena/free-low-poly-animals-cc0 | CC0 (`docs/assets/licences/Vuena-FreeAnimals-LICENSE.txt`) | Quadruped/bird, 12 clips | Incl. owl `fly` | integrated — companions |

## P10 candidates — verified rigged + animated (Quaternius showcase, CC0)

Inspected in `/tmp/assets-raw/quat-show` (sparse clone of Quaternius showcase
`public/glb/`; showcase licences CC0-1.0 per `LICENSES.md` — to be re-confirmed
per-file at integration time). All: 1 skin, skeletal rig, usable clip sets.
**None integrated yet** — Phase 3/4 will dress, calibrate and wire behaviours.

| Asset | Animations (inspected) | Size | Intended P10 role | Status |
|---|---|---|---|---|
| `easy_enemies_pack/Spider.glb` | Attack/Death/Idle/Jump/Walk | 438 KB | Thornwood + Hollow Lands arachnid | candidate-verified |
| `easy_enemies_pack/Snake_angry.glb` | Attack/Idle/Jump/Walk | 221 KB | Sunken Vale serpent | candidate-verified |
| `easy_enemies_pack/Wasp.glb` | Attack/Death/Flying | 430 KB | Thornwood flying insect | candidate-verified |
| `easy_enemies_pack/Frog.glb` | Attack/Death/Idle/Jump | 573 KB | Vale amphibian (scale for giant frog) | candidate-verified |
| `dinosaurs_pack/Trex.glb` | Attack/Death/Idle/Jump/Run/Walk | 328 KB | Highlands apex predator ("bone-crusher") | candidate-verified |
| `dinosaurs_pack/Velociraptor.glb` | Attack/Death/Idle/Jump/Run/Walk | 279 KB | Highlands pack hunter | candidate-verified |
| `dinosaurs_pack/Apatosaurus.glb` | Attack/Idle/Jump/Run/Walk (+ misnamed Death clip) | 371 KB | Passive mega-herbivore (Highlands/Vale) | candidate-verified |
| `dinosaurs_pack/Parasaurolophus.glb` | Attack/Death/Idle/Jump/Run/Walk | 284 KB | Passive herd grazer | candidate-verified |

## P10 candidates — rigged, no shipped animations (retarget required)

| Asset | Rig | Animations | Notes | Status |
|---|---|---|---|---|
| Quaternius `modular_men` (Adventurer/King/Farmer/…) | 4–5 skins, humanoid chain Root/Hips/Abdomen/Torso/Chest/Neck/Head/Shoulder… | **0 clips** | NPC body variety pool. Needs demonstrated FK retarget (KayKit clips) + tested IK before any use claim. Phase 2. | candidate-unverified (integration technique unproven) |
| Quaternius `modular_women` (Adventurer/Medieval/Witch/…) | Same humanoid chain | **0 clips** | As above. | candidate-unverified |

## P10 candidates — licence unverified (do not integrate)

| Asset | Animations | Notes | Status |
|---|---|---|---|
| Skeleton_Mage / Skeleton_Minion / Skeleton_Rogue / Skeleton_Warrior (`/tmp/assets-raw/skel`) | 95 clips each, 1 skin | Rich distinct undead variants — attractive for P10.4, but provenance/licence **not yet verified**. Must verify source + licence before any use; if unclear → reject. | candidate-unverified |

## Rejected

| Asset | Reason |
|---|---|
| mintdotgg/free-low-poly-models showcase GLBs (dragons, orcs, skeletons, slimes, ghost… in `/tmp/assets-raw/p10/mint`) | Catalogue is CC0 with Quaternius/Kenney provenance, but the showcase copies are **static** (`skins=0, anims=0`) — no rig, no animation. Discovery/provenance value only; source originals via Quaternius packs instead. |
| Kenney cube-pets / mini-dungeon monsters | Unrigged/cube style (P9 decision, unchanged). |

## Phase log

- **Phase 1 (world rebuild):** no asset changes. 80 GLB shipped unchanged; `glbLoaded=1110`
  in harness (instanced placements, up from P9's 1046 — capital + Ashwick + shrine buildings
  and Grotto dungeon dressing).
