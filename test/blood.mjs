// Blood tooling harness for EMBERFALL.
//
// Runs the REAL Blood compiler (pinned @sigmasd/blood-wasm 0.0.25, the same
// compiler build used by the Blood playground — see docs/migration/01) in Node:
//   node test/blood.mjs check   — whole-program check of blood/package.blood + blood/src/*.blood
//   node test/blood.mjs test    — evaluate definitions, then run every Blood `test` block
//   node test/blood.mjs diff    — differential test: Blood results vs the JS server formulas
//   node test/blood.mjs bench   — Blood (interpreted WASM compiler VM) vs JS function timings
//
// Honest note: blood-wasm `check` is the real compiler's check; `evaluate` runs
// programs in the compiler's VM (interpreted). Native/wasm-target compilation
// needs the native `blood` binary + Clang, unavailable in this sandbox —
// see docs/migration/01-environment-and-installation.md.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BLOOD_DIR = path.join(root, 'blood');
const SRC_DIR = path.join(BLOOD_DIR, 'src');
const ORDER = ['core', 'combat', 'inventory', 'crafting', 'survival', 'wanted', 'mission', 'room', 'world', 'ai', 'main'];

function listBloodFiles() {
  const all = fs.readdirSync(SRC_DIR).filter(f => f.endsWith('.blood')).sort();
  const ordered = [];
  for (const base of ORDER) { const f = base + '.blood'; if (all.includes(f)) ordered.push(f); }
  for (const f of all) if (!ordered.includes(f)) ordered.push(f);
  return ordered;
}
function readMap() {
  // NOTE: blood/package.blood is a manifest for the native toolchain; the
  // WASM compiler's check() takes source files only, so it is excluded here.
  const files = {};
  for (const f of listBloodFiles()) files[`src/${f}`] = fs.readFileSync(path.join(SRC_DIR, f), 'utf8');
  return files;
}
// The REPL session is one flat namespace; strip `namespace …` lines so all
// emberfall.* definitions land at the session root with their bare names.
const stripNamespace = src => src.split('\n').filter(l => !l.startsWith('namespace ')).join('\n');

// Extract top-level `test "…"` blocks (brace counting; our test strings contain no braces).
function extractTests(src) {
  const tests = [];
  let i = 0;
  while (i < src.length) {
    const m = /\ntest\s+"/.exec(src.slice(i));
    if (!m) break;
    const start = i + m.index + 1;
    let j = src.indexOf('{', start);
    if (j < 0) break;
    let depth = 0, k = j, inStr = false, esc = false;
    for (; k < src.length; k++) {
      const c = src[k];
      if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) { k++; break; }
    }
    tests.push(src.slice(start, k));
    i = k;
  }
  return tests;
}

async function loadBlood() {
  const { load } = await import('@sigmasd/blood-wasm/direct');
  return load();
}
function defineAll(blood) {
  const files = listBloodFiles().filter(f => !f.includes('_tests'));
  for (const f of files) {
    const src = stripNamespace(fs.readFileSync(path.join(SRC_DIR, f), 'utf8'));
    const r = blood.evaluate(src);
    if (r.kind === 'error' || r.kind === 'failed') {
      console.error(`✗ defining ${f}: ${r.text}`);
      return false;
    }
  }
  return true;
}

const mode = process.argv[2] || 'check';

if (mode === 'check') {
  const blood = await loadBlood();
  const report = blood.check(readMap());
  process.stdout.write(report.text.endsWith('\n') ? report.text : report.text + '\n');
  console.log(report.ok ? 'BLOOD CHECK: PASS ✅' : 'BLOOD CHECK: FAIL ❌');
  process.exit(report.ok ? 0 : 1);
}

