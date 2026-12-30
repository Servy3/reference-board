// Dry Gulch — Wild West client (Phase 1).
//
// Division of labour (honest architecture):
//  - Blood (server worker) owns ALL game state and rules: terrain heights,
//    town layout, movement, survival, NPC wander, collisions. This client
//    receives static data (layout + 51×51 height grid) and ~1 Hz snapshots.
//  - This client renders with Three.js, captures input, and between snapshots
//    PREDICTS the player's render position (same integration constants) and
//    INTERPOLATES NPCs. On each snapshot the prediction is gently corrected
//    toward the authoritative Blood state (server always wins).
//  - Character animation: KayKit clips (Idle/Walking/Running) retargeted by
//    FK world-space bake onto the rigged Quaternius modular characters
//    (same proven method as EMBERFALL P10) — hats/badges are small worn
//    accessories attached to skeleton bones.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

// ---------------------------------------------------------------- helpers
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, t) => a + (b - a) * t;
function angleLerp(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(1893);
const normBoneName = o => o.name.toLowerCase().replace(/[^a-z0-9]/g, '');

// Movement constants mirrored for CLIENT prediction only (Blood authoritative).
const WALK_SPEED = 4.2, SPRINT_SPEED = 7.4;

// ---------------------------------------------------------------- constants
const SIGN_TEXT = ['SALOON', 'HOTEL', 'GENERAL STORE', 'BANK', 'SHERIFF', 'GUNSMITH', 'TELEGRAPH', 'CHAPEL', '', ''];
const BUILDING_FILES = [
  'saloon2.glb', 'hotelBalcony.glb', 'storeSign.glb', 'bankColumns.glb', 'store1.glb',
  'twoStory.glb', 'center2.glb', 'gableHouse.glb', 'house1.glb', 'house2.glb',
];
// role id (Blood enum): 0 Sheriff, 1 Deputy, 2 Barkeeper, 3 Merchant, 4 Rancher, 5 Miner, 6 Townsfolk
const ROLE_CFG = [
  { model: 'men_worker',  height: 1.80, hat: 0x7a5a34, badge: true },
  { model: 'men_casual',  height: 1.78, hat: 0x4a3826 },
  { model: 'men_worker',  height: 1.76, hat: 0x2e2118 },
  { model: 'women_worker', height: 1.68, hat: 0x8c4a2f },
  { model: 'men_farmer',  height: 1.80, hat: 0x9c7c4c },
  { model: 'men_farmer',  height: 1.74, hat: 0x5d5348 },
];
const TOWNFOLK_MODELS = ['women_casual', 'men_casual', 'women_worker', 'men_farmer', 'women_casual'];
const MODEL_HEIGHT = { men_worker: 1.78, men_casual: 1.78, men_farmer: 1.76, women_worker: 1.68, women_casual: 1.66 };
const PLAYER_CFG = { model: 'men_casual', height: 1.80, hat: 0x33241a };

// ---------------------------------------------------------------- renderer
const appEl = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
appEl.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xe6c493, 85, 330);
const camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.1, 1600);
camera.position.set(-42, 6, 0);

const hemi = new THREE.HemisphereLight(0xbfd4ee, 0x8a6b4a, 0.85);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffd9a3, 2.6);
sun.position.set(-120, 85, -55);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -95; sun.shadow.camera.right = 95;
sun.shadow.camera.top = 95; sun.shadow.camera.bottom = -95;
sun.shadow.camera.near = 10; sun.shadow.camera.far = 320;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.05;
scene.add(sun);
scene.add(sun.target);

