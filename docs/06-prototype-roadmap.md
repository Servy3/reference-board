# Prototype Scope, Verification & Roadmap

## This prototype (delivered in this repo) — checklist from the brief
- [x] One playable character, switchable **first-person ⇄ third-person** (both functional)
- [x] One detailed fantasy environment: meadow camp, Thornwood, abandoned Ashwick, walled
      Velhaven quarter, pond, ruins & snow ridge in one connected region
- [x] Abandoned settlement (Ashwick + Bell Tower) and forest (Thornwood)
- [x] Three monster types with distinct AI/weaknesses: Thornback, Corrupted Knight, Hollow Wraith
      (+ city guards as a 4th hostile type)
- [x] Melee combat (swing arcs, stamina, durability) and magical combat (Fireball, Frost,
      Lightning unlock, Heal) with VFX, cooldowns, mana costs, elemental status reactions
- [x] Resource gathering (wood/berry/herb/crystal/metal/water), monster loot (meat/hide)
- [x] Inventory (server-owned), crafting (potions, meals, disguise cloak, repairs, spell unlock)
- [x] One mission: *"What the Bell Broke"* — 5 stages, shared progress, reward unlocks Lightning
- [x] Wanted/guard pursuit: suspicion → ★, patrols, chase, capture consequences, disguise, crouch
- [x] Survival loop: hunger/thirst/temperature/mana/stamina/durability
- [x] Cooperative multiplayer for **1–5 players** (authoritative server, hard cap enforced + tested)
- [x] Revive downed teammates; players can split up across the whole map
- [x] Day/night cycle, fog, fireflies/embers/snow particles, synth adaptive-ish audio, minimap
- [x] Graphics settings (Low/Medium/High), pause menu, HUD, mission tracker, lore notes

## Explicitly NOT in the prototype (scheduled, not dropped)
Instanced dungeons · full 6-region kingdom · expressive facial rigs & mocap animation ·
recorded orchestral score · rain/storms · wildlife herds · NPC dialogue trees & merchants UI ·
footprint tracking decals · bounty-hunter boss AI · true volumetrics/HDRI/SSS/motion-blur post ·
accounts & persistent saves · matchmaking. Each has a design home in docs/01–05.

## Verification (run by the developer, results in the session log)
```
npm run build          # production client build succeeds
node server/index.js   # authoritative server boots
# automated checks: server rejects 6th player, solo loop ticks,
# gather/craft/wanted endpoints obey server validation
```

## Milestones after prototype
- **M1 Vertical slice**: glTF art pipeline (characters/monsters/city), normal/roughness maps,
  one instanced dungeon, contract board, footprint clues. Engine decision gate (UE5 vs Unity).
- **M2 Alpha**: full region set, 5 spell schools, bounty hunters, rain/storm events, saves.
- **M3 Beta**: legendary bosses, city infiltration routes, seasonal world events, optimisation pass
  (instancing, delta snapshots, interest management), closed co-op beta (parties of ≤5).

## Honest limitations of the browser prototype
Primitive-built (non-skeletal-asset) characters/monsters animated procedurally; no facial
expression system; collision is AABB/circle based; audio is synthesised, not recorded;
world is one handcrafted module, not the full kingdom; sessions are ephemeral (no persistence).
These are stated plainly so the prototype is never mistaken for the shipped title.
