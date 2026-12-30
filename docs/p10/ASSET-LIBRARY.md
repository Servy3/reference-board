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

---

## P10 Phase 2 — Character Library, NPC Variety, FK Retargeting, Real IK (shipped)

All assets below are **integrated** (ship in `public/models/`, used in-game) and licence-verified
CC0. Licence evidence: `docs/assets/licences/Quaternius-LICENSES.md` (upstream `LICENSES.md` from
the Quaternius showcase repo; Animated Knight Pack, Modular Men/Women Packs and Modular Weapons
Pack rows all CC0-1.0). Pipeline: `scripts/build-assets.py` (P10 section) —
`bow.glb` additionally scale-normalized (source node ×100 → 24.8, renders ~1.35 m).

### The 12 playable classes (`shared/world.js` `CLASSES`, client `RIG_CFG`)

| Class | Model | Animations | Weapons / notes |
|---|---|---|---|
| mage | KayKit `mage.glb` | native (19 clips) | staff |
| knight | KayKit `knight.glb` | native | sword_1handed + shield_round |
| rogue | KayKit `rogue.glb` | native | sword_1handed |
| warrior | Quaternius Animated Knight Pack `warrior.glb` (KnightCharacter, `Palm.L/R` hands) | native (12 clips, own loco table) | sword_2handed + shield_round, two-handed grip IK |
| archer | Quaternius `modular_women_adventurer.glb` | FK-retargeted (19 clips) | bow |
| paladin | Quaternius `modular_women_medieval.glb` | FK-retargeted | sword_1handed + shield_round |
| necromancer | Quaternius `modular_women_witch.glb` | FK-retargeted | staff, violet tint/emissive |
| druid | Quaternius `modular_men_adventurer.glb` | FK-retargeted | staff (backpack variant of the base) |
| assassin | KayKit `rogue_hooded.glb` | native | dual sword_1handed |
| ranger | Quaternius `modular_men_casual2.glb` | FK-retargeted | bow + sword_1handed; distinct traveller outfit, not druid's adventurer kit |
| berserker | KayKit `barbarian.glb` (renamed from P9 `barbarian` id; server aliases legacy `barbarian`→`berserker`) | native | axe_2handed, two-handed grip IK |
| spellblade | Quaternius `modular_women_soldier.glb` | FK-retargeted | sword_1handed + focus orb prop; distinct soldier outfit, not archer's adventurer kit |

Legacy saves/clients: `server/index.js` `CLS_ALIAS = { barbarian: 'berserker' }` applied at join
and `setClass`; client picker migrates the stored id the same way. Verified over the wire
(join spellblade → setClass necromancer; join barbarian → berserker; setClass barbarian → berserker).

### Skeleton compatibility + FK retargeting

- **KayKit rigs** (mage/knight/rogue/barbarian/rogue_hooded + monsters/pets): one shared 38-joint
  skeleton, native clips. No retarget needed.
- **Quaternius KnightCharacter** (`warrior.glb`): 1 skin, 12 native clips, `Hips/Abdomen/Torso`
  spine (no `Chest` bone), `Palm.L/R` hands. Played natively via `locoTable` + `deathClip`/`jumpClip`.
- **Quaternius Modular packs** (14 outfit GLBs: men Adventurer/Casual/Casual2/Farmer/King/Punk/Worker,
  women Adventurer/Casual/Formal/Medieval/Soldier/Witch/Worker): rigged, **0 clips** shipped.
  All share the Quaternius humanoid skeleton (`Hips/Abdomen/Torso/Chest`, `Hand.L/R`, `Foot.L/R`)
  under a ×100 armature node.
- **Retarget system** (`src/main.js`): `RETARGET_MAP` (16 bone pairs) bakes the 19 KayKit locomotion/
  combat clips from a runtime-cloned `rogue.glb` onto each modular target at 30 Hz in world space
  (`srcWorldQ × srcBindInv × tgtBindWorldQ`), hips-height delta scaled by bind-height ratio,
  cached per target URL. Baked clips are ordinary `AnimationClip`s consumed by the existing
  mixer/loco/blend machinery. Verified: 18/18 ambient NPCs + all retargeted classes report
  `Idle`+`Walking_A` (19 actions on modular class rigs).

### Real IK (analytic two-bone solver over the FK pose, `applyLimbIK`)

Runs every frame after mixer + head-look on the actual imported rigs; damped IK/FK blend weights
(no snapping). Bone lengths measured per-rig at attach (`cacheIkBones`); `Palm.L/R` fallback for
KnightCharacter hands. Measured demonstrations (headless harness probes, `?shot=21..26`):