// Gradient sky dome (golden-hour horizon).
{
  const skyGeo = new THREE.SphereGeometry(800, 24, 12);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      top: { value: new THREE.Color(0x6fa8dc) },
      mid: { value: new THREE.Color(0xcfe0e8) },
      bot: { value: new THREE.Color(0xf2cf9a) },
    },
    vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: [
      'uniform vec3 top; uniform vec3 mid; uniform vec3 bot; varying vec3 vP;',
      'void main(){ float h = normalize(vP).y;',
      ' vec3 c = h > 0.18 ? mix(mid, top, smoothstep(0.18, 0.65, h)) : mix(bot, mid, smoothstep(-0.06, 0.18, h));',
      ' gl_FragColor = vec4(c, 1.0); }',
    ].join('\n'),
  });
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.renderOrder = -10;
  scene.add(sky);
}

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ---------------------------------------------------------------- Blood data (static + snapshots)
let gridHeights = null; // Float32Array 51*51, row = z from -200 step 8
let layout = [];
const STATIC_WAITERS = [];
function whenStatic() {
  if (gridHeights) return Promise.resolve();
  return new Promise(r => STATIC_WAITERS.push(r));
}
function sampleHeight(x, z) {
  if (!gridHeights) return 0;
  const gx = clamp((x + 200) / 8, 0, 50), gz = clamp((z + 200) / 8, 0, 50);
  const x0 = Math.floor(gx), z0 = Math.floor(gz);
  const x1 = Math.min(x0 + 1, 50), z1 = Math.min(z0 + 1, 50);
  const tx = gx - x0, tz = gz - z0;
  const h00 = gridHeights[z0 * 51 + x0], h10 = gridHeights[z0 * 51 + x1];
  const h01 = gridHeights[z1 * 51 + x0], h11 = gridHeights[z1 * 51 + x1];
  return lerp(lerp(h00, h10, tx), lerp(h01, h11, tx), tz);
}

let serverPlayer = null;  // latest authoritative player state
const npcServer = [];     // latest authoritative NPC states by index (actor-independent)
let firstSnapshot = false;
const loadStatus = document.getElementById('load-status');
const setStatus = t => { if (loadStatus) loadStatus.textContent = t; };

// ---------------------------------------------------------------- terrain
function buildTerrain() {
  const SIZE = 460, SEG = 180;
  const geo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const cSand = new THREE.Color(0xcda96f), cDirt = new THREE.Color(0xa97f52);
  const cStreet = new THREE.Color(0x8f6d45), cRock = new THREE.Color(0x8d7a68);
  const cScrub = new THREE.Color(0x9a8f57), tmp = new THREE.Color();
  const hash2 = (x, z) => {
    const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const h = sampleHeight(x, z);
    pos.setY(i, h);
    const e = 2.5;
    const slope = Math.hypot(sampleHeight(x + e, z) - h, sampleHeight(x, z + e) - h) / e;
    tmp.copy(cSand);
    const n = hash2(Math.round(x * 0.35), Math.round(z * 0.35));
    tmp.lerp(cScrub, clamp((n - 0.55) * 1.6, 0, 0.55) * clamp((Math.abs(x) + Math.abs(z)) / 160, 0.15, 1));
    const inTown = Math.abs(x) < 70 && Math.abs(z) < 34;
    if (inTown) tmp.lerp(cDirt, 0.75);
    if (Math.abs(z) < 5.4 && x > -52 && x < 68) tmp.lerp(cStreet, 0.85);
    const rockAmt = clamp((h - 3.5) / 16, 0, 1) * 0.8 + clamp((slope - 0.55), 0, 0.5);
    tmp.lerp(cRock, clamp(rockAmt, 0, 0.9));
    const v = 0.94 + hash2(x * 3.1, z * 3.1) * 0.12;
    colors[i * 3] = tmp.r * v; colors[i * 3 + 1] = tmp.g * v; colors[i * 3 + 2] = tmp.b * v;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
  const ground = new THREE.Mesh(geo, mat);
  ground.receiveShadow = true;
  scene.add(ground);
}

// ---------------------------------------------------------------- GLB loading
const loader = new GLTFLoader();
const sceneCache = new Map();
async function loadScene(url) {
  if (!sceneCache.has(url)) sceneCache.set(url, loader.loadAsync(url).then(g => g.scene));
  return sceneCache.get(url);
}
function shadowify(root) {
  root.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
}

// ---------------------------------------------------------------- signs
function makeSignTexture(text) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#5d4126'; g.fillRect(0, 0, 512, 128);
  g.fillStyle = 'rgba(0,0,0,0.18)';
  for (let y = 0; y < 128; y += 32) g.fillRect(0, y, 512, 3);
  const sr = mulberry32(text.length * 977 + 31);
  g.fillStyle = 'rgba(30,18,8,0.25)';
  for (let i = 0; i < 40; i++) g.fillRect(sr() * 512, sr() * 128, 20 + sr() * 60, 2);
  g.strokeStyle = '#2e1e0e'; g.lineWidth = 7; g.strokeRect(7, 7, 498, 114);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  let size = 62;
  g.font = `bold ${size}px Georgia, serif`;
  while (g.measureText(text).width > 470 && size > 24) { size -= 3; g.font = `bold ${size}px Georgia, serif`; }
  g.fillStyle = '#f3e2b8';
  g.fillText(text, 256, 68);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// ---------------------------------------------------------------- buildings (Blood layout)
async function buildTown() {
  for (const b of layout) {
    const tpl = await loadScene('/models/buildings/' + BUILDING_FILES[b.model]);
    const inner = SkeletonUtils.clone(tpl);
    inner.updateWorldMatrix(true, true);
    let box = new THREE.Box3().setFromObject(inner);
    const size = box.getSize(new THREE.Vector3());
    inner.scale.set(b.w / Math.max(size.x, 0.01), b.h / Math.max(size.y, 0.01), b.d / Math.max(size.z, 0.01));
    inner.updateWorldMatrix(true, true);
    box = new THREE.Box3().setFromObject(inner);
    const c = box.getCenter(new THREE.Vector3());
    inner.position.set(-c.x, -box.min.y, -c.z);
    const wrap = new THREE.Group();
    wrap.add(inner);
    const groundY = sampleHeight(b.x, b.z);
    wrap.position.set(b.x, groundY, b.z);
    wrap.rotation.y = b.yaw;
    shadowify(wrap);
    scene.add(wrap);
    // Painted sign on the street-facing facade.
    if (b.sign >= 0 && b.sign < SIGN_TEXT.length && SIGN_TEXT[b.sign]) {
      const fw = { x: Math.sin(b.yaw), z: Math.cos(b.yaw) };
      const signMat = new THREE.MeshStandardMaterial({ map: makeSignTexture(SIGN_TEXT[b.sign]), roughness: 0.9 });
      const sw = Math.min(b.w * 0.68, 5.4);
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(sw, sw * 0.25), signMat);
      const off = b.d / 2 + 0.09;
      sign.position.set(b.x + fw.x * off, groundY + b.h * 0.68, b.z + fw.z * off);
      sign.lookAt(sign.position.x + fw.x, sign.position.y, sign.position.z + fw.z);
      sign.receiveShadow = true;
      scene.add(sign);
    }
  }
}

