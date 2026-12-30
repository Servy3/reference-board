// EMBERFALL Blood shadow-mode bridge (migration phase 1).
//
// When EMBERFALL_BLOOD_SHADOW=1, the server loads the real Blood compiler
// (@sigmasd/blood-wasm, interpreted VM) and, for every monster-damage event,
// asks Blood's monster_damage() to compute the same number the JS code uses.
// The JS result ALWAYS wins (authoritative); mismatches are counted and logged.
// This proves end-to-end Blood-in-the-loop integration with zero gameplay risk,
// and produces the differential evidence needed before any cutover.
//
// Measured cost (docs/migration/06): ~0.5 s per REPL evaluate call — fine for
// shadow verification of sampled events, NOT viable per-hit in production.
// The production path is compiled Blood (native server / wasm32 module).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(root, 'blood', 'src');
const ORDER = ['core', 'combat', 'inventory', 'crafting', 'survival', 'wanted', 'mission', 'room', 'world', 'ai', 'main'];
const KIND_MAP = { thornback: 'Thornback', knight: 'Knight', wraith: 'Wraith' };
const ELEM_MAP = { physical: 'Physical', fire: 'Fire', frost: 'Frost', lightning: 'Lightning', shadow: 'Shadow', heal: 'Heal' };

let blood = null;
let initPromise = null;
export const shadowStats = { enabled: false, ready: false, calls: 0, mismatches: 0, errors: 0, lastMs: 0, maxMs: 0 };

export function bloodShadowEnabled() {
  return process.env.EMBERFALL_BLOOD_SHADOW === '1';
}

function listFiles() {
  const all = fs.readdirSync(SRC_DIR).filter(f => f.endsWith('.blood') && !f.includes('_tests'));
  const ordered = [];
  for (const base of ORDER) { const f = base + '.blood'; if (all.includes(f)) ordered.push(f); }
  for (const f of all) if (!ordered.includes(f)) ordered.push(f);
  return ordered;
}

export async function initBloodShadow() {
  if (!bloodShadowEnabled()) return null;
  if (initPromise) return initPromise;
  shadowStats.enabled = true;
  initPromise = (async () => {
    const t0 = Date.now();
    const { load } = await import('@sigmasd/blood-wasm/direct');
    blood = await load();
    for (const f of listFiles()) {
      const src = fs.readFileSync(path.join(SRC_DIR, f), 'utf8')
        .split('\n').filter(l => !l.startsWith('namespace ')).join('\n');
      const r = blood.evaluate(src);
      if (r.kind === 'error' || r.kind === 'failed') throw new Error(`blood define ${f}: ${r.text}`);
    }
    shadowStats.ready = true;
    console.log(`[blood-shadow] Blood sim loaded in ${Date.now() - t0} ms (interpreted VM, shadow mode — JS remains authoritative)`);
    return blood;
  })();
  initPromise.catch(e => console.error('[blood-shadow] init failed, JS authority continues:', e.message));
  return initPromise;
}

/** Compare Blood's monster_damage against the JS value. Returns true if in agreement. */
export function shadowMonsterDamage(base, kind, element, slowed, rooted, blocked, jsValue) {
  if (!blood || !shadowStats.ready) return true;
  const K = KIND_MAP[kind], E = ELEM_MAP[element];
  if (!K || !E) return true;
  const t0 = performance.now();
  try {
    const baseLit = Number.isInteger(base) ? base.toFixed(1) : String(base); // Blood: 32 defaults to u64; f64 needs a decimal point
    const r = blood.evaluate(`monster_damage(${baseLit}, .${K}, .${E}, ${slowed ? 'true' : 'false'}, ${rooted ? 'true' : 'false'}, ${blocked ? 'true' : 'false'})`);
    const ms = performance.now() - t0;
    shadowStats.calls++;
    shadowStats.lastMs = Math.round(ms);
    shadowStats.maxMs = Math.max(shadowStats.maxMs, Math.round(ms));
    if (r.kind === 'error' || r.kind === 'failed') { shadowStats.errors++; return true; }
    const bloodValue = parseFloat(r.text);
    const agree = Math.abs(bloodValue - jsValue) <= 1e-6 * Math.max(1, Math.abs(jsValue));
    if (!agree) {
      shadowStats.mismatches++;
      console.warn(`[blood-shadow] MISMATCH kind=${kind} element=${element} base=${base} slowed=${slowed} rooted=${rooted} blocked=${blocked}: blood=${r.text} js=${jsValue}`);
    }
    return agree;
  } catch (e) {
    shadowStats.errors++;
    return true;
  }
}
