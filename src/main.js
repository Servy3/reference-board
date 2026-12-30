// EMBERFALL client — cinematic stylised 3D, Three.js.
// Server is authoritative; this client renders, predicts camera feel, plays synth audio.
import * as THREE from 'three';
import { heightAt, inTown, LOCATIONS, BUILDINGS } from '../shared/world.js';
import { AudioEngine } from './audio.js';

const $ = id => document.getElementById(id);
window.addEventListener('error', e => { const f = $('fatal'); if (f) { f.textContent = 'Error: ' + e.message; f.classList.remove('hidden'); } });

const audio = new AudioEngine();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
function mulberry(seed) { return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const rand = mulberry(1379);

// ───────────────────────── renderer / scene ─────────────────────────
const canvas = $('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xbcd3e8, 0.0058);
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 900);
scene.add(camera);

const hemi = new THREE.HemisphereLight(0xbfd9ff, 0x5a6b46, 0.95); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffe3b0, 2.6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -95; sun.shadow.camera.right = 95; sun.shadow.camera.top = 95; sun.shadow.camera.bottom = -95;
sun.shadow.camera.near = 1; sun.shadow.camera.far = 320; sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.04;
scene.add(sun); scene.add(sun.target);
const amb = new THREE.AmbientLight(0x404860, 0.35); scene.add(amb);

// sky dome
const skyUniforms = { top: { value: new THREE.Color(0x5f9fd8) }, bot: { value: new THREE.Color(0xcfe4f2) } };
const sky = new THREE.Mesh(new THREE.SphereGeometry(480, 24, 14), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false, uniforms: skyUniforms,
  vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
  fragmentShader: 'uniform vec3 top; uniform vec3 bot; varying vec3 vP; void main(){ float h = pow(max(normalize(vP).y,0.0),0.55); gl_FragColor = vec4(mix(bot,top,h),1.0); }',
}));
scene.add(sky);
// stars
{
  const n = 700, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const th = rand() * Math.PI * 2, ph = Math.acos(rand() * 0.95), r = 450;
    pos[i * 3] = r * Math.sin(ph) * Math.cos(th); pos[i * 3 + 1] = r * Math.cos(ph) + 10; pos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  var starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, fog: false });
  const stars = new THREE.Points(g, starMat); stars.name = 'stars'; scene.add(stars);
}
// clouds
const clouds = [];
{
  const cm = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.72 });
  for (let i = 0; i < 11; i++) {
    const grp = new THREE.Group();
    const puffs = 3 + Math.floor(rand() * 3);
    for (let j = 0; j < puffs; j++) {
      const s = new THREE.Mesh(new THREE.SphereGeometry(6 + rand() * 8, 10, 8), cm);
      s.position.set(j * 8 - puffs * 4, rand() * 2, rand() * 6 - 3); s.scale.y = 0.42; grp.add(s);
    }
    grp.position.set(rand() * 500 - 250, 85 + rand() * 45, rand() * 500 - 250);
    scene.add(grp); clouds.push(grp);
  }
}

// ───────────────────────── helpers ─────────────────────────
function mat(color, rough = 0.9, metal = 0, emissive = 0x000000, ei = 1) {
  return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, emissive, emissiveIntensity: ei });
}
function box(w, h, d, material, x = 0, y = 0, z = 0, parent = null) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
  if (parent) parent.add(m);
  return m;
}
function cyl(rt, rb, h, material, x = 0, y = 0, z = 0, parent = null, seg = 10) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), material);
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
  if (parent) parent.add(m);
  return m;
}
function sph(r, material, x = 0, y = 0, z = 0, parent = null, w = 12, h = 10) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, w, h), material);
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
  if (parent) parent.add(m);
  return m;
}
function cone(r, h, material, x = 0, y = 0, z = 0, parent = null, seg = 10) {
  const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, seg), material);
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
  if (parent) parent.add(m);
  return m;
}
function prismGeo(w, h, d) {
  const hw = w / 2, hd = d / 2;
  const A = [-hw, 0, -hd], B = [hw, 0, -hd], C = [0, h, -hd], D = [-hw, 0, hd], E = [hw, 0, hd], F = [0, h, hd];
  const tris = [A, B, C, D, F, E, A, C, F, A, F, D, B, E, F, B, F, C, A, D, E, A, E, B];
  const pos = [];
  for (const t of tris) pos.push(...t);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}
const segDist = (x, z, a, b) => {
  const vx = b[0] - a[0], vz = b[1] - a[1], wx = x - a[0], wz = z - a[1];
  const t = clamp((wx * vx + wz * vz) / (vx * vx + vz * vz || 1), 0, 1);
  return Math.hypot(x - (a[0] + vx * t), z - (a[1] + vz * t));
};
const ROADS = [[[0, 82], [18, 40]], [[18, 40], [-12, -38]], [[-12, -38], [30, -45]], [[30, -45], [58, -50]], [[-12, -38], [-68, -78]], [[0, 82], [48, 56]]];
function distToRoad(x, z) { let m = 1e9; for (const r of ROADS) m = Math.min(m, segDist(x, z, r[0], r[1])); return m; }

// ───────────────────────── terrain ─────────────────────────
{
  const SIZE = 240, SEG = 150;
  const geo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const cA = new THREE.Color(), cB = new THREE.Color();
  const grass1 = new THREE.Color(0x5da348), grass2 = new THREE.Color(0x3c7a3e), dry = new THREE.Color(0x93ac58);
  const rock = new THREE.Color(0x7e8089), snowC = new THREE.Color(0xf2f5fa), mud = new THREE.Color(0x8a7355), sand = new THREE.Color(0xcbb98a), pathC = new THREE.Color(0x9a815e);
  const PADS_C = [[0, 82, 17], [-12, -38, 30], [66, -52, 32]];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const h = heightAt(x, z);
    pos.setY(i, h);
    const slope = Math.abs(heightAt(x + 1.5, z) - h) + Math.abs(heightAt(x, z + 1.5) - h);
    const n = Math.sin(x * 0.35) * Math.cos(z * 0.31) * 0.5 + Math.sin(x * 0.08 + z * 0.06) * 0.5;
    cA.copy(grass1).lerp(grass2, clamp(0.5 + n * 0.6, 0, 1));
    if (z > 45) cA.lerp(dry, clamp((z - 45) / 40, 0, 0.7));
    if (x < -32 && z > -30 && z < 32) cA.lerp(new THREE.Color(0x2f6b3c), 0.45); // deep forest floor
    for (const p of PADS_C) { const d = Math.hypot(x - p[0], z - p[1]); if (d < p[2]) cA.lerp(mud, 0.55 * (1 - d / p[2])); }
    const dp = Math.hypot(x - 48, z - 54);
    if (dp < 20) cA.lerp(sand, clamp(1 - dp / 20, 0, 1) * 0.8);
    const dr = distToRoad(x, z);
    if (dr < 3.4) cA.lerp(pathC, 0.75 * (1 - dr / 3.4));
    if (h > 6.5 || slope > 1.15) cA.lerp(rock, clamp((h - 6.5) / 5 + (slope > 1.15 ? 0.55 : 0), 0, 1));
    const snowAmt = clamp((-z - 78) / 14, 0, 1) * clamp((h - 3) / 6, 0.25, 1);
    if (snowAmt > 0) cA.lerp(snowC, snowAmt);
    cB.copy(cA);
    colors[i * 3] = cB.r; colors[i * 3 + 1] = cB.g; colors[i * 3 + 2] = cB.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const terrain = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 }));
  terrain.receiveShadow = true;
  scene.add(terrain);
}
// pond water
const waterMat = new THREE.MeshStandardMaterial({ color: 0x3a7cae, transparent: true, opacity: 0.82, roughness: 0.16, metalness: 0.25, emissive: 0x16384e, emissiveIntensity: 0.5 });
{
  const w = new THREE.Mesh(new THREE.CircleGeometry(14.5, 36), waterMat);
  w.rotation.x = -Math.PI / 2; w.position.set(48, -0.18, 54); w.receiveShadow = true;
  scene.add(w);
}
// distant mountain silhouettes
{
  const mm = mat(0x5a6f8e, 1);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + rand() * 0.4;
    const r = 300 + rand() * 90;
    const m = cone(55 + rand() * 40, 90 + rand() * 70, mm, Math.cos(a) * r, 12, Math.sin(a) * r, scene, 6);
    m.castShadow = false;
  }
}

// ───────────────────────── vegetation & rocks (instanced) ─────────────────────────
const dummy = new THREE.Object3D();
function scatter(count, placer) { const out = []; let guard = 0; while (out.length < count && guard++ < count * 40) { const p = placer(); if (p) out.push(p); } return out; }
const clearOfTown = (x, z) => !(x > 40 && x < 92 && z > -78 && z < -26);
function treeSpots() {
  return scatter(215, () => {
    const x = rand() * 232 - 116, z = rand() * 232 - 116;
    const pads = [[0, 82, 15], [-12, -38, 26], [66, -52, 30], [48, 54, 17], [-68, -78, 15]];
    for (const p of pads) if (Math.hypot(x - p[0], z - p[1]) < p[2]) return null;
    for (const b of BUILDINGS) if (Math.abs(x - b.x) < b.w / 2 + 3 && Math.abs(z - b.z) < b.d / 2 + 3) return null;
    if (distToRoad(x, z) < 4) return null;
    let prob = 0.22;
    if (x < -30 && z > -32 && z < 34) prob = 0.9;
    if (z < -55) prob = 0.5;
    if (rand() > prob) return null;
    return { x, z, s: 0.85 + rand() * 0.75, pine: z < -56 || x < -84 || heightAt(x, z) > 7.5, rot: rand() * 6.28 };
  });
}
{
  const spots = treeSpots();
  const leafy = spots.filter(t => !t.pine), pines = spots.filter(t => t.pine);
  const trunkIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.16, 0.3, 2.4, 7), mat(0x6b4a2f, 1), spots.length);
  const leafIM = new THREE.InstancedMesh(new THREE.SphereGeometry(1.7, 10, 8), new THREE.MeshStandardMaterial({ roughness: 1 }), Math.max(1, leafy.length * 2));
  const pineIM = new THREE.InstancedMesh(new THREE.ConeGeometry(1.55, 3.2, 9), new THREE.MeshStandardMaterial({ roughness: 1 }), Math.max(1, pines.length * 2));
  const cTmp = new THREE.Color();
  spots.forEach((t, i) => {
    const y = heightAt(t.x, t.z);
    dummy.position.set(t.x, y + 1.15 * t.s, t.z); dummy.rotation.set(0, t.rot, 0); dummy.scale.setScalar(t.s);
    dummy.updateMatrix(); trunkIM.setMatrixAt(i, dummy.matrix);
  });
  leafy.forEach((t, i) => {
    const y = heightAt(t.x, t.z);
    cTmp.setHSL(0.29 + rand() * 0.05, 0.5, 0.3 + rand() * 0.16);
    dummy.position.set(t.x, y + (2.6 + 1.1) * t.s, t.z); dummy.scale.set(t.s, t.s * 0.82, t.s); dummy.rotation.set(0, t.rot, 0); dummy.updateMatrix();
    leafIM.setMatrixAt(i * 2, dummy.matrix); leafIM.setColorAt(i * 2, cTmp);
    dummy.position.set(t.x + 0.9 * t.s, y + 3.1 * t.s, t.z + 0.4); dummy.scale.setScalar(t.s * 0.62); dummy.updateMatrix();
    leafIM.setMatrixAt(i * 2 + 1, dummy.matrix); leafIM.setColorAt(i * 2 + 1, cTmp);
  });
  pines.forEach((t, i) => {
    const y = heightAt(t.x, t.z);
    cTmp.setHSL(0.38 + rand() * 0.05, 0.42, 0.24 + rand() * 0.1);
    dummy.position.set(t.x, y + 3.4 * t.s, t.z); dummy.scale.setScalar(t.s); dummy.rotation.set(0, t.rot, 0); dummy.updateMatrix();
    pineIM.setMatrixAt(i * 2, dummy.matrix); pineIM.setColorAt(i * 2, cTmp);
    dummy.position.set(t.x, y + 5.1 * t.s, t.z); dummy.scale.setScalar(t.s * 0.66); dummy.updateMatrix();
    pineIM.setMatrixAt(i * 2 + 1, dummy.matrix); pineIM.setColorAt(i * 2 + 1, cTmp);
  });
  for (const im of [trunkIM, leafIM, pineIM]) { im.castShadow = true; im.receiveShadow = true; im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; scene.add(im); }
  // rocks
  const rockPts = scatter(130, () => { const x = rand() * 230 - 115, z = rand() * 230 - 115; if (Math.hypot(x, z - 82) < 13) return null; return { x, z, s: 0.4 + rand() * 1.5, rot: rand() * 6.28 }; });
  const rockIM = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.8, 0), mat(0x84868e, 1), rockPts.length);
  rockPts.forEach((p, i) => { dummy.position.set(p.x, heightAt(p.x, p.z) + 0.25 * p.s, p.z); dummy.rotation.set(p.rot, p.rot * 2, 0); dummy.scale.set(p.s, p.s * 0.72, p.s); dummy.updateMatrix(); rockIM.setMatrixAt(i, dummy.matrix); });
  rockIM.castShadow = true; rockIM.receiveShadow = true; scene.add(rockIM);
  // grass tufts
  const grassPts = scatter(520, () => { const x = rand() * 230 - 115, z = rand() * 230 - 115; if (z < -78 || !clearOfTown(x, z)) return null; return { x, z }; });
  const grassIM = new THREE.InstancedMesh(new THREE.ConeGeometry(0.22, 0.55, 5), new THREE.MeshStandardMaterial({ roughness: 1 }), grassPts.length);
  grassPts.forEach((p, i) => { dummy.position.set(p.x, heightAt(p.x, p.z) + 0.24, p.z); dummy.rotation.set((rand() - .5) * 0.4, rand() * 6.28, (rand() - .5) * 0.4); dummy.scale.setScalar(0.8 + rand() * 0.9); dummy.updateMatrix(); grassIM.setMatrixAt(i, dummy.matrix); grassIM.setColorAt(i, cTmp.setHSL(0.28 + rand() * 0.06, 0.55, 0.3 + rand() * 0.18)); });
  scene.add(grassIM);
  // flowers (meadow)
  const flPts = scatter(120, () => { const x = rand() * 160 - 60, z = 30 + rand() * 80; return { x, z }; });
  const flIM = new THREE.InstancedMesh(new THREE.SphereGeometry(0.12, 6, 5), new THREE.MeshStandardMaterial({ roughness: 0.7, emissive: 0x222222 }), flPts.length);
  const flCols = [0xffd34d, 0xff9ecb, 0xffffff, 0xb79cff];
  flPts.forEach((p, i) => { dummy.position.set(p.x, heightAt(p.x, p.z) + 0.35, p.z); dummy.rotation.set(0, 0, 0); dummy.scale.setScalar(0.8 + rand()); dummy.updateMatrix(); flIM.setMatrixAt(i, dummy.matrix); flIM.setColorAt(i, cTmp.set(flCols[i % 4])); });
  scene.add(flIM);
  // glowing mushrooms (forest / ruins damp)
  const mushPts = scatter(34, () => { const x = -100 + rand() * 170, z = -40 + rand() * 90; return { x, z }; });
  const stemIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.05, 0.08, 0.3, 6), mat(0xd8d2c2, 0.9), mushPts.length);
  const capIM = new THREE.InstancedMesh(new THREE.SphereGeometry(0.17, 8, 6), mat(0x67e0d8, 0.5, 0, 0x2a9a94, 1.4), mushPts.length);
  mushPts.forEach((p, i) => {
    const y = heightAt(p.x, p.z), s = 0.8 + rand() * 1.3;
    dummy.position.set(p.x, y + 0.15 * s, p.z); dummy.rotation.set(0, 0, 0); dummy.scale.setScalar(s); dummy.updateMatrix(); stemIM.setMatrixAt(i, dummy.matrix);
    dummy.position.set(p.x, y + 0.32 * s, p.z); dummy.scale.set(s, s * 0.62, s); dummy.updateMatrix(); capIM.setMatrixAt(i, dummy.matrix);
  });
  scene.add(stemIM); scene.add(capIM);
}
// dead trees (village / ruins / snow edge)
for (let i = 0; i < 16; i++) {
  const zones = [[-12, -38], [-68, -78], [0, -95]];
  const zn = zones[i % 3];
  const x = zn[0] + (rand() - .5) * 46, z = zn[1] + (rand() - .5) * 40;
  const g = new THREE.Group(); g.position.set(x, heightAt(x, z), z);
  const dm = mat(0x4a423c, 1);
  const tr = cyl(0.09, 0.26, 3.4, dm, 0, 1.7, 0, g); tr.rotation.z = (rand() - .5) * 0.25;
  for (let b = 0; b < 3; b++) { const br = cyl(0.03, 0.09, 1.5, dm, 0, 2.6 + b * 0.4, 0, g); br.rotation.z = 0.8 + rand() * 0.5; br.rotation.y = b * 2.1; }
  scene.add(g);
}
// fake volumetric light shafts (forest + ruins)
const shafts = [];
{
  const sm = new THREE.MeshBasicMaterial({ color: 0xfff2c0, transparent: true, opacity: 0.05, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  for (const [x, z] of [[-58, 10], [-52, 22], [-68, -78], [-16, -30], [30, 44]]) {
    const s = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 4.5, 16, 10, 1, true), sm.clone());
    s.position.set(x, heightAt(x, z) + 8, z); s.rotation.z = 0.32;
    scene.add(s); shafts.push(s);
  }
}