// ---------------------------------------------------------------- nature scatter
async function scatterNature() {
  const defs = [
    { file: 'cactus1.glb', h: 2.3, n: 26, rMin: 58 }, { file: 'cactus2.glb', h: 2.0, n: 14, rMin: 58 },
    { file: 'cactus3.glb', h: 2.6, n: 14, rMin: 58 },
    { file: 'rock1.glb', h: 1.3, n: 10, rMin: 42 }, { file: 'rock2.glb', h: 1.0, n: 10, rMin: 42 },
    { file: 'bush1.glb', h: 1.0, n: 14, rMin: 40 }, { file: 'bush2.glb', h: 0.85, n: 14, rMin: 40 },
    { file: 'deadTree.glb', h: 5.5, n: 6, rMin: 65 },
  ];
  const inTown = (x, z) => Math.abs(x) < 68 && Math.abs(z) < 30;
  const place = async (file, targetH, x, z, sink = 0.02) => {
    const tpl = await loadScene('/models/nature/' + file);
    const inner = SkeletonUtils.clone(tpl);
    inner.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(inner);
    const size = box.getSize(new THREE.Vector3());
    const k = targetH / Math.max(size.y, 0.01);
    inner.scale.setScalar(k);
    inner.updateWorldMatrix(true, true);
    const b2 = new THREE.Box3().setFromObject(inner);
    const c = b2.getCenter(new THREE.Vector3());
    inner.position.set(-c.x, -b2.min.y - sink, -c.z);
    const wrap = new THREE.Group();
    wrap.add(inner);
    wrap.position.set(x, sampleHeight(x, z), z);
    wrap.rotation.y = rng() * Math.PI * 2;
    shadowify(wrap);
    scene.add(wrap);
  };
  const randRing = (rMin, rMax) => {
    const a = rng() * Math.PI * 2, r = rMin + rng() * (rMax - rMin);
    return [Math.cos(a) * r, Math.sin(a) * r];
  };
  for (const d of defs) for (let i = 0; i < d.n; i++) {
    let [x, z] = randRing(d.rMin, 188), tries = 0;
    while ((inTown(x, z) || Math.abs(x) > 192 || Math.abs(z) > 192) && tries++ < 8) [x, z] = randRing(d.rMin, 188);
    if (inTown(x, z)) continue;
    await place(d.file, d.h * (0.8 + rng() * 0.5), x, z);
  }
  // Pine clusters on the higher NW ground + lone birches.
  for (let c = 0; c < 7; c++) {
    const a = Math.PI * (0.55 + rng() * 0.8), r = 95 + rng() * 75;
    const cx = Math.cos(a) * r, cz = Math.sin(a) * r;
    const count = 3 + Math.floor(rng() * 4);
    for (let i = 0; i < count; i++) {
      const x = cx + (rng() - 0.5) * 26, z = cz + (rng() - 0.5) * 26;
      if (Math.abs(x) > 192 || Math.abs(z) > 192) continue;
      await place(rng() < 0.6 ? 'pine1.glb' : 'pine2.glb', 7.5 * (0.8 + rng() * 0.6), x, z);
    }
  }
  for (let i = 0; i < 7; i++) {
    let [x, z] = randRing(80, 180);
    if (inTown(x, z)) continue;
    await place('birch1.glb', 6.2 * (0.8 + rng() * 0.5), x, z);
  }
}

