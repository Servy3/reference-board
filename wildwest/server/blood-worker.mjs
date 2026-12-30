// Blood simulation worker (Node worker_thread).
//
// The ENTIRE game simulation lives in blood/src/*.blood. This worker loads the
// real Blood compiler (pinned @sigmasd/blood-wasm 0.0.25) and owns one
// persistent REPL session holding the world in a session variable `gw`.
//
// Interop facts (measured, see docs): one `evaluate` call costs ~600ms of
// session re-check, and only SINGLE-expression evaluates return their value
// (multi-statement ones return `quiet`). So each network batch is exactly ONE
// evaluate: `gw.advance(ix, iz, cam, sprint, dt)` — Blood's `mut` receiver
// mutates `gw` in place and returns the snapshot string as the result text.
// Batch = 1.0s of sim time (~850ms compute), keeping pace in real time.
import fs from 'node:fs';
import path from 'node:path';
import { parentPort } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(root, 'blood', 'src');
const ORDER = ['core', 'world', 'player', 'npc', 'economy', 'wanted', 'main'];
const stripNamespace = src => src.split('\n').filter(l => !l.startsWith('namespace ')).join('\n');
const f64 = x => {
  const v = Number(x);
  return (Number.isFinite(v) ? v : 0).toFixed(6);
};
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

const { load } = await import('@sigmasd/blood-wasm/direct');
const t0 = Date.now();
const blood = await load();
for (const name of ORDER) {
  const src = stripNamespace(fs.readFileSync(path.join(SRC_DIR, name + '.blood'), 'utf8'));
  const r = blood.evaluate(src);
  if (r.kind === 'error' || r.kind === 'failed') {
    parentPort.postMessage({ type: 'fatal', where: name, text: String(r.text).slice(0, 500) });
    process.exit(1);
  }
}
let r = blood.evaluate('let gw = initial_world()');
if (r.kind === 'error') {
  parentPort.postMessage({ type: 'fatal', where: 'initial_world', text: String(r.text).slice(0, 500) });
  process.exit(1);
}
const layoutR = blood.evaluate('layout_str()');
const gridR = blood.evaluate('height_grid_str()');
if (layoutR.kind !== 'value' || gridR.kind !== 'value') {
  parentPort.postMessage({ type: 'fatal', where: 'static-fetch', text: `layout=${layoutR.kind} grid=${gridR.kind}` });
  process.exit(1);
}
parentPort.postMessage({ type: 'ready', layout: layoutR.text, grid: gridR.text, bootMs: Date.now() - t0 });

parentPort.on('message', msg => {
  if (!msg || msg.type !== 'batch') return;
  const ix = f64(clamp(msg.ix ?? 0, -1, 1));
  const iz = f64(clamp(msg.iz ?? 0, -1, 1));
  const cam = f64(msg.cam ?? 0);
  const sprint = msg.sprint ? 'true' : 'false';
  const dt = f64(clamp(msg.dt ?? 1.0, 0.05, 2.0));
  const t = Date.now();
  const res = blood.evaluate(`gw.advance(${ix}, ${iz}, ${cam}, ${sprint}, ${dt})`);
  if (res.kind !== 'value') {
    parentPort.postMessage({ type: 'error', text: String(res.text).slice(0, 500), code: `gw.advance(${ix}, ${iz}, ${cam}, ${sprint}, ${dt})` });
    // Resync: rebuild the world so the session stays usable.
    blood.evaluate('gw = initial_world()');
    return;
  }
  parentPort.postMessage({ type: 'snapshot', text: res.text, evalMs: Date.now() - t });
});