// ───────────────────────── architecture ─────────────────────────
const lampMats = [];
function makeHouse(b, opts = {}) {
  const g = new THREE.Group();
  const y = heightAt(b.x, b.z);
  g.position.set(b.x, y, b.z); g.rotation.y = opts.rot || rand() * 0.6 - 0.3;
  const wallCols = [0xe8d9b8, 0xdfc9a3, 0xd9cfc0, 0xe3cfae];
  const wallM = mat(opts.stone ? 0x9a948a : wallCols[Math.floor(rand() * 4)], 0.95);
  const roofM = mat(opts.roof || [0x8a5a3c, 0x7a4a5e, 0x51607e, 0x9a6a44][Math.floor(rand() * 4)], 0.9);
  const H = opts.h || 3.4;
  box(b.w, H, b.d, wallM, 0, H / 2, 0, g);
  // timber beams
  const beamM = mat(0x6b4a2f, 1);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(0.22, H, 0.22, beamM, sx * (b.w / 2 - 0.1), H / 2, sz * (b.d / 2 - 0.1), g);
  box(b.w + 0.1, 0.24, b.d + 0.1, beamM, 0, H - 0.15, 0, g);
  // roof prism
  const roof = new THREE.Mesh(prismGeo(b.w + 1.1, 2.1, b.d + 1.1), roofM);
  roof.position.y = H; roof.castShadow = true; roof.receiveShadow = true; g.add(roof);
  // door + warm windows
  box(1.0, 1.9, 0.14, mat(0x5a3d24, 1), (rand() - .5) * b.w * 0.4, 0.95, b.d / 2 + 0.04, g);
  const winM = mat(0xffc46a, 0.4, 0, 0xffa83c, opts.dark ? 0.12 : 1.25);
  lampMats.push(winM);
  for (let i = 0; i < 3; i++) box(0.62, 0.8, 0.1, winM, (rand() - .5) * (b.w - 1.6), 1.7 + rand(), b.d / 2 + 0.05, g);
  if (opts.chimney !== false && rand() < 0.7) box(0.5, 1.2, 0.5, mat(0x8a8378, 1), b.w * 0.28, H + 1.4, 0, g);
  scene.add(g);
  return g;
}
for (const b of BUILDINGS) {
  if (b.kind === 'house') makeHouse(b, { dark: b.z < -20 && b.x < 30, stone: b.x > 40 });
  else if (b.kind === 'towerHouse') makeHouse(b, { h: 5.2, roof: 0x51607e });
  else if (b.kind === 'hall') makeHouse(b, { h: 5.4, stone: true, roof: 0x6a2f3a });
  else if (b.kind === 'market') makeHouse(b, { h: 3.2, roof: 0xb45a34 });
  else if (b.kind === 'pillar') {
    const g = new THREE.Group(); g.position.set(b.x, heightAt(b.x, b.z), b.z);
    const sm = mat(0x9a9486, 1);
    cyl(0.85, 1.0, 1.1, sm, 0, 0.55, 0, g, 8);
    const hgt = 2.6 + rand() * 2.4; cyl(0.55, 0.68, hgt, sm, 0, 1.1 + hgt / 2, 0, g, 8);
    box(1.5, 0.5, 1.5, sm, 0, 1.35 + hgt, 0, g);
    if (rand() < 0.6) { const cr = box(0.5, 0.5, 0.5, mat(0x6fe8dc, 0.3, 0, 0x2a9a94, 1.6), 1.4, 0.4, 0.6, g); cr.rotation.set(0.4, 0.7, 0.2); }
    scene.add(g);
  }
}
// Bell tower (mission landmark) at (-12,-40)
const bellCrystal = (() => {
  const g = new THREE.Group(); const y = heightAt(-12, -40); g.position.set(-12, y, -40);
  const stone = mat(0xa39a8a, 1), dark = mat(0x2c2a33, 1);
  box(5.4, 10.5, 5.4, stone, 0, 5.25, 0, g);
  box(6.0, 0.7, 6.0, stone, 0, 10.7, 0, g);
  // belfry openings (dark insets) + bell
  for (const [rx, ry, w, h] of [[0, 8.6, 2.2, 2.6]]) box(w, h, 0.2, dark, rx, ry, 2.74, g);
  box(0.2, 2.6, 2.2, dark, 2.74, 8.6, 0, g); box(0.2, 2.6, 2.2, dark, -2.74, 8.6, 0, g);
  const bell = new THREE.Group(); bell.position.set(0, 9.3, 0); g.add(bell);
  const bellM = mat(0xd8a83c, 0.35, 0.85, 0x442a00, 0.5);
  cyl(0.35, 0.5, 0.5, bellM, 0, 0.35, 0, bell, 10);
  cyl(0.5, 0.95, 1.0, bellM, 0, -0.25, 0, bell, 12);
  sph(0.22, bellM, 0, -0.85, 0, bell);
  const spire = cone(4.4, 4.6, mat(0x51607e, 0.9), 0, 13.3, 0, g, 4); spire.rotation.y = Math.PI / 4;
  // door + the Bell Shard crystal at its base (mission finale interact point)
  box(1.3, 2.4, 0.18, mat(0x4a3220, 1), 0, 1.2, 2.74, g);
  const shard = new THREE.Mesh(new THREE.OctahedronGeometry(0.55), mat(0xffd98a, 0.25, 0.4, 0xffb33c, 2.2));
  shard.position.set(0, 1.5, 3.6); shard.castShadow = true; g.add(shard);
  scene.add(g);
  return shard;
})();
// Town walls with south gate (gap at x 60..72, z -28)
{
  const wallM = mat(0x8f8a80, 1), trimM = mat(0x6f6a60, 1);
  const seg = (x, z, w, d) => { box(w, 4.4, d, wallM, x, heightAt(x, z) + 2.2, z, scene); box(w, 0.5, d + 0.3, trimM, x, heightAt(x, z) + 4.6, z, scene); };
  seg(51, -28, 18, 1.4); seg(81, -28, 18, 1.4);           // south with gate gap 60..72
  seg(66, -76, 49, 1.4);                                    // north
  seg(42, -52, 1.4, 49); seg(90, -52, 1.4, 49);             // west / east
  for (const [x, z] of [[42, -76], [90, -76], [42, -28], [90, -28], [60, -28], [72, -28]]) {
    const g = new THREE.Group(); g.position.set(x, heightAt(x, z), z);
    cyl(1.9, 2.2, 6.4, wallM, 0, 3.2, 0, g, 10);
    cone(2.6, 2.2, mat(0x51607e, 0.9), 0, 7.5, 0, g, 10);
    scene.add(g);
  }
  // gate beam + royal banner
  box(13, 0.8, 1.2, mat(0x6b4a2f, 1), 66, heightAt(66, -28) + 4.9, -28, scene);
  const banner = box(1.6, 3.2, 0.08, mat(0x8a2432, 0.9, 0, 0x330008), 66, heightAt(66, -28) + 3.2, -27.4, scene);
  banner.name = 'gateBanner';
  // market stalls near gate inside
  for (const [x, z, c] of [[58, -36, 0xb45a34], [74, -36, 0x51607e], [66, -44, 0x7a8a4a]]) {
    const g = new THREE.Group(); g.position.set(x, heightAt(x, z), z); g.rotation.y = rand() * 6.28;
    box(3.2, 0.9, 1.6, mat(0x8a6a44, 1), 0, 0.75, 0, g);
    for (const [px, pz] of [[-1.8, -1], [1.8, -1], [-1.8, 1], [1.8, 1]]) cyl(0.07, 0.07, 2.6, mat(0x6b4a2f, 1), px, 1.3, pz, g, 6);
    const can = cone(2.9, 1.1, mat(c, 0.9), 0, 3.0, 0, g, 4); can.rotation.y = Math.PI / 4; can.scale.z = 0.72;
    for (let i = 0; i < 5; i++) sph(0.16, mat([0xe8643c, 0xf2b23e, 0x7ab87a, 0xc44a6a][i % 4], 0.7), -1.2 + i * 0.6, 1.32, (rand() - .5) * 0.8, g, 8, 6);
    scene.add(g);
  }
}
// fences & clutter in village
for (let i = 0; i < 26; i++) {
  const x = -12 + (rand() - .5) * 52, z = -38 + (rand() - .5) * 44;
  if (rand() < 0.5) { const f = box(2.2, 0.9, 0.12, mat(0x7a5f42, 1), x, heightAt(x, z) + 0.45, z, scene); f.rotation.y = rand() * 6.28; f.rotation.z = (rand() - .5) * 0.3; }
  else { const b = box(0.8, 0.8, 0.8, mat(0x8a6a44, 1), x, heightAt(x, z) + 0.4, z, scene); b.rotation.y = rand(); }
}
// street lamps
const lampHeads = [];
for (const [x, z] of [[60, -30], [72, -30], [52, -52], [80, -52], [66, -66], [-6, -32], [-18, -44], [4, 78], [-6, 88], [44, 50]]) {
  const g = new THREE.Group(); g.position.set(x, heightAt(x, z), z);
  cyl(0.07, 0.1, 3.0, mat(0x2e2c38, 0.6, 0.6), 0, 1.5, 0, g, 7);
  const hm = mat(0xffd98a, 0.4, 0, 0xffb33c, 0.2); lampMats.push(hm); lampHeads.push(hm);
  const head = sph(0.24, hm, 0, 3.15, 0, g, 10, 8);
  cone(0.42, 0.3, mat(0x2e2c38, 0.6, 0.6), 0, 3.45, 0, g, 8);
  scene.add(g);
}
// survivor camp
const campfireLight = new THREE.PointLight(0xff9540, 2.2, 22, 1.6);
let campfireFlames = [];
{
  const g = new THREE.Group(); g.position.set(0, heightAt(0, 82), 82);
  for (let i = 0; i < 9; i++) { const a = i / 9 * Math.PI * 2; const r = 1.15; const s = sph(0.28, mat(0x7d766c, 1), Math.cos(a) * r, 0.16, Math.sin(a) * r, g, 7, 6); }
  for (let i = 0; i < 5; i++) { const l = cyl(0.09, 0.11, 1.3, mat(0x5a3d24, 1), 0, 0.22, 0, g, 7); l.rotation.z = Math.PI / 2.3; l.rotation.y = i * 1.26; }
  const f1 = cone(0.55, 1.5, new THREE.MeshBasicMaterial({ color: 0xff8a3c, transparent: true, opacity: 0.85 }), 0, 0.85, 0, g, 8);
  const f2 = cone(0.32, 1.0, new THREE.MeshBasicMaterial({ color: 0xffd34d, transparent: true, opacity: 0.95 }), 0.08, 0.75, 0.05, g, 8);
  f1.castShadow = f2.castShadow = false; campfireFlames = [f1, f2];
  campfireLight.position.set(0, 1.6, 0); g.add(campfireLight);
  // cooking tripod + pot
  for (let i = 0; i < 3; i++) { const a = i / 3 * Math.PI * 2; const leg = cyl(0.04, 0.04, 1.9, mat(0x3a3630, 0.5, 0.7), Math.cos(a) * 0.55, 0.85, Math.sin(a) * 0.55, g, 6); leg.rotation.z = Math.cos(a) * 0.35; leg.rotation.x = -Math.sin(a) * 0.35; }
  cyl(0.34, 0.28, 0.4, mat(0x3c3f4a, 0.4, 0.8), 0, 1.15, 0, g, 10);
  scene.add(g);
  // tents
  for (const [x, z, c, ry] of [[-7, 76, 0xc98a5a, 0.6], [8, 88, 0x7a9a6a, -0.8], [-9, 88, 0xb47a5a, 2.4]]) {
    const t = new THREE.Group(); t.position.set(x, heightAt(x, z), z); t.rotation.y = ry;
    const body = cone(2.3, 2.6, mat(c, 1), 0, 1.3, 0, t, 8); body.scale.z = 1.25;
    box(0.9, 1.4, 0.1, mat(0x3a2c1e, 1), 0, 0.7, 2.75, t);
    scene.add(t);
  }
  // banner pole
  const bp = new THREE.Group(); bp.position.set(3.5, heightAt(3.5, 79), 79);
  cyl(0.07, 0.1, 4.2, mat(0x6b4a2f, 1), 0, 2.1, 0, bp, 7);
  const flag = box(1.5, 0.85, 0.06, mat(0xe8643c, 0.9, 0, 0x551800, 0.4), 0.78, 3.7, 0, bp);
  flag.name = 'campFlag';
  const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.3), mat(0xffb33c, 0.3, 0.3, 0xff8a20, 2));
  gem.position.y = 4.5; bp.add(gem);
  scene.add(bp);
  shafts.forEach(s => {});
}
// second smaller campfire in Ashwick
{
  const g = new THREE.Group(); g.position.set(-6, heightAt(-6, -34), -34);
  for (let i = 0; i < 7; i++) { const a = i / 7 * Math.PI * 2; sph(0.24, mat(0x6f6a60, 1), Math.cos(a), 0.14, Math.sin(a), g, 7, 6); }
  const f = cone(0.4, 1.1, new THREE.MeshBasicMaterial({ color: 0xff8a3c, transparent: true, opacity: 0.8 }), 0, 0.65, 0, g, 8); f.castShadow = false;
  campfireFlames.push(f);
  scene.add(g);
}