// ---------------------------------------------------------------- KayKit -> Quaternius retarget (FK bake)
const RETARGET_MAP = {
  hips: 'hips', spine: 'abdomen', chest: 'chest', head: 'head',
  upperarml: 'upperarml', lowerarml: 'lowerarml', handl: 'handl',
  upperarmr: 'upperarmr', lowerarmr: 'lowerarmr', handr: 'handr',
  upperlegl: 'upperlegl', lowerlegl: 'lowerlegl', footl: 'footl',
  upperlegr: 'upperlegr', lowerlegr: 'lowerlegr', footr: 'footr',
};
const RETARGET_CLIPS = ['Idle', 'Walking_A', 'Walking_B', 'Running_A'];
let rtSource = null;
async function retargetSource() {
  if (rtSource) return rtSource;
  const gltf = await loader.loadAsync('/models/characters/_kaykit_rogue_source.glb');
  const model = SkeletonUtils.clone(gltf.scene);
  model.updateWorldMatrix(true, true);
  const bones = {}, bindQ = new Map(), bindPos = new Map();
  model.traverse(o => {
    if (o.isBone) {
      bones[normBoneName(o)] = o;
      bindQ.set(o, o.getWorldQuaternion(new THREE.Quaternion()));
      bindPos.set(o, o.getWorldPosition(new THREE.Vector3()));
    }
  });
  rtSource = { gltf, model, bones, bindQ, bindPos, mixer: new THREE.AnimationMixer(model) };
  return rtSource;
}
function sanitizeBoneNames(model) {
  model.traverse(o => { if (o.isBone) o.name = o.name.replace(/[^a-zA-Z0-9_]/g, '_'); });
}
function boneDepthOf(o) { let d = 0; while (o.parent) { d++; o = o.parent; } return d; }
async function bakeKayKitClips(tgtModel) {
  const src = await retargetSource();
  tgtModel.updateWorldMatrix(true, true);
  const tBones = {}, tBindQ = new Map();
  tgtModel.traverse(o => {
    if (o.isBone) { tBones[normBoneName(o)] = o; tBindQ.set(o, o.getWorldQuaternion(new THREE.Quaternion())); }
  });
  const pairs = [];
  for (const [sn, tn] of Object.entries(RETARGET_MAP)) {
    const sb = src.bones[sn], tb = tBones[tn];
    if (sb && tb) pairs.push({ s: sb, t: tb, sBindInv: src.bindQ.get(sb).clone().invert(), tBind: tBindQ.get(tb), depth: boneDepthOf(tb) });
  }
  pairs.sort((a, b) => a.depth - b.depth);
  const sHips = src.bones.hips, tHips = tBones.hips;
  const sHipsY0 = src.bindPos.get(sHips).y;
  const tHipsLocal0 = tHips ? tHips.position.clone() : null;
  const tHipsWorldY0 = tHips ? tHips.getWorldPosition(new THREE.Vector3()).y : 1;
  const scaleY = tHipsWorldY0 / Math.max(0.05, sHipsY0);
  const clips = [], FPS = 30;
  const qS = new THREE.Quaternion(), qTmp = new THREE.Quaternion(), qPar = new THREE.Quaternion(), qLoc = new THREE.Quaternion();
  const vHips = new THREE.Vector3();
  for (const clipName of RETARGET_CLIPS) {
    const clip = src.gltf.animations.find(a => a.name === clipName);
    if (!clip) continue;
    const dur = clip.duration || 0.1;
    const n = Math.max(2, Math.round(dur * FPS) + 1);
    const times = new Float32Array(n);
    const vals = new Map(pairs.map(p => [p.t, new Float32Array(n * 4)]));
    const hipsVals = new Float32Array(n * 3);
    const act = src.mixer.clipAction(clip);
    src.mixer.stopAllAction();
    act.reset(); act.setLoop(THREE.LoopRepeat, Infinity); act.enabled = true; act.setEffectiveWeight(1); act.play();
    const newWorldQ = new Map();
    for (let i = 0; i < n; i++) {
      const t = dur * i / (n - 1);
      times[i] = t;
      src.mixer.setTime(t);
      src.model.updateWorldMatrix(true, true);
      newWorldQ.clear();
      for (const p of pairs) {
        p.s.getWorldQuaternion(qS);
        qTmp.copy(qS).multiply(p.sBindInv).multiply(p.tBind);
        const parent = p.t.parent;
        if (parent && newWorldQ.has(parent)) qPar.copy(newWorldQ.get(parent));
        else if (parent && tBindQ.has(parent)) qPar.copy(tBindQ.get(parent));
        else qPar.identity();
        qLoc.copy(qPar).invert().multiply(qTmp);
        const arr = vals.get(p.t);
        arr[i * 4] = qLoc.x; arr[i * 4 + 1] = qLoc.y; arr[i * 4 + 2] = qLoc.z; arr[i * 4 + 3] = qLoc.w;
        newWorldQ.set(p.t, qTmp.clone());
      }
      if (tHips) {
        sHips.getWorldPosition(vHips);
        hipsVals[i * 3] = tHipsLocal0.x;
        hipsVals[i * 3 + 1] = tHipsLocal0.y + (vHips.y - sHipsY0) * scaleY;
        hipsVals[i * 3 + 2] = tHipsLocal0.z;
      }
    }
    const tracks = [];
    for (const p of pairs) tracks.push(new THREE.QuaternionKeyframeTrack(p.t.name + '.quaternion', times, vals.get(p.t)));
    if (tHips) tracks.push(new THREE.VectorKeyframeTrack(tHips.name + '.position', times, hipsVals));
    clips.push(new THREE.AnimationClip(clipName, dur, tracks));
  }
  src.mixer.stopAllAction();
  return clips;
}

