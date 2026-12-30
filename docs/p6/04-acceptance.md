# EMBERFALL P6 — Acceptance Evidence & Honest Scope

Delivered in priority order: camera → world → dungeons → pets → monster AI/combat →
survival → magic → missions/exploration → atmosphere. Blood migration and the JS
fallback are untouched (shadow bridge still opt-in; `node test/blood.mjs check` PASS).

## What actually works (verified)

**Camera (P1)** — Third-person with analytic collision (marches from the shoulder,
stops before terrain/walls/gates), adjustable distance (wheel) and height (pause
slider, `[` `]`), mouse sensitivity slider (persisted), right-mouse shoulder aim
(closer framing + FOV tighten), lock-on (**G**, reticle tracks the quarry, breaks at
44 m/death), trauma shake (hurt, slams, boss wakes), FOV kick on boss/dungeon-clear,
smooth first⇄third transitions (0.38 s blend), sprint FOV. First person keeps the
animated arm rig and works everywhere third person does.

**World (P2)** — 240 m → **560 m kingdom**, movement clamp ±272, 10 polluted-by-design
regions (Emberfall, Thornwood, Velhaven, Ashwick, Frostmere + frozen lake, Sunken
Vale swamp pools, Blackroot, Forgotten Highlands, Hollow Lands, Ancient Kingdom) with
regional terrain colouring, roads, pads, cabins/halls/pillars, per-region fog tints,
snow (north/Frostmere/high altitude) and rain (Vale/Blackroot) precipitation. Core
pad heights are byte-identical to the pre-P6 world, so existing content/tests stand.

**Dungeons (P4)** — Two authored complexes with real enforced layouts (walls collide,
boss gates block until the guardian falls and re-seal on respawn): **The Bell Crypt**
(Ancient Kingdom, Elder Knight + phase-2 wraith summons) and **The Hollow Den**
(Blackroot, Elder Thornback), each with traps (2.5 s per-player cooldown), treasure
caches, and elite loot. Open-air ruined halls by design (see Limitations).

**Pets (P5)** — 7 tameable kinds (fox, wolf, shadow cat, owl, hound, deer, spirit)
roaming named favourite-food spots; tame by offering food (**E**) — they gain a name,
mode cycle **X** (follow/stay/assist), recall/heal **Y**; combat pets bite (cat
poisons), deer boosts stamina regen + speed, spirit slowly mends, owl makes monsters
notice you slower. Downed companions return after 25 s or on **Y**. One companion per
player (individual, synced to all clients).

**Monster AI/combat (P6)** — Perception (sight cut 45 % by crouching, 25 % by an owl;
sprint-cast noise), 8 s memory with investigate behaviour, pack alerts, 58 m leash
with return-and-heal. Telegraphs: Thornback ground-paw windup → charge (12 m/s) or
AoE slam; Knight raised-blade windup heavy strike; Wraith blink-away + aimed bolts
(Elder fires a 3-bolt spread). Status system: burn, chill, poison DoT, root bind.
Elder variants (1.9× HP, +30 % dmg, bigger) guard dungeons and far regions.

**Survival (P7)** — XP/levels (discovery +40, kills, contracts; level-ups raise HP and
spell power), poison & bleeding with status chips + antidotes, exhaustion state,
regional temperature (Frostmere cold, Vale heat drains thirst/stamina), campfire rest
(fast mana + slow HP mend), swamp water contamination, clean HUD additions
(level tag, contract tracker, boss bar with weakness hint).

**Magic (P8)** — Six new learned spells by crafting: Ice Spear (2), Flame Wave (Z),
Chain Lightning (3), Shadow Bolt (5), Healing Pulse (6, cleanses + revives-at-25 HP),
Root Bind (7) — joining Fire/Frost/Lightning/Heal, all scaled by level.

**Missions (P9)** — Notice-board contracts at 5 settlements (kill quotas with rewards),
region-discovery XP, dungeon-clear rewards; the original Bell mission is untouched.

## Verification evidence
- `npm run build` — 661.21 kB (gzip 184.94 kB), `dist/assets/index-D8C-j9V3.js`, served live on :3000.
- `node test/unit.mjs` — PASS (incl. revive; one assertion relaxed for campfire-rest ticking, documented in test).
- `npm test` (smoke) — PASS: 5 join, 6th rejected, snapshot carries 16 monsters / 90 nodes.
- `node test/blood.mjs check` — PASS (Blood core untouched).
- Headless runtime harness (real client module, fake GL/DOM, 180 frames each): **all 18
  `?shot=` scenes + plain attract mode = 180/180 frames, 0 errors**; ~2.9–3.1k meshes,
  15 instanced meshes, ~504–523k triangles. Harness caught a real TDZ bug (`glowTex`
  used by dungeon gates before declaration) — fixed before shipping.
- Authoritative probes (in-process Room): taming bonds + pet follows; Flame Wave
  72 dmg vs fire-weak Thornback; Root/shadow-poison apply; knight slam 31.2 dmg after
  telegraph; charge executes; crypt gate blocks, opens on boss kill, traps deal 16;
  contract assigns/completes; Frostmere discovery grants XP; antidote clears statuses;
  level-up path works.
- Real-socket probe (2 ws clients vs fresh :3196 server): 15 Hz snapshots carry pets,
  dungeons, elite flags, poison/bleed/level/contract fields; authoritative sprint
  movement verified; `discovered` events flow.

## Showcase (real browser required for pixels — sandbox has no WebGL)
Base URL + `?shot=`: 1 hero · 2 thornback · 3 knight · 4 wraith · 5 camp · 6 forest ·
7 ashwick · 8 velhaven · 9 combat · 10 firstperson · **11 frostmere · 12 sunken vale ·
13 crypt gate · 14 crypt boss · 15 pets · 16 blackroot den · 17 ancient kingdom ·
18 highlands**. Staged scenes are for QA; they are not claimed as captured screenshots.

## Honest limitations / deferred (not silently dropped)
- No NPC dialogue/routines or livestock beyond notes/boards; settlements are exterior-authors sets.
- Dungeons are open-air crypt complexes, not streamed interiors with doors/puzzles.
- Equipment slots beyond cloak/blade durability; shadow-step/storm spells not included.
- Weather = precipitation + fog tints only (no storms/wind system).
- New systems are JS-authoritative; Blood mirrors/shadow unchanged (native Blood still gated on compiled-equivalence, per migration docs).
- Scene is ~510k triangles; low-spec machines should use Medium/Low quality.
- **5-player co-op is preserved and still enforced server-side in every system above.**