// ───────────────────────── character & monster factories ─────────────────────────
function makeGlowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const gr = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gr; ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); return t;
}
const glowTex = makeGlowTexture();
function nameSprite(text, colorCss) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 56;
  const ctx = c.getContext('2d');
  ctx.font = 'bold 30px Georgia'; ctx.textAlign = 'center';
  ctx.strokeStyle = 'rgba(0,0,0,0.85)'; ctx.lineWidth = 6; ctx.strokeText(text, 128, 38);
  ctx.fillStyle = colorCss; ctx.fillText(text, 128, 38);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  sp.scale.set(2.6, 0.57, 1);
  return sp;
}
function makeSword(scale = 1, glowCol = 0x000000) {
  const g = new THREE.Group();
  box(0.09 * scale, 0.95 * scale, 0.035, mat(0xc8ccd8, 0.25, 0.9, glowCol, glowCol ? 0.7 : 0), 0, 0.62 * scale, 0, g);
  box(0.34 * scale, 0.07, 0.09, mat(0xd8a83c, 0.35, 0.8), 0, 0.14 * scale, 0, g);
  cyl(0.045, 0.05, 0.26 * scale, mat(0x5a3d24, 0.9), 0, -0.02, 0, g, 7);
  sph(0.07, mat(0xe8643c, 0.4, 0.3, 0xaa2c00, 0.8), 0, -0.2 * scale, 0, g, 8, 6);
  return g;
}
function makeStaff() {
  const g = new THREE.Group();
  cyl(0.035, 0.05, 1.65, mat(0x6b4a2f, 0.9), 0, 0.55, 0, g, 7);
  const orb = new THREE.Mesh(new THREE.OctahedronGeometry(0.17), mat(0xffc46a, 0.3, 0.2, 0xff9a20, 2.2));
  orb.position.y = 1.5; orb.castShadow = true; g.add(orb);
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffb050, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false }));
  spr.scale.set(0.9, 0.9, 1); spr.position.y = 1.5; g.add(spr);
  g.userData.orb = orb; g.userData.glow = spr;
  return g;
}
// Stylised animated-film humanoid: cloak/scarf/hair/weapon arm rigs.
function makeHumanoid(o = {}) {
  const cloak = o.cloak ?? 0xe8643c, armor = o.armor ?? null, scale = o.scale || 1;
  const root = new THREE.Group();
  const bodyM = mat(armor ?? cloak, o.metal ? 0.45 : 0.95, o.metal ? 0.75 : 0);
  const darkM = mat(new THREE.Color(armor ?? cloak).multiplyScalar(0.62).getHex(), 0.95);
  const skinM = mat(o.skin ?? 0xf2c89b, 0.65);
  // legs with hip pivots
  const mkLeg = sx => {
    const hip = new THREE.Group(); hip.position.set(sx * 0.17, 0.92, 0); root.add(hip);
    const leg = cyl(0.09, 0.11, 0.85, mat(0x4a3a2c, 1), 0, -0.42, 0, hip, 8);
    box(0.17, 0.11, 0.3, mat(0x3a2c1e, 0.9), 0, -0.86, 0.07, hip);
    return hip;
  };
  const legL = mkLeg(-1), legR = mkLeg(1);
  // torso / cloak (tapered)
  const torso = new THREE.Group(); torso.position.y = 0.92; root.add(torso);
  const chest = cyl(0.27, 0.42, 0.78, bodyM, 0, 0.39, 0, torso, 12);
  const skirt = cone(0.5, 0.55, darkM, 0, 0.02, 0, torso, 12); skirt.rotation.x = Math.PI; skirt.position.y = 0.22;
  if (armor) { // breastplate + pauldrons
    sph(0.3, bodyM, 0, 0.52, 0.06, torso, 12, 10).scale.set(1.15, 0.95, 0.9);
    sph(0.2, bodyM, -0.42, 0.66, 0, torso, 10, 8); sph(0.2, bodyM, 0.42, 0.66, 0, torso, 10, 8);
  }
  // head group
  const headG = new THREE.Group(); headG.position.y = 1.72; torso.add(headG);
  const skin = sph(0.27, skinM, 0, 0.16, 0, headG, 16, 12);
  if (o.helmet) {
    const helmM = mat(0x8a90a4, 0.35, 0.85);
    cyl(0.29, 0.31, 0.34, helmM, 0, 0.3, 0, headG, 12);
    sph(0.29, helmM, 0, 0.42, 0, headG, 12, 8).scale.y = 0.62;
    box(0.4, 0.1, 0.06, mat(0x1c1e26, 0.6, 0.4), 0, 0.2, 0.27, headG);
    if (o.horns) { for (const s of [-1, 1]) { const h = cone(0.09, 0.55, mat(0xd8d2c2, 0.7), s * 0.34, 0.48, 0, headG, 7); h.rotation.z = -s * 0.9; } }
    if (o.plume) box(0.09, 0.5, 0.42, mat(0xb43a3a, 0.9), 0, 0.62, -0.12, headG);
    if (o.glowEyes) for (const s of [-1, 1]) sph(0.045, mat(0xff3c1e, 0.4, 0, 0xff2200, 3), s * 0.11, 0.22, 0.27, headG, 6, 5);
  } else {
    // hair cap + face
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.295, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), mat(o.hair ?? 0x5a3d24, 0.95));
    hair.position.set(0, 0.2, -0.02); hair.castShadow = true; headG.add(hair);
    sph(0.1, mat(o.hair ?? 0x5a3d24, 0.95), 0, 0.05, -0.24, headG, 8, 7).scale.y = 1.5;
    for (const s of [-1, 1]) sph(0.038, mat(0x241a12, 0.4), s * 0.1, 0.18, 0.255, headG, 6, 5);
    sph(0.05, mat(0xe8a87a, 0.7), 0, 0.09, 0.27, headG, 6, 5);
    if (o.hood) { const hd = cone(0.38, 0.62, darkM, 0, 0.36, -0.08, headG, 10); hd.rotation.x = -0.28; }
  }
  // scarf
  const scarf = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.09, 8, 14), mat(o.scarf ?? 0xf2e3c2, 0.95));
  scarf.position.y = 0.86; scarf.rotation.x = Math.PI / 2.15; scarf.castShadow = true; torso.add(scarf);
  // arms with shoulder pivots
  const mkArm = sx => {
    const sh = new THREE.Group(); sh.position.set(sx * 0.4, 0.68, 0); torso.add(sh);
    cyl(0.085, 0.1, 0.62, bodyM, 0, -0.3, 0, sh, 8);
    sph(0.09, skinM, 0, -0.64, 0, sh, 8, 7);
    return sh;
  };
  const armL = mkArm(-1), armR = mkArm(1);
  // weapon in right hand
  const handG = new THREE.Group(); handG.position.set(0, -0.66, 0); armR.add(handG);
  let weapon = null;
  if (o.weapon === 'greatsword') { weapon = makeSword(1.55, o.glowEyes ? 0x7a1e00 : 0); handG.add(weapon); weapon.rotation.x = Math.PI; }
  else if (o.weapon === 'sword') { weapon = makeSword(1); handG.add(weapon); weapon.rotation.x = Math.PI * 0.92; }
  else { weapon = makeStaff(); handG.add(weapon); weapon.position.y = 0.35; weapon.rotation.x = 0.12; }
  if (o.shield) { const sh2 = box(0.62, 0.85, 0.09, mat(0x9a4a3a, 0.5, 0.5), -0.1, -0.35, 0.22, armL); box(0.2, 0.2, 0.06, mat(0xd8a83c, 0.35, 0.8), -0.1, -0.35, 0.28, armL); }
  if (o.cape) { const cp = box(0.72, 1.25, 0.07, mat(0x5e1f28, 1), 0, 0.15, -0.3, torso); cp.rotation.x = 0.14; cp.name = 'cape'; }
  root.scale.setScalar(scale);
  const mats = [];
  root.traverse(m => { if (m.isMesh && m.material && m.material.emissive) mats.push({ m: m.material, e: m.material.emissive.getHex(), i: m.material.emissiveIntensity }); });
  return { group: root, legL, legR, armL, armR, headG, torso, weapon, mats, kind: 'humanoid' };
}
function makeThornback() {
  const root = new THREE.Group();
  const furM = mat(0x6a563e, 1), darkM = mat(0x4c3a28, 1), mossM = mat(0x4a7a3c, 1);
  const body = sph(1.25, furM, 0, 1.85, 0, root, 16, 12); body.scale.set(1.25, 1.05, 1.65);
  const belly = sph(0.95, mat(0x9a8668, 1), 0, 1.3, 0.35, root, 12, 10); belly.scale.set(1.05, 0.8, 1.3);
  // moss patches
  for (let i = 0; i < 5; i++) { const p = sph(0.42, mossM, (rand() - .5) * 1.7, 2.65 + rand() * 0.4, (rand() - .5) * 2.4, root, 8, 6); p.scale.y = 0.45; }
  // head
  const headG = new THREE.Group(); headG.position.set(0, 1.95, 2.05); root.add(headG);
  const skull = sph(0.72, furM, 0, 0, 0.1, headG, 14, 10); skull.scale.set(1, 0.9, 1.05);
  const snout = box(0.85, 0.55, 0.9, darkM, 0, -0.18, 0.75, headG); snout.rotation.x = 0.12;
  box(0.7, 0.22, 0.6, mat(0x6e4a3a, 1), 0, -0.5, 0.8, headG); // jaw
  for (const s of [-1, 1]) {
    const horn = cone(0.2, 1.5, mat(0xd8cdb2, 0.65), s * 0.72, 0.55, -0.1, headG, 8);
    horn.rotation.z = -s * 1.85; horn.rotation.x = 0.35;
    const horn2 = cone(0.13, 0.85, mat(0xd8cdb2, 0.65), s * 0.5, -0.45, 0.45, headG, 7);
    horn2.rotation.z = -s * 2.2;
    sph(0.13, mat(0xffb33c, 0.4, 0, 0xff9a00, 2.6), s * 0.42, 0.18, 0.62, headG, 8, 6);
    sph(0.11, mat(0x241a12, 0.5), s * 0.2, -0.05, 1.18, headG, 7, 6);
  }
  const crownStub = cone(0.22, 0.7, mat(0xb8a888, 0.7), 0, 0.72, -0.2, headG, 7); crownStub.rotation.x = -0.5;
  // thorn spikes along spine
  for (let i = 0; i < 7; i++) {
    const z = 1.5 - i * 0.52, hgt = 1.05 - Math.abs(i - 2.5) * 0.13;
    const sp = cone(0.2, hgt, mat(0x8a7a5c, 0.8), 0, 3.0 + (i < 3 ? 0.18 : -i * 0.05), z, root, 7);
    sp.rotation.x = -0.35 - i * 0.06;
    if (i % 2 === 0) for (const s of [-1, 1]) { const sp2 = cone(0.13, hgt * 0.6, mat(0x77664e, 0.8), s * 0.55, 2.8, z - 0.2, root, 6); sp2.rotation.z = -s * 0.5; }
  }
  // legs (hip pivots)
  const legs = [];
  for (const [lx, lz] of [[-0.85, 1.1], [0.85, 1.1], [-0.9, -1.25], [0.9, -1.25]]) {
    const hip = new THREE.Group(); hip.position.set(lx, 1.35, lz); root.add(hip);
    cyl(0.26, 0.2, 1.25, darkM, 0, -0.6, 0, hip, 9);
    box(0.5, 0.28, 0.68, mat(0x3e2f20, 1), 0, -1.24, 0.1, hip);
    for (let c = -1; c <= 1; c++) cone(0.07, 0.3, mat(0xd8cdb2, 0.6), c * 0.15, -1.28, 0.48, hip, 5).rotation.x = Math.PI / 2.4;
    legs.push(hip);
  }
  // tail
  const tail = new THREE.Group(); tail.position.set(0, 2.0, -2.0); root.add(tail);
  const t1 = cone(0.34, 1.6, darkM, 0, -0.3, -0.7, tail, 8); t1.rotation.x = -2.2;
  const t2 = cone(0.2, 1.2, darkM, 0, -0.85, -1.5, tail, 7); t2.rotation.x = -2.6;
  cone(0.24, 0.7, mat(0x8a7a5c, 0.8), 0, -1.35, -1.9, tail, 7).rotation.x = -2.2;
  const mats = [];
  root.traverse(m => { if (m.isMesh && m.material && m.material.emissive) mats.push({ m: m.material, e: m.material.emissive.getHex(), i: m.material.emissiveIntensity }); });
  return { group: root, headG, legs, tail, mats, kind: 'thornback' };
}
function makeWraith() {
  const root = new THREE.Group();
  const robeM = new THREE.MeshStandardMaterial({ color: 0x6a5a92, roughness: 0.9, transparent: true, opacity: 0.94, emissive: 0x241a3e, emissiveIntensity: 0.7 });
  const robe = cyl(0.34, 0.95, 2.0, robeM, 0, 1.15, 0, root, 12);
  // tattered skirt points
  for (let i = 0; i < 7; i++) { const a = i / 7 * Math.PI * 2; const t = cone(0.16, 0.75, robeM, Math.cos(a) * 0.78, 0.05, Math.sin(a) * 0.78, root, 5); t.rotation.x = Math.PI; }
  const headG = new THREE.Group(); headG.position.y = 2.45; root.add(headG);
  sph(0.36, mat(0xd9cfe8, 0.7, 0, 0x4a3a6e, 0.5), 0, 0, 0, headG, 14, 10);
  cone(0.4, 0.8, mat(0x241e33, 1), 0, 0.38, -0.08, headG, 10).rotation.x = -0.35;
  for (const s of [-1, 1]) {
    const eye = sph(0.09, mat(0xc49aff, 0.4, 0, 0x9a4aff, 3.2), s * 0.14, 0.02, 0.32, headG, 8, 6);
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xa060ff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
    spr.scale.set(0.55, 0.55, 1); spr.position.set(s * 0.14, 0.02, 0.36); headG.add(spr);
  }
  const arms = [];
  for (const s of [-1, 1]) {
    const sh = new THREE.Group(); sh.position.set(s * 0.42, 1.95, 0); root.add(sh);
    cyl(0.07, 0.13, 1.15, robeM, 0, -0.55, 0, sh, 8);
    for (let f = 0; f < 3; f++) { const fin = cyl(0.02, 0.035, 0.4, mat(0xd9cfe8, 0.7), (f - 1) * 0.09, -1.25, 0.04, sh, 5); fin.rotation.z = (f - 1) * 0.3; }
    arms.push(sh);
  }
  // chest glow core
  const core = sph(0.17, mat(0xc49aff, 0.4, 0, 0x9a4aff, 2.4), 0, 1.75, 0.3, root, 10, 8);
  const mats = [];
  root.traverse(m => { if (m.isMesh && m.material && m.material.emissive) mats.push({ m: m.material, e: m.material.emissive.getHex(), i: m.material.emissiveIntensity }); });
  return { group: root, headG, arms, robe, mats, kind: 'wraith' };
}
function makeHpBar(w, yOff, color = 0x7ae07a) {
  const g = new THREE.Group();
  const bg = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 0.13), new THREE.MeshBasicMaterial({ color: 0x141018, transparent: true, opacity: 0.75, depthWrite: false }));
  const fg = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 0.13), new THREE.MeshBasicMaterial({ color, depthWrite: false }));
  fg.position.z = 0.01;
  g.add(bg); g.add(fg); g.position.y = yOff; g.visible = false;
  g.userData = { fg, w, bg };
  return g;
}
function setHpBar(bar, ratio) {
  bar.visible = ratio < 1;
  const w = bar.userData.w;
  bar.userData.fg.scale.x = Math.max(0.001, ratio);
  bar.userData.fg.position.x = -(1 - ratio) * w / 2;
}