// ---------------------------------------------------------------- character factory
const templates = new Map(); // modelKey -> {scene, clips}
async function getTemplate(modelKey) {
  if (templates.has(modelKey)) return templates.get(modelKey);
  const sceneRoot = await loadScene('/models/characters/' + modelKey + '.glb');
  sanitizeBoneNames(sceneRoot);
  const clips = await bakeKayKitClips(sceneRoot);
  const tpl = { scene: sceneRoot, clips };
  templates.set(modelKey, tpl);
  return tpl;
}
function findBone(root, name) {
  let found = null;
  root.traverse(o => { if (!found && o.isBone && normBoneName(o) === name) found = o; });
  return found;
}
function buildHat(color) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.95 });
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.185, 0.20, 0.014, 24), mat);
  const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.098, 0.122, 0.115, 24), mat);
  crown.position.y = 0.062;
  const bandMat = new THREE.MeshStandardMaterial({ color: 0x2a1c10, roughness: 0.9 });
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.124, 0.128, 0.03, 24), bandMat);
  band.position.y = 0.028;
  g.add(brim, crown, band);
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; } });
  return g;
}
function buildBadge() {
  const shape = new THREE.Shape();
  const outer = 0.042, inner = 0.018;
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
  }
  shape.closePath();
  const geo = new THREE.ShapeGeometry(shape);
  const mat = new THREE.MeshStandardMaterial({ color: 0xd8a93c, metalness: 0.85, roughness: 0.32 });
  return new THREE.Mesh(geo, mat);
}
async function makeCharacter(cfg, walkVariant) {
  const tpl = await getTemplate(cfg.model);
  const node = SkeletonUtils.clone(tpl.scene);
  node.updateWorldMatrix(true, true);
  const natH = setFromObjectHeight(node);
  const k = cfg.height / Math.max(natH, 0.01);
  const inner = new THREE.Group();
  inner.scale.setScalar(k);
  inner.add(node);
  const g = new THREE.Group();
  g.add(inner);
  g.updateMatrixWorld(true, true);
  const box = new THREE.Box3().setFromObject(inner);
  inner.position.y = -box.min.y;
  g.updateMatrixWorld(true, true);
  // Hat pinned to the Head bone (world transform preserved via attach()).
  if (cfg.hat !== undefined) {
    const head = findBone(node, 'head');
    if (head) {
      const hp = head.getWorldPosition(new THREE.Vector3());
      const hat = buildHat(cfg.hat);
      hat.position.set(hp.x, hp.y + 0.105, hp.z);
      hat.rotation.set(0.05, 0, 0.02);
      g.add(hat);
      g.updateMatrixWorld(true, true);
      head.attach(hat);
    }
  }
  if (cfg.badge) {
    const chest = findBone(node, 'chest');
    if (chest) {
      const cp = chest.getWorldPosition(new THREE.Vector3());
      const badge = buildBadge();
      badge.position.set(cp.x, cp.y + 0.02, cp.z + 0.17);
      g.add(badge);
      g.updateMatrixWorld(true, true);
      chest.attach(badge);
    }
  }
  shadowify(g);
  const mixer = new THREE.AnimationMixer(node);
  const byName = {};
  for (const c of tpl.clips) byName[c.name] = c;
  const actions = {
    idle: mixer.clipAction(byName['Idle']),
    walk: mixer.clipAction(byName[walkVariant === 'B' ? 'Walking_B' : 'Walking_A']),
    run: mixer.clipAction(byName['Running_A']),
  };
  for (const a of Object.values(actions)) { if (a) { a.enabled = false; } }
  if (actions.idle) { actions.idle.enabled = true; actions.idle.setEffectiveWeight(1); actions.idle.play(); }
  g.visible = false;
  scene.add(g);
  return {
    g, mixer, actions, cur: actions.idle, loco: 'idle',
    pos: new THREE.Vector3(), yaw: 0, targetPos: new THREE.Vector3(), targetYaw: 0,
    moving: false,
    timeScales: { idle: 1, walk: walkVariant === 'npc' ? 0.95 : 1.55, run: 1.12 },
  };
}
function setFromObjectHeight(root) {
  root.updateWorldMatrix(true, true);
  const box = new THREE.Box3().setFromObject(root);
  return box.max.y - box.min.y;
}
function setLoco(actor, mode) {
  if (actor.loco === mode) return;
  const next = actor.actions[mode];
  if (!next) return;
  actor.loco = mode;
  next.enabled = true;
  next.setEffectiveTimeScale(actor.timeScales[mode] || 1);
  next.reset();
  next.setEffectiveWeight(1);
  next.fadeIn(0.22);
  next.play();
  if (actor.cur && actor.cur !== next) actor.cur.fadeOut(0.22);
  actor.cur = next;
}

