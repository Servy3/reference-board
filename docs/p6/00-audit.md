# EMBERFALL P6 — Full Game Audit & Prioritised Plan

Baseline: `52fa659` (post visual-overhaul). Method: code inspection of client (`src/main.js`),
server (`server/index.js`, 642 lines), shared world (`shared/world.js`), HUD, and test suites.

## Findings by requested area
| # | Area | Actual problem (evidence) |
|---|---|---|
| 1 | Graphics | Decent now per-object, but lighting/fog are global-only; no per-region atmosphere; pond is the only water; no weather (precip). |
| 2 | Characters/monsters | Rigged/sculpted post-overhaul, but animation states are only idle/walk/run/attack/cast; no windup/telegraph poses. |
| 3 | Camera | Lerp follow + wheel zoom exist, but **no collision** (clips through walls/terrain), no lock-on, no shake, no shoulder/aim mode, fixed eye height, sensitivity hard-coded (`0.0022`), transitions are instant cuts between FP/TP smoothing states. |
| 4 | World size | 240×240 m hard-clamped at ±118 in server movement; traversal camp→town ≈ 40 s. Feels like a diorama. |
| 5 | Boundaries | Invisible clamp wall at ±118; terrain simply ends at ±120. |
| 6 | Village | Ashwick: 6 houses + tower, no interiors, no NPCs, no shops/farms; Velhaven: walls + 6 buildings, guards patrol, market stalls are decoration only. |
| 7 | Dungeons | **None.** Ruins pillars are the closest thing. No interiors, traps, locked doors or dungeon progression anywhere. |
| 8 | Exploration | 6 named locations; discovery is banner-only; no region identity beyond snow/forest tint; nodes repeat everywhere. |
| 9 | Monster behaviour | Single chase brain: acquire within aggro → chase → melee/cast. No patrol routes, memory, investigation, leash logic is a flat 55 m home radius, no pack calls, no retreat, no phases. |
| 10 | Attack variety | Thornback = contact damage; Knight = contact damage; Wraith = one bolt. No charges, slams, windups or telegraphs — damage feels like standing in a damage aura. |
| 11 | Magic progression | 4 spells (fire/heal start, frost crafted, lightning quest). No levels, no upgrades, no skill identity. |
| 12 | Health | hp + downed/revive/capture works; no damage direction, no crit warning, no statuses. |
| 13 | Hunger/thirst | Drain + eat/drink works; food values are flat; raw meat nearly useless; no cooking quality tiers; swamp water treated as clean pond water. |
| 14 | Stamina/mana | Stamina gates sprint/melee only; no exhaustion state; mana regen flat 4/s, no rest mechanics. |
| 15 | Inventory/equipment | Satchel + 6 recipes; no equipment slots, no pet storage, no level/equipment bonuses. Durability affects nothing except repair busywork. |
| 16 | Pets | **None.** No companions, commands, or shared-pet rules. |
| 17 | Multiplayer sync | Authoritative snapshots @15 Hz work; pets/dungeon state do not exist yet so nothing to sync there. 5-cap enforced server-side ✓. |
| 18 | Performance | ~340k tris scene, instancing for vegetation; houses/characters are many small meshes. Fine at current scale; a 4× world must keep scatter density budgeted, not quadrupled. |

## Prioritised implementation plan (this phase, in order)
1. **Camera rebuild** (client): analytic collision vs terrain+buildings, lock-on (**G**), shoulder-aim on RMB, trauma shake, smooth FP⇄TP transitions, sprint FOV (exists), boss dolly, sensitivity + height settings persisted.
2. **World expansion** (shared): 240 → 560 m kingdom with 10 regions (macro terrain shaping per quadrant, pads, roads, region nodes/monsters). Core coordinates untouched so existing content/tests survive.
3. **Dungeons** (server+shared+client): two enforced-collider crypt complexes (Ancient Kingdom "Bell Crypt", Blackroot "Hollow Den") with entrances, interior rooms/roofs, traps, boss-locked gate, elite variants, treasure.
4. **Pets** (server+client): tame-by-offering at region animal points, follow/stay/assist commands (**X** cycle, **Y** call), per-kind abilities, licence/level progression, downed-respawn, snapshot sync.
5. **Monster AI/combat**: perception (sight scaled by crouch, hearing from sprint/casts), memory + investigate, leash/return, pack alerting, Thornback charge + slam, Knight windup heavy + phase-2 summons, Wraith blink + retreat, root/poison statuses, telegraph rings client-side.
6. **Survival rework**: temperature by region/altitude (frostbite/hyperthermia effects), poison & bleed statuses, exhaustion, campfire rest/purify, food quality tiers, clean/contaminated water, critical-HP HUD warning, status icons, XP/levels.
7. **Magic** (6 new spells + levels): flame wave, ice spear, chain lightning, shadow bolt, healing pulse, root bind — mana/CD/level scaling, crafting to learn, hotbar + keys, FX.
8. **Missions/exploration**: notice-board contracts (kill/gather with turn-in rewards), region-discovery XP, dungeon-clear rewards.
9. **Regional atmosphere**: per-region fog/weather tinting, precipitation (snow north / rain Sunken Vale), swamp & frozen-lake water.
10. **Acceptance**: 18 showcase shots, harness (180 frames each), unit/smoke/Blood suites, docs. Screenshots still require a real browser (see visual-overhaul/04) — harness-verified staging is provided instead.

Deferred explicitly (documented, not silently dropped): full NPC dialogue/routines & livestock animation, interior-exiting portal streaming (dungeons are open-air crypt complexes by design), equipment slots beyond cloak/sword, shadow-step/storm-burst spells, weather beyond precipitation, Blood runtime integration for new systems (pure Blood mirrors + tests only, JS stays authoritative until compiled-Blood gates pass).