// ───────────────────────── particles ─────────────────────────
const bursts = [];
function spawnBurst(x, y, z, color, count = 22, speed = 4, life = 0.7, size = 0.16, gravity = -3) {
  const pos = new Float32Array(count * 3), vel = [];
  for (let i = 0; i < count; i++) {
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
    const th = rand() * Math.PI * 2, ph = Math.acos(rand() * 2 - 1), sp = speed * (0.3 + rand() * 0.7);
    vel.push([Math.sin(ph) * Math.cos(th) * sp, Math.cos(ph) * sp + speed * 0.25, Math.sin(ph) * Math.sin(th) * sp]);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const m = new THREE.PointsMaterial({ color, size, transparent: true, opacity: 1, depthWrite: false, blending: THREE.AdditiveBlending, map: glowTex });
  const pts = new THREE.Points(g, m); scene.add(pts);
  bursts.push({ pts, vel, life, age: 0, gravity, count });
}
function stepBursts(dt) {
  for (let i = bursts.length - 1; i >= 0; i--) {
    const b = bursts[i]; b.age += dt;
    const pos = b.pts.geometry.attributes.position;
    for (let j = 0; j < b.count; j++) {
      b.vel[j][1] += b.gravity * dt;
      pos.setXYZ(j, pos.getX(j) + b.vel[j][0] * dt, pos.getY(j) + b.vel[j][1] * dt, pos.getZ(j) + b.vel[j][2] * dt);
    }
    pos.needsUpdate = true;
    b.pts.material.opacity = clamp(1 - b.age / b.life, 0, 1);
    if (b.age >= b.life) { scene.remove(b.pts); b.pts.geometry.dispose(); b.pts.material.dispose(); bursts.splice(i, 1); }
  }
}
// ambient particles around the camera (fireflies/pollen + snow)
function makeAmbient(count, color, size, opacity) {
  const pos = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) { pos[i * 3] = (rand() - .5) * 90; pos[i * 3 + 1] = rand() * 14; pos[i * 3 + 2] = (rand() - .5) * 90; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const m = new THREE.PointsMaterial({ color, size, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending, map: glowTex });
  const pts = new THREE.Points(g, m); scene.add(pts);
  return pts;
}
const fireflies = makeAmbient(220, 0xd8ff9a, 0.22, 0.0);
const snowPts = makeAmbient(420, 0xffffff, 0.14, 0.0);
const pollen = makeAmbient(160, 0xffe9a8, 0.1, 0.55);
function stepAmbient(pts, dt, cx, cy, cz, fallSpeed, sway) {
  const pos = pts.geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    y -= fallSpeed * dt * (0.6 + (i % 5) * 0.12);
    x += Math.sin(performance.now() * 0.001 + i) * sway * dt;
    // wrap around centre in a 90m box
    if (x - cx > 45) x -= 90; if (x - cx < -45) x += 90;
    if (z - cz > 45) z -= 90; if (z - cz < -45) z += 90;
    if (y < cy - 1) y = cy + 13; if (y > cy + 15) y = cy + 1;
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
}

// ───────────────────────── first-person rig ─────────────────────────
const fpRig = new THREE.Group();
{
  const armG = new THREE.Group(); armG.name = 'fpArm';
  // sleeve + forearm + hand
  const sleeve = cyl(0.055, 0.075, 0.34, mat(0xe8643c, 0.95), 0, -0.05, 0.05, armG, 10);
  sleeve.rotation.x = 1.15;
  const fore = cyl(0.04, 0.052, 0.3, mat(0xf2c89b, 0.65), 0, -0.2, -0.16, armG, 10);
  fore.rotation.x = 1.25;
  sph(0.055, mat(0xf2c89b, 0.65), 0, -0.3, -0.3, armG, 10, 8);
  const staff = makeStaff(); staff.position.set(0.02, -0.32, -0.34); staff.rotation.x = 0.25; armG.add(staff);
  const sword = makeSword(0.95); sword.position.set(0.02, -0.3, -0.32); sword.rotation.x = Math.PI + 0.5; sword.visible = false; armG.add(sword);
  armG.userData = { staff, sword };
  armG.position.set(0.38, -0.34, -0.55);
  fpRig.add(armG);
  fpRig.visible = false;
  scene.add(fpRig);
  camera.add(fpRig);
}

// ───────────────────────── entity pools ─────────────────────────
const playerEnts = new Map(), monsterEnts = new Map(), guardEnts = new Map();
const nodeEnts = new Map(), dropEnts = new Map(), projEnts = new Map();
const ELEMENT_COLORS = { fire: 0xff7a2a, frost: 0x7ad4ff, lightning: 0xc9a2ff, shadow: 0xa06aff, physical: 0xffe9b8, heal: 0x7aff9a };

function entBase(parts, barW, barY, barColor) {
  const bar = makeHpBar(barW, barY, barColor);
  parts.group.add(bar);
  return { ...parts, bar, tx: 0, ty: 0, tz: 0, tyaw: 0, speedNow: 0, animT: rand() * 5, lastState: '', atkPhase: 1, castPhase: 1, deadT: 0, hpRatio: 1, flashNow: false };
}
function syncPlayers(list, selfId) {
  const seen = new Set();
  for (const p of list) {
    seen.add(p.id);
    let e = playerEnts.get(p.id);
    if (!e) {
      const parts = makeHumanoid({ cloak: p.color, scarf: 0xf2e3c2, weapon: 'staff', hood: true, hair: 0x4a3220 });
      const label = nameSprite(p.name, '#' + new THREE.Color(p.color).getHexString());
      label.position.y = 2.85; parts.group.add(label);
      e = entBase(parts, 1.5, 2.55, 0x7ae07a);
      e.tx = p.x; e.ty = p.y; e.tz = p.z; e.tyaw = p.yaw;
      e.group.position.set(p.x, p.y, p.z);
      scene.add(e.group);
      playerEnts.set(p.id, e);
    }
    e.tx = p.x; e.ty = p.y; e.tz = p.z; e.tyaw = p.yaw; e.targetPitch = p.pitch;
    e.netState = p.anim; e.downed = p.downed; e.crouchNow = p.crouch; e.hpRatio = p.hp / p.maxHp;
    e.name = p.name; e.color = p.color;
    if (p.id === selfId) e.isSelf = true;
  }
  for (const [id, e] of playerEnts) if (!seen.has(id)) { scene.remove(e.group); playerEnts.delete(id); }
}
function syncMonsters(list) {
  const seen = new Set();
  for (const m of list) {
    seen.add(m.id);
    let e = monsterEnts.get(m.id);
    if (!e) {
      let parts;
      if (m.kind === 'thornback') parts = makeThornback();
      else if (m.kind === 'wraith') parts = makeWraith();
      else parts = makeHumanoid({ armor: 0x3a4054, cloak: 0x3a4054, scale: 1.22, helmet: true, horns: true, glowEyes: true, weapon: 'greatsword', cape: true, shield: true, metal: true, skin: 0xb8b0a0 });
      const lab = nameSprite(m.name + (m.quest ? ' ✦' : ''), '#ffb0a0');
      lab.position.y = m.kind === 'thornback' ? 5.6 : m.kind === 'wraith' ? 4.6 : 3.9;
      lab.scale.set(3.4, 0.74, 1);
      parts.group.add(lab);
      e = entBase(parts, m.kind === 'thornback' ? 3.6 : 2.0, m.kind === 'thornback' ? 5.0 : m.kind === 'wraith' ? 4.15 : 3.35, 0xe8643c);
      e.kind = m.kind; e.quest = m.quest; e.weak = m.weak;
      e.tx = m.x; e.ty = m.y; e.tz = m.z; e.tyaw = m.yaw;
      e.group.position.set(m.x, m.y, m.z);
      // burning flame sprite
      const fl = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xff8a3c, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
      fl.scale.set(2.4, 2.8, 1); fl.position.y = m.kind === 'thornback' ? 3.2 : 2.2; fl.visible = false;
      e.group.add(fl); e.flame = fl;
      scene.add(e.group);
      monsterEnts.set(m.id, e);
    }
    e.tx = m.x; e.ty = m.y; e.tz = m.z; e.tyaw = m.yaw;
    e.netState = m.state; e.dead = m.dead; e.flashNow = m.flash; e.hpRatio = m.hp / m.maxHp;
    e.burning = m.burning;
    if (e.flame) e.flame.visible = m.burning && !m.dead;
  }
  for (const [id, e] of monsterEnts) if (!seen.has(id)) { scene.remove(e.group); monsterEnts.delete(id); }
}
function syncGuards(list) {
  const seen = new Set();
  for (const gd of list) {
    seen.add(gd.id);
    let e = guardEnts.get(gd.id);
    if (!e) {
      const parts = makeHumanoid({ armor: 0x5a6478, cloak: 0x5a6478, helmet: true, plume: true, weapon: 'sword', metal: true, skin: 0xe8b88a, scarf: 0x8a2432 });
      e = entBase(parts, 1.5, 2.6, 0xe8b23c);
      e.tx = gd.x; e.ty = gd.y; e.tz = gd.z; e.tyaw = gd.yaw;
      e.group.position.set(gd.x, gd.y, gd.z);
      scene.add(e.group);
      guardEnts.set(gd.id, e);
    }
    e.tx = gd.x; e.ty = gd.y; e.tz = gd.z; e.tyaw = gd.yaw;
    e.netState = gd.state === 'chase' ? 'chase' : 'walk'; e.dead = gd.dead; e.flashNow = gd.flash;
    e.hpRatio = gd.hp / gd.maxHp;
  }
  for (const [id, e] of guardEnts) if (!seen.has(id)) { scene.remove(e.group); guardEnts.delete(id); }
}
function makeNodeVisual(type) {
  const g = new THREE.Group();
  if (type === 'wood') {
    for (let i = 0; i < 3; i++) { const l = cyl(0.16, 0.18, 1.5, mat(0x7a5a36, 1), (i - 1) * 0.36, 0.18 + (i === 1 ? 0.3 : 0), 0, g, 8); l.rotation.z = Math.PI / 2; }
    sph(0.3, mat(0x4a7a3c, 1), -0.7, 0.3, -0.3, g, 8, 6).scale.y = 0.6;
  } else if (type === 'berry') {
    sph(0.55, mat(0x3f8a44, 1), 0, 0.5, 0, g, 10, 8).scale.y = 0.8;
    for (let i = 0; i < 7; i++) sph(0.09, mat(0xe83c5e, 0.5, 0, 0x88102c, 0.7), (rand() - .5) * 0.9, 0.45 + rand() * 0.45, (rand() - .5) * 0.9, g, 7, 6);
  } else if (type === 'herb') {
    for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2; const blade = cone(0.07, 0.65, mat(0x67e0a8, 0.6, 0, 0x1e9a5e, 1.5), Math.cos(a) * 0.2, 0.32, Math.sin(a) * 0.2, g, 6); blade.rotation.z = Math.cos(a) * 0.3; }
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0x5effb0, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
    spr.scale.set(1.7, 1.7, 1); spr.position.y = 0.5; g.add(spr);
  } else if (type === 'crystal' || type === 'questCrystal') {
    const quest = type === 'questCrystal';
    const cm = mat(quest ? 0xffd98a : 0x7ad4ff, 0.25, 0.3, quest ? 0xffb33c : 0x2a7ab8, 2.2);
    for (let i = 0; i < 3; i++) { const c = new THREE.Mesh(new THREE.OctahedronGeometry(quest ? 0.5 : 0.4), cm); c.position.set((rand() - .5) * 0.8, 0.4 + i * 0.28, (rand() - .5) * 0.8); c.rotation.set(rand(), rand(), rand()); c.castShadow = true; g.add(c); }
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: quest ? 0xffc46a : 0x6ac8ff, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false }));
    spr.scale.set(quest ? 3.2 : 2.2, quest ? 3.2 : 2.2, 1); spr.position.y = 0.8; g.add(spr);
    g.userData.spin = true;
  } else if (type === 'metal') {
    const rm = mat(0x8a8f9e, 0.45, 0.75);
    for (let i = 0; i < 3; i++) { const r = new THREE.Mesh(new THREE.DodecahedronGeometry(0.4, 0), rm); r.position.set((rand() - .5), 0.3, (rand() - .5)); r.castShadow = true; g.add(r); }
    const ore = new THREE.Mesh(new THREE.OctahedronGeometry(0.22), mat(0xd8b47a, 0.35, 0.85, 0x664400, 0.4)); ore.position.y = 0.62; g.add(ore);
  } else if (type === 'cache') {
    box(1.0, 0.75, 1.0, mat(0x8a6a44, 1), 0, 0.38, 0, g);
    box(1.08, 0.14, 1.08, mat(0x6b4a2f, 1), 0, 0.8, 0, g);
    box(0.2, 0.28, 0.08, mat(0xd8a83c, 0.35, 0.85), 0, 0.62, 0.53, g);
  } else if (type === 'water') {
    // small ring of stones at pond edge (water itself is the pond mesh)
    for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2; sph(0.26, mat(0x8b8d94, 1), Math.cos(a) * 0.9, 0.15, Math.sin(a) * 0.9, g, 7, 6); }
  }
  return g;
}
const NODE_LABELS = { wood: '🪵 Gather wood', berry: '🫐 Gather berries', herb: '🌿 Gather glowherb', crystal: '💎 Gather aether crystal', questCrystal: '🔔 Recover Bell Crystal', metal: '⛏️ Mine iron ore', water: '💧 Drink from the pond', cache: '🧰 Search supply cache (guards may notice!)' };
function syncNodes(list) {
  const seen = new Set();
  for (const n of list) {
    seen.add(n.id);
    let e = nodeEnts.get(n.id);
    if (!e) {
      const vis = makeNodeVisual(n.type);
      vis.position.set(n.x, n.y, n.z);
      vis.rotation.y = rand() * 6.28;
      scene.add(vis);
      e = { group: vis, type: n.type, x: n.x, y: n.y, z: n.z };
      nodeEnts.set(n.id, e);
    }
    e.available = n.available;
    e.group.visible = n.available;
  }
  for (const [id, e] of nodeEnts) if (!seen.has(id)) { scene.remove(e.group); nodeEnts.delete(id); }
}
function makeDropVisual(type) {
  const g = new THREE.Group();
  if (type === 'meat') { sph(0.3, mat(0xa84a3c, 0.8), 0, 0.25, 0, g, 9, 7).scale.set(1, 0.75, 1.3); const bone = cyl(0.05, 0.05, 0.5, mat(0xe8e2d2, 0.8), 0.2, 0.42, 0.15, g, 6); bone.rotation.z = 0.9; }
  else if (type === 'hide') { const h = box(0.85, 0.14, 0.7, mat(0xb08a5e, 1), 0, 0.16, 0, g); h.rotation.y = 0.5; }
  else if (type === 'essence') { const c = new THREE.Mesh(new THREE.OctahedronGeometry(0.32), mat(0xc49aff, 0.3, 0.2, 0x9a4aff, 2.4)); c.position.y = 0.5; c.castShadow = true; g.add(c); g.userData.spin = true; }
  else { const c = new THREE.Mesh(new THREE.OctahedronGeometry(0.3), mat(0xd8b47a, 0.35, 0.85)); c.position.y = 0.4; c.castShadow = true; g.add(c); g.userData.spin = true; }
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffe9a8, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false }));
  spr.scale.set(1.4, 1.4, 1); spr.position.y = 0.45; g.add(spr);
  return g;
}
function syncDrops(list) {
  const seen = new Set();
  for (const d of list) {
    seen.add(d.id);
    let e = dropEnts.get(d.id);
    if (!e) { const vis = makeDropVisual(d.type); vis.position.set(d.x, d.y, d.z); scene.add(vis); dropEnts.set(d.id, { group: vis, type: d.type }); }
  }
  for (const [id, e] of dropEnts) if (!seen.has(id)) { scene.remove(e.group); dropEnts.delete(id); }
}
const PROJ_STYLE = {
  fire: { color: 0xff7a2a, scale: 0.55, core: 0xffb050 },
  frost: { color: 0x7ad4ff, scale: 0.45, core: 0xd8f4ff },
  lightning: { color: 0xc9a2ff, scale: 0.8, core: 0xeed8ff },
  shadow: { color: 0xa06aff, scale: 0.5, core: 0xd0a8ff },
};
function syncProjectiles(list) {
  const seen = new Set();
  for (const p of list) {
    seen.add(p.id);
    let e = projEnts.get(p.id);
    if (!e) {
      const st = PROJ_STYLE[p.element] || PROJ_STYLE.fire;
      const g = new THREE.Group();
      const core = sph(st.scale * 0.42, mat(st.core, 0.4, 0, st.color, 3), 0, 0, 0, g, 10, 8);
      core.castShadow = false;
      const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: st.color, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
      spr.scale.set(st.scale * 3.2, st.scale * 3.2, 1); g.add(spr);
      g.position.set(p.x, p.y, p.z);
      scene.add(g);
      e = { group: g, lx: p.x, ly: p.y, lz: p.z, tx: p.x, ty: p.y, tz: p.z, vx: 0, vy: 0, vz: 0, lastT: performance.now(), trailT: 0, element: p.element };
      projEnts.set(p.id, e);
    }
    const now = performance.now();
    const dt = Math.max(1, now - e.lastT) / 1000;
    e.vx = (p.x - e.lx) / dt; e.vy = (p.y - e.ly) / dt; e.vz = (p.z - e.lz) / dt;
    e.lx = p.x; e.ly = p.y; e.lz = p.z; e.tx = p.x; e.ty = p.y; e.tz = p.z; e.lastT = now;
  }
  for (const [id, e] of projEnts) if (!seen.has(id)) { scene.remove(e.group); projEnts.delete(id); }
}

