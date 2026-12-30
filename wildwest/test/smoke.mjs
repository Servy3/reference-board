// Wire smoke probe: connects to a running Wild West server, waits for the
// Blood static data, sends "walk east" input and asserts — from the actual
// Blood snapshots over the socket — that the player really moves east down
// Main Street, NPCs exist, and ticks advance.
// Usage: PORT=3100 node test/smoke.mjs   (server must already be running)
import WebSocket from 'ws';

const PORT = process.env.PORT || 3100;
const url = `ws://127.0.0.1:${PORT}`;
const ws = new WebSocket(url);
const fail = msg => { console.error('SMOKE FAIL:', msg); process.exit(1); };
setTimeout(() => fail('timeout after 60s'), 60000);

let sawStatic = false, layoutLines = 0, gridRows = 0;
let firstPlayerX = null, lastPlayerX = null, lastTick = 0, npcCount = 0, sawMoving = false;
const t0 = Date.now();

ws.on('open', () => {
  // start walking east immediately (cam_yaw = π/2 → forward = +X)
  ws.send(JSON.stringify({ type: 'input', ix: 0, iz: 1, cam: 1.5707963267948966, sprint: false }));
  setInterval(() => {
    if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'input', ix: 0, iz: 1, cam: 1.5707963267948966, sprint: false }));
  }, 500);
});
ws.on('message', data => {
  const m = JSON.parse(data.toString());
  if (m.type === 'static') {
    sawStatic = true;
    layoutLines = m.layout.split('\n').length;
    gridRows = m.grid.split('\n').length;
    console.log(`static: layout=${layoutLines} buildings, grid=${gridRows} rows`);
  } else if (m.type === 'snapshot') {
    for (const line of m.text.split('\n')) {
      const f = line.split(' ');
      if (f[0] === 'P') {
        const x = Number(f[1]) / 1000;
        if (firstPlayerX === null) firstPlayerX = x;
        lastPlayerX = x;
        lastTick = Number(f[11]);
        if (f[9] === '1' && Number(f[10]) > 0) sawMoving = true;
      } else if (f[0] === 'N') npcCount = Math.max(npcCount, Number(f[1]) + 1);
    }
  }
});
ws.on('error', e => fail('ws error: ' + e.message));

setInterval(() => {
  const elapsed = (Date.now() - t0) / 1000;
  if (sawStatic && elapsed > 14) {
    console.log(`after ${elapsed.toFixed(0)}s: player x ${firstPlayerX} -> ${lastPlayerX}, tick=${lastTick}, npcs=${npcCount}, movingFlag=${sawMoving}`);
    if (!sawStatic) fail('no static data');
    if (layoutLines !== 11) fail(`layout lines=${layoutLines}, expected 11`);
    if (gridRows !== 51) fail(`grid rows=${gridRows}, expected 51`);
    // world persists across probe runs: assert eastward delta over this window
    if (!(firstPlayerX >= -34.01 && firstPlayerX <= 190)) fail(`first x=${firstPlayerX} outside world`);
    if (!(lastPlayerX - firstPlayerX > 25)) fail(`player east delta too small: ${firstPlayerX} -> ${lastPlayerX}`);
    if (npcCount !== 12) fail(`npcCount=${npcCount}, expected 12`);
    if (!sawMoving) fail('player never reported moving');
    if (lastTick < 5) fail(`tick=${lastTick} too low`);
    console.log('SMOKE PASS ✅');
    process.exit(0);
  }
}, 1000);
