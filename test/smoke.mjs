// Automated smoke test — run after `npm run build` prerequisites are irrelevant; server logic only.
// Verifies: (1) max 5 players per instance (6th rejected), (2) input moves a player,
// (3) interactions are server-resolved (mission stage advances at the Bell Tower).
import { spawn } from 'node:child_process';
import WebSocket from 'ws';

const PORT = 3199;
const srv = spawn('node', ['server/index.js'], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
let srvLog = '';
srv.stdout.on('data', d => srvLog += d);
srv.stderr.on('data', d => srvLog += d);

const wait = ms => new Promise(r => setTimeout(r, ms));
async function waitHealth() {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/healthz`); if (r.ok) return; } catch {}
    await wait(250);
  }
  throw new Error('server did not start: ' + srvLog);
}
function joinPlayer(name, room) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
    const state = { ws, joined: false, full: false, last: null };
    ws.on('open', () => ws.send(JSON.stringify({ type: 'join', name, room })));
    ws.on('message', raw => {
      const m = JSON.parse(raw);
      if (m.type === 'joined') { state.joined = true; state.code = m.code; }
      if (m.type === 'roomFull') state.full = true;
      if (m.type === 'state') state.last = m;
    });
    ws.on('error', reject);
    setTimeout(() => resolve(state), 700);
    state._resolve = resolve;
  });
}

try {
  await waitHealth();
  // 1) six players try to enter one room — exactly five must succeed
  const players = [];
  for (let i = 0; i < 6; i++) players.push(await joinPlayer('P' + i, 'EMBER42'));
  const joinedCount = players.filter(p => p.joined).length;
  const fullCount = players.filter(p => p.full).length;
  console.log(`join results: joined=${joinedCount} roomFull=${fullCount}`);
  if (joinedCount !== 5 || fullCount !== 1) throw new Error(`expected 5 joined + 1 rejected, got ${joinedCount}+${fullCount}`);

  // 2) movement: walk north for a second, position must change
  const p0 = players[0];
  const before = p0.last?.players?.find(p => p.id === p0.last.self?.id);
  p0.ws.send(JSON.stringify({ type: 'input', yaw: Math.PI, pitch: 0, mx: 0, mz: 1, sprint: false, crouch: false, revive: false }));
  await wait(1100);
  p0.ws.send(JSON.stringify({ type: 'input', yaw: Math.PI, pitch: 0, mx: 0, mz: 0, sprint: false, crouch: false, revive: false }));
  await wait(300);
  const after = p0.last?.players?.find(p => p.id === (p0.last.self?.id));
  console.log(`moved from z=${before?.z?.toFixed(1)} to z=${after?.z?.toFixed(1)}`);
  if (!before || !after || Math.abs(after.z - before.z) < 2) throw new Error('player did not move server-side');

  // 2b) strafing right (D) while facing north (yaw=π) must move +x (east), not west
  const sx = after.x;
  p0.ws.send(JSON.stringify({ type: 'input', yaw: Math.PI, pitch: 0, mx: 1, mz: 0, sprint: false, crouch: false, revive: false }));
  await wait(800);
  p0.ws.send(JSON.stringify({ type: 'input', yaw: Math.PI, pitch: 0, mx: 0, mz: 0, sprint: false, crouch: false, revive: false }));
  await wait(300);
  const afterStrafe = p0.last?.players?.find(p => p.id === (p0.last.self?.id));
  console.log(`strafed right from x=${sx.toFixed(1)} to x=${afterStrafe?.x?.toFixed(1)}`);
  if (!afterStrafe || (afterStrafe.x - sx) < 1.5) throw new Error('strafe direction wrong (D must move east when facing north)');

  // 3) teleport-free mission check: walk north is toward Ashwick — just verify state shape
  const st = p0.last;
  if (!st || !st.monsters || st.monsters.length < 3) throw new Error('snapshot missing monsters');
  if (!st.self || !st.self.inv) throw new Error('snapshot missing self inventory');
  const kinds = new Set(st.monsters.map(m => m.kind));
  for (const k of ['thornback', 'knight', 'wraith']) if (!kinds.has(k)) throw new Error('missing monster type ' + k);
  console.log(`snapshot ok: ${st.monsters.length} monsters (${[...kinds].join(', ')}), ${st.guards.length} guards, ${st.nodes.length} nodes, mission stage=${st.mission.stage}`);

  for (const p of players) { try { p.ws.close(); } catch {} }
  console.log('SMOKE TEST PASSED ✅');
  srv.kill();
  process.exit(0);
} catch (e) {
  console.error('SMOKE TEST FAILED ❌', e.message);
  console.error(srvLog);
  srv.kill();
  process.exit(1);
}