// ───────────────────────── animation of entities ─────────────────────────
function applyFlash(e, on) {
  if (e.flashNow === on) return; e.flashNow = on;
  for (const rec of e.mats) {
    if (!rec.m.emissive) continue;
    if (on) { rec.m.emissive.setHex(0xa51e0e); rec.m.emissiveIntensity = 1.4; }
    else { rec.m.emissive.setHex(rec.e); rec.m.emissiveIntensity = rec.i; }
  }
}
function animateHumanoid(e, dt, t) {
  if (e.baseScaleY === undefined) e.baseScaleY = e.group.scale.y;
  const st = e.netState || 'idle';
  const speedN = clamp(e.speedNow / 5, 0, 1.6);
  e.animT += dt * (2 + speedN * 7);
  const sw = Math.sin(e.animT) * 0.62 * clamp(speedN + (st === 'walk' || st === 'chase' ? 0.45 : 0), 0, 1.15);
  e.legL.rotation.x = sw; e.legR.rotation.x = -sw;
  if (st === 'attack') {
    if (e.lastState !== 'attack') e.atkPhase = 0;
    e.atkPhase = Math.min(1, e.atkPhase + dt * 3.2);
    const p = e.atkPhase;
    const raise = p < 0.35 ? -2.3 * (p / 0.35) : -2.3 + 2.9 * ((p - 0.35) / 0.65);
    e.armR.rotation.x = raise;
    e.armL.rotation.x = -sw * 0.5 - 0.4;
    e.torso.rotation.x = p > 0.35 ? 0.28 * Math.sin((p - 0.35) / 0.65 * Math.PI) : -0.08;
  } else if (st === 'cast') {
    e.armR.rotation.x = -2.5 + Math.sin(t * 9) * 0.09;
    e.armL.rotation.x = -0.7;
    e.torso.rotation.x = -0.1;
    if (e.weapon && e.weapon.userData?.glow) e.weapon.userData.glow.material.opacity = 0.95;
  } else {
    e.armR.rotation.x = -sw * 0.75 - 0.12;
    e.armL.rotation.x = sw * 0.75 - 0.12;
    e.torso.rotation.x = 0.04 * speedN;
    if (e.weapon && e.weapon.userData?.glow) e.weapon.userData.glow.material.opacity = 0.55;
  }
  if (e.crouchNow) { e.group.scale.y = (e.baseScaleY || 1) * 0.78; e.torso.rotation.x += 0.34; }
  else e.group.scale.y = e.baseScaleY || 1;
  e.headG.rotation.x = -(e.targetPitch || 0) * 0.45;
  e.headG.rotation.y = Math.sin(t * 0.6 + e.animT * 0.1) * ((st === 'idle') ? 0.22 : 0.04);
  // downed pose
  if (e.downed) { e.group.rotation.x = -Math.PI / 2.15; e.group.position.y = e.ty + 0.35; }
  else if (e.group.rotation.x !== 0) e.group.rotation.x = 0;
  e.lastState = st;
  const cape = e.group.getObjectByName('cape');
  if (cape) cape.rotation.x = 0.14 + Math.sin(t * 3 + e.animT) * 0.06 * (0.4 + speedN);
}
function animateMonster(e, dt, t) {
  const st = e.netState || 'idle';
  e.animT += dt * (2.4 + clamp(e.speedNow / 4, 0, 1.4) * 5);
  if (e.kind === 'thornback') {
    const sw = Math.sin(e.animT) * 0.5 * clamp(e.speedNow / 3.4, 0, 1);
    if (e.legs) { e.legs[0].rotation.x = sw; e.legs[3].rotation.x = sw; e.legs[1].rotation.x = -sw; e.legs[2].rotation.x = -sw; }
    if (e.headG) { e.headG.position.y = 1.95 + Math.sin(e.animT * 0.5) * 0.07; e.headG.rotation.x = st === 'attack' ? 0.5 : st === 'chase' ? 0.16 : Math.sin(t * 0.8) * 0.05; }
    if (e.tail) e.tail.rotation.y = Math.sin(t * 2.2) * 0.3;
    e.group.rotation.x = st === 'attack' ? Math.sin(clamp(e.atkPhase = Math.min(1, (e.atkPhase || 1) + dt * 1.6), 0, 1) * Math.PI) * 0.1 : 0;
    if (st === 'attack' && e.lastState !== 'attack') e.atkPhase = 0;
  } else if (e.kind === 'wraith') {
    if (e.arms) {
      const raise = st === 'cast' ? -2.1 : -0.35 + Math.sin(t * 2.1) * 0.22;
      e.arms[0].rotation.x = raise; e.arms[1].rotation.x = raise * 0.9 + Math.sin(t * 1.7) * 0.12;
      e.arms[0].rotation.z = 0.35; e.arms[1].rotation.z = -0.35;
    }
    if (e.headG) { e.headG.rotation.z = Math.sin(t * 1.3) * 0.14; e.headG.rotation.x = st === 'cast' ? 0.3 : 0.05; }
    if (e.robe) e.robe.rotation.y = Math.sin(t * 0.9) * 0.14;
  } else {
    animateHumanoid(e, dt, t);
    return;
  }
  e.lastState = st;
}
function stepEntities(dt, t) {
  const k = 1 - Math.exp(-11 * dt);
  for (const e of playerEnts.values()) {
    const px = e.group.position.x, pz = e.group.position.z;
    e.group.position.x += (e.tx - e.group.position.x) * k;
    e.group.position.z += (e.tz - e.group.position.z) * k;
    if (!e.downed) e.group.position.y += (e.ty - e.group.position.y) * k;
    e.speedNow = Math.hypot(e.group.position.x - px, e.group.position.z - pz) / Math.max(dt, 0.001);
    let dy = e.tyaw - e.group.rotation.y;
    while (dy > Math.PI) dy -= Math.PI * 2; while (dy < -Math.PI) dy += Math.PI * 2;
    e.group.rotation.y += dy * (1 - Math.exp(-12 * dt));
    if (e.baseScaleY === undefined) e.baseScaleY = e.group.scale.y;
    animateHumanoid(e, dt, t);
    if (e.bar) setHpBar(e.bar, e.hpRatio);
    if (e.bar) e.bar.lookAt(camera.position);
  }
  for (const e of monsterEnts.values()) {
    const px = e.group.position.x, pz = e.group.position.z;
    e.group.position.x += (e.tx - e.group.position.x) * k;
    e.group.position.z += (e.tz - e.group.position.z) * k;
    e.group.position.y += (e.ty - e.group.position.y) * k;
    e.speedNow = Math.hypot(e.group.position.x - px, e.group.position.z - pz) / Math.max(dt, 0.001);
    let dy = e.tyaw - e.group.rotation.y;
    while (dy > Math.PI) dy -= Math.PI * 2; while (dy < -Math.PI) dy += Math.PI * 2;
    e.group.rotation.y += dy * (1 - Math.exp(-9 * dt));
    if (e.dead) {
      e.deadT = Math.min(1, e.deadT + dt * 0.9);
      e.group.rotation.x = -e.deadT * 1.35;
      e.group.position.y = e.ty - e.deadT * 0.6;
      if (e.bar) e.bar.visible = false;
    } else {
      e.deadT = 0; e.group.rotation.x = 0;
      animateMonster(e, dt, t);
      if (e.bar) setHpBar(e.bar, e.hpRatio);
    }
    applyFlash(e, e.flashNow && !e.dead);
    if (e.flame && e.flame.visible) { const f = 2.2 + Math.sin(t * 17 + e.animT) * 0.5; e.flame.scale.set(f, f * 1.2, 1); }
    if (e.bar) e.bar.lookAt(camera.position);
  }
  for (const e of guardEnts.values()) {
    const px = e.group.position.x, pz = e.group.position.z;
    e.group.position.x += (e.tx - e.group.position.x) * k;
    e.group.position.z += (e.tz - e.group.position.z) * k;
    e.group.position.y += (e.ty - e.group.position.y) * k;
    e.speedNow = Math.hypot(e.group.position.x - px, e.group.position.z - pz) / Math.max(dt, 0.001);
    let dy = e.tyaw - e.group.rotation.y;
    while (dy > Math.PI) dy -= Math.PI * 2; while (dy < -Math.PI) dy += Math.PI * 2;
    e.group.rotation.y += dy * (1 - Math.exp(-12 * dt));
    if (e.dead) {
      e.deadT = Math.min(1, e.deadT + dt * 1.1);
      e.group.rotation.x = -e.deadT * 1.4; e.group.position.y = e.ty - e.deadT * 0.4;
    } else { e.deadT = 0; e.group.rotation.x = 0; e.netState = e.speedNow > 3.4 ? 'chase' : e.netState; animateHumanoid(e, dt, t); }
    applyFlash(e, e.flashNow && !e.dead);
    if (e.bar) { setHpBar(e.bar, e.hpRatio); e.bar.lookAt(camera.position); }
  }
  for (const e of nodeEnts.values()) {
    if (e.group.userData.spin) { e.group.rotation.y += dt * 0.8; e.group.position.y = e.y + Math.sin(t * 2 + e.x) * 0.07; }
  }
  for (const e of dropEnts.values()) {
    e.group.rotation.y += dt * 1.6;
    e.group.position.y += Math.sin(t * 3 + e.group.position.x) * 0.0006;
  }
  for (const e of projEnts.values()) {
    const ahead = clamp((performance.now() - e.lastT) / 1000, 0, 0.09);
    e.group.position.set(e.tx + e.vx * ahead, e.ty + e.vy * ahead, e.tz + e.vz * ahead);
    e.trailT -= dt;
    if (e.trailT <= 0) {
      e.trailT = 0.05;
      const st = PROJ_STYLE[e.element] || PROJ_STYLE.fire;
      spawnBurst(e.group.position.x, e.group.position.y, e.group.position.z, st.color, 3, 0.7, 0.32, 0.13, 0.5);
    }
  }
}

