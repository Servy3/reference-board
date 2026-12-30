# Multiplayer Architecture — Strict Maximum of 5 Players per Map Instance

## Hard rule
**No map instance ever contains more than five players.** This is enforced in server code
(`MAX_PLAYERS = 5` in `shared/world.js`, checked on every join) and covered by an automated
test that attempts a 6th join and expects rejection. Solo play is a 1-player instance of the
same system — there is no separate single-player code path to drift.

## Topology
Authoritative dedicated-server model (client-server, never peer-hosted):
- Clients send **intent only**: `{move, lookYaw, lookPitch, actions...}` at 20 Hz.
- Server simulates: movement + building collision, stamina/survival drain, monster & guard AI,
  projectiles, melee arcs, gathering, crafting, loot, mission stages, wanted/suspicion,
  downed/revive, capture/respawn.
- Server broadcasts **snapshots at 15 Hz** (all entities in the room — prototype world is small;
  production uses interest management per region/dungeon instance).
- Clients interpolate remote players/monsters (~100 ms buffer) for smoothness; local player is
  predicted only by direct input application with server reconciliation each snapshot.

## Session flow
1. Title screen → enter name → **Solo** (creates room of 1) or **Create/Join co-op** with code.
2. Server assigns a spawn slot around Emberfall Camp and a player colour (cloak identity).
3. Room code is shareable; the 6th joiner receives `roomFull` and stays on the title screen.
4. Disconnects free the slot; the instance persists for remaining players (prototype: room is
   discarded when empty).

## Synchronised systems
Player transforms & animations states · monster positions/HP/attack states · guard patrols &
pursuit · projectiles · resource-node depletion/respawn · shared mission stage · per-player
wanted/suspicion (private to each player, but guards/monsters are world-shared) · loot drops
(meat/hide) with per-player pickup fairness (first touch, server-resolved).

## Co-op verbs (implemented / designed)
Explore & split up freely (no tether) — recommended by design (camp rally point, minimap pings) ·
shared mission progress · resource nodes deplete for everyone but respawn · **revive**: a downed
player (monster/guard damage) can be revived by holding `E` nearby (cancelled by moving/taking
damage) · revive window 45 s, then respawn at camp · friendly fire **off** in prototype ·
team combos: Frost slows a monster for everyone's bonus damage; Healing aura sustains the party.

## Production scaling
One process → many rooms/instances; stateless lobby service + game servers (docs/02).
Matchmaking beyond room codes (quick-play parties of ≤5), reconnect tokens, tick-rate 30 Hz,
delta-compressed snapshots and regional interest management are scheduled, not faked.

## Failure & abuse handling
Server validates every action (range, cooldown, inventory, line-of-sight-ish checks).
Invalid actions are ignored, never trusted. Malformed messages cannot crash the loop
(per-message try/catch). No client ever names another client's authoritative state.
