# 03 · Existing EMBERFALL Architecture Audit (pre-migration)

*Baseline: commit `f2508cc` (working JS prototype with tests). The migration changes nothing in
this architecture until a Blood component passes its equivalence gate (doc 05).*

## Component inventory
| Piece | File(s) | Role | Migration character |
|---|---|---|---|
| Authoritative server | `server/index.js` (~640 lines) | Room simulation: movement+collision, monster/guard AI, projectiles, gathering, crafting, survival drains, wanted/suspicion, mission, revive/capture, snapshots @15 Hz, WS rooms (max 5) | **Mostly pure state transitions** inside one `Room` class — ideal Blood candidates; IO only at edges (WS send, static files) |
| Shadow bridge (new) | `server/bloodBridge.js` | Opt-in (`EMBERFALL_BLOOD_SHADOW=1`) Blood recomputation of monster damage | Migration phase-1 integration, zero default effect |
| Shared world | `shared/world.js` | Deterministic heightfield, layout, colliders, node spawns — imported by *both* sides | Single source of truth already; predicates ported, `heightAt` port deferred (bit-exactness) |
| Client | `src/main.js` (~1600 lines), `src/audio.js`, `src/style.css`, `index.html` | Three.js rendering, input, cameras (1st/3rd), HUD/inventory/minimap, synth audio | Renders + input only; simulation decisions are server-owned → client migration = optional wasm sim helper, renderer stays |
| Tests | `test/smoke.mjs`, `test/unit.mjs` | Socket smoke (5 join / 6th rejected, movement), Room logic unit tests | Regression baseline — must stay green throughout migration |

## Coupling findings that shape the migration
1. **`Room` is a god-object**: damage formulas, AI state machines, inventory, crafting recipes,
   wanted math and mission transitions are methods on one class. That's exactly why phase 1
   extracts them as pure functions in Blood (`blood/src/*.blood`) mirroring method-for-method,
   so each can be cut over independently behind the differential suite.
2. **DTO-shaped state everywhere**: players/monsters/inventory are plain data + functions —
   maps cleanly onto Blood `Copy` structs and a flat C ABI (no classes/closures crossing).
3. **The wire protocol is already language-neutral JSON** (snapshot schema in `snapshotFor`).
   Keeping it byte-compatible during migration lets old/new servers and clients interop and makes
   rollback trivial.
4. **Determinism surface**: the only float-order-sensitive shared math is `heightAt`
   (`Math.sin` hash noise) and damage/AI floats. Damage/AI verified bit-identical on scenarios
   (IEEE-754 f64 both sides); `heightAt` needs a dedicated bitwise harness before porting.
5. **Hot paths measured** (doc 06): JS damage ≈35 ns; snapshot serialisation dominates server CPU;
   the interpreted REPL bridge (~0.5 s/call) is only viable for shadow sampling, never per-hit.

## What must NOT change during migration
- 5-player hard cap and its server-side enforcement (plus the 6th-join smoke test).
- Authoritative validation of every client action (range/cooldowns/inventory/capacity).
- Snapshot schema, room-code flow, revive/capture semantics, mission order.
- The JS fallback: with `EMBERFALL_BLOOD_SHADOW` unset/failed, the game behaves exactly as before.