// ───────────────────────── day / night & atmosphere ─────────────────────────
const DAY_STOPS = [
  { t: 0.0, top: 0x0a1230, bot: 0x1c2a4e, fog: 0x141e38, sun: 0x8aa8e8, si: 0.35, hi: 0.32, amb: 0.5, fogD: 0.011, star: 1, lamp: 2.6, exp: 1.0 },
  { t: 0.23, top: 0x2c3e70, bot: 0xe8a06a, fog: 0x9a7a72, sun: 0xffb37a, si: 0.9, hi: 0.5, amb: 0.9, fogD: 0.009, star: 0.25, lamp: 1.8, exp: 1.08 },
  { t: 0.32, top: 0x5f9fd8, bot: 0xcfe4f2, fog: 0xbcd3e8, sun: 0xffe3b0, si: 2.7, hi: 0.95, amb: 1.0, fogD: 0.0058, star: 0, lamp: 0.4, exp: 1.12 },
  { t: 0.66, top: 0x5a9ad4, bot: 0xd4e8f0, fog: 0xc2d8e6, sun: 0xffdfae, si: 2.6, hi: 0.92, amb: 1.0, fogD: 0.006, star: 0, lamp: 0.4, exp: 1.1 },
  { t: 0.76, top: 0x4a4a88, bot: 0xf28a5e, fog: 0xc08a72, sun: 0xff9a5e, si: 1.1, hi: 0.55, amb: 0.9, fogD: 0.0088, star: 0.15, lamp: 1.9, exp: 1.06 },
  { t: 0.85, top: 0x0e1634, bot: 0x2a3458, fog: 0x1a2440, sun: 0x8aa8e8, si: 0.35, hi: 0.34, amb: 0.5, fogD: 0.011, star: 1, lamp: 2.6, exp: 1.0 },
  { t: 1.0, top: 0x0a1230, bot: 0x1c2a4e, fog: 0x141e38, sun: 0x8aa8e8, si: 0.35, hi: 0.32, amb: 0.5, fogD: 0.011, star: 1, lamp: 2.6, exp: 1.0 },
];
const cTmp1 = new THREE.Color(), cTmp2 = new THREE.Color();
function dayParams(time) {
  let a = DAY_STOPS[0], b = DAY_STOPS[DAY_STOPS.length - 1];
  for (let i = 0; i < DAY_STOPS.length - 1; i++) if (time >= DAY_STOPS[i].t && time <= DAY_STOPS[i + 1].t) { a = DAY_STOPS[i]; b = DAY_STOPS[i + 1]; break; }
  const f = clamp((time - a.t) / Math.max(0.0001, b.t - a.t), 0, 1);
  const L = (ka, kb) => lerp(ka, kb, f);
  return {
    top: cTmp1.set(a.top).lerp(cTmp2.set(b.top), f).clone(), bot: new THREE.Color(a.bot).lerp(new THREE.Color(b.bot), f),
    fog: new THREE.Color(a.fog).lerp(new THREE.Color(b.fog), f), sun: new THREE.Color(a.sun).lerp(new THREE.Color(b.sun), f),
    si: L(a.si, b.si), hi: L(a.hi, b.hi), fogD: L(a.fogD, b.fogD), star: L(a.star, b.star), lamp: L(a.lamp, b.lamp), exp: L(a.exp, b.exp),
  };
}
let worldTime = 0.32;
function applySky(dt, focusX, focusZ) {
  const P = dayParams(worldTime);
  skyUniforms.top.value.copy(P.top); skyUniforms.bot.value.copy(P.bot);
  scene.fog.color.copy(P.fog);
  const snowy = focusZ < -78;
  scene.fog.density = P.fogD + (snowy ? 0.0035 : 0);
  sun.color.copy(P.sun); sun.intensity = P.si;
  hemi.intensity = P.hi;
  renderer.toneMappingExposure = P.exp;
  starMat.opacity = P.star * 0.9;
  fireflies.material.opacity = P.star * 0.85;
  pollen.material.opacity = (1 - P.star) * 0.5;
  snowPts.material.opacity = snowy ? 0.85 : 0;
  for (const lm of lampMats) lm.emissiveIntensity = P.lamp;
  for (const s of shafts) s.material.opacity = 0.045 * (1 - P.star) + 0.02;
  // sun path
  const ang = worldTime * Math.PI * 2 - Math.PI * 0.5;
  const elevation = Math.sin(ang);
  const dir = new THREE.Vector3(Math.cos(ang) * 0.75, Math.max(elevation, -0.25), 0.42).normalize();
  sun.position.set(focusX + dir.x * 130, Math.max(18, dir.y * 130), focusZ + dir.z * 130);
  sun.target.position.set(focusX, 0, focusZ);
  sky.position.set(focusX, 0, focusZ);
  waterMat.opacity = 0.78 + Math.sin(performance.now() * 0.0016) * 0.06;
}

// ───────────────────────── UI helpers ─────────────────────────
function addFeed(text, cls = '') {
  const feed = $('feed');
  const div = document.createElement('div');
  div.className = 'feed-item ' + cls; div.textContent = text;
  feed.appendChild(div);
  while (feed.children.length > 6) feed.removeChild(feed.firstChild);
  setTimeout(() => { div.style.opacity = '0'; div.style.transition = 'opacity .5s'; setTimeout(() => div.remove(), 550); }, 4600);
}
let noteTimer = null;
function showNote(title, text) {
  $('noteTitle').textContent = title; $('noteText').textContent = text;
  $('noteCard').classList.remove('hidden');
  clearTimeout(noteTimer); noteTimer = setTimeout(() => $('noteCard').classList.add('hidden'), 10000);
}
$('noteCard').addEventListener('click', () => $('noteCard').classList.add('hidden'));
let hintTimer = null;
function showHint(text) {
  const h = $('hintLine'); h.textContent = text; h.classList.remove('hidden');
  clearTimeout(hintTimer); hintTimer = setTimeout(() => h.classList.add('hidden'), 4200);
}
let lastLocName = '', locCooldown = 0;
function showLocation(name) {
  const b = $('locBanner');
  b.textContent = name; b.classList.remove('hidden');
  b.style.animation = 'none'; void b.offsetWidth; b.style.animation = '';
  setTimeout(() => b.classList.add('hidden'), 4100);
}
const ITEM_LABELS = [
  ['potion', '🧪 Healing Potion', 'heals 50'], ['tonic', '✨ Mana Tonic', '+60 mana'],
  ['meal', '🍲 Cooked Meal', '+55 hunger'], ['berry', '🫐 Berries', '+22 hunger (F)'],
  ['meat', '🍖 Raw Meat', '+12 hunger'], ['waterskin', '💧 Waterskin', '+55 thirst (B)'],
  ['wood', '🪵 Wood', 'crafting'], ['herb', '🌿 Glowherb', 'crafting'],
  ['crystal', '💎 Aether Crystal', 'crafting'], ['metal', '⛏️ Iron Ore', 'crafting/repair'],
  ['hide', '🐂 Beast Hide', 'crafting'], ['essence', '🔮 Wraith Essence', 'Frost unlocks…'],
];
const RECIPES = [
  { id: 'potion', name: '🧪 Healing Potion', cost: { herb: 1, crystal: 1 }, desc: 'Restores 50 HP (key 1)' },
  { id: 'tonic', name: '✨ Mana Tonic', cost: { herb: 1, berry: 1 }, desc: 'Restores 60 mana (key 4)' },
  { idsc: 'Big hunger + HP (F)' },
  { id: 'cloak', name: '🥷 Disguise Cloak', cost: { hide: 2, herb: 1 }, desc: 'Guards recognise you far slower' },
  { id: 'frost', name: '❄️ Learn: Frost Shard', cost: { crystal: 2, essence: 1 }, desc: 'Slows monsters; chilled take +25% damage (R)' },
  { id: 'repair', name: '⚔️ Sharpen Blade', cost: { metal: 1, wood: 1 }, desc: 'Restore durability — needs campfire' },
];
let lastInvKey = '';
function refreshInventory(self) {
  if (!self) return;
  const inv = self.inv;
  const key = JSON.stringify(inv) + self.spells.join(',') + self.disguise;
  if (key === lastInvKey) return;
  lastInvKey = key;
  $('invGrid').innerHTML = ITEM_LABELS.map(([k, label, sub]) =>
    `<div class="inv-item"><span>${label} <span class="dim">${sub}</span></span><b>${inv[k] || 0}</b></div>`).join('');
  $('craftList').innerHTML = RECIPES.map(r => {
    const can = Object.entries(r.cost).every(([k, v]) => (inv[k] || 0) >= v);
    const costStr = Object.entries(r.cost).map(([k, v]) => `${v}× ${k}`).join(' + ');
    let owned = '';
    if (r.id === 'frost' && self.spells.includes('frost')) owned = ' · <b style="color:#7ad4ff">learned</b>';
    if (r.id === 'cloak' && self.disguise) owned = ' · <b style="color:#9fd8a8">worn</b>';
    return `<div class="craft-row"><div>${r.name}<span class="cost">${costStr} — ${r.desc}${owned}</span></div><button class="btn sm" data-craft="${r.id}" ${can ? '' : 'disabled'}>Craft</button></div>`;
  }).join('');
}
document.addEventListener('click', e => {
  const c = e.target.closest('[data-craft]');
  if (c) { sendAct('craft', { recipe: c.dataset.craft }); audio.uiClick(); }
  const u = e.target.closest('[data-use]');
  if (u) { sendAct('use', { item: u.dataset.use }); audio.uiClick(); }
});

const MISSION_STAGES = [
  { text: 'Investigate Ashwick — reach the Hollow Bell tower (north-west).', target: [-12, -40] },
  { text: 'Recover the 3 Bell Crystals in the Ruins (far north-west, snowy).', target: [-68, -78] },
  { text: 'Slay the Thornback corrupting Thornwood Forest (west). Fire burns its thorns!', target: [-58, 10] },
  { text: 'Defeat the Corrupted Knight Captain in Ashwick. Lightning shatters his guard — you don\'t have it… yet. Frost slows him.', target: [-14, -36] },
  { text: 'Ring the Bell Shard at the tower base (E).', target: [-12, -40] },
  { text: 'The Bell rings again. ⚡ Lightning is yours (T). Explore, hunt, and stay ahead of the Crown…', target: [0, 82] },
];
function compasArrow(dx, dz) {
  let rel = Math.atan2(dx, dz) - camYaw;
  while (rel > Math.PI) rel -= Math.PI * 2; while (rel < -Math.PI) rel += Math.PI * 2;
  return `<span style="display:inline-block;transform:rotate(${(rel * 180 / Math.PI).toFixed(0)}deg)">⬆</span>`;
}

