# 06 · Performance & Interop Findings

*Measured 2026-12-30 in the sandbox (Node 22, interpreted Blood via `@sigmasd/blood-wasm@0.0.25`).
Compiled-Blood numbers require a dev machine with the native toolchain (doc 01) — the gates in
doc 05 forbid flipping any component on interpreted numbers alone.*

## Benchmarks (`node test/blood.mjs bench`)
| Path | Work | Time | Per-op |
|---|---|---|---|
| JS `damage()` (reference impl) | 200,000 calcs | ~6–7 ms | **~35 ns** |
| Blood REPL `evaluate("monster_damage(…)+1.5")` | 30 calls | 15,080 ms | **~503 ms/call** |
| Blood VM loop `bench_damage(10000)` in one evaluate | 10,000 calcs | 866 ms | **86,623 ns/call** (interpreted) |

## Findings
1. **The REPL bridge cannot sit on a per-hit path.** Each `evaluate` re-checks the whole session
   (~0.5 s). It is used today only for shadow verification defaults-on-empty / explicit sampling;
   production bridging must call a *compiled* module (native cdylib/staticlib in Node, or wasm32
   in browser) where a call is a plain FFI function call.
2. **Interpreted Blood is ~2,500× slower than JS here** (86.6 µs vs 35 ns) — expected for a
   tree-walking VM; it says nothing about compiled Blood. No compiled benchmark is claimed in
   this sandbox (no compiler binary, no Clang/`wasm-ld`); P2 must measure native + wasm32 builds
   against the 35 ns JS baseline before any flip.
3. **Compiler load cost**: `load()` ≈ 1.0–1.3 s (+ ~4 s module defines in the shadow bridge),
   ≈ 453 MiB RSS. Acceptable once at startup for a shadow/dev tool; never per-request.
4. **Interop semantics that cost us bugs (all now handled)**:
   - REPL `evaluate` rejects `namespace` lines → harness strips them (single shared namespace).
   - Bare `mut` dot-calls as whole REPL inputs type-error → expression-bodied calls only.
   - Enum results print empty without `Show` → assert via predicates/counts in tests.
   - JS `32` → Blood `u64`; `f64` params need `32.0` literals (bridge `toFixed(1)` for ints).
   - Match arms used as statements must be unit/assignment-valued (`type_mismatch: expected ()`)
     → Blood sim code uses assignments/`let taken = …` arms.
   - Methods must be companion fns named `Type.method` for dot-call (`dot_call: craft` rejected
     a free `craft` fn) → `Inventory.craft` pattern.
5. **Two real parity bugs were found by the differential suite and fixed in Blood**
   (crafted items must be *added* to inventory; frost = 2 crystal + 1 essence, matching JS) —
   exactly the class of drift the gates exist to catch before cutover.
6. **Current server cost profile is unchanged by default**: shadow mode off ⇒ zero Blood code
   runs; on ⇒ sampling only, JS result always authoritative, mismatches counted in `/healthz`.

## Production interop contract (when compiled builds exist)
- **Node/native**: `blood build … --emit cdylib`, call exports via the documented `(ptr,size)` /
  flat-repr(C) ABI; check `blood_last_trap_code()` per call batch; treat any trap as "fall back
  to JS for this tick + alert", never crash the room.
- **Browser/wasm32**: `--target wasm32-unknown-unknown --emit cdylib --export-memory`; JS allocates
  via `blood_alloc`, refreshes views after `memory.grow`, runs `__wasm_call_ctors()` once, and
  **discards the instance after any trap**. Budget: fill per *tick-batch*, not per hit.
- **Fuzz/property hardening before P4**: seeded property tests (damage monotonicity, inventory
  conservation, mission monotonicity, cap invariant) + `verify` model checks on the room machine.
