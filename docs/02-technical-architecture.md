# Technical Architecture & Stack Recommendation

## Environment evaluated
This build had to run — and be demonstrably playable and testable — inside this workspace:
Linux sandbox, Node 22, no GPU-accelerated window, no Unreal/Unity/Godot editor installs, no
asset-store access. Interactive engines (UE5/Unity/Godot) cannot be compiled, run or verified
here, and shipping an unverifiable editor project would violate "do not pretend a feature works
if it is only a visual mockup". The honest, verifiable choice is a web-native build now, with a
documented migration path.

## Recommendation
| Phase | Stack | Why |
|---|---|---|
| **Prototype (this repo)** | Three.js (WebGL) + Node authoritative server + WebSockets, Vite build | Runs anywhere, real co-op over the wire, instantly previewable, deterministic shared world code |
| **Vertical slice** | Same codebase, asset pipeline (glTF characters/monsters, baked/procedural PBR textures), dedicated server hosting (cheap VPS / fly.io-class) | Preserves all gameplay code; only art/rendering upgrades |
| **Production (optional)** | UE5 *or* Unity, chosen after vertical-slice perf telemetry | UE5: best cinematic lighting/Nanite/Lumen; Unity: faster iteration, bigger hire pool. Decision gate at milestone M2 (docs/06) |

Godot is excellent for 2D/stylised work but its 3D pipeline and dedicated-server path would be a
rewrite risk for this scope; keep as fallback if the team is small.

## Runtime architecture (implemented)
```
Browser client (Three.js)  --WS JSON, 15-20 Hz-->  Node server (authoritative)
  rendering, input, audio synth, UI                  movement, AI, combat, loot,
                                                     inventory, crafting, wanted,
                                                     missions, revive — server owns all state
shared/world.js — single source of truth for terrain height, layout, colliders (both sides)
```
- **Authoritative server**: clients send *intent* only (move vector, look angles, actions).
  Server validates distance/range/cooldowns/inventory, simulates monsters/guards/projectiles,
  and broadcasts snapshots. Cheating surface is limited to what validation allows.
- **Sync**: input @20 Hz, snapshot @15 Hz, client-side interpolation of remote entities.
  Bandwidth per player ≈ a few KB/s in the prototype (delta optimisation is roadmap work).
- **Rooms/parties**: `create` / `join` with a 4-letter room code. **Server enforces MAX_PLAYERS=5**
  per instance — the 6th join is rejected with an explicit error. Solo play = room of 1.
- **Instancing (full design)**: one server process hosts many 1–5 player instances; dungeon
  instances are spawned on demand. The prototype runs one instance per room code.

## Rendering pipeline (implemented in prototype)
ACES filmic tone mapping, sRGB output, PCF soft shadows, hemisphere + directional sun with a
day/night cycle, exponential fog per biome, vertex-colour terrain with procedural detail,
emissive + transparent-material FX, additive particles (fireflies, embers, spell trails, snow),
fake volumetric light shafts in forest/ruins, water plane with animated opacity/normal-ish
scrolling, colour grading via tone-mapping exposure + fog/lighting grades per region.
**Available techniques assessed per environment** (docs/03): normal/roughness/AO maps and HDRI
enter with the glTF asset pipeline; SSS is approximated on stylised skin via wrap lighting in
custom materials later. Motion blur is selective-only in production (post chain), off in prototype.
Scalable settings: Low/Medium/High (pixel ratio, shadow map size/on-off) — live in the pause menu.

## AI design
State machines (server): idle/wander → suspicion → chase → attack → staggered → flee/despawn.
Guards: waypoint patrols + vision cone suspicion. Monsters: territory-anchored, leash range,
elemental weaknesses, telegraphed boss attacks. Behaviour trees are the production upgrade path.

## Performance budget
Target: 60 fps on a mid laptop at Medium. Prototype scene ≈ a few hundred meshes; instancing
for trees/grass/rocks is roadmap work (draw calls are the first optimisation lever, docs/06).

## Persistence (roadmap)
Prototype: in-memory rooms (by design — a room is a session). Production: accounts + character
save (inventory, spells, wanted history) in Postgres/Redis; world state shards per instance.