| Demo | Scene | Measured result |
|---|---|---|
| Foot IK on uneven terrain (slope) | shot 21, knight on capital bank | ankle height error L 0.000 m / R 0.008 m vs `heightAt+offset`; foot bones aligned to finite-difference terrain normal |
| Two-handed grip | shot 22, warrior `swordAttackJump` | off-hand to grip point **0.016 m** (min over swing) |
| Staff grip + cast | shot 23, mage casting (staff tilts across body in cast state, −0.95 rad) | off-hand to shaft point **0.111 m** (min over cast cycle) |
| Object pickup | shot 24, rogue gathering | hand to target **0.037 m** |
| Door/gate interaction | shot 25, knight at crypt gate winch (waist-height crank) | hand to winch **0.077 m** |
| Shield hand | knight/paladin guard anchor (chest-relative, weight 0.55) in idle/walk/run | code path exercised in shots 22/26 rigs (debug mirrors `rig.debug.shieldGuard`) |

Solver details: axis-agnostic two-bone aim (law of cosines, pole-directed knee/elbow), targets
clamped to `(l1+l2)·0.999`; feet use FK ankle XZ with terrain-height Y (swing-clearance fade) and
normal alignment; hands track two-handed haft points (`WEAPON_GRIP2`), shield-guard anchor, staff
shaft point during casts, and gather targets (nearest node / dungeon-gate winch). Extras that make
contact anatomically possible: **scapula protraction** (shoulder rolls ≤9 cm toward target) and
**torso lean** toward world-anchored targets only (pickup/gate; body-relative targets are
torso-invariant). Debug values mirrored on `rig.debug` for probes.

### NPC library (ambient townsfolk)

13 roles (`NPC_RIGS`): merchant, blacksmith (hammer), innkeeper, priest (staff), scholar (book),
farmer (pitchfork), villager, noble, king, hunter (bow), bandit, royal guard (KayKit knight,
sword+shield), elder (staff) — 12 distinct outfit GLBs, 18 placements across capital/Ashwick/camp/
Thornwood/Blackroot, idle + wander behaviours, all IK-driven (feet planted while wandering).
Verified: 18/18 rigged + retargeted, 12 distinct outfits, sample foot IK error 0.000 m.

### Selection UI

12 class cards generated in `index.html` picker (icons, name, role), 4-column grid; 3D preview
with the selected class's real rig + retargeted clips + weapons/props (scale-compensated),
drag-to-rotate, wheel zoom, auto-rotate resumes after 2.5 s idle; choice persisted in
`localStorage emberfall.class` (legacy `barbarian` migrated to `berserker`); applies live via
server `setClass` (verified in harness: `selClass=rogue swapped=true`).

### Bugs found & fixed during Phase 2 verification (all harness-proven)

1. **×100 weapon scale on Quaternius rigs** (warrior/modular classes + NPC props): bone world scale
   includes the ×100 armature node. `attachWeapon` and the picker preview now compensate inherited
   scale (`k / boneWorldScale`) so weapons render at authored metres (measured world scale 0.76–0.92).
2. **NaN calibration for `modular_women_adventurer`** (archer was invisible): `measureSkinnedBox`
   now skips non-finite vertices + bone-span fallback in calibration (archer k=0.908, finite).
3. **Warrior hands `Palm.L/R`** missed by hand-bone searches → palm fallback added in gameplay,
   IK cache, and preview (warrior now has weapons + arm IK).
4. **`ik.chest` fallback** missed Quaternius `Torso`-only spines → fallback chain
   `chest→torso→spine→hips` (torso lean + shield anchor now work on warrior/modulars).

### Remaining limitations (honest)

- Berserker (KayKit barbarian) relaxed poses keep the off-hand ~0.3 m from the haft end — the FK
  clips are 1H-style for the left arm; IK extends to the anatomical limit (with protraction+lean
  rules above) and contact is demonstrated on the warrior's authored 2H clip instead.
- Shield-guard and staff-steady IK are weight-blended polish over FK, not full contact IK in all
  poses; cast-cycle shaft contact is demonstrated at the channel phase (min over cycle).
- Retarget bake is runtime (first-frame hitch per modular URL, then cached); no offline bake.
- Distinctness: every class uses a different GLB source outfit (10 unique outfits + KayKit
  variants); druid/ranger and archer/spellblade no longer share bases (casual2 / soldier outfits).

### Phase 2 verification (all run, all green)

`test/unit.mjs` ✓ · `test/smoke.mjs` ✓ · `test/blood.mjs` ✓ · `test/blood-integration.mjs` ✓ ·
`test/p7-server.mjs` ✓ · socket probe (5-client cap, sync) ✓ · wire class-flow probe ✓ ·
harness4 full run `errors=0` (1123 GLBs loaded, 28 rigs) ✓ · showcase shots 21–26 IK/class probes ✓
