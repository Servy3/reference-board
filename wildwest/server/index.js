// Wild West — host server.
//
// Responsibilities (deliberately thin): static file serving + WebSocket
// transport + a batch pump. ALL game rules (movement, survival, NPC wander,
// collisions, economy, wanted) live in Blood and run in blood-worker.mjs;
// this process never reimplements them. The pump sends the latest client
// input to the Blood worker as one 1.0s batch and broadcasts the returned
// snapshot (~1 Hz; the client interpolates/predicts between snapshots).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { WebSocketServer } from 'ws';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 3100);
const HOST = '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.glb': 'model/gltf-binary',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

// URL prefix -> filesystem root (three.js is served from node_modules so the
// client needs no build step and works offline).
const ROOTS = [
  ['/vendor/addons/', path.join(root, 'node_modules', 'three', 'examples', 'jsm')],
  ['/vendor/', path.join(root, 'node_modules', 'three', 'build')],
  ['/models/', path.join(root, 'public', 'models')],
  ['/', path.join(root, 'client')],
];

function resolveStatic(urlPath) {
  let p = decodeURIComponent(urlPath.split('?')[0]);
  if (p === '/') p = '/index.html';
  for (const [prefix, base] of ROOTS) {
    if (p.startsWith(prefix)) {
      const rel = p.slice(prefix.length);
      const full = path.normalize(path.join(base, rel));
      if (full.startsWith(path.normalize(base)) && fs.existsSync(full) && fs.statSync(full).isFile()) return full;
      if (prefix === '/') return null;
    }
  }
  return null;
}

// ---- Blood worker bridge -------------------------------------------------
const worker = new Worker(path.join(root, 'server', 'blood-worker.mjs'));
let workerReady = false;
let staticData = null;
let ticks = 0;
let lastEvalMs = 0;
let pumpResolve = null;

worker.on('message', msg => {
  if (msg.type === 'ready') {
    workerReady = true;
    staticData = { type: 'static', layout: msg.layout, grid: msg.grid };
    console.log(`[blood] worker ready in ${msg.bootMs}ms (layout ${msg.layout.split('\n').length} buildings, grid ${msg.grid.split('\n').length} rows)`);
    for (const c of clients) if (c.readyState === 1) c.send(JSON.stringify(staticData));
  } else if (msg.type === 'snapshot') {
    ticks++;
    lastEvalMs = msg.evalMs;
    const payload = JSON.stringify({ type: 'snapshot', text: msg.text, tick: ticks });
    for (const c of clients) if (c.readyState === 1) c.send(payload);
    if (pumpResolve) { const r = pumpResolve; pumpResolve = null; r(); }
  } else if (msg.type === 'error') {
    console.error('[blood] batch error:', msg.text, '| code:', msg.code);
    if (pumpResolve) { const r = pumpResolve; pumpResolve = null; r(); }
  } else if (msg.type === 'fatal') {
    console.error('[blood] FATAL:', msg.where, msg.text);
  }
});
worker.on('error', err => console.error('[blood] worker error:', err.message));

// ---- HTTP + WebSocket ----------------------------------------------------
const clients = new Set();
let latestInput = { ix: 0, iz: 0, cam: 0, sprint: false };
let lastSnapshotText = null;

const httpServer = http.createServer((req, res) => {
  if (req.url === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, workerReady, ticks, clients: clients.size, lastEvalMs }));
    return;
  }
  const file = resolveStatic(req.url || '/');
  if (!file) { res.writeHead(404); res.end('not found'); return; }
  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

const wss = new WebSocketServer({ server: httpServer });
wss.on('connection', ws => {
  clients.add(ws);
  console.log(`[net] client connected (${clients.size})`);
  if (staticData) ws.send(JSON.stringify(staticData));
  if (lastSnapshotText) ws.send(JSON.stringify({ type: 'snapshot', text: lastSnapshotText, tick: ticks }));
  ws.on('message', data => {
    try {
      const m = JSON.parse(data.toString());
      if (m.type === 'input') {
        latestInput = {
          ix: Number(m.ix) || 0,
          iz: Number(m.iz) || 0,
          cam: Number(m.cam) || 0,
          sprint: !!m.sprint,
        };
      }
    } catch { /* ignore malformed */ }
  });
  ws.on('close', () => { clients.delete(ws); console.log(`[net] client left (${clients.size})`); });
});

// ---- Batch pump: one 1.0s Blood batch in flight at a time ----------------
async function pump() {
  for (;;) {
    if (!workerReady || clients.size === 0) {
      await new Promise(r => setTimeout(r, 300));
      continue;
    }
    await new Promise(resolve => {
      pumpResolve = resolve;
      worker.postMessage({ type: 'batch', ...latestInput, dt: 1.0 });
      setTimeout(() => { if (pumpResolve === resolve) { pumpResolve = null; resolve(); } }, 10000);
    });
  }
}
// Remember the last snapshot for late joiners.
worker.on('message', msg => { if (msg.type === 'snapshot') lastSnapshotText = msg.text; });

httpServer.listen(PORT, HOST, () => {
  console.log(`[wildwest] http://0.0.0.0:${PORT} (Blood sim in worker; static from client/ + public/models/)`);
  pump();
});