// minimap
const mmCtx = $('minimap').getContext('2d');
function drawMinimap(state) {
  if (!state) return;
  const W = 150, S = W / 240;
  const X = x => (x + 120) * S, Y = z => (z + 120) * S; // north (-z) at top
  mmCtx.clearRect(0, 0, W, W);
  mmCtx.fillStyle = '#274434'; mmCtx.fillRect(0, 0, W, W);
  // zones
  const zone = (x, z, r, col) => { mmCtx.fillStyle = col; mmCtx.beginPath(); mmCtx.arc(X(x), Y(z), r * S, 0, 7); mmCtx.fill(); };
  zone(-58, 10, 38, 'rgba(18,64,34,0.85)');
  zone(66, -52, 36, 'rgba(122,96,64,0.85)');
  zone(-12, -38, 30, 'rgba(105,98,88,0.8)');
  zone(-68, -78, 28, 'rgba(80,110,150,0.75)');
  zone(0, -100, 60, 'rgba(220,232,245,0.35)');
  zone(48, 54, 17, 'rgba(70,130,190,0.8)');
  zone(0, 82, 18, 'rgba(190,140,70,0.7)');
  // roads
  mmCtx.strokeStyle = 'rgba(210,185,140,0.7)'; mmCtx.lineWidth = 1.6; mmCtx.beginPath();
  for (const r of ROADS) { mmCtx.moveTo(X(r[0][0]), Y(r[0][1])); mmCtx.lineTo(X(r[1][0]), Y(r[1][1])); }
  mmCtx.stroke();
  // nodes (crystals & quest only, to reduce clutter)
  for (const n of state.nodes) {
    if (!n.available) continue;
    if (n.type === 'questCrystal') { mmCtx.fillStyle = '#ffd34d'; mmCtx.beginPath(); mmCtx.arc(X(n.x), Y(n.z), 4.2 + Math.sin(performance.now() * 0.006) * 1.2, 0, 7); mmCtx.fill(); }
    else if (n.type === 'crystal') { mmCtx.fillStyle = '#7ad4ff'; mmCtx.beginPath(); mmCtx.arc(X(n.x), Y(n.z), 2.4, 0, 7); mmCtx.fill(); }
  }
  // objective star
  const mStage = MISSION_STAGES[state.mission.stage];
  if (mStage) {
    let [ox, oz] = mStage.target;
    if (state.mission.stage === 2) { const b = state.monsters.find(m => m.quest === 'bossBeast' && !m.dead); if (b) { ox = b.x; oz = b.z; } }
    if (state.mission.stage === 3) { const b = state.monsters.find(m => m.quest === 'captain' && !m.dead); if (b) { ox = b.x; oz = b.z; } }
    mmCtx.fillStyle = '#ff4d6a'; mmCtx.font = 'bold 13px Georgia'; mmCtx.textAlign = 'center';
    mmCtx.fillText('★', X(ox), Y(oz) + 4);
  }
  // monsters / guards / players
  for (const m of state.monsters) if (!m.dead) { mmCtx.fillStyle = m.quest ? '#ff2a4a' : '#e8643c'; mmCtx.beginPath(); mmCtx.arc(X(m.x), Y(m.z), m.quest ? 4 : 3, 0, 7); mmCtx.fill(); }
  const anyWanted = state.self && state.self.wanted > 0;
  for (const gd of state.guards) if (!gd.dead) { mmCtx.fillStyle = anyWanted ? '#ffd34d' : '#9ab8e8'; mmCtx.beginPath(); mmCtx.arc(X(gd.x), Y(gd.z), 2.6, 0, 7); mmCtx.fill(); }
  for (const p of state.players) {
    const isSelf = state.self && p.id === state.self.id;
    mmCtx.fillStyle = '#' + new THREE.Color(p.color).getHexString();
    mmCtx.beginPath(); mmCtx.arc(X(p.x), Y(p.z), isSelf ? 4.4 : 3.6, 0, 7); mmCtx.fill();
    mmCtx.strokeStyle = '#fff'; mmCtx.lineWidth = isSelf ? 1.8 : 1; mmCtx.stroke();
    if (isSelf) {
      const a = Math.atan2(Math.sin(camYaw), Math.cos(camYaw));
      mmCtx.strokeStyle = '#fff'; mmCtx.beginPath();
      mmCtx.moveTo(X(p.x), Y(p.z)); mmCtx.lineTo(X(p.x) + Math.sin(a) * 10, Y(p.z) - Math.cos(a) * 10); mmCtx.stroke();
    }
  }
  mmCtx.fillStyle = 'rgba(255,255,255,0.85)'; mmCtx.font = 'bold 10px Georgia'; mmCtx.textAlign = 'left';
  mmCtx.fillText('N', 4, 12);
}

