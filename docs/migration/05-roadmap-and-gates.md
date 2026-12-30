# 05 · Migration Roadmap, Equivalence Gates & Rollback

## Equivalence gates (a component flips JS→Blood only when ALL pass)
1. `node test/blood.mjs check` — Blood compiler accepts every module.
2. `node test/blood.mjs test` — Blood-side tests pass (currently 34/34).
3. `node test/blood.mjs diff` — scenario outputs **bit-identical** to JS (exact f64 equality).
4. Existing JS suites green: `npm test` (smoke: 5 join + 6th rejected `roomFull`) and
   `node test/unit.mjs` (gathering/combat/weakness/crafting/mission/wanted/revive).
5. Integration: `node test/blood-integration.mjs` — live server + Blood agree on real hits.
6. Soak proportional to risk: shadow mode under bot load (≥ 5 players × monsters, 1 h) with
   **0 mismatches, 0 bridge errors** before any flip; 24 h before the server itself flips (P4).
7. Perf gate: p95 added latency per sim step < 5 % of tick budget; memory within server budget.
8. Exploit gate: forged actions (out-of-range, cooldown spam, 6th join, invalid enum tags over
   the ABI) rejected by rule checks — in Blood exactly as in JS today.

## What ships today (this branch)
| Deliverable | Where | Status |
|---|---|---|
| Blood sim core (combat, inventory, crafting, survival, wanted, mission, room cap, world predicates, AI decisions) | `blood/src/*.blood` | ✅ check + 34 tests + differential PASS |
| JS↔Blood differential harness | `test/blood.mjs` (`diff`) | ✅ PASS (17 scenarios) |
| In-server shadow integration | `server/bloodBridge.js` + hook in `damageMonster` + `/healthz` stats | ✅ PASS (`EMBERFALL_BLOOD_SHADOW=1`) |
| Browser Blood lab (CDN compiler demo) | `public/blood-lab.html` | ✅ code complete; needs internet/CDN at runtime |
| Regression suites | `test/smoke.mjs`, `test/unit.mjs` | ✅ green pre/post migration |
| Perf comparison | doc 06 + `node test/blood.mjs bench` | ✅ interpreted numbers; compiled pending dev machine |
| Migration branch | `arena/09fece80-reference-board` keeps JS fallback | ✅ (no cutover yet — shadow only) |

## Deferred (scheduled, not dropped)
- **Compiled builds (existing prototype blocker)**: produce native + wasm32 artifacts on a dev
  machine/CI with `blood` + Clang 16+ + `wasm-ld`; then P2/P3 of doc 04. CI should pin the same
  Blood version (`0.0.25` today → evaluate `0.0.28` via `blood rewrite` preview).
- **Native Blood server (P4)** incl. `pkg/http` WS behind TLS proxy; property tests
  (`std.Tape` seeds) + `blood pkg add verify` model checking for room invariants.
- **`heightAt` port** after a bitwise-equivalence harness (JS `Math.sin` hash vs Blood `sin`).
- **Blood 0.0.25 → 0.0.28** upgrade as its own PR (pre-alpha has no compatibility promise).
- **Per-component flips** in risk order: damage (P2) → crafting/inventory → survival →
  wanted/mission → AI decisions → room rules (cap check stays server-side regardless as defence
  in depth) → world predicates.

## Rollback
Unset `EMBERFALL_BLOOD_SHADOW` (bridge never loads) or revert the branch — the JS server,
protocol and tests are untouched by any Blood call today. Because wire schema and state shapes
are unchanged, rollback is a config/code revert, never a data migration.
