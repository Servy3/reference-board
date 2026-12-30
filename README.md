# EMBERFALL — a cinematic magical survival game (first playable prototype)

An original stylised animated-fantasy survival game: explore a dangerous kingdom, hunt the
monsters a magical disaster made of its rulers, survive hunger/thirst/cold — and try not to get
caught by the Crown that brands you a fugitive. **Solo or cooperative, strictly up to 5 players
per world instance.**

> Visual direction is inspired, broadly, by the rich stylised look of animated fantasy films such
> as *Spellbound* (2024). Every character, creature, place and asset here is original.

## ▶ Play it
```bash
npm install
npm run build     # build the Three.js client into dist/
npm start         # authoritative game server (serves the client + WebSocket co-op)
# open http://localhost:3000
```
Share the room code with up to 4 friends (max 5 in a world — the server rejects a 6th join).
Or press **Play Solo**. Headphones recommended 🔊 (procedural adaptive music & sound).

## 🎮 Controls
| Input | Action |
|---|---|
| WASD / mouse | Move & look |
| **LMB** / **RMB** | Melee ⚔️ / Fireball 🔥 |
| **Q** 💚 heal · **R** ❄️ frost · **T** ⚡ lightning | Spells (mana + cooldowns) |
| **E** | Gather, talk, read, revive (hold near a downed ally) |
| **F** eat · **B** drink · **1** potion · **4** mana tonic | Survival items |
| **Shift** sprint · **C** crouch (stealth) | Stamina / hiding from guards |
| **V** | Switch **first-person ⇄ third-person** (both fully playable) |
| **Wheel** | Third-person camera zoom |
| **I** | Satchel, inventory & crafting |
| **Esc** pause · **M** mute | Quality settings etc. |

## ✨ What's in the prototype
- Connected region: Emberfall survivor camp, Thornwood forest, abandoned Ashwick & the Hollow
  Bell tower, walled Velhaven (guards, market, wanted system ★1–5), Mirrorwater Pond, snowy Ruins.
- Three monsters with distinct AI & weaknesses — Thornback, Corrupted Knight, Hollow Wraith —
  plus town guards who patrol, pursue and capture you.
- Survival: health, stamina, hunger, thirst, warmth, mana, blade durability. Gathering & crafting
  (potions, meals, disguise cloak, blade repair, Frost unlock), monster loot.
- Mission **"What the Bell Broke"** — investigate Ashwick, recover 3 Bell Crystals, slay the
  Thornback, defeat the Corrupted Knight Captain, ring the Bell Shard to earn Lightning.
- Day/night cycle, fog, snow, fireflies, cinematic colour grading, adaptive synth audio, minimap.
- Real authoritative multiplayer (Node/WebSockets): shared mission, synced monsters/loot,
  downed-and-revive co-op. 🎛 Graphics quality: Low/Medium/High in the pause menu.

## 📚 Design blueprint (the full brief, honestly scoped)
- [`docs/01-game-design-document.md`](docs/01-game-design-document.md) — story, pillars, systems
- [`docs/02-technical-architecture.md`](docs/02-technical-architecture.md) — stack evaluation (UE5/Unity/Godot/web) & architecture
- [`docs/03-visual-direction.md`](docs/03-visual-direction.md) — Spellbound-inspired art direction & rendering pipeline
- [`docs/04-multiplayer-architecture.md`](docs/04-multiplayer-architecture.md) — 5-player-cap networking design
- [`docs/05-world-and-systems-design.md`](docs/05-world-and-systems-design.md) — regions, survival, wanted, hunting design
- [`docs/06-prototype-roadmap.md`](docs/06-prototype-roadmap.md) — what the prototype includes, what's next, honest limitations

## ✅ Tests
```bash
npm test                    # socket smoke test: 5 join, the 6th is rejected; movement; snapshot shape
node test/unit.mjs          # simulation logic: gather, combat, weaknesses, crafting, mission, wanted, revive
```

## ⚠️ Honest scope
This is the **first playable prototype** (browser/Three.js + authoritative Node server), not the
final shipped title. Characters/monsters are procedurally animated stylised models (no mocap or
facial rigs yet), audio is synthesised, and the world is one handcrafted region module. The
production roadmap (UE5/Unity decision gate, full kingdom, instanced dungeons, recorded score,
persistent saves) is documented in `docs/` — nothing from the brief was silently dropped.

## Blood migration (in progress, JS fallback intact)

EMBERFALL's simulation core is being migrated to the [Blood language](https://github.com/anomalyco/blood)
gradually, behind equivalence gates — the JavaScript prototype above remains fully playable and is
the fallback at every step. Migration reports live in `docs/migration/` (environment,
compatibility, architecture audit, migration architecture, roadmap/gates, performance).