// ---------------------------------------------------------------- actors
let player = null;
const npcs = [];
async function createActors() {
  player = await makeCharacter(PLAYER_CFG, 'A');
  if (serverPlayer) {
    player.pos.set(serverPlayer.x, 0, serverPlayer.z);
    player.yaw = serverPlayer.yaw;
    player.targetYaw = serverPlayer.yaw;
    player.g.visible = true;
  } else {
    player.pos.set(-34, 0, 0); player.yaw = Math.PI / 2;
    player.targetYaw = player.yaw;
  }
  player.targetPos.copy(player.pos);
  for (let i = 0; i < 12; i++) {
    let cfg;
    if (ROLE_CFG[i]) {
      cfg = { ...ROLE_CFG[i] };
      cfg.height = MODEL_HEIGHT[cfg.model] * 1.01;
    } else {
      const model = TOWNFOLK_MODELS[(i * 7) % TOWNFOLK_MODELS.length];
      cfg = { model, height: MODEL_HEIGHT[model], hat: [0x7a5a34, 0x8c4a2f, 0x4a3826, 0x9c7c4c][i % 4] };
    }
    const actor = await makeCharacter(cfg, i % 3 === 0 ? 'B' : 'A');
    actor.timeScales.walk = 0.95;
    const st = npcServer[i];
    if (st) {
      actor.targetPos.set(st.x, 0, st.z);
      actor.targetYaw = st.yaw;
      actor.moving = st.moving;
      actor.pos.copy(actor.targetPos);
      actor.yaw = st.yaw;
      actor.g.visible = true;
    }
    npcs.push(actor);
  }
}

