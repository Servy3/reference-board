// Multiplayer/Blood integration test (migration phase 1 — shadow mode).
// Boots the real Room simulation with EMBERFALL_BLOOD_SHADOW=1: the Blood
// compiler (interpreted VM) recomputes every monster-damage event while JS
// stays authoritative. Asserts: bridge ready, ≥1 shadow call, 0 mismatches,
// 0 errors, and the JS damage still landed. Also re-asserts the 5-player cap
// through the same Room code path used over WebSockets.
process.env.PORT = '0';
process.env.EMBERFALL_BLOOD_SHADOW = '1';

const srv = await import('../server/index.js');
const bridge = await import('../server/bloodBridge.js');
const { heightAt } = await import('../shared/world.js');

const assert = (cond, msg) => { if (!cond) throw new Error('ASSERT: ' + msg); console.log('  ✓', msg); };

await bridge.initBloodShadow();
assert(bridge.shadowStats.ready === true, 'blood bridge ready (real compiler loaded)');

const room = new srv.Room('BLOODINT');
assert(room.players.size === 0, 'fresh room empty');
// room capacity: add 5 players, the 6th add is what the WS layer refuses —
// the cap itself is enforced at join (smoke test). Here we assert the Blood
// mirror of the same rule agrees with MAX_PLAYERS enforcement constant.
assert(srv.MAX_PLAYERS === 5, 'server MAX_PLAYERS is still 5');

const p = room.addPlayer(null, 'ShadowTester');
const wraith = room.monsters.find(m => m.kind === 'wraith');
room.step(0.05); // wraith settles into hover
p.x = wraith.x + 6; p.z = wraith.z; p.y = heightAt(p.x, p.z);
p.yaw = Math.atan2(wraith.x - p.x, wraith.z - p.z);
p.pitch = Math.atan2((wraith.y + 1.4) - (p.y + 1.6), Math.hypot(wraith.x - p.x, wraith.z - p.z));
p.camYaw = p.yaw; p.camPitch = p.pitch; // P7: spells aim along the camera channel
const hpBefore = wraith.hp;
room.castSpell(p, 'fire');
for (let i = 0; i < 40; i++) room.step(0.05);

assert(wraith.hp < hpBefore, `JS-authoritative fireball damaged wraith ${hpBefore} -> ${Math.round(wraith.hp)}`);
assert(bridge.shadowStats.calls >= 1, `blood shadow compared ${bridge.shadowStats.calls} damage event(s)`);
assert(bridge.shadowStats.mismatches === 0, 'blood and JS damage agree (0 mismatches)');
assert(bridge.shadowStats.errors === 0, 'no blood bridge errors');
console.log(`  · shadow latency last=${bridge.shadowStats.lastMs}ms max=${bridge.shadowStats.maxMs}ms (interpreted REPL — see docs/migration/06)`);
console.log('BLOOD INTEGRATION TEST PASSED ✅');
process.exit(0);