if (mode === 'test') {
  const blood = await loadBlood();
  if (!defineAll(blood)) process.exit(1);
  let pass = 0, fail = 0;
  for (const f of listBloodFiles().filter(f => f.includes('_tests'))) {
    for (const t of extractTests(fs.readFileSync(path.join(SRC_DIR, f), 'utf8'))) {
      const title = (t.match(/test\s+"([^"]*)"/) || [])[1] || f;
      const r = blood.evaluate(t);
      if (r.kind === 'pass') { pass++; console.log(`  ✓ ${f} :: ${title}`); }
      else { fail++; console.log(`  ✗ ${f} :: ${title} -> ${r.kind}: ${r.text.slice(0, 300)}`); }
    }
  }
  console.log(`BLOOD TESTS: ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 && pass > 0 ? 0 : 1);
}

if (mode === 'diff') {
  // Independent JS mirrors of the server formulas (server/index.js). The Blood
  // implementations must agree with these on every scenario.
  const jsMonsterDamage = (base, kind, element, weak, resist, slowed, rooted, blocked) => {
    let d = base;
    if (element === weak) d *= 1.5;
    if (element === resist) d *= 0.6;
    if (slowed) d *= 1.25;
    if (rooted) d *= 1.15;
    if (kind === 'knight' && element !== 'lightning' && blocked) d *= 0.35;
    return d;
  };
  const clamp01 = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const jsNextSuspicion = (cur, inTown, nd, crouch, disguise, dt) => {
    if (inTown) {
      const eyesight = crouch ? 12 : 24;
      if (nd < eyesight) {
        let rate = nd < 9 ? 60 : 26;
        if (crouch) rate *= 0.4;
        if (disguise) rate *= 0.35;
        return clamp01(cur + rate * dt, 0, 100);
      }
      return clamp01(cur - 10 * dt, 0, 100);
    }
    return clamp01(cur - 14 * dt, 0, 100);
  };
  const blood = await loadBlood();
  if (!defineAll(blood)) process.exit(1);
  const scenarios = [
    // [label, Blood expr, JS expected, tolerance]
    ['fire vs thornback weakness', 'monster_damage(32.0, .Thornback, .Fire, false, false, false)', jsMonsterDamage(32, 'thornback', 'fire', 'fire', 'frost', false, false, false), 1e-9],
    ['knight frontal block (resist + shield)', 'monster_damage(24.0, .Knight, .Physical, false, false, true)', jsMonsterDamage(24, 'knight', 'physical', 'lightning', 'physical', false, false, true), 1e-9],
    ['lightning ignores block, slowed bonus', 'monster_damage(75.0, .Knight, .Lightning, true, false, true)', jsMonsterDamage(75, 'knight', 'lightning', 'lightning', 'physical', true, false, true), 1e-9],
    ['wraith frost no bonus', 'monster_damage(20.0, .Wraith, .Frost, false, false, false)', jsMonsterDamage(20, 'wraith', 'frost', 'lightning', 'fire', false, false, false), 1e-9],
    ['wraith fire resistance', 'monster_damage(32.0, .Wraith, .Fire, false, false, false)', jsMonsterDamage(32, 'wraith', 'fire', 'lightning', 'fire', false, false, false), 1e-9],
    ['thornback frost resist + rooted', 'monster_damage(20.0, .Thornback, .Frost, false, true, false)', jsMonsterDamage(20, 'thornback', 'frost', 'fire', 'frost', false, true, false), 1e-9],
    ['suspicion close guard', 'next_suspicion(0.0, true, 5.0, false, false, 1.0)', jsNextSuspicion(0, true, 5, false, false, 1), 1e-9],
    ['suspicion far + disguise decay', 'next_suspicion(50.0, true, 30.0, false, true, 1.0)', jsNextSuspicion(50, true, 30, false, true, 1), 1e-9],
    ['suspicion crouch in town', 'next_suspicion(10.0, true, 8.0, true, false, 2.0)', jsNextSuspicion(10, true, 8, true, false, 2), 1e-9],
    ['suspicion outside town decay', 'next_suspicion(80.0, false, 40.0, false, false, 2.0)', jsNextSuspicion(80, false, 40, false, false, 2), 1e-9],
    ['dist2d 3-4-5', 'dist2d(0.0, 0.0, 3.0, 4.0)', 5, 1e-9],
    ['spell lightning dmg', 'spell_dmg(.Lightning)', 75, 1e-9],
    ['spell fire cost', 'spell_cost(.Fire)', 15, 1e-9],
    ['mission crystal stage', 'stage_after_crystal(1, 3)', 2, 0],
    ['mission crystals count', 'crystals_after(1, 2)', 3, 0],
    ['mission boss advances', 'stage_after_boss(2, .BossBeast)', 3, 0],
    ['mission captain advances', 'stage_after_boss(3, .Captain)', 4, 0],
    ['room capacity at 5', 'can_join(5)', 0, 0], // bool compared separately below via text
    ['room capacity at 4', 'can_join(4)', 1, 0],
  ];
  let fail = 0;
  for (const [label, expr, expected, tol] of scenarios) {
    const r = blood.evaluate(expr);
    if (r.kind === 'error' || r.kind === 'failed') { console.log(`  ✗ ${label}: ${r.text.slice(0, 200)}`); fail++; continue; }
    let got;
    if (r.text === 'true') got = 1; else if (r.text === 'false') got = 0; else got = parseFloat(r.text);
    const ok = Math.abs(got - expected) <= tol;
    console.log(`  ${ok ? '✓' : '✗'} ${label}: blood=${r.text} js=${expected}`);
    if (!ok) fail++;
  }
  console.log(fail === 0 ? 'DIFFERENTIAL: PASS ✅' : `DIFFERENTIAL: ${fail} FAILURES ❌`);
  process.exit(fail === 0 ? 0 : 1);
}

if (mode === 'bench') {
  const t0 = Date.now();
  const blood = await loadBlood();
  const loadMs = Date.now() - t0;
  if (!defineAll(blood)) process.exit(1);
  const N_BLOOD = 30, N_JS = 200000, N_LOOP = 10000;
  const jsDamage = (base, slowed, blocked) => { let d = base * 1.5; if (slowed) d *= 1.25; if (blocked) d *= 0.35; return d; };
  let acc = 0;
  let t = performance.now();
  for (let i = 0; i < N_JS; i++) acc += jsDamage(32, i % 3 === 0, i % 5 === 0);
  const jsMs = performance.now() - t;
  // (a) REPL evaluate per call: re-checks the whole session every time (~0.5 s/call measured).
  t = performance.now();
  let last = '';
  for (let i = 0; i < N_BLOOD; i++) {
    const r = blood.evaluate('monster_damage(32.0, .Thornback, .Fire, true, false, false)');
    last = r.text;
  }
  const bloodMs = performance.now() - t;
  // (b) one evaluate that loops INSIDE Blood: isolates VM execution from REPL overhead.
  blood.evaluate(`pub fn bench_damage(n: u64) -> f64 {
    loop (i: u64 = 0, acc: f64 = 0.0) {
        if i >= n { break acc }
        continue(i + 1, acc + monster_damage(32.0, .Thornback, .Fire, true, false, false))
    }
}`);
  t = performance.now();
  const loopResult = blood.evaluate(`bench_damage(${N_LOOP})`);
  const loopMs = performance.now() - t;
  console.log(`compiler wasm load: ${loadMs} ms, memory held: ${(blood.memory / 1048576).toFixed(0)} MiB`);
  console.log(`JS    : ${N_JS} damage calcs in ${jsMs.toFixed(1)} ms (${(jsMs * 1e6 / N_JS).toFixed(0)} ns/call, checksum ${acc.toFixed(1)})`);
  console.log(`Blood REPL: ${N_BLOOD} evaluate calcs in ${bloodMs.toFixed(1)} ms (${(bloodMs * 1e3 / N_BLOOD).toFixed(0)} ms/call — session re-check per call; last=${last})`);
  console.log(`Blood VM loop: ${N_LOOP} damage calcs inside one evaluate in ${loopMs.toFixed(1)} ms (${(loopMs * 1e6 / N_LOOP).toFixed(0)} ns/call interpreted, result=${loopResult.text})`);
  console.log('NOTE: both Blood numbers are the *interpreted playground VM* path, not compiled code.');
  console.log('Compiled native/wasm builds (dev machine with blood + Clang) are the production path — see docs/migration/04.');
  process.exit(0);
}

console.error(`unknown mode ${mode} (check|test|diff|bench)`);
process.exit(2);
