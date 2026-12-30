# EMBERFALL Visual Overhaul — Asset Pipeline Plan (GLB/Blender path)

*Status: the shipped overhaul is 100% procedural Three.js geometry (no external assets), chosen
because this sandbox cannot fetch or author binary assets. This doc records the professional
pipeline the procedural work is structured to migrate into, per the overhaul brief §8.*

## Where we are (honest baseline)
- All models are code-built sculpted geometry (lathe/tube/deformed-blob helpers in `src/main.js`):
  articulated rigs with named pivots (`legL/kneeL/ankleL`, `armL/elbowL/handL`, `jawG`, `tailSegs`,
  wraith `fingerBases`, …). Procedural geometry is **not** equivalent to hand-modelled characters —
  it is the best achievable in this environment, and its pivot layout intentionally mirrors a
  standard humanoid/creature rig so GLB characters can drop in later.
- Textures are procedural canvas maps (colour + bump). No normal/roughness/AO maps, no HDRIs beyond
  a generated PMREM environment.

## Target pipeline (dev-machine work, in order)
1. **Blender originals**: model hero characters (Warden variants), Thornback, Corrupted Knight,
   Hollow Wraith, guard; sculpt + retopo to budget (hero ≤ 60k tris, monsters ≤ 40k, guards ≤ 25k);
   UVs 2K (hero) / 1K PBR sets (baseColor, normal, roughness, metallic, AO baked).
2. **Rig & animate in Blender**: humanoid rig matching current pivot names; clips exported as
   separate actions — `Idle, Walk, Run, Dodge, Jump, Melee, Block, Cast, Gather, Hurt, Downed, Revive`.
   Retarget via Mixamo-style root-motion rules; current procedural `animateHumanoid` becomes the
   fallback/blend layer controller.
3. **glTF/GLB export** (`gltfpack`/`gltf-transform`): Meshopt compression, KTX2/Basis textures,
   Draco off (Meshopt preferred), `--simplify` LOD chain (LOD0/1/2 + impostor billboards for trees).
4. **Three.js loading**: `GLTFLoader` + `DRACOLoader`/`KTX2Loader` as needed; `AnimationMixer` with
   crossfades replacing sine procedural swings; keep the same entity sync layer untouched.
5. **Environment**: hero props (bell, cart, well, stalls) modelled in Blender; keep instanced
   vegetation system (already LOD/instancing-friendly), swap geometry at the `InstancedMesh` level.
6. **Licensing**: all original or CC0/public-domain only; record provenance per asset in
   `assets/LICENSES.md`. No Spellbound-derived assets, ever.

## Budgets to hold while migrating
- 5-player instance must stay ≥60 fps on a mid-range GPU at 1080p (quality = High).
- Draw calls in view < 800; shadow casters budgeted (characters/trees near focus only).
- Textures: KTX2, max 2048² hero / 1024² props; total texture memory < 350 MB at High.
- Asset load: GLB chunks streamed per location (camp kit, village kit, town kit, bestiary).

## Interim (already shipped)
PCG sculpted models + procedural PBR-style maps + PMREM IBL + ACES + soft shadows + animated pond
shader + wind-cloth/grass systems + showcase staging. When GLB assets land, they replace factory
internals behind the existing `makeHumanoid/makeThornback/makeWraith` interfaces — gameplay,
networking and the Blood core are unaffected by construction.