What works today:

- `blood/src/*.blood` — the pure sim core (combat damage, inventory, crafting, survival, wanted,
  mission, room rules incl. the 5-player cap, world predicates, AI decisions) passes the real
  Blood compiler checker and 34 Blood tests.
- Differential harness proves Blood and JS produce identical results:
  `node test/blood.mjs check|test|diff|bench`
- Opt-in shadow mode runs live Blood damage checks *inside* the real server (JS stays
  authoritative, mismatches surfaced at `/healthz`): `EMBERFALL_BLOOD_SHADOW=1 npm start`
  then `node test/blood-integration.mjs`.
- `blood-lab.html` demos the Blood compiler in a browser tab (needs internet for the CDN build).

Compiled native/WASM-target builds need a dev machine with the `blood` toolchain + Clang 16+
(doc 01); interpreted-REPL numbers are benchmarked honestly in doc 06 and rule out per-hit
REPL bridging — compiled modules are the production path.

## Visual overhaul (2026-12-30)

The client rendering received a complete overhaul (gameplay, server, Blood migration and wire
protocol unchanged; all prior tests still pass):

- **Characters/monsters** rebuilt as articulated sculpted rigs — jointed knees/elbows/ankles,
  fingers, sculpted faces (eyes with iris/pupil, brows, nose, mouth, ears, blinking), hair/hoods/
  helms, layered lathe-built clothing with belts/pouches/waterskins, detailed sword/staff/shield.
  Thornback gained bark armour plates, curved horns, a hinged jaw with teeth, moss and vines;
  the Wraith a flowing lathe robe, mask face, skeletal two-segment fingers and a ringed core.
- **Animation** is blended procedural: walk/run gaits with knee drive, breathing, idle head
  wander, cast/attack/gather poses, crouch-sneak, cape/hair/scarf lag via a wind-cloth system.
- **Environment**: sculpted instanced trees (bent trunks, branch skeletons, blob canopies, tiered
  pines), wind-swayed grass/ferns, flowers, sculpted rocks/stumps/logs; timber-framed and stone
  houses with shingled roofs, gables, porches, shutters and lanterns; crenellated town walls with
  portcullis, banners and braziers; detailed bell tower; canvas camp tents and storytelling props.
- **Materials/lighting**: procedural canvas textures (bark, stone, plaster, shingles, wood, cobble,
  cloth, emblem) with bump, PMREM environment lighting, tighter soft shadows, richer sky/sun/fog,
  custom animated pond shader, sprint FOV kick, and a detailed first-person rig (gripping hand,
  raised casting hand with charge orb).

**Graphics showcase:** append `?shot=player|thornback|knight|wraith|camp|forest|ashwick|velhaven|combat|firstperson`
to the game URL for staged fixed-camera views of every subject (great for screenshots/QA).
Details, the before-state audit, honest environment limitations, and the Blender/GLB asset
pipeline plan live in `docs/visual-overhaul/`.

## P6 — Complete World, Camera, Dungeon & Survival Overhaul

The 240 m prototype diorama is now a **560 m kingdom of 10 regions** (Frostmere's
frozen lake, Sunken Vale swamps, corrupted Blackroot, the Forgotten Highlands,
Hollow Lands, Ancient Kingdom ruins) with regional weather (snow/rain), roads and
fog identity. New systems, all authoritative and synced for ≤5 players:

- **Camera**: collision-aware third person, shoulder aim (RMB), lock-on (G),
  trauma shake, sensitivity/height settings, smooth FP⇄TP transitions.
- **Dungeons**: the Bell Crypt and the Hollow Den — enforced walls, boss gates that
  re-seal, traps, treasure, Elder guardians with attack phases.
- **Pets**: 7 tameable companions (offer favourite food with E; X = mode, Y = call),
  each with a role (fighter, poisoner, burden-beast, mender, watcher…).
- **Monsters**: perception/memory/pack AI, telegraphed charges, slams and heavy
  strikes, wraith blinks, poison/root statuses, Elder variants.
- **Survival & magic**: XP/levels, poison/bleeding/exhaustion, regional temperature,
  campfire rest, contaminated swamp water; 6 new craftable spells (Z, 2, 3, 5, 6, 7)
  and notice-board contracts.

Evidence: `docs/p6/00-audit.md`, `docs/p6/04-acceptance.md`. Showcase scenes
`?shot=11`–`?shot=18` stage the new regions, dungeon gates/boss and pets.
