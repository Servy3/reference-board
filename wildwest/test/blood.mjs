// Blood tooling harness for the Wild West project.
//
// Runs the REAL Blood compiler (pinned @sigmasd/blood-wasm 0.0.25) in Node:
//   node test/blood.mjs check   — whole-program check of blood/src/*.blood
//   node test/blood.mjs test    — define session, run every Blood `test` block
//   node test/blood.mjs bench   — load/evaluate/loop timings for tick design
//
// Honest note: blood-wasm `check` is the real compiler's check; `evaluate`
// runs programs in the compiler's VM (interpreted). Compiled native/wasm32
// builds need the native `blood` binary + Clang (unavailable in this sandbox).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(root, 'blood', 'src');
const ORDER = ['core', 'world', 'player', 'npc', 'economy', 'wanted', 'main'];

function listBloodFiles(suffix) {
  const all = fs.readdirSync(SRC_DIR).filter(f => f.endsWith('.blood')).sort();
  return all.filter(f => suffix === 'tests' ? f.includes('_tests') : !f.includes('_tests'));
}
function orderedFiles() {
  const all = listBloodFiles('src');
  const out = [];
  for (const b of ORDER) { const f = b + '.blood'; if (all.includes(f)) out.push(f); }
  for (const f of all) if (!out.includes(f)) out.push(f);
  return out;
}
function readMap() {
  const files = {};
  for (const f of orderedFiles()) files[`src/${f}`] = fs.readFileSync(path.join(SRC_DIR, f), 'utf8');
  return files;
}
// The REPL session is one flat namespace; strip `namespace …` lines.
const stripNamespace = src => src.split('\n').filter(l => !l.startsWith('namespace ')).join('\n');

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
  for (const f of orderedFiles()) {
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
  const t0 = Date.now();
  const blood = await loadBlood();
  const tLoad = Date.now() - t0;
  const report = blood.check(readMap());
  process.stdout.write(report.text.endsWith('\n') ? report.text : report.text + '\n');
  console.log(`(compiler load ${tLoad}ms)`);
  console.log(report.ok ? 'BLOOD CHECK: PASS ✅' : 'BLOOD CHECK: FAIL ❌');
  process.exit(report.ok ? 0 : 1);
}

if (mode === 'test') {
  const blood = await loadBlood();
  if (!defineAll(blood)) process.exit(1);
  let pass = 0, fail = 0;
  for (const f of listBloodFiles('tests')) {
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

if (mode === 'bench') {
  const t0 = Date.now();
  const blood = await loadBlood();
  const tLoad = Date.now() - t0;
  const t1 = Date.now();
  if (!defineAll(blood)) process.exit(1);
  const tDefine = Date.now() - t1;
  // per-evaluate overhead: snapshot round-trip x5
  const times = [];
  for (let i = 0; i < 5; i++) {
    const a = Date.now();
    const r = blood.evaluate('let w = initial_world()');
    if (r.kind === 'error') { console.log('init err', r.text); process.exit(1); }
    times.push(Date.now() - a);
  }
  // in-VM loop: 600 ticks of the full world step inside ONE evaluate
  const a = Date.now();
  const r2 = blood.evaluate('let w2 = initial_world()\nfor _i in 0..600 { w2 = w2.step(0.3, 0.8, 0.7, false, 1.0 / 10.0) }\nw2.snapshot()');
  const tLoop = Date.now() - a;
  console.log(`load=${tLoad}ms define=${tDefine}ms perEvaluateInit=[${times.join(',')}]ms loop600ticks+snapshot=${tLoop}ms kind=${r2.kind}`);
  if (r2.kind === 'value' || r2.kind === 'ok' || r2.text) console.log('snapshot head:', String(r2.text).slice(0, 120).replace(/\n/g, ' | '));
  process.exit(0);
}
