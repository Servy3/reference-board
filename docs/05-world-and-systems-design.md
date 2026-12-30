# World Map, Regions & Systems Design

## Kingdom map (prototype region, 240 × 240 m handcrafted module)
| Region | Role | Threats | Resources |
|---|---|---|---|
| Emberfall Survivor Camp (S) | Safe home base: campfire (cook/repair/warmth), contract board (design), stash | — | rest, crafting |
| Mirrorwater Pond (SE) | Water, calm exploration beat | Thornback roams north of it | water, berries |
| Thornwood Forest (W) | Monster territory, tracking gameplay | Thornback, wraiths | wood, herbs, meat |
| Ashwick, abandoned village (N-centre) | Story hub: the Hollow Bell tower, lore notes | Corrupted Knight | herbs, hidden caches |
| Ruins of the Hollow Bell (NW, mountains) | Magic origin site, mission stage 2 | Wraiths, cold, snow | crystals, metal |
| Velhaven city gate & quarter (E) | Wanted gameplay: guards, market, info | Guards, bounty hunters (★≥3) | trade, metal, caches |
| Snow ridge (far N) | Temperature survival, high-value ore | Wraiths, exposure | metal, crystals |

The full kingdom (production) scales this module pattern to ~6 region modules around a capital
city, connected by roads, with instanced dungeons (Bell Vault, Frostwyrm Lair) entered by a
party of ≤5 — never more.

## Systems design summary
- **Survival**: HP/stamina/hunger/thirst/warmth/mana/durability (IDs in docs/01). Drain rates
  tuned for session pacing (a ~20-minute prototype session needs food/water stops, not constant
  micromanagement). Death: downed → revive (co-op) or camp respawn with partial resource loss.
- **Gathering/crafting**: nodes by biome; recipes — Healing Potion (herb+crystal), Mana Tonic
  (herb+berry), Cooked Meal (meat+herb), Disguise Cloak (hide+herb; −recognition), Blade
  Repair/Sharpen (metal), Frost Shard spell unlock (crystal+wraith kill… see mission).
- **Hunting**: territories + leash; footprints/clue decals & contract board = expansion polish
  (tracker compass objective exists in prototype); preparation matters (potions, disguise,
  elemental weakness), teamwork rewarded (revives, combos, splits for objectives).
- **Wanted**: suspicion meter (eye) → ★1–5. Guards patrol Velhaven; seen-while-wanted = pursuit.
  Crouch reduces detection radius; vegetation + leaving the city decays suspicion/wanted;
  capture = camp respawn −20% carried resources, wanted −1★. Stealing caches adds ★.
- **Magic**: Fireball (LMB-hold? cast key), Frost Shard, Lightning (mission), Heal. Costs,
  cooldowns, projectile speed and elemental reactions (Chilled ×1.5 damage taken, Burn DoT).
- **Missions**: stage-gated shared quest (docs/01) + designed side contracts/world events.
  Choices with consequences (e.g. spare vs. execute the Knight captain changes Ashwick's fate
  and a later unlock) — branching quest state is part of the production design, linear in prototype.

## Wildlife & ambient life (designed → prototype subset)
Birds/fireflies/butterflies, wandering deer-class wildlife (expansion), NPC routines in Velhaven
(merchants/civilians — expansion; guards implemented), day/night creatures switching territories.
