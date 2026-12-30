# 01 · Blood Installation & Environment Report

*Investigated 2026-12-30 in the EMBERFALL sandbox (Debian 12, x86-64). Conclusion up front:
the **native `blood` binary could not be installed in this sandbox** (egress restrictions, below),
but the **real Blood compiler 0.0.25 as WebAssembly works here** and is what all verification in
this migration used. On a normal dev machine the official installer works — exact steps included.*

## This environment vs Blood's requirements
| Requirement (docs) | This sandbox | Verdict |
|---|---|---|
| Linux x86-64, glibc ≥ 2.27 | glibc 2.36, Debian 12 | ✅ |
| Intel Haswell / AMD Zen or newer (x86-64-v3) | Xeon @2.6 GHz, AVX/AVX2/BMI2 present | ✅ |
| Clang 16+ (`$BLOOD_CC`) for native codegen/linking | **no clang** (gcc 12.2 only) | ❌ native builds impossible here |
| `wasm-ld` for wasm32 targets | not present | ❌ wasm-target builds impossible here |
| Network to installer/release hosts | allowlist proxy (github.com, codeload, api.github.com, npm, PyPI only) | ❌ see below |

## Installation attempts (evidence)
1. **Official installer** `curl https://blood-lang.org/install.sh` → connection reset during TLS
   (`SSL_ERROR_SYSCALL`); host not on the egress allowlist.
2. **GitHub release archive** `blood-0.0.28-linux-x86_64.tar.gz` (latest official, verified via
   `api.github.com/repos/anomalyco/blood/releases/latest` → `v0.0.28`) → github.com answers 302,
   but both redirect targets (`objects.githubusercontent.com`, `release-assets.githubusercontent.com`)
   are reset by the proxy. `gh release download` fails the same way.
3. **GitHub Actions artifacts** (`blood-stage1` zips via api.github.com) → redirect to Azure Blob
   (`productionresultssa*.blob.core.windows.net`), also blocked.
4. **Bootstrap from source** → Blood is self-hosting; building the compiler needs a *seed* binary
   (`tools/build-linux-compiler-release.sh <seed-blood-bin> …`, seed pinned in
   `.github/release/seed.json` = v0.0.28). Public git history starts at the v0.0.19 placeholder —
   there is no C/Rust seed in the public repo to bootstrap from.
5. **npm/PyPI native packages** → none exist for the compiler (`@sigmasd/blood`, `blood-bin`,
   `blood-compiler`, PyPI `blood-lang` all 404). A third-party npm transpiler exists but bundles
   no compiler and is unaudited — not used.

## What works here: the compiler as WebAssembly
`@sigmasd/blood-wasm@0.0.25` (npm, MIT, community project `sigmaSd/blood-repl`, published via
GitHub Actions; *unofficial* — treat like any third-party binary: pinned exact version in
`package.json`, integrity locked in `package-lock.json`). It is Blood **0.0.25's own compiler**
compiled to wasm32, exposing `check(files)` (the real `blood check`) and `evaluate()` (REPL/VM).
Verified in Node 22 (package asks for ≥24.11; works fine regardless):
- load ≈ 1.0–1.3 s, holds ≈ 453 MiB — plan memory accordingly; never load it per-request.
- `check` of the official `hello.blood` example: **ok**.
- `evaluate`: arithmetic, `fn`/`struct` definitions, `mut` companions, `test` blocks
  (kind `pass`/`failed`) all behave as documented.
- **Limits**: programs run *interpreted* in the compiler VM; simulated disk/clock; **no network**.
  It cannot emit native or wasm binaries (no `build` API). That's a sandbox limitation, not a
  Blood limitation — see dev-machine steps below.

Latest official Blood is **v0.0.28**; the WASM compiler available to us is **0.0.25**. Blood is
pre-alpha with *no backward compatibility before 1.0*, so we pin 0.0.25 for all tooling here and
treat the 0.0.25→0.0.28 (`blood rewrite --to 0.0.28`, preview) upgrade as an explicit step (roadmap).

## On a dev machine (the supported path — also codified in `scripts/install-blood.sh`)
```sh
# prerequisites: Clang 16+; for wasm targets also wasm-ld (llvm/lld)
curl -fsSL https://blood-lang.org/install.sh | sh     # installs to ~/.blood, verifies SHA-256
export PATH="$HOME/.blood/bin:$PATH"
blood --version                                        # expect 0.0.28 (or your pinned version)
blood new hello && cd hello && blood test && blood run # smoke test
blood build emberfall.main -o emberfall-sim            # native (from this repo's blood/)
blood build emberfall.main --target wasm32-unknown-unknown --emit cdylib -o ember-sim.wasm
```
Older CPUs: `BLOOD_CPU=generic`. Cache lives in `~/.cache/blood` (≥v0.0.23).

## Version & integrity record for this migration
| Component | Version | Source |
|---|---|---|
| Official Blood (reference) | v0.0.28 | github.com/anomalyco/blood releases (seed.json sha256 linux-x86_64 `6722f48e…`) |
| Compiler used for all checks/tests here | 0.0.25 | npm `@sigmasd/blood-wasm@0.0.25` (exact pin + lockfile integrity) |
| Node (host) | 22.22.3 | sandbox |
| Blood code in this repo | `blood/src/*.blood` | checks pass on 0.0.25; re-check on upgrade |