// ───────────────────────── networking ─────────────────────────
let ws = null, joined = false, selfId = -1, latest = null, myColor = 0xe8643c;
let camYaw = Math.PI, camPitch = -0.12, firstPerson = false, camDist = 6.5;
let localPos = new THREE.Vector3(0, heightAt(0, 84), 84);
let invOwnState = null;
function connect(name, room) {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}`);
  $('connStatus').textContent = 'Connecting to Velhaven server…';
  ws.onopen = () => ws.send(JSON.stringify({ type: 'join', name, room }));
  ws.onmessage = ev => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.type === 'roomFull') {
      $('connStatus').innerHTML = '🚫 That world is full — the Bell allows at most 5 survivors. Try another code or play solo.';
      $('connStatus').style.color = '#ff9a8a';
      ws.close(); return;
    }
    if (msg.type === 'joined') {
      joined = true; selfId = msg.playerId;
      $('title').classList.add('hidden');
      $('hud').classList.remove('hidden');
      $('roomTag').firstChild.textContent = `ROOM ${msg.code} · 👥 `;
      $('playerCount').textContent = '1';
      $('clickToPlay').classList.remove('hidden');
      addFeed(`You entered Emberfall — room ${msg.code}. Max 5 survivors per world.`, 'gold');
      return;
    }
    if (msg.type === 'state') {
      latest = msg;
      worldTime = msg.time;
      invOwnState = msg.self;
      const selfPub = msg.players.find(p => p.id === selfId);
      if (selfPub) { myColor = selfPub.color; if (!playerEnts.has(selfId)) { localPos.set(selfPub.x, selfPub.y, selfPub.z); } }
      syncPlayers(msg.players, selfId);
      syncMonsters(msg.monsters);
      syncGuards(msg.guards);
      syncNodes(msg.nodes);
      syncDrops(msg.drops);
      syncProjectiles(msg.projectiles);
      $('playerCount').textContent = msg.counts.players;
      for (const ev2 of msg.events) handleEvent(ev2);
      updateHUD(msg);
      refreshInventory(msg.self);
      return;
    }
  };
  ws.onclose = () => {
    if (joined) { const f = $('fatal'); f.textContent = '⚔️ The connection to Emberfall was lost. Please reload the page to re-enter the world.'; f.classList.remove('hidden'); }
  };
}
function sendAct(a, extra = {}) {
  if (ws && ws.readyState === 1 && joined) ws.send(JSON.stringify({ type: 'act', a, ...extra }));
}
function handleEvent(ev) {
  const self = invOwnState;
  const distTo = (x, z) => Math.hypot(localPos.x - x, localPos.z - z);
  switch (ev.kind) {
    case 'loot':
      if (ev.playerId === selfId) { addFeed(ev.text, 'good'); audio.loot(); }
      if (ev.x !== undefined) spawnBurst(ev.x, ev.y, ev.z, 0xffd34d, 14, 2.5, 0.55, 0.14, -1.5);
      break;
    case 'hint': if (ev.playerId === selfId) showHint(ev.text); break;
    case 'note': if (ev.playerId === selfId) { showNote(ev.title, ev.text); audio.uiClick(); } break;
    case 'mission': addFeed('⟡ ' + ev.text, 'gold'); audio.mission(); break;
    case 'missionComplete': addFeed('🔔 ' + ev.text, 'gold'); audio.mission(); showLocation('🔔 THE BELL RINGS AGAIN'); setTimeout(() => audio.mission(), 500); break;
    case 'hitMonster': {
      const col = ELEMENT_COLORS[ev.element] || 0xffffff;
      spawnBurst(ev.x, ev.y, ev.z, col, 16, 3.4, 0.5, 0.15, -2.5);
      if (distTo(ev.x, ev.z) < 34) { if (ev.element === 'physical') audio.hitFlesh(); else audio.projHit(ev.element); }
      break; }
    case 'projHit': spawnBurst(ev.x, ev.y, ev.z, ELEMENT_COLORS[ev.element] || 0xffffff, 13, 3, 0.45, 0.14, -2); if (distTo(ev.x, ev.z) < 30) audio.projHit(ev.element); break;
    case 'cast': spawnBurst(ev.x, ev.y, ev.z, ELEMENT_COLORS[ev.element] || 0xffffff, 12, 2.2, 0.4, 0.13, 1); if (distTo(ev.x, ev.z) < 32) audio.cast(ev.element); break;
    case 'healFx': spawnBurst(ev.x, ev.y, ev.z, 0x7aff9a, 18, 1.6, 0.9, 0.14, 2.2); if (ev.playerId === selfId) audio.cast('heal'); break;
    case 'monsterDown':
      addFeed(`🏆 ${ev.name} defeated${ev.by ? ` by ${ev.by}` : ''}! Loot the remains.`, 'gold');
      audio.monsterDown(); break;
    case 'monsterAttack': if (distTo(ev.x, ev.z) < 36) audio.monsterAttack(); break;
    case 'guardDown': addFeed(`⚔️ A guard is down${ev.by ? ` (${ev.by})` : ''}. The Crown will not forget this.`, 'bad'); break;
    case 'hurt': if (ev.playerId === selfId) { audio.hurt(); const v = $('vignette'); v.classList.add('hurt'); setTimeout(() => v.classList.remove('hurt'), 260); } break;
    case 'wanted': if (ev.playerId === selfId) { addFeed(ev.text, 'bad'); audio.alert(); } break;
    case 'captured': if (ev.playerId === selfId) { const lost = Object.entries(ev.lost || {}).map(([k, v]) => `${v} ${k}`).join(', '); addFeed(`⛓️ Captured by the Crown! Taken to camp${lost ? ` — lost ${lost}` : ''}.`, 'bad'); audio.captured(); showLocation('CAPTURED BY THE CROWN'); } break;
    case 'downed': addFeed(`💀 ${ev.name} is down! Hold E beside them to revive.`, 'bad'); if (ev.playerId === selfId) audio.hurt(); break;
    case 'revived': addFeed(`💚 ${ev.name} revived${ev.by ? ` by ${ev.by}` : ''}!`, 'good'); if (setHas(selfId, ev.playerId)) audio.revive(); break;
    case 'respawn': if (ev.playerId === selfId) addFeed('You wake at Emberfall Camp. The Bell is merciful — today.', 'good'); break;
    case 'swing': if (ev.playerId === selfId) audio.swing(); break;
    case 'gatherFx': spawnBurst(ev.x, ev.y, ev.z, ev.type === 'crystal' || ev.type === 'questCrystal' ? 0x7ad4ff : 0x9adf7a, 12, 2.4, 0.5, 0.13, -2); break;
    case 'join': addFeed(`👋 ${ev.name} entered the world.`, ''); break;
    case 'leave': addFeed(`👋 ${ev.name} left Emberfall.`, ''); break;
  }
  function setHas(a, b) { return a === b; }
}
function updateHUD(state) {
  const s = state.self; if (!s) return;
  const set = (id, v) => { $(id).style.width = clamp(v, 0, 100) + '%'; };
  set('barHp', s.hp); set('barSt', s.stamina); set('barMana', s.mana);
  set('barFood', s.hunger); set('barWater', s.thirst); set('barWarm', s.warmth); set('barDur', s.durability);
  $('txtHp').textContent = s.hp; $('txtSt').textContent = s.stamina; $('txtMana').textContent = s.mana;
  $('vignette').classList.toggle('lowhp', s.hp < 30 && !s.downed);
  $('barFood').parentElement.classList.toggle('low', s.hunger < 22);
  $('barWater').parentElement.classList.toggle('low', s.thirst < 22);
  $('barWarm').parentElement.classList.toggle('low', s.warmth < 22);
  $('barDur').parentElement.classList.toggle('low', s.durability < 25);
  $('disguiseTag').classList.toggle('hidden', !s.disguise);
  // wanted
  const showWanted = s.wanted > 0 || s.suspicion > 3;
  $('wantedBox').classList.toggle('hidden', !showWanted);
  if (showWanted) {
    $('stars').textContent = '★'.repeat(s.wanted) + '☆'.repeat(5 - s.wanted);
    $('barSus').style.width = s.suspicion + '%';
    $('susEye').style.opacity = 0.4 + s.suspicion / 160;
  }
  // hotbar
  $('slotPotion').querySelector('.slot-n').textContent = s.inv.potion || 0;
  $('slotFood').querySelector('.slot-n').textContent = (s.inv.meal || 0) + (s.inv.berry || 0) + (s.inv.meat || 0);
  $('slotDrink').querySelector('.slot-n').textContent = s.inv.waterskin || 0;
  $('slotFrost').classList.toggle('locked', !s.spells.includes('frost'));
  $('slotBolt').classList.toggle('locked', !s.spells.includes('lightning'));
  const cdMax = { slotFire: ['fire', 0.7], slotFrost: ['frost', 0.9], slotBolt: ['lightning', 2.4], slotHeal: ['heal', 4] };
  for (const [id, [spell, max]] of Object.entries(cdMax)) {
    const el = $(id).querySelector('.slot-cd');
    el.style.height = clamp(((s.cds[spell] || 0) / max) * 100, 0, 100) + '%';
  }
  // mission
  const st = MISSION_STAGES[state.mission.stage];
  if (st) {
    let txt = st.text;
    if (state.mission.stage === 1) txt += `  (${state.mission.crystals}/3)`;
    $('missionText').textContent = txt;
    let [tx, tz] = st.target;
    if (state.mission.stage === 2) { const b = state.monsters.find(m => m.quest === 'bossBeast' && !m.dead); if (b) { tx = b.x; tz = b.z; } }
    if (state.mission.stage === 3) { const b = state.monsters.find(m => m.quest === 'captain' && !m.dead); if (b) { tx = b.x; tz = b.z; } }
    const dx = tx - localPos.x, dz = tz - localPos.z;
    const dist = Math.hypot(dx, dz);
    $('compassHint').innerHTML = `${compasArrow(dx, dz)} ${Math.round(dist)}m — ${dist < 30 ? 'you\'re close' : 'follow the arrow'}`;
  }
  // downed
  $('downedBox').classList.toggle('hidden', !s.downed);
  if (s.downed) $('downedTimer').textContent = `Revival window: ${s.downedT}s`;
  // location banner
  locCooldown -= 1;
  if (locCooldown <= 0) {
    for (const [key, loc] of Object.entries(LOCATIONS)) {
      if (Math.hypot(localPos.x - loc.x, localPos.z - loc.z) < 24 && loc.name !== lastLocName) {
        lastLocName = loc.name; locCooldown = 500; showLocation(loc.name); break;
      }
    }
  }
  // audio danger
  let nd = 1e9;
  for (const m of state.monsters) if (!m.dead) nd = Math.min(nd, Math.hypot(m.x - localPos.x, m.z - localPos.z));
  audio.danger = clamp(1 - nd / 38, 0, 1);
  if (s.wanted >= 2) audio.danger = Math.max(audio.danger, 0.65);
}

// ───────────────────────── input & camera ─────────────────────────
const keys = new Set();
let locked = false, invOpen = false, paused = false, mouseRight = false, fireTimer = 0;
let fpSwing = 0, fpCast = 0, headBob = 0;
canvas.addEventListener('click', () => { if (joined && !locked && !invOpen) canvas.requestPointerLock(); });
$('clickToPlay').addEventListener('click', () => canvas.requestPointerLock());
document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === canvas;
  $('clickToPlay').classList.toggle('hidden', locked || !joined);
  if (!locked && joined && !invOpen) { paused = true; $('pause').classList.remove('hidden'); $('pauseRoom').textContent = latest ? `Room ${latest.code} · ${latest.counts.players}/5 survivors in world` : ''; }
  if (locked) { paused = false; $('pause').classList.add('hidden'); }
});
document.addEventListener('mousemove', e => {
  if (!locked) return;
  camYaw -= e.movementX * 0.0022;
  camPitch = clamp(camPitch - e.movementY * 0.0022, -1.35, 1.35);
});
canvas.addEventListener('mousedown', e => {
  if (!joined || !locked) return;
  if (e.button === 0) { sendAct('melee'); fpSwing = 1; }
  if (e.button === 2) { sendAct('fire'); fpCast = 1; mouseRight = true; fireTimer = 0.28; }
});
document.addEventListener('mouseup', e => { if (e.button === 2) mouseRight = false; });
canvas.addEventListener('contextmenu', e => e.preventDefault());
document.addEventListener('wheel', e => { if (locked && !firstPerson) camDist = clamp(camDist + Math.sign(e.deltaY) * 0.7, 3, 10.5); }, { passive: true });
function selfInv() { return invOwnState?.inv || {}; }
document.addEventListener('keydown', e => {
  if (e.code === 'Tab') e.preventDefault();
  keys.add(e.code);
  if (!joined || e.repeat) return;
  const c = e.code;
  if (c === 'KeyV') {
    firstPerson = !firstPerson;
    fpRig.visible = firstPerson;
    const le = playerEnts.get(selfId);
    if (le) le.group.visible = !firstPerson;
    addFeed(firstPerson ? '👁 First-person view' : '🎬 Third-person view', '');
    audio.uiClick();
  } else if (c === 'KeyE') {
    if (!nearDownedAlly()) sendAct('interact');
  } else if (c === 'KeyQ') { sendAct('heal'); fpCast = 1; }
  else if (c === 'KeyR') { sendAct('frost'); fpCast = 1; }
  else if (c === 'KeyT') { sendAct('lightning'); fpCast = 1; }
  else if (c === 'Digit1') { sendAct('use', { item: 'potion' }); }
  else if (c === 'Digit4') { sendAct('use', { item: 'tonic' }); }
  else if (c === 'KeyF') {
    const inv = selfInv();
    if (inv.meal > 0) sendAct('use', { item: 'meal' });
    else if (inv.berry > 0) sendAct('use', { item: 'berry' });
    else if (inv.meat > 0) sendAct('use', { item: 'meat' });
    else showHint('No food carried — gather berries 🫐 or hunt for meat 🍖.');
  } else if (c === 'KeyB') {
    if ((selfInv().waterskin || 0) > 0) sendAct('use', { item: 'waterskin' });
    else showHint('No waterskin — press E at Mirrorwater Pond (south-east) to drink & fill it.');
  } else if (c === 'KeyI' || c === 'Tab') {
    invOpen = !invOpen;
    $('inventory').classList.toggle('hidden', !invOpen);
    if (invOpen) document.exitPointerLock?.();
    else canvas.requestPointerLock();
  } else if (c === 'KeyM') {
    audio.setMuted(!audio.muted);
    $('muteChk').checked = audio.muted;
    addFeed(audio.muted ? '🔇 Audio muted' : '🔊 Audio on', '');
  }
});
document.addEventListener('keyup', e => keys.delete(e.code));
function nearDownedAlly() {
  if (!latest) return false;
  for (const p of latest.players) {
    if (p.id !== selfId && p.downed && Math.hypot(p.x - localPos.x, p.z - localPos.z) < 3.6) return true;
  }
  return false;
}
function computePrompt() {
  if (!latest || !joined) return null;
  const s = latest.self; if (!s || s.downed) return null;
  if (nearDownedAlly()) return { k: 'E · HOLD', text: 'Revive your companion' };
  if (latest.mission.stage === 4 && Math.hypot(localPos.x + 12, localPos.z + 40) < 7) return { k: 'E', text: 'Ring the Bell Shard 🔔' };
  for (const n of latest.notes) if (Math.hypot(localPos.x - n.x, localPos.z - n.z) < 4.5) return { k: 'E', text: 'Read · listen' };
  let best = null, bd = 4.4;
  for (const n of latest.nodes) {
    if (!n.available) continue;
    const d = Math.hypot(localPos.x - n.x, localPos.z - n.z);
    if (d < bd) { bd = d; best = n; }
  }
  if (best) return { k: 'E', text: NODE_LABELS[best.type] || 'Gather' };
  if (Math.hypot(localPos.x, localPos.z - 82) < 6) return { k: '🔥', text: 'Campfire — warmth · cooking · repairs (I)' };
  return null;
}
let inputTimer = 0;
function stepInput(dt) {
  inputTimer -= dt;
  if (mouseRight && locked) {
    fireTimer -= dt;
    if (fireTimer <= 0) { sendAct('fire'); fpCast = 1; fireTimer = 0.3; }
  }
  if (inputTimer > 0 || !joined || paused) return;
  inputTimer = 0.05;
  const mx = ((keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0));
  const mz = ((keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0));
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify({
      type: 'input', yaw: camYaw, pitch: camPitch, mx, mz,
      sprint: keys.has('ShiftLeft') || keys.has('ShiftRight'),
      crouch: keys.has('KeyC') || keys.has('ControlLeft'),
      revive: keys.has('KeyE') && nearDownedAlly(),
    }));
  }
}
const camSmooth = new THREE.Vector3(0, 4, 90);
function stepCamera(dt, t) {
  if (!joined) {
    // cinematic attract orbit over camp
    const a = t * 0.055;
    camera.position.set(Math.cos(a) * 26, 9 + Math.sin(t * 0.13) * 2, 82 + Math.sin(a) * 26);
    camera.lookAt(-4, heightAt(0, 82) + 2.5, 60);
    fpRig.visible = false;
    return;
  }
  const selfEnt = playerEnts.get(selfId);
  // smooth-follow the authoritative self position
  if (selfEnt) {
    const k = 1 - Math.exp(-16 * dt);
    localPos.x += (selfEnt.tx - localPos.x) * k;
    localPos.z += (selfEnt.tz - localPos.z) * k;
    localPos.y = heightAt(localPos.x, localPos.z);
  }
  const moving = keys.has('KeyW') || keys.has('KeyA') || keys.has('KeyS') || keys.has('KeyD');
  if (moving) headBob += dt * (keys.has('ShiftLeft') ? 11 : 7.5);
  const bobY = Math.sin(headBob) * 0.045 * (moving ? 1 : 0.25);
  if (firstPerson) {
    const eye = new THREE.Vector3(localPos.x, localPos.y + 1.62 + bobY, localPos.z);
    camera.position.copy(eye);
    camera.rotation.order = 'YXZ';
    camera.rotation.y = camYaw + Math.PI;
    camera.rotation.x = camPitch;
    camera.rotation.z = Math.sin(headBob * 0.5) * 0.006 * (moving ? 1 : 0);
    // FP arm animation
    const armG = fpRig.getObjectByName('fpArm');
    if (armG) {
      fpSwing = Math.max(0, fpSwing - dt * 3.4);
      fpCast = Math.max(0, fpCast - dt * 2.4);
      const swingCurve = Math.sin(fpSwing * Math.PI);
      armG.position.set(0.38 - swingCurve * 0.14, -0.34 + Math.sin(headBob) * 0.012 - swingCurve * 0.08 + fpCast * 0.1, -0.55 - swingCurve * 0.18);
      armG.rotation.x = -swingCurve * 1.5 - fpCast * 0.7 + Math.sin(headBob) * 0.03;
      armG.rotation.z = swingCurve * 0.5;
      const useSword = fpSwing > 0.25;
      armG.userData.sword.visible = useSword;
      armG.userData.staff.visible = !useSword || fpCast > 0.2;
    }
  } else {
    const cp = Math.cos(camPitch), sp = Math.sin(camPitch);
    const back = new THREE.Vector3(Math.sin(camYaw) * cp, -sp, Math.cos(camYaw) * cp);
    const crouchDip = keys.has('KeyC') ? 0.5 : 0;
    const desired = new THREE.Vector3(
      localPos.x + back.x * camDist,
      Math.max(localPos.y + 1.7 - crouchDip + back.y * camDist + Math.sin(camPitch) * 0, heightAt(localPos.x + back.x * camDist, localPos.z + back.z * camDist) + 0.7),
      localPos.z + back.z * camDist
    );
    desired.y = Math.max(desired.y, localPos.y + 1.1);
    const k = 1 - Math.exp(-14 * dt);
    camSmooth.lerp(desired, k);
    camera.position.copy(camSmooth);
    const look = new THREE.Vector3(localPos.x + Math.sin(camYaw) * 2.2 * Math.cos(camPitch), localPos.y + 1.75 + Math.sin(camPitch) * 4.5, localPos.z + Math.cos(camYaw) * 2.2 * Math.cos(camPitch));
    camera.lookAt(look);
    camera.rotation.z += Math.sin(headBob * 0.5) * 0.004 * (moving ? 1 : 0);
  }
  if (selfEnt) {
    selfEnt.group.visible = !firstPerson;
    if (!firstPerson) selfEnt.group.rotation.y += 0; // yaw handled in stepEntities via net yaw
  }
}

// ───────────────────────── pause / quality / lobby wiring ─────────────────────────
function applyQuality(q) {
  const dpr = Math.min(devicePixelRatio || 1, 2);
  if (q === 'high') { renderer.setPixelRatio(Math.min(dpr, 2)); sun.castShadow = true; if (sun.shadow.mapSize.x !== 2048) { sun.shadow.mapSize.set(2048, 2048); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } } }
  else if (q === 'medium') { renderer.setPixelRatio(Math.min(dpr, 1.5)); sun.castShadow = true; if (sun.shadow.mapSize.x !== 1024) { sun.shadow.mapSize.set(1024, 1024); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } } }
  else { renderer.setPixelRatio(1); sun.castShadow = false; }
  onResize();
}
$('qualitySel').addEventListener('change', e => applyQuality(e.target.value));
function onResize() {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
}
addEventListener('resize', onResize);
applyQuality('medium');
$('muteChk').addEventListener('change', e => audio.setMuted(e.target.checked));
$('resumeBtn').addEventListener('click', () => { $('pause').classList.add('hidden'); paused = false; requestPlayLock(); });
$('leaveBtn').addEventListener('click', () => location.reload());
function startPlay(room) {
  audio.init(); audio.uiClick();
  const name = ($('nameInput').value || 'Warden').trim().slice(0, 20) || 'Warden';
  $('soloBtn').disabled = true; $('joinBtn').disabled = true;
  connect(name, room);
}
$('soloBtn').addEventListener('click', () => startPlay(''));
$('joinBtn').addEventListener('click', () => startPlay($('roomInput').value.trim().toUpperCase()));

// ───────────────────────── main loop ─────────────────────────
const clock = new THREE.Clock();
let elapsed = 0, minimapTimer = 0, promptTimer = 0, emberTimer = 0;
const bannerObj = scene.getObjectByName('gateBanner');
const flagObj = scene.getObjectByName('campFlag');
function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  elapsed += dt;
  const t = elapsed;
  if (!joined) worldTime = (0.32 + elapsed / 600) % 1;
  stepInput(dt);
  stepCamera(dt, t);
  stepEntities(dt, t);
  stepBursts(dt);
  const fx = joined ? localPos.x : 0, fz = joined ? localPos.z : 82;
  const fy = joined ? localPos.y : heightAt(0, 82);
  stepAmbient(fireflies, dt, fx, fy + 2, fz, -0.24, 0.6);
  stepAmbient(pollen, dt, fx, fy + 2, fz, 0.14, 0.9);
  stepAmbient(snowPts, dt, fx, fy + 8, fz, 2.6, 1.6);
  applySky(dt, fx, fz);
  // campfire flicker + flames
  campfireLight.intensity = 2.1 + Math.sin(t * 11) * 0.35 + Math.sin(t * 23.7) * 0.22;
  campfireFlames.forEach((f, i) => { const s = 1 + Math.sin(t * 9 + i * 2) * 0.12; f.scale.set(s, 1 + Math.sin(t * 13 + i) * 0.18, s); });
  emberTimer -= dt;
  if (emberTimer <= 0) {
    emberTimer = 0.4;
    if (Math.hypot(fx - 0, fz - 82) < 42) spawnBurst((rand() - .5), heightAt(0, 82) + 1, 82 + (rand() - .5), 0xff9a3c, 3, 0.5, 1.1, 0.09, 1.4);
  }
  // clouds drift
  for (const c of clouds) { c.position.x += dt * 1.1; if (c.position.x > 320) c.position.x = -320; }
  // bell shard spin/pulse
  if (bellCrystal) { bellCrystal.rotation.y += dt * 1.4; bellCrystal.position.y = 1.5 + Math.sin(t * 2) * 0.14; }
  if (bannerObj) bannerObj.rotation.x = Math.sin(t * 1.8) * 0.05;
  if (flagObj) flagObj.rotation.y = Math.sin(t * 2.4) * 0.22;
  // prompt (throttled)
  promptTimer -= dt;
  if (promptTimer <= 0) {
    promptTimer = 0.12;
    const pr = (locked || dragLook || !joined) ? computePrompt() : null;
    const el = $('prompt');
    if (pr && !paused && !invOpen) {
      el.innerHTML = `<b>${pr.k}</b>${pr.text}`;
      el.classList.remove('hidden');
    } else el.classList.add('hidden');
  }
  minimapTimer -= dt;
  if (minimapTimer <= 0 && joined && latest) { minimapTimer = 0.16; drawMinimap(latest); }
  renderer.render(scene, camera);
}
animate();
