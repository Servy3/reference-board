# EMBERFALL — Game Design Document (v0.1 Prototype)
*A cinematic magical survival game. Original IP — no third-party assets, characters or designs are copied.*

## Pitch
The kingdom of Velhaven was blessed by the Hollow Bell: a great magical artifact whose toll kept
the land warm, warded and whole. On the night it cracked, the Bell's curse — the **Hollowing** —
spread through bloodlines of power. Kings, knights and whole villages twisted into monsters.
Survivors who can wield the Bell's scattered magic are branded **Hollowtouched fugitives** by the
Crown. You are one of them. Explore a beautiful, dangerous kingdom, hunt the monsters the curse
made, survive hunger, cold and pursuit — alone or with up to four companions — and learn the truth
of the Bell.

## Pillars (never sacrificed)
1. Beautiful animated-fantasy world (stylised 3D, *Spellbound*-inspired broad direction: expressive
   stylised characters, rich colour, painterly environments — original designs only).
2. Survival & monster hunting.
3. Dangerous cities & the wanted system.
4. Cooperative adventure for **1–5 players per map instance (hard cap: 5)**.

## Core loop
Explore → gather → craft → track & hunt monsters → complete contracts/missions → brave the city
for trade, information and secrets → grow your magic → uncover the Hollowing's truth.

## Survival systems (prototype-implemented)
Health, stamina (sprint/dodge), hunger, thirst, magical energy (mana), temperature (snow drains
warmth; campfires restore), equipment durability (blade wears, repair with metal at a campfire).
Resources: wood, berries/food, herbs, aether crystals, metal ore, water, monster meat & hide.

## Magic disciplines (roadmap → prototype subset)
Fire (start), Healing (start), Frost (drops from Ruins wraiths), Lightning (mission reward),
Nature / Shadow / Ancient Forbidden (expansion — see §11 roadmap; not silently dropped).
Each spell: VFX, projectile/light effects, synth audio, cooldown, mana cost; combos (e.g. Frost
slows → Fire shatters) are designed, partially implemented via elemental status reactions.

## Monsters (prototype: 3 types, full design: 8+ families)
- **Thornback** — giant forest beast. Charge, ground slam (AoE telegraph), thorn volley. Weak: fire.
- **Corrupted Knight** — fallen royal guard. Sword combos, shield block, rally shout summons guards.
  Weak: lightning breaks its guard.
- **Hollow Wraith** — flying shadow creature. Shadow bolts, teleport blink, fears light/healing aura.
- Designed, not yet built: Miremaw (swamp ambusher), Frostwyrm (mountain boss), Bellbound King
  (legendary final boss), Hollow Hounds (pack hunters), Cursed Villagers (stealth-horror encounters).
Tracking: footprints, territory behaviour, environmental clues and hunting contracts (roadmap §7
of the prototype issue: tracker UI + contract board at camp).

## Wanted system & cities
Suspicion builds when guards spot a fugitive in Velhaven. Levels 0–5 ★: patrols → pursuit →
bounty hunters → city lockdown (gates close, patrols double). Mitigations: crouch/stealth, hide in
vegetation & breaking line-of-sight, disguise cloak (craftable, lowers recognition), secret
entrance (sewer grate behind the market — expansion), fleeing the city decays wanted over time.
Capture (downed by guards): taken to the camp, lose carried resources, wanted drops one level —
never a hard fail-state. Cities offer merchants (monster materials sell well), contracts,
information brokers and stealable supply caches (stealing raises suspicion).

## Story & missions
Main arc: The Hollow Bell (5 chapters planned). Prototype mission **"What the Bell Broke"**:
investigate Ashwick → recover 3 Bell-crystals in the Ruins → slay the Thornback corrupting
Thornwood → defeat the Corrupted Knight captain → ring a shard of the Bell and earn Lightning.
Side systems designed: hunting contracts, rescue, recovery, infiltration, investigations,
world events (storms, monster migrations, hunter ambushes), legendary boss missions.

## Cameras
Both fully functional, switchable mid-game with `V`:
- **Third-person**: cinematic follow camera, orbit + zoom, character visible, melee/exploration.
- **First-person**: immersive camera, visible arm/weapon, cast aiming, weapon bob/swing.
Neither is decorative: input, collision and multiplayer sync identical in both.

## World structure (hybrid)
One connected explorable kingdom (prototype: one 240×240 m handcrafted region) + instanced
dungeons/boss arenas in the full design (server creates a sub-instance for a party of ≤5).
Regions: meadow & survivor camp, Thornwood, abandoned Ashwick, walled Velhaven, Mirrorwater
Pond, Ruins & snow ridge, caves (expansion).

## Honest scope note
This repository delivers the **first playable prototype** (see docs/06). It is a browser/Three.js
build, not a shipped UE5 title. Every requested feature appears either implemented in the
prototype or explicitly scheduled in the roadmap (docs/02) — none is silently removed.
