# 02 · Blood Language Compatibility Report

*Written from the official repo itself (cloned and read: `skills/blood/SKILL.md`,
`skills/blood/references/language.md`, `docs/guide/{ffi,packages}.md`, `docs/targets.md`,
`pkg/http/README.md`) — GitHub `anomalyco/blood`, dev branch at v0.0.28. Nothing below is assumed.*

## The language in one paragraph
Blood is a memory-safe, GC-free language with compile-time ownership checking (no lifetimes),
typed effects (`needs { … }` services, supplied by `provide { … }`), structured concurrency,
compile-time code generation (`@derive`), incremental checking, and first-class testing
(unit + property-based + model checking). It compiles to native code and WebAssembly.
**It is early pre-alpha: no backward compatibility before 1.0, the ownership checker has known
gaps, and its cryptography/TLS are explicitly unaudited — "do not use them in production."**

## Subsystem-by-subsystem compatibility (A–J from the migration brief)
| # | Subsystem | Status | Evidence / notes |
|---|---|---|---|
| A | Game simulation core | ✅ **Migrated & verified** | `blood/src/{core,combat}.blood` pass real `blood check` + 34 tests + differential vs JS |
| B | Monster AI behaviour | ✅ Migrated (decisions) | `ai.blood` pure decision fns; host (JS/native server) still applies movement |
| C | Combat & damage | ✅ Migrated & verified | `monster_damage` identical outputs to JS (diff suite, exact f64 equality on scenarios) |
| D | Inventory & crafting | ✅ Migrated & verified | `inventory.blood`, `crafting.blood` incl. outcome enum; caught 2 real parity bugs (see 06) |
| E | Resource management | ✅ Migrated (counts/gather rewards are host-applied) | node depletion/respawn stays host-side (timers/IO) |
| F | Mission/quest | ✅ Migrated & verified | `mission.blood` stage machine mirrors JS exactly |
| G | Multiplayer server | ◐ **Shadow-mode integrated** | `server/bloodBridge.js` runs Blood damage in the real server; native Blood server blocked here (no binary) + `pkg/http` WS uses unaudited `std.crypto` even for handshakes → TLS must terminate at a proxy (see 04) |
| H | Networking/sync | ◐ Protocol unchanged | Snapshot JSON schema intentionally identical so JS↔Blood migration is incremental; Blood `http` pkg exists but crypto caveat applies |
| I | World/procedural gen | ◐ Predicates/con constants migrated | `world.blood` (in_town/in_snow/near_campfire/clamp). `heightAt` float-noise port deferred: must be bit-verified against JS `Math.sin` hash before cutover |
| J | Performance-critical | ◐ Benchmarked honestly | Interpreted here (see 06). Compiled paths (`blood build` native / wasm32 cdylib) are the production route; gates in roadmap |

## API/design constraints learned from the official docs (and applied)
- **Ownership, zero-RC, no GC**: `let` is mutable-by-default; `mut`/`move` are call-site modes;
  `Vec`/`str` are owned buffers; types are `Copy` (via `@derive(Copy)`), affine, or `linear`.
  Our sim structs derive `Copy`/`Eq` — flat data, no heap, ideal for the future C ABI.
- **Effects**: pure sim modules declare *no* `needs` (package `caps: []`) — the same source runs
  in the REPL VM, a native server, and (target) a browser wasm module unchanged.
- **No mutable globals** for exports: state travels in caller-owned buffers/`mut` structs or
  `std.hot` boxes (FFI guide) — our ABI sketch in doc 04 follows this.
- **WASM target**: `blood build --target wasm32-unknown-unknown --emit cdylib` (adds
  `--export-memory`; 1 thread; SIMD128 on unless `BLOOD_CPU=-mno-simd128`); needs `wasm-ld`.
  Buffers cross as `(ptr, size)`; JS side: `u32 >>> 0`, `u64` as BigInt, refresh views after
  `memory.grow`, run `__wasm_call_ctors()` once, **discard the instance after any trap**.
- **Tests**: `test "…"` blocks, property tests (`(seed: u64, mut random: std.Tape)`), and
  `verify` model checking exist upstream; our suites use plain tests today, property tests are a
  roadmap item for damage/mission invariants (e.g. "stage never goes backwards", "hp never < 0").
- **Packages**: `blood pkg add http|verify|…` is offline-catalogued; `caps`/`grants` bound host
  access. For the future native server we would add `http` (+ `verify` in tests) with
  `caps: [.Net, .Fs, .Clock, .Random, .Scheduler]` narrowed to need.

## REPL/WASM-compiler quirks found while migrating (workarounds in code)
1. `evaluate()` rejects `namespace …` lines → harness strips them (session is one flat namespace;
   all our modules share `namespace emberfall`, so bare names still resolve).
2. A bare `mut`-receiver dot-call as a whole REPL input is parsed as a *statement* and type-errors
   (`expected (), found …`) → call via `let r = inv.craft(…)` or qualified `Inventory.craft(mut inv, …)`.
   Inside `assert` expressions and real programs it works normally.
3. Enum values print as empty text in the REPL unless `Show` is derived → tests assert with `is`/count
   getters instead of parsing enum text.
4. Integer literals default to `u64` → `f64` parameters need `32.0` (bridge formats accordingly).
5. `evaluate` re-checks the whole session per call (~0.5 s) → never call per-hit (see 06);
   compiled modules don't have this cost.

## Security posture (per brief + upstream warnings)
- **No Blood crypto/TLS in production.** `pkg/http` handshakes use `std.crypto` even without TLS;
  upstream says unaudited. Terminate TLS with established infrastructure (reverse proxy / platform
  TLS) in front of any Blood server; keep tokens/passwords out of Blood entirely.
- Memory safety is compile-time ownership — but upstream lists known checker gaps and forbids
  overselling boundaries. We therefore keep the server's *semantic* validation (range/cooldown/
  inventory/capacity checks) regardless of language: memory safety ≠ gameplay-rule enforcement.
- `Map`/`Set` are unseeded (not HashDoS-safe) per the skill pitfalls → use `std.SecureMap` for
  untrusted client-supplied keys in any future Blood server.
- Supply chain: pin `@sigmasd/blood-wasm@0.0.25` exactly (lockfile integrity), pin native Blood
  via toolchain version on dev machines, and re-run the full differential suite on every bump.