// ---------------------------------------------------------------- networking
const wsProto = location.protocol === 'https:' ? 'wss:' : 'ws:';
const ws = new WebSocket(`${wsProto}//${location.host}`);
ws.onmessage = ev => {
  let m;
  try { m = JSON.parse(ev.data); } catch { return; }
  if (m.type === 'static') {
    gridHeights = new Float32Array(51 * 51);
    m.grid.split('\n').forEach((row, r) => {
      row.trim().split(/\s+/).forEach((v, c) => { if (r < 51 && c < 51) gridHeights[r * 51 + c] = Number(v) / 1000; });
    });
    layout = m.layout.split('\n').map(line => {
      const f = line.trim().split(/\s+/);
      if (f[0] !== 'B') return null;
      return { model: Number(f[1]), x: Number(f[2]) / 1000, z: Number(f[3]) / 1000, yaw: Number(f[4]) / 1000, sign: Number(f[5]), w: Number(f[6]) / 1000, d: Number(f[7]) / 1000, h: Number(f[8]) / 1000 };
    }).filter(Boolean);
    buildTerrain();
    STATIC_WAITERS.splice(0).forEach(r => r());
  } else if (m.type === 'snapshot') {
    applySnapshot(m.text);
  }
};
ws.onerror = () => setStatus('Connection problem — is the server running?');
ws.onclose = () => setStatus('Disconnected from the Blood server. Reload to retry.');

function applySnapshot(text) {
  for (const line of text.split('\n')) {
    const f = line.split(' ');
    if (f[0] === 'P') {
      const x = Number(f[1]) / 1000, z = Number(f[2]) / 1000;
      serverPlayer = {
        x, z, yaw: Number(f[3]) / 1000, hp: Number(f[4]) / 1000, stamina: Number(f[5]) / 1000,
        hunger: Number(f[6]) / 1000, thirst: Number(f[7]) / 1000, money: Number(f[8]),
        moving: f[9] === '1', speed: Number(f[10]) / 1000, tick: Number(f[11]),
      };
      if (player) {
        // Gentle correction of the client prediction toward Blood authority.
        const dx = x - player.pos.x, dz = z - player.pos.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.001) {
          const applied = Math.min(d, 4) * 0.45;
          player.pos.x += dx * (applied / d);
          player.pos.z += dz * (applied / d);
        }
        player.targetYaw = serverPlayer.yaw;
      }
      updateHUD();
    } else if (f[0] === 'N') {
      const i = Number(f[1]);
      const st = { x: Number(f[2]) / 1000, z: Number(f[3]) / 1000, yaw: Number(f[4]) / 1000, moving: f[5] === '1' };
      npcServer[i] = st;
      const a = npcs[i];
      if (a) {
        a.targetPos.set(st.x, 0, st.z);
        a.targetYaw = st.yaw;
        a.moving = st.moving;
      }
    }
  }
  if (!firstSnapshot) {
    firstSnapshot = true;
    if (player) { player.g.visible = true; player.pos.set(serverPlayer.x, 0, serverPlayer.z); player.yaw = serverPlayer.yaw; }
    for (const a of npcs) { a.g.visible = true; a.pos.copy(a.targetPos); a.yaw = a.targetYaw; }
    maybeRevealed();
  }
}

// ---------------------------------------------------------------- HUD
const el = id => document.getElementById(id);
function updateHUD() {
  if (!serverPlayer) return;
  const p = serverPlayer;
  el('bar-hp').style.width = clamp(p.hp, 0, 100) + '%';
  el('bar-st').style.width = clamp(p.stamina, 0, 100) + '%';
  el('bar-hu').style.width = clamp(p.hunger, 0, 100) + '%';
  el('bar-th').style.width = clamp(p.thirst, 0, 100) + '%';
  el('hud-money').textContent = String(p.money);
  el('hud-tick').textContent = 'Blood tick ' + p.tick;
}

// ---------------------------------------------------------------- input + camera
const keys = {};
addEventListener('keydown', e => { keys[e.code] = true; });
addEventListener('keyup', e => { keys[e.code] = false; });
let camYaw = Math.PI / 2, camPitch = 0.32, camDist = 7.5;
let pointerLocked = false;
renderer.domElement.addEventListener('click', () => {
  if (!pointerLocked) renderer.domElement.requestPointerLock();
});
document.addEventListener('pointerlockchange', () => {
  pointerLocked = document.pointerLockElement === renderer.domElement;
  el('hint').classList.toggle('hidden', pointerLocked);
});
addEventListener('mousemove', e => {
  if (!pointerLocked) return;
  camYaw -= e.movementX * 0.0026;
  camPitch = clamp(camPitch + e.movementY * 0.0022, -0.12, 1.2);
});
addEventListener('wheel', e => {
  camDist = clamp(camDist * (e.deltaY > 0 ? 1.12 : 0.9), 3, 14);
}, { passive: true });

