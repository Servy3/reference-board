# 04 · Blood Migration Architecture

*End-state design (implemented incrementally; phases marked with current status). The renderer
stays Three.js; Blood owns game logic wherever it proves out.*

## Layer diagram
```
            ┌─────────────────────────────── browser ───────────────────────────────┐
            │  Three.js client (renderer, input, cameras, HUD)      [stays JS]     │
            │     └─ optional: prediction helper ← Blood→wasm32 (sim core) [P3]     │
            └───────────────▲──────────────────────────────────────────▲────────────┘
                 WS (snapshot JSON, unchanged schema)        HTTPS static (existing)
            ┌───────────────┴──────────────────────────────────────────┐
            │  Authoritative server                                     │
            │  TODAY:  Node + ws, JS sim, Blood shadow (opt-in)  [P1 ✔] │
            │  TARGET: Blood native server (pkg/http)            [P4]  │
            │          TLS terminated by reverse proxy (never Blood)   │
            └──────────┬───────────────────────────────────────────────┘
                       │ pure functions, flat data (Copy structs)
            ┌──────────▼───────────────────────────────────────────────┐
            │  blood/src/*.blood — emberfall sim core (caps: [])       │
            │  core · combat · inventory · crafting · survival ·     │
            │  wanted · mission · room · world · ai                   │
            └──────────────────────────────────────────────────────────┘
```

## Design rules
1. **One pure sim core, three hosts.** The same `blood/src/*.blood` runs in (a) the in-repo
   differential harness now, (b) a compiled native server later, (c) a wasm32 cdylib for browser
   prediction later. Hosts own IO, clocks, sockets, rendering; Blood owns decisions.
2. **JS is authoritative until a component passes its gate**, then ownership flips *per component*
   (flag in `server/index.js`), never wholesale. Any gate failure → back to JS, no data migration
   needed (identical structs/JSON).
3. **Flat ABI only at boundaries** (FFI guide): `@export` functions take scalars/`[T]` buffers
   (`ptr,size`) and plain `@repr(C)` structs; enums as `u8` tags (`Element`, `MonsterKind`
   already `= u8` in Blood); no mutable globals — state lives JS-side (today) or in caller-owned
   buffers (future). Host reads results and applies them (damage numbers, outcomes as values).
4. **Deterministic floats**: all sim math is f64 on both sides; ports must reproduce operation
   order (e.g. damage: base → weakness ×1.5 → slow ×1.25 → block ×0.35). The differential suite
   asserts exact equality, not tolerance.
5. **Security split**: no secrets, tokens, or TLS in Blood. Client input is *data*, validated by
   the sim's rule functions (range/cooldown/capacity) exactly as today. `std.SecureMap` for any
   future Blood-side untrusted-key map. TLS at the platform/proxy; Blood server speaks plain
   HTTP behind it (and `pkg/http`'s own TLS stays unused for production).
6. **Failure containment**: a Blood trap/error must never crash the room — shadow bridge already
   enforces this (log + counter, JS proceeds). Compiled targets: check `blood_last_trap_code()`
   after exports on native; **discard wasm instances after any trap**; keep `@export` fns
   non-failing and needs restricted to non-`@indirect` extern services.

## Phase plan (detail + gates in 05)
- **P0 Toolchain & harness** ✔ — WASM compiler pinned; `check/test/diff/bench` always green.
- **P1 Shadow integration** ✔ — Blood recomputes live damage in the real server, JS authoritative.
- **P2 Compiled core in server** — on a dev machine: `blood build … --emit cdylib` (or staticlib)
  and call `emberfall_monster_damage` from Node via the documented buffer ABI; gate = differential
  suite + soak (24 h shadow at 9/5th-scale load, 0 mismatches) then flip damage to Blood.
- **P3 Browser wasm** — `wasm32-unknown-unknown --emit cdylib` (+`--export-memory`, `wasm-ld`):
  load in client for (a) local AI-free prediction/validation hints, (b) the `public/blood-lab.html`
  demo. Gate = frame budget <1 ms/call bucket filled per tick, not per hit-batch blocking.
- **P4 Native Blood server** — Room state moves into Blood structs; `pkg/http` serves WS behind a
  TLS proxy; JS server kept as fallback until parity soak. Gate = full smoke+unit+differential
  against the Blood server, 5-cap exploit tests (join storm, forged inputs), latency/RSS compare.
- **P5 (`heightAt` + worldgen)** — bitwise harness first; only then port. Procedural generation
  stays data-driven (`shared/world.js` layout constants → Blood tables).

## C ABI sketch (P2/P3, from `docs/guide/ffi.md` patterns)
```blood
@repr(C) @derive(Copy) pub struct MonsterHit { base: f64, kind: u8, element: u8, slowed: bool, blocked: bool }
@export("emberfall_monster_damage") pub fn monster_damage_export(h: MonsterHit) -> f64 { monster_damage(h.base, kind_of(h.kind), element_of(h.element), h.slowed, h.blocked) }
```
Notes: `bool` host-side is 0/1; enums travel as tags and are validated on entry (exports already
trap on invalid tags); returns by value for flat repr(C) structs is supported; long-lived state
via caller buffers or `try_box_new` handles (never globals).
