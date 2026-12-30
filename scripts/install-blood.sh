#!/usr/bin/env sh
# Install the native Blood toolchain (for compiled builds) — run on a dev machine / CI,
# NOT in the restricted sandbox (egress to blood-lang.org / GitHub release assets is blocked
# there; see docs/migration/01-environment-and-installation.md).
# Prerequisites: Clang 16+ (native builds), wasm-ld from LLVM (wasm32 builds).
set -eu

command -v clang >/dev/null 2>&1 || { echo "error: clang not found — install Clang 16+ (needed to link Blood programs)"; exit 1; }
command -v wasm-ld >/dev/null 2>&1 || echo "warning: wasm-ld not found — wasm32 target builds will be unavailable"

curl -fsSL https://blood-lang.org/install.sh | sh
export PATH="$HOME/.blood/bin:$PATH"
blood --version

echo "ok: native Blood toolchain installed (~/.blood). Next: blood check / blood test in blood/."