function currentInput() {
  const fwd = (keys.KeyW || keys.ArrowUp) ? 1 : 0, back = (keys.KeyS || keys.ArrowDown) ? 1 : 0;
  const left = (keys.KeyA || keys.ArrowLeft) ? 1 : 0, right = (keys.KeyD || keys.ArrowRight) ? 1 : 0;
  return {
    // ix sign: Blood's strafe axis is screen-left in this camera convention (verified vs Math).
    ix: left - right,
    iz: fwd - back,
    cam: camYaw,
    sprint: !!(keys.ShiftLeft || keys.ShiftRight),
  };
}
let lastSend = 0, lastSentJson = '';
function maybeSendInput(now) {
  const inp = currentInput();
  const j = JSON.stringify(inp);
  if ((now - lastSend > 100 || j !== lastSentJson) && ws.readyState === 1) {
    ws.send(JSON.stringify({ type: 'input', ...inp }));
    lastSend = now; lastSentJson = j;
  }
  return inp;
}

// ---------------------------------------------------------------- main loop
const clock = new THREE.Clock();
const camTarget = new THREE.Vector3();
function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  const now = performance.now();
  const inp = maybeSendInput(now);

  if (player) {
    // --- client prediction (presentation only; Blood snapshot corrects) ---
    const len = Math.hypot(inp.ix, inp.iz);
    const mag = Math.min(len, 1);
    const sprinting = inp.sprint && len > 0.01 && (!serverPlayer || serverPlayer.stamina > 2);
    const speed = sprinting ? SPRINT_SPEED : WALK_SPEED;
    let face = null;
    if (len > 0.01) {
      const nx = inp.ix / len, nz = inp.iz / len;
      const s = Math.sin(inp.cam), c = Math.cos(inp.cam);
      const wx = nz * s + nx * c, wz = nz * c - nx * s;
      player.pos.x += wx * speed * mag * dt;
      player.pos.z += wz * speed * mag * dt;
      face = Math.atan2(wx, wz);
    }
    const yawGoal = face !== null ? face : player.targetYaw;
    player.yaw = angleLerp(player.yaw, yawGoal, Math.min(1, dt * (face !== null ? 10 : 3)));
    setLoco(player, len > 0.01 ? (sprinting ? 'run' : 'walk') : 'idle');
    const gy = sampleHeight(player.pos.x, player.pos.z);
    player.g.position.set(player.pos.x, gy, player.pos.z);
    player.g.rotation.y = player.yaw;
    player.mixer.update(dt);
  }

  for (const a of npcs) {
    const t = 1 - Math.exp(-3.2 * dt);
    a.pos.lerp(a.targetPos, t);
    a.yaw = angleLerp(a.yaw, a.targetYaw, Math.min(1, dt * 5));
    setLoco(a, a.moving ? 'walk' : 'idle');
    a.g.position.set(a.pos.x, sampleHeight(a.pos.x, a.pos.z), a.pos.z);
    a.g.rotation.y = a.yaw;
    a.mixer.update(dt);
  }

  // --- third-person camera ---
  const anchor = player ? player.pos : new THREE.Vector3(-34, 0, 0);
  camTarget.set(anchor.x, sampleHeight(anchor.x, anchor.z) + 1.55, anchor.z);
  const cp = Math.cos(camPitch), sp = Math.sin(camPitch);
  const off = new THREE.Vector3(Math.sin(camYaw) * cp, sp, Math.cos(camYaw) * cp).multiplyScalar(camDist);
  const desired = camTarget.clone().sub(off);
  const groundY = sampleHeight(desired.x, desired.z) + 0.5;
  if (desired.y < groundY) desired.y = groundY;
  camera.position.lerp(desired, Math.min(1, dt * 14));
  camera.lookAt(camTarget);

  renderer.render(scene, camera);
}

// ---------------------------------------------------------------- boot
let worldBuilt = false;
async function maybeRevealed() {
  if (worldBuilt && firstSnapshot) {
    el('hud').classList.remove('hidden');
    const l = el('loading');
    l.classList.add('done');
    setTimeout(() => l.remove(), 800);
  }
}
(async function boot() {
  setStatus('Waiting for the Blood server…');
  await whenStatic();
  animate();
  setStatus('Raising Dry Gulch…');
  await buildTown();
  worldBuilt = true;
  const scatterP = scatterNature().catch(e => console.warn('[scatter]', e));
  setStatus('Teaching folks to walk…');
  await createActors();
  await scatterP;
  maybeRevealed();
  setStatus('Saddling up…');
})();
