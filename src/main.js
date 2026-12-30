// EMBERFALL client — cinematic stylised 3D, Three.js.
// Server is authoritative; this client renders, predicts camera feel, plays synth audio.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { heightAt, inTown, LOCATIONS, BUILDINGS, DUNGEONS, CLASSES, WATER_BODIES, waterLevelAt } from '../shared/world.js';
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
renderer.toneMappingExposure = 1.15;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
const treeColliders = []; // P7: camera must avoid trees — filled by the vegetation scatter
scene.background = new THREE.Color(0x87b5dd);
scene.fog = new THREE.FogExp2(0xbcd3e8, 0.0052);
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 900);
scene.add(camera);

// Image-based lighting: soft sky/studio environment, kept subtle per-material (envMapIntensity).
try {
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(renderer), 0.04).texture;
  pmrem.dispose();
} catch (e) { /* enhancement only — direct lights carry the scene if this fails */ }

const hemi = new THREE.HemisphereLight(0xcfe4ff, 0x5c6b42, 0.85); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffe3b0, 2.7);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -78; sun.shadow.camera.right = 78; sun.shadow.camera.top = 78; sun.shadow.camera.bottom = -78;
sun.shadow.camera.near = 1; sun.shadow.camera.far = 340; sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
scene.add(sun); scene.add(sun.target);
const amb = new THREE.AmbientLight(0x44506a, 0.25); scene.add(amb);
let cloudMat = null;

// sky dome: vertical gradient + sun disc/glow + warm horizon band
const skyUniforms = {
  top: { value: new THREE.Color(0x4f96d8) }, bot: { value: new THREE.Color(0xd6ecf7) },
  sunDir: { value: new THREE.Vector3(0.4, 0.5, 0.3) }, sunCol: { value: new THREE.Color(0xffe9bd) },
};
const sky = new THREE.Mesh(new THREE.SphereGeometry(480, 32, 16), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false, uniforms: skyUniforms,
  vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
  fragmentShader: [
    'uniform vec3 top; uniform vec3 bot; uniform vec3 sunDir; uniform vec3 sunCol; varying vec3 vP;',
    'void main(){ vec3 d = normalize(vP); float h = d.y;',
    'vec3 col = mix(bot, top, pow(clamp(h,0.0,1.0), 0.55));',
    'if (h < 0.0) col = mix(bot, bot*0.72, clamp(-h*3.0,0.0,1.0));',
    'float s = max(dot(d, normalize(sunDir)), 0.0);',
    'col += sunCol * (pow(s, 420.0)*1.8 + pow(s, 24.0)*0.35 + pow(s, 4.0)*0.12);',
    'col += sunCol * pow(s,2.0) * (1.0-abs(h)) * 0.10;',
    'gl_FragColor = vec4(col, 1.0); }',
  ].join('\n'),
}));
scene.add(sky);
// stars
{
  const n = 800, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const th = rand() * Math.PI * 2, ph = Math.acos(rand() * 0.95), r = 450;
    pos[i * 3] = r * Math.sin(ph) * Math.cos(th); pos[i * 3 + 1] = r * Math.cos(ph) + 10; pos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  var starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 1.5, sizeAttenuation: false, transparent: true, opacity: 0, fog: false });
  const stars = new THREE.Points(g, starMat); stars.name = 'stars'; scene.add(stars);
}
// clouds: layered soft puffs, tinted by the day cycle (cloudMat updated in applySky)
const clouds = [];
{
  cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, transparent: true, opacity: 0.8, emissive: 0xaebfd8, emissiveIntensity: 0.35, depthWrite: false });
  for (let i = 0; i < 12; i++) {
    const grp = new THREE.Group();
    const puffs = 3 + Math.floor(rand() * 4);
    for (let j = 0; j < puffs; j++) {
      const s = new THREE.Mesh(new THREE.SphereGeometry(5 + rand() * 9, 12, 9), cloudMat);
      s.position.set(j * 7.5 - puffs * 3.8, (rand() - .5) * 2.4, rand() * 7 - 3.5); s.scale.y = 0.38;
      grp.add(s);
    }
    grp.position.set(rand() * 520 - 260, 88 + rand() * 48, rand() * 520 - 260);
    grp.rotation.y = rand() * Math.PI;
    scene.add(grp); clouds.push(grp);
  }
}

// ───────────────────────── helpers ─────────────────────────
function mat(color, rough = 0.9, metal = 0, emissive = 0x000000, ei = 1) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, emissive, emissiveIntensity: ei });
  m.envMapIntensity = 0.35;
  return m;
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
  const uv = [];
  for (let i = 0; i < pos.length; i += 3) {
    const vx = pos[i], vy = pos[i + 1], vz = pos[i + 2];
    uv.push(vz * 0.34, (1 - Math.abs(vx) / hw) * 1.7 + vy * 0.05);
  }
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

// ── procedural textures (canvas-painted PBR-style colour + bump) ──
if (typeof CanvasRenderingContext2D !== 'undefined' && !CanvasRenderingContext2D.prototype.roundRect) {
  CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h) { this.rect(x, y, w, h); return this; };
}
const artRand = mulberry(777);
function canvasTex(size, draw, rx = 1, ry = 1) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.anisotropy = 4;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function repTex(tex, rx, ry) { const t = tex.clone(); t.repeat.set(rx, ry); t.needsUpdate = true; return t; }
function paintSpeckle(x, size, n, cols, rMin, rMax, aMax) {
  for (let i = 0; i < n; i++) {
    x.globalAlpha = 0.15 + artRand() * aMax;
    x.fillStyle = cols[(artRand() * cols.length) | 0];
    const r = rMin + artRand() * (rMax - rMin);
    x.beginPath(); x.ellipse(artRand() * size, artRand() * size, r, r * (0.5 + artRand() * 0.7), artRand() * 3, 0, 7); x.fill();
  }
  x.globalAlpha = 1;
}
const groundTex = canvasTex(256, (x, s) => {
  x.fillStyle = '#c9c9c2'; x.fillRect(0, 0, s, s);
  paintSpeckle(x, s, 900, ['#a8b394', '#e2e2d8', '#b5a98e', '#d8dcc8'], 1, 5, 0.5);
  paintSpeckle(x, s, 130, ['#8f9a76', '#e8e8e0'], 0.6, 1.6, 0.7);
}, 42, 42);
const barkTex = canvasTex(256, (x, s) => {
  x.fillStyle = '#6e4c30'; x.fillRect(0, 0, s, s);
  for (let i = 0; i < 70; i++) {
    x.strokeStyle = ['#4c331e', '#86603c', '#3c2814', '#95744c'][(artRand() * 4) | 0];
    x.globalAlpha = 0.35 + artRand() * 0.5; x.lineWidth = 1 + artRand() * 4;
    const bx = artRand() * s; x.beginPath(); x.moveTo(bx, -5);
    x.bezierCurveTo(bx + (artRand() - .5) * 22, s * .33, bx + (artRand() - .5) * 22, s * .66, bx + (artRand() - .5) * 14, s + 5); x.stroke();
  }
  x.globalAlpha = 1; paintSpeckle(x, s, 90, ['#5a3d24', '#7d5a38'], 1.5, 4, 0.4);
}, 2, 2);
const stoneTex = canvasTex(256, (x, s) => {
  x.fillStyle = '#5d5a54'; x.fillRect(0, 0, s, s);
  const rows = 5, rh = s / rows;
  for (let r = 0; r < rows; r++) {
    let bx = (r % 2) * -30;
    while (bx < s) {
      const bw = 52 + artRand() * 44, g = 118 + artRand() * 42;
      x.fillStyle = `rgb(${g | 0},${(g * 0.97) | 0},${(g * 0.9) | 0})`;
      const v = 4 + artRand() * 4;
      x.beginPath(); x.roundRect(bx + v, r * rh + v, bw - v * 2, rh - v * 2, 7); x.fill();
      x.fillStyle = 'rgba(255,255,255,0.10)';
      x.beginPath(); x.roundRect(bx + v + 3, r * rh + v + 2, bw - v * 2 - 6, (rh - v * 2) * 0.4, 5); x.fill();
      bx += bw;
    }
  }
  paintSpeckle(x, s, 500, ['#6f6a60', '#98938a', '#7c766a'], 0.7, 2.6, 0.5);
}, 2, 2);
const plasterTex = canvasTex(256, (x, s) => {
  x.fillStyle = '#e9d6ae'; x.fillRect(0, 0, s, s);
  paintSpeckle(x, s, 260, ['#dcc294', '#f4e7c8', '#cbb184'], 4, 16, 0.35);
  paintSpeckle(x, s, 500, ['#c9a978', '#f0dfbc'], 0.7, 2, 0.5);
  for (let i = 0; i < 12; i++) { x.globalAlpha = 0.08; x.fillStyle = '#8a6f4a'; x.fillRect(0, artRand() * s, s, 1 + artRand() * 3); }
  x.globalAlpha = 1;
}, 2, 2);
const shingleTex = canvasTex(256, (x, s) => {
  x.fillStyle = '#5f4128'; x.fillRect(0, 0, s, s);
  const rh = 26, sw = 34;
  for (let r = 0; r < s / rh + 1; r++) {
    for (let cx = -1; cx < s / sw + 1; cx++) {
      const v = 96 + artRand() * 55;
      x.fillStyle = `rgb(${(v * 1.12) | 0},${(v * 0.72) | 0},${(v * 0.45) | 0})`;
      const px = cx * sw + (r % 2) * sw / 2, py = r * rh;
      x.beginPath(); x.roundRect(px + 1.5, py, sw - 3, rh + 10, 5); x.fill();
      x.fillStyle = 'rgba(255,230,190,0.13)'; x.fillRect(px + 3, py + rh - 2, sw - 6, 3);
    }
  }
}, 3, 3);
const woodTex = canvasTex(256, (x, s) => {
  x.fillStyle = '#7d5a36'; x.fillRect(0, 0, s, s);
  const ph = 42;
  for (let r = 0; r < s / ph; r++) {
    const v = 108 + artRand() * 34;
    x.fillStyle = `rgb(${(v * 1.18) | 0},${(v * 0.84) | 0},${(v * 0.5) | 0})`;
    x.fillRect(2, r * ph + 2, s - 4, ph - 4);
    x.strokeStyle = 'rgba(70,45,20,0.5)'; x.lineWidth = 1.4;
    for (let i = 0; i < 5; i++) {
      x.beginPath(); const gy = r * ph + 5 + artRand() * (ph - 10);
      x.moveTo(0, gy); x.bezierCurveTo(s * .3, gy + (artRand() - .5) * 5, s * .7, gy + (artRand() - .5) * 5, s, gy); x.stroke();
    }
    x.fillStyle = 'rgba(30,20,10,0.85)';
    x.beginPath(); x.arc(10, r * ph + ph / 2, 2.2, 0, 7); x.arc(s - 10, r * ph + ph / 2, 2.2, 0, 7); x.fill();
  }
}, 2, 2);
const cobbleTex = canvasTex(256, (x, s) => {
  x.fillStyle = '#575046'; x.fillRect(0, 0, s, s);
  const n = 5, cw = s / n;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const g = 122 + artRand() * 38, jx = (artRand() - .5) * 5, jy = (artRand() - .5) * 5;
    x.fillStyle = `rgb(${g | 0},${(g * 0.95) | 0},${(g * 0.85) | 0})`;
    x.beginPath(); x.roundRect(i * cw + 3 + jx, j * cw + 3 + jy, cw - 6, cw - 6, 11); x.fill();
    x.fillStyle = 'rgba(255,255,255,0.12)';
    x.beginPath(); x.ellipse(i * cw + cw * .38 + jx, j * cw + cw * .32 + jy, cw * .2, cw * .13, -0.5, 0, 7); x.fill();
  }
  paintSpeckle(x, s, 160, ['#6d6355', '#877d6c'], 1, 3, 0.45);
}, 3, 3);
const clothTex = canvasTex(256, (x, s) => {
  x.fillStyle = '#cbbfa5'; x.fillRect(0, 0, s, s);
  x.globalAlpha = 0.16; x.strokeStyle = '#8a7a5c'; x.lineWidth = 1;
  for (let i = 0; i < s; i += 4) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, s); x.stroke(); x.beginPath(); x.moveTo(0, i); x.lineTo(s, i); x.stroke(); }
  x.globalAlpha = 1; paintSpeckle(x, s, 120, ['#b3a284', '#ddd2ba'], 3, 9, 0.3);
}, 2, 2);
const stripeTex = canvasTex(256, (x, s) => {
  for (let i = 0; i < 8; i++) { x.fillStyle = i % 2 ? '#ddd6c4' : '#f4efe2'; x.fillRect(i * s / 8, 0, s / 8, s); }
  x.globalAlpha = 0.12; x.fillStyle = '#7a6a4e';
  for (let i = 0; i < s; i += 5) x.fillRect(0, i, s, 1);
  x.globalAlpha = 1;
}, 3, 1);
const leafTex = canvasTex(256, (x, s) => {
  x.clearRect(0, 0, s, s);
  for (let i = 0; i < 110; i++) {
    const g = 58 + artRand() * 60;
    x.fillStyle = `rgb(${(g * 0.55) | 0},${g | 0},${(g * 0.42) | 0})`;
    x.globalAlpha = 0.85 + artRand() * 0.15;
    const px = artRand() * s, py = artRand() * s, len = 14 + artRand() * 26;
    x.beginPath(); x.ellipse(px, py, len * 0.32, len, artRand() * 3.14, 0, 7); x.fill();
  }
  x.globalAlpha = 1;
}, 1, 1);
const ringsTex = canvasTex(128, (x, s) => {
  x.fillStyle = '#c9a876'; x.fillRect(0, 0, s, s);
  x.strokeStyle = '#9a7a4e';
  for (let r = 6; r < s * 0.72; r += 5 + artRand() * 4) {
    x.globalAlpha = 0.4 + artRand() * 0.4; x.lineWidth = 1 + artRand() * 1.6;
    x.beginPath(); x.arc(s / 2, s / 2, r, 0, 7); x.stroke();
  }
  x.globalAlpha = 1;
}, 1, 1);
const emblemTex = canvasTex(128, (x, s) => {
  x.fillStyle = '#8a2432'; x.fillRect(0, 0, s, s);
  x.strokeStyle = '#d8a83c'; x.lineWidth = 5; x.strokeRect(9, 9, s - 18, s - 18);
  x.fillStyle = '#e8c05a';
  x.beginPath(); // bell
  x.moveTo(s * .5, s * .2); x.quadraticCurveTo(s * .72, s * .34, s * .7, s * .62);
  x.lineTo(s * .78, s * .72); x.lineTo(s * .22, s * .72); x.lineTo(s * .3, s * .62);
  x.quadraticCurveTo(s * .28, s * .34, s * .5, s * .2); x.fill();
  x.beginPath(); x.arc(s * .5, s * .8, s * .07, 0, 7); x.fill(); // clapper
  x.fillRect(s * .36, s * .14, s * .28, s * .07); // beam
}, 1, 1);

function texMat(map, color = 0xffffff, rough = 0.95, extra = {}) {
  const m = new THREE.MeshStandardMaterial({
    map, color, roughness: rough, metalness: extra.metal ?? 0,
    bumpMap: extra.noBump ? null : map, bumpScale: extra.bump ?? 0.45,
    emissive: extra.emissive ?? 0x000000, emissiveIntensity: extra.ei ?? 1,
    transparent: !!extra.transparent, alphaTest: extra.alphaTest ?? 0,
    side: extra.side ?? THREE.FrontSide, flatShading: !!extra.flat,
  });
  m.envMapIntensity = extra.envI ?? 0.35;
  return m;
}
const stdBark = () => texMat(barkTex, 0xffffff, 1, { bump: 0.7 });
const stdStone = (rx = 2, ry = 2, tint = 0xffffff) => texMat(repTex(stoneTex, rx, ry), tint, 1, { bump: 0.65 });
const stdWood = (tint = 0xffffff) => texMat(woodTex, tint, 0.95, { bump: 0.4 });
const stdPlaster = (tint = 0xffffff) => texMat(plasterTex, tint, 0.96, { bump: 0.25 });
const stdShingle = (tint = 0xffffff) => texMat(shingleTex, tint, 0.95, { bump: 0.5 });
const stdCloth = (tint = 0xffffff, extra = {}) => texMat(clothTex, tint, 1, { bump: 0.3, ...extra });

// ── geometry sculpting helpers ──
function noise3(x, y, z) { return Math.sin(x * 3.1 + y * 1.7) * 0.5 + Math.sin(y * 4.3 + z * 2.9) * 0.3 + Math.sin(z * 5.1 + x * 2.3) * 0.2; }
function blobGeo(r, detail, rough, seed = 0, squashBottom = 0) {
  const g = new THREE.IcosahedronGeometry(r, detail);
  const p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.set(p.getX(i), p.getY(i), p.getZ(i));
    const s = 1 + noise3(v.x * 1.7 / r + seed, v.y * 1.7 / r, v.z * 1.7 / r) * rough;
    v.multiplyScalar(s);
    if (squashBottom > 0 && v.y < -r * (1 - squashBottom)) v.y = -r * (1 - squashBottom) + (v.y + r * (1 - squashBottom)) * 0.35;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}
function taperedTube(points, r0, r1, radialSegs = 7, segs = 16) {
  const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(p[0], p[1], p[2])));
  const g = new THREE.TubeGeometry(curve, segs, r0, radialSegs, false);
  const p = g.attributes.position, v = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const u = i / segs; curve.getPointAt(u, c);
    const rr = lerp(r0, r1, u) / r0;
    for (let j = 0; j <= radialSegs; j++) {
      const idx = i * (radialSegs + 1) + j;
      v.set(p.getX(idx), p.getY(idx), p.getZ(idx)).sub(c).multiplyScalar(rr).add(c);
      p.setXYZ(idx, v.x, v.y, v.z);
    }
  }
  g.computeVertexNormals();
  return g;
}
function tubeMesh(points, r0, r1, material, parent = null, radial = 7, segs = 16) {
  const m = new THREE.Mesh(taperedTube(points, r0, r1, radial, segs), material);
  m.castShadow = true; m.receiveShadow = true;
  if (parent) parent.add(m);
  return m;
}
function latheMesh(profile, material, parent = null, seg = 16) {
  const pts = profile.map(p => new THREE.Vector2(Math.max(0.001, p[0]), p[1]));
  const m = new THREE.Mesh(new THREE.LatheGeometry(pts, seg), material);
  m.castShadow = true; m.receiveShadow = true;
  if (parent) parent.add(m);
  return m;
}
function xformGeo(geo, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = null, sz = null) {
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy ?? sx, sz ?? sx));
  geo.applyMatrix4(m);
  return geo;
}
function mergedMesh(geos, material, parent = null) {
  const parts = geos.map(g => g.index ? g.toNonIndexed() : g);
  const g = mergeGeometries(parts, false) || parts[0];
  const m = new THREE.Mesh(g, material);
  m.castShadow = true; m.receiveShadow = true;
  if (parent) parent.add(m);
  return m;
}
function colorGeo(geo, hex) {
  const c = new THREE.Color(hex), p = geo.attributes.position;
  const arr = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

// ── cloth wave registry (banners, flags, scarves, capes) ──
const animatedCloth = [];
let grassWindShader = null;
function registerCloth(mesh, mode = 'hang', amp = 0.1, speed = 2.6) {
  const p = mesh.geometry.attributes.position;
  const base = new Float32Array(p.array);
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  for (let i = 0; i < p.count; i++) {
    minX = Math.min(minX, p.getX(i)); maxX = Math.max(maxX, p.getX(i));
    minY = Math.min(minY, p.getY(i)); maxY = Math.max(maxY, p.getY(i));
  }
  animatedCloth.push({ mesh, base, mode, amp, speed, phase: artRand() * 6.28, minX, maxX, minY, maxY });
}
function unregisterCloth(root) {
  for (let i = animatedCloth.length - 1; i >= 0; i--) {
    let o = animatedCloth[i].mesh;
    while (o) { if (o === root) { animatedCloth.splice(i, 1); break; } o = o.parent; }
  }
}
function stepWindAssets(dt, t) {
  if (grassWindShader) { try { grassWindShader.uniforms.uTime.value = t; } catch (e) { } }
  for (const c of animatedCloth) {
    const p = c.mesh.geometry.attributes.position; if (!p) continue;
    const arr = p.array, b = c.base;
    const dx = Math.max(0.001, c.maxX - c.minX), dy = Math.max(0.001, c.maxY - c.minY);
    for (let i = 0; i < p.count; i++) {
      const x = b[i * 3], y = b[i * 3 + 1];
      let f = 1;
      if (c.mode === 'hang') f = clamp((c.maxY - y) / dy, 0, 1);
      else if (c.mode === 'side') f = clamp((x - c.minX) / dx, 0, 1);
      const w = Math.sin(t * c.speed + c.phase + x * 3.1 + y * 2.3) * c.amp * f * f;
      arr[i * 3 + 2] = b[i * 3 + 2] + w;
      arr[i * 3] = b[i * 3] + (c.mode === 'hang' ? w * 0.4 * Math.sin(t * c.speed * 0.63 + c.phase + y * 2.0) : 0);
    }
    p.needsUpdate = true;
    if (c.mesh.geometry.computeVertexNormals) { /* normals recomputed cheaply only for small cloth */ }
  }
}
const dampF = (a, b, l, dt) => lerp(a, b, 1 - Math.exp(-l * dt));

const segDist = (x, z, a, b) => {
  const vx = b[0] - a[0], vz = b[1] - a[1], wx = x - a[0], wz = z - a[1];
  const t = clamp((wx * vx + wz * vz) / (vx * vx + vz * vz || 1), 0, 1);
  return Math.hypot(x - (a[0] + vx * t), z - (a[1] + vz * t));
};
const ROADS = [[[0, 82], [48, 56]], [[48, 56], [85, -8]], [[85, -8], [130, -100]], [[130, -100], [185, -185]],
  [[48, 56], [120, 110]], [[120, 110], [185, 165]],
  [[0, 82], [-24, 12]], [[-24, 12], [-45, -60]], [[-45, -60], [-80, -20]], [[-80, -20], [-122, 12]],
  [[-45, -60], [-68, -78]], [[-68, -78], [-130, -60]], [[-130, -60], [-195, -40]],
  [[-45, -60], [-20, -140]], [[-20, -140], [0, -218]], [[-68, -78], [-120, -130]], [[-120, -130], [-170, -185]],
  [[-95, 25], [-140, 80]], [[-140, 80], [-185, 175]]];
function distToRoad(x, z) { let m = 1e9; for (const r of ROADS) m = Math.min(m, segDist(x, z, r[0], r[1])); return m; }

// ───────────────────────── terrain ─────────────────────────
{
  const SIZE = 560, SEG = 234;
  const geo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const cA = new THREE.Color();
  const grass1 = new THREE.Color(0x69b04c), grass2 = new THREE.Color(0x3d7d3c), dry = new THREE.Color(0x9db45e);
  const rock = new THREE.Color(0x81838d), snowC = new THREE.Color(0xf4f7fc), mud = new THREE.Color(0x8f7557), sand = new THREE.Color(0xd3c093), pathC = new THREE.Color(0xa1865f);
  const leafLitter = new THREE.Color(0x6b5a38), forestFloor = new THREE.Color(0x2e6b3a), cobbleC = new THREE.Color(0x9a8d78);
  const inRect = (x, z, x0, x1, z0, z1) => x > x0 && x < x1 && z > z0 && z < z1;
  const PADS_C = [[0, 82, 17], [-45, -60, 26], [85, -35, 40], [-68, -78, 20], [-95, 25, 34], [-122, 12, 15], [185, -185, 34], [-185, 175, 36], [-195, -40, 34], [185, 165, 32], [-170, -185, 32], [0, -218, 36]];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const h = heightAt(x, z);
    pos.setY(i, h);
    const slope = Math.abs(heightAt(x + 1.5, z) - h) + Math.abs(heightAt(x, z + 1.5) - h);
    const n = Math.sin(x * 0.35) * Math.cos(z * 0.31) * 0.5 + Math.sin(x * 0.08 + z * 0.06) * 0.5;
    const n2 = Math.sin(x * 1.7 + z * 0.6) * Math.cos(z * 1.4 - x * 0.4);
    cA.copy(grass1).lerp(grass2, clamp(0.5 + n * 0.55 + n2 * 0.12, 0, 1));
    if (z > 45) cA.lerp(dry, clamp((z - 45) / 40, 0, 0.65));
    const dFor = Math.hypot(x + 95, z - 25);
    if (dFor < 52) {
      cA.lerp(forestFloor, 0.52 * (1 - dFor / 52));
      if (n2 > 0.35) cA.lerp(leafLitter, clamp((n2 - 0.35) * 0.9, 0, 0.55)); // leaf-litter patches
    }
    for (const p of PADS_C) { const d = Math.hypot(x - p[0], z - p[1]); if (d < p[2]) cA.lerp(mud, 0.5 * (1 - d / p[2])); }
    if (inRect(x, z, 49, 121, -62, -8)) cA.lerp(cobbleC, 0.45); // Velhaven streets
    if (inRect(x, z, -68, -22, -82, -38)) cA.lerp(mud, 0.3);      // Ashwick packed earth
    const dp = Math.hypot(x - 48, z - 54);
    if (dp < 20) cA.lerp(sand, clamp(1 - dp / 20, 0, 1) * 0.8);
    // ── P6 regional ground identity ──
    const swampC = new THREE.Color(0x55663c), mireC = new THREE.Color(0x3d4a2e);
    const dVale = Math.hypot(x + 185, z - 175);
    if (dVale < 64) { cA.lerp(swampC, 0.55 * (1 - dVale / 64)); if (n2 > 0.3) cA.lerp(mireC, 0.4); }
    const dBlack = Math.hypot(x + 195, z + 40);
    if (dBlack < 62) { cA.lerp(new THREE.Color(0x2c3a26), 0.6 * (1 - dBlack / 62)); if (n2 > 0.45) cA.lerp(new THREE.Color(0x4a2c4e), 0.35); }
    const dFrost = Math.hypot(x - 185, z + 185);
    if (dFrost < 66) cA.lerp(snowC, clamp(0.75 - dFrost / 110 + (n * 0.5 + 0.5) * 0.25, 0, 0.92));
    const dHollow = Math.hypot(x + 170, z + 185);
    if (dHollow < 62) { cA.lerp(new THREE.Color(0x6a6a72), 0.42 * (1 - dHollow / 62)); if (n2 > 0.55) cA.lerp(new THREE.Color(0x3c3c50), 0.4); }
    const dHigh = Math.hypot(x - 185, z - 165);
    if (dHigh < 62) { cA.lerp(new THREE.Color(0x7a6a52), 0.4 * (1 - dHigh / 62)); }
    const dAnc = Math.hypot(x, z + 218);
    if (dAnc < 64) { cA.lerp(new THREE.Color(0x8d8474), 0.5 * (1 - dAnc / 64)); if (n2 > 0.5) cA.lerp(new THREE.Color(0x5d5648), 0.35); }
    const dr = distToRoad(x, z);
    if (dr < 3.4) cA.lerp(pathC, 0.8 * (1 - dr / 3.4));
    if (h > 6.5 || slope > 1.15) cA.lerp(rock, clamp((h - 6.5) / 5 + (slope > 1.15 ? 0.55 : 0), 0, 1));
    const snowAmt = clamp((-z - 78) / 14, 0, 1) * clamp((h - 3) / 6, 0.25, 1);
    if (snowAmt > 0) cA.lerp(snowC, snowAmt);
    colors[i * 3] = cA.r; colors[i * 3 + 1] = cA.g; colors[i * 3 + 2] = cA.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const terrainMat = new THREE.MeshStandardMaterial({ map: groundTex, bumpMap: groundTex, bumpScale: 0.3, vertexColors: true, roughness: 1, metalness: 0 });
  terrainMat.envMapIntensity = 0.22;
  const terrain = new THREE.Mesh(geo, terrainMat);
  terrain.receiveShadow = true;
  scene.add(terrain);
}
// pond water — custom animated shader (ripples, fresnel sky reflection, sun sparkle)
const waterUniforms = {
  uTime: { value: 0 },
  uDeep: { value: new THREE.Color(0x1e4f6e) }, uShallow: { value: new THREE.Color(0x74bcdf) },
  uSunCol: { value: new THREE.Color(0xfff2cf) }, uSunDir: { value: new THREE.Vector3(-0.45, 0.75, 0.35).normalize() },
};
const waterMat = new THREE.ShaderMaterial({
  uniforms: waterUniforms, transparent: true, depthWrite: false, fog: false,
  vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
  fragmentShader: [
    'uniform float uTime; uniform vec3 uDeep; uniform vec3 uShallow; uniform vec3 uSunCol; uniform vec3 uSunDir;',
    'varying vec3 vW;',
    'void main(){',
    ' float t = uTime;',
    ' vec3 n = normalize(vec3(sin(vW.x*1.4 + t*1.3)*0.09 + sin(vW.x*3.7 - t*2.1)*0.05, 1.0, cos(vW.z*1.7 - t*1.1)*0.09 + sin(vW.z*4.3 + t*1.7)*0.05));',
    ' vec3 v = normalize(cameraPosition - vW);',
    ' float fres = pow(1.0 - max(dot(v, n), 0.0), 2.4);',
    ' vec3 col = mix(uDeep, uShallow, clamp(fres*1.15 + 0.18 + 0.10*sin(vW.x*0.8 + vW.z*0.6 + t*0.4), 0.0, 1.0));',
    ' vec3 hv = normalize(v + normalize(uSunDir));',
    ' float spec = pow(max(dot(n, hv), 0.0), 90.0) * 1.4;',
    ' col += uSunCol * spec;',
    ' gl_FragColor = vec4(col, 0.93); }',
  ].join('\n'),
});
{
  const w = new THREE.Mesh(new THREE.CircleGeometry(14.6, 48), waterMat);
  w.rotation.x = -Math.PI / 2; w.position.set(48, -0.18, 54); w.receiveShadow = true;
  scene.add(w);
  const foam = new THREE.Mesh(new THREE.RingGeometry(13.4, 14.7, 48), new THREE.MeshBasicMaterial({ color: 0xeaf7ff, transparent: true, opacity: 0.16, depthWrite: false }));
  foam.rotation.x = -Math.PI / 2; foam.position.set(48, -0.12, 54);
  scene.add(foam);
  // Highlands lake (river-source tarn)
  {
    const lakeY = waterLevelAt(168, 140);
    const lake = new THREE.Mesh(new THREE.CircleGeometry(10, 40), waterMat);
    lake.rotation.x = -Math.PI / 2; lake.position.set(168, lakeY, 140); lake.receiveShadow = true;
    scene.add(lake);
  }
  // Sunken Vale swamp pools (murky, shared shader)
  for (const [px, pz, pr] of [[-205, 160, 12], [-162, 196, 11], [-188, 148, 9.5]]) {
    const pool = new THREE.Mesh(new THREE.CircleGeometry(pr, 40), waterMat);
    pool.rotation.x = -Math.PI / 2; pool.position.set(px, heightAt(px, pz) + 0.32, pz);
    scene.add(pool);
  }
  // Frostmere frozen lake — pale ice sheet
  const ice = new THREE.Mesh(new THREE.CircleGeometry(21, 48), new THREE.MeshStandardMaterial({ color: 0xcfe4f2, roughness: 0.32, metalness: 0.08, envMapIntensity: 0.9, transparent: true, opacity: 0.96 }));
  ice.rotation.x = -Math.PI / 2; ice.position.set(222, heightAt(222, -158) + 0.14, -158);
  ice.receiveShadow = true;
  scene.add(ice);
}
// ── P7 road ribbons: real cobble geometry over the vertex-color roads ──
{
  const roadMat = texMat(stoneTex, 0xb59c74, 1, { bump: 0.45, side: THREE.DoubleSide });
  roadMat.polygonOffset = true; roadMat.polygonOffsetFactor = -2; roadMat.polygonOffsetUnits = -2;
  roadMat.envMapIntensity = 0.15;
  const positions = [], uvs = [], indices = [];
  let vi = 0;
  for (const r of ROADS) {
    const [a, b] = r;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(2, Math.ceil(len / 2.2));
    const dx = (b[0] - a[0]) / (len || 1), dz = (b[1] - a[1]) / (len || 1);
    const px = -dz, pz = dx, HALF = 1.75;
    let prevL = null, prevR = null;
    for (let i = 0; i <= n; i++) {
      const f = i / n;
      const x = a[0] + (b[0] - a[0]) * f, z = a[1] + (b[1] - a[1]) * f;
      const lx = x + px * HALF, lz = z + pz * HALF, rx = x - px * HALF, rz = z - pz * HALF;
      positions.push(lx, heightAt(lx, lz) + 0.07, lz, rx, heightAt(rx, rz) + 0.07, rz);
      uvs.push(0, f * len / 2.4, 1, f * len / 2.4);
      if (prevL !== null) indices.push(prevL, prevR, vi, prevR, vi + 1, vi);
      prevL = vi; prevR = vi + 1; vi += 2;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const roads = new THREE.Mesh(geo, roadMat);
  roads.receiveShadow = true;
  scene.add(roads);
}
// ── P7 Frostmere waterfall: animated streak sheet down the east bank to the frozen lake ──
let waterfallMat = null, waterfallFoam = null;
{
  const wc = document.createElement('canvas'); wc.width = 64; wc.height = 128;
  const wx = wc.getContext('2d');
  wx.clearRect(0, 0, 64, 128);
  for (let i = 0; i < 46; i++) {
    const x0 = rand() * 64, w0 = 1 + rand() * 3, a0 = 0.25 + rand() * 0.6;
    const grd = wx.createLinearGradient(0, 0, 0, 128);
    grd.addColorStop(0, `rgba(230,246,255,${a0})`); grd.addColorStop(1, `rgba(190,225,250,${a0 * 0.7})`);
    wx.fillStyle = grd; wx.fillRect(x0, 0, w0, 128);
  }
  const streakTex = new THREE.CanvasTexture(wc);
  streakTex.wrapS = streakTex.wrapT = THREE.RepeatWrapping; streakTex.repeat.set(1, 3);
  waterfallMat = new THREE.MeshBasicMaterial({ map: streakTex, color: 0xd8eefc, transparent: true, opacity: 0.62, depthWrite: false, side: THREE.DoubleSide });
  const path = [];
  for (let z = -182; z <= -163; z += 2.4) path.push([228, z]);
  const pos = [], uvA = [], idxA = [];
  let vi = 0, prevL = null, prevR = null, distAcc = 0;
  for (let i = 0; i < path.length; i++) {
    const [x, z] = path[i];
    if (i > 0) distAcc += Math.hypot(x - path[i - 1][0], z - path[i - 1][1]);
    const y = heightAt(x, z) + 0.18;
    pos.push(x - 1.7, y, z, x + 1.7, y, z);
    uvA.push(0, distAcc / 3, 1, distAcc / 3);
    if (prevL !== null) idxA.push(prevL, vi, prevR, prevR, vi, vi + 1);
    prevL = vi; prevR = vi + 1; vi += 2;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvA, 2));
  geo.setIndex(idxA);
  geo.computeVertexNormals();
  const sheet = new THREE.Mesh(geo, waterfallMat);
  sheet.renderOrder = 4;
  scene.add(sheet);
  const by = heightAt(228, -162);
  waterfallFoam = new THREE.Mesh(new THREE.RingGeometry(1.1, 2.6, 26), new THREE.MeshBasicMaterial({ color: 0xeaf6ff, transparent: true, opacity: 0.55, depthWrite: false }));
  waterfallFoam.rotation.x = -Math.PI / 2; waterfallFoam.position.set(228, by + 0.22, -161);
  scene.add(waterfallFoam);
  const mc = document.createElement('canvas'); mc.width = mc.height = 64;
  const mx2 = mc.getContext('2d');
  const mgrad = mx2.createRadialGradient(32, 32, 2, 32, 32, 32);
  mgrad.addColorStop(0, 'rgba(255,255,255,0.9)'); mgrad.addColorStop(1, 'rgba(255,255,255,0)');
  mx2.fillStyle = mgrad; mx2.fillRect(0, 0, 64, 64);
  const mist = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(mc), color: 0xd8ecfa, transparent: true, opacity: 0.34, depthWrite: false }));
  mist.scale.set(5, 2.6, 1); mist.position.set(228, by + 1.1, -161);
  scene.add(mist);
}

// distant mountain silhouettes — noise-displaced cones with snow caps (vertex colors)
{
  const mMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true });
  mMat.envMapIntensity = 0.15;
  const cRock = new THREE.Color(0x5d6d8a), cRock2 = new THREE.Color(0x46536e), cSnow = new THREE.Color(0xeef3fa), cTmp = new THREE.Color();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + rand() * 0.35;
    const r = 295 + rand() * 95, rad = 58 + rand() * 42, hgt = 95 + rand() * 75;
    const g = new THREE.ConeGeometry(rad, hgt, 7, 4);
    const p = g.attributes.position;
    const cols = new Float32Array(p.count * 3);
    for (let vi = 0; vi < p.count; vi++) {
      const vx = p.getX(vi), vy = p.getY(vi), vz = p.getZ(vi);
      const hf = clamp((vy + hgt / 2) / hgt, 0, 1);
      const nse = 1 + noise3(vx * 0.02 + i * 3.1, vy * 0.02, vz * 0.02) * 0.22 * (1 - hf * 0.4);
      p.setX(vi, vx * nse); p.setZ(vi, vz * nse);
      cTmp.copy(cRock).lerp(cRock2, clamp(nse - 0.9, 0, 1) * 2);
      const snowLine = 0.55 + noise3(vx * 0.05, 0, vz * 0.05 + i) * 0.12;
      if (hf > snowLine) cTmp.lerp(cSnow, clamp((hf - snowLine) / 0.25, 0, 1));
      cols[vi * 3] = cTmp.r; cols[vi * 3 + 1] = cTmp.g; cols[vi * 3 + 2] = cTmp.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, mMat);
    m.position.set(Math.cos(a) * r, hgt / 2 - 16, Math.sin(a) * r);
    m.rotation.y = rand() * 6.28;
    scene.add(m);
  }
}

// ───────────────────────── vegetation & rocks (instanced, sculpted) ─────────────────────────
const dummy = new THREE.Object3D();
function scatter(count, placer) { const out = []; let guard = 0; while (out.length < count && guard++ < count * 40) { const p = placer(); if (p) out.push(p); } return out; }
const clearOfTown = (x, z) => !(x > 44 && x < 126 && z > -67 && z < -3); // Velhaven capital walls
const OUTER_CENTERS = [[185, -185], [-185, 175], [-195, -40], [185, 165], [-170, -185], [0, -218]];
function treeSpots() {
  return scatter(330, () => {
    let x, z;
    if (rand() < 0.38) { // outer kingdom groves & wilds
      const c = OUTER_CENTERS[Math.floor(rand() * OUTER_CENTERS.length)];
      const a = rand() * 6.28, rr = 14 + rand() * 48;
      x = c[0] + Math.cos(a) * rr; z = c[1] + Math.sin(a) * rr;
    } else { x = rand() * 232 - 116; z = rand() * 232 - 116; }
    const pads = [[0, 82, 15], [-45, -60, 24], [85, -35, 34], [48, 54, 17], [-68, -78, 15], [-122, 12, 15], [185, -185, 20], [-185, 175, 20], [-195, -40, 18], [185, 165, 18], [-170, -185, 18], [0, -218, 20], [222, -158, 24], [-195, -42, 22], [0, -197, 24], [-122, -8, 18]];
    for (const p of pads) if (Math.hypot(x - p[0], z - p[1]) < p[2]) return null;
    for (const b of BUILDINGS) if (Math.abs(x - b.x) < b.w / 2 + 3 && Math.abs(z - b.z) < b.d / 2 + 3) return null;
    if (distToRoad(x, z) < 4) return null;
    let prob = 0.24;
    if (Math.hypot(x + 95, z - 25) < 48) prob = 0.9; // Thornwood old-growth
    if (z < -55) prob = 0.5;
    const dOut = Math.min(...OUTER_CENTERS.map(c => Math.hypot(x - c[0], z - c[1])));
    if (dOut < 58) prob = 0.72;
    if (Math.hypot(x + 195, z + 40) < 55) prob = 0.85; // Blackroot choked woods
    if (rand() > prob) return null;
    const inSwamp = Math.hypot(x + 185, z - 175) < 58;
    return { x, z, s: (inSwamp ? 0.7 : 0.85) + rand() * 0.75, pine: (z < -56 || x < -84 || heightAt(x, z) > 7.5) && !inSwamp && Math.hypot(x + 195, z + 40) > 30, rot: rand() * 6.28 };
  });
}
function nonIdx(geos) { return geos.map(g => g.index ? g.toNonIndexed() : g); }
function treeSkeletonGeo(seedN) {
  const geos = [];
  const trunk = new THREE.CylinderGeometry(0.13, 0.34, 3.2, 7, 3);
  const tp = trunk.attributes.position;
  for (let i = 0; i < tp.count; i++) {
    const y = tp.getY(i), f = (y + 1.6) / 3.2;
    tp.setX(i, tp.getX(i) + f * f * 0.32 * Math.sin(seedN * 2.1) + noise3(y * 1.3, seedN, 0) * 0.035);
  }
  trunk.translate(0, 1.6, 0); trunk.computeVertexNormals(); geos.push(trunk);
  const root = new THREE.CylinderGeometry(0.36, 0.55, 0.55, 7); root.translate(0, 0.24, 0); geos.push(root);
  for (let b = 0; b < 4; b++) {
    const ang = seedN + b * 1.72, bx = Math.cos(ang), bz = Math.sin(ang), by = 2.05 + b * 0.34;
    geos.push(taperedTube([[bx * 0.08, by, bz * 0.08], [bx * 0.72, by + 0.58, bz * 0.72], [bx * 1.4, by + 1.2, bz * 1.4]], 0.095, 0.022, 6, 8));
  }
  return mergeGeometries(nonIdx(geos), false);
}
function canopyGeo(seedN) {
  const blobs = [[0, 3.6, 0, 1.55], [1.05, 2.9, 0.35, 1.05], [-1.1, 3.05, -0.3, 1.0], [0.25, 4.35, -0.5, 0.95], [-0.35, 2.65, 0.75, 0.82]];
  const geos = [], cTop = new THREE.Color(0x86bf52), cBot = new THREE.Color(0x2f6b2e), cc = new THREE.Color();
  for (const [bx, by, bz, br] of blobs) {
    const g = blobGeo(br, 1, 0.17, seedN + bx * 3);
    const p = g.attributes.position, cols = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const ly = clamp((p.getY(i) / br) * 0.5 + 0.5, 0, 1);
      cc.copy(cBot).lerp(cTop, clamp(ly * 0.9 + (noise3(p.getX(i) * 1.8, p.getY(i) * 1.8, p.getZ(i) * 1.8) * 0.5 + 0.5) * 0.3, 0, 1));
      cols[i * 3] = cc.r; cols[i * 3 + 1] = cc.g; cols[i * 3 + 2] = cc.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    xformGeo(g, bx, by, bz, seedN + by, seedN * 1.7, 0, 1, 0.84, 1);
    geos.push(g);
  }
  return mergeGeometries(nonIdx(geos), false);
}
function pineGeo(seedN) {
  const geos = [], cTop = new THREE.Color(0x4d8a52), cBot = new THREE.Color(0x24482e), cc = new THREE.Color();
  for (let tTier = 0; tTier < 3; tTier++) {
    const r = 1.75 - tTier * 0.38, hgt = 1.7;
    const g = new THREE.ConeGeometry(r, hgt, 9, 2);
    const p = g.attributes.position, cols = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const vx = p.getX(i), vy = p.getY(i), vz = p.getZ(i);
      const f = clamp((vy + hgt / 2) / hgt, 0, 1);
      const droop = 1 + noise3(vx * 2 + seedN, vy * 2, vz * 2) * 0.14;
      p.setX(i, vx * droop); p.setZ(i, vz * droop);
      p.setY(i, vy - (1 - f) * 0.16); // drooping skirt
      cc.copy(cBot).lerp(cTop, f * 0.8 + tTier * 0.12);
      cols[i * 3] = cc.r; cols[i * 3 + 1] = cc.g; cols[i * 3 + 2] = cc.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    g.computeVertexNormals();
    xformGeo(g, (tTier - 1) * 0.12, 2.35 + tTier * 1.18, 0, 0, seedN + tTier * 1.3, 0);
    geos.push(g);
  }
  return mergeGeometries(nonIdx(geos), false);
}
function tuftGeo() {
  const geos = [];
  for (let i = 0; i < 3; i++) {
    const pl = new THREE.PlaneGeometry(0.55, 0.62, 1, 2);
    pl.translate(0, 0.3, 0);
    const pp = pl.attributes.position;
    for (let vi = 0; vi < pp.count; vi++) {
      const y = pp.getY(vi), f = clamp(y / 0.62, 0, 1);
      pp.setX(vi, pp.getX(vi) * (1 - f * 0.78));
      pp.setZ(vi, 0.035 * Math.sin(f * 3 + i * 2));
    }
    pl.computeVertexNormals();
    xformGeo(pl, 0, 0, 0, 0, i * Math.PI / 3, 0);
    geos.push(pl);
  }
  return mergeGeometries(nonIdx(geos), false);
}
const glbCache = new Map();
const gltfLoader = new GLTFLoader();
// ── GLB scene/static placement (P8 environment/dungeon upgrades) ──
const glbSceneCache = new Map();
async function loadGLBScene(url) {
  if (!glbSceneCache.has(url)) {
    glbSceneCache.set(url, loadGLB(url).then(gltf => {
      const m = gltf.scene;
      prepRigMaterials(m, {});
      m.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      return m;
    }).catch(() => null));
  }
  return glbSceneCache.get(url);
}
async function glbInto(group, url, pos, rotY, scale, lift = 0) {
  const src = await loadGLBScene(url);
  if (!src) return;
  const m = SkeletonUtils.clone(src);
  m.position.set(pos.x, (pos.y ?? pos.ground ?? 0) + lift, pos.z);
  m.rotation.y = rotY;
  m.scale.setScalar(scale);
  group.add(m);
}
function placeGLB(parent, src, box, x, z, rotY, k) {
  const m = SkeletonUtils.clone(src);
  m.scale.setScalar(k);
  m.rotation.y = rotY;
  const cos = Math.cos(rotY), sin = Math.sin(rotY);
  m.position.set(x - (box.cx * cos + box.cz * sin) * k, heightAt(x, z) - box.cy * k, z - (-box.cx * sin + box.cz * cos) * k);
  parent.add(m);
  return m;
}
// P9.5: one InstancedMesh per (geometry, material) across all placements of an archetype.
function instancePlacements(src, box, placements, castShadow = true) {
  if (!src || !box || !placements.length) return null;
  src.updateWorldMatrix(true, true);
  const parts = [];
  src.traverse(o => { if (o.isMesh) parts.push(o); });
  const g = new THREE.Group();
  const M = new THREE.Matrix4(), MM = new THREE.Matrix4();
  const q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
  // spatial chunks (120 m cells) so frustum culling discards off-screen regions
  const cells = new Map();
  for (const pl of placements) {
    const key = `${Math.floor(pl.x / 120)},${Math.floor(pl.z / 120)}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(pl);
  }
  for (const list of cells.values()) {
    for (const mesh of parts) {
      const im = new THREE.InstancedMesh(mesh.geometry, mesh.material, list.length);
      im.castShadow = castShadow; im.receiveShadow = true;
      list.forEach((pl, i) => {
        const cos = Math.cos(pl.rotY), sin = Math.sin(pl.rotY);
        v.set(pl.x - (box.cx * cos + box.cz * sin) * pl.k, heightAt(pl.x, pl.z) - box.cy * pl.k, pl.z - (-box.cx * sin + box.cz * cos) * pl.k);
        e.set(0, pl.rotY, 0); q.setFromEuler(e);
        sc.setScalar(pl.k);
        M.compose(v, q, sc);
        MM.multiplyMatrices(M, mesh.matrixWorld);
        im.setMatrixAt(i, MM);
      });
      im.instanceMatrix.needsUpdate = true;
      if (im.computeBoundingSphere) im.computeBoundingSphere();
      g.add(im);
    }
  }
  scene.add(g);
  window.__glbLoaded = (window.__glbLoaded || 0) + placements.length;
  return g;
}
async function placeByHeight(url, x, z, rotY, targetH) {
  const [src, box] = await Promise.all([loadGLBScene(url), gltfBox(url)]);
  if (!src || !box) return false;
  placeGLB(scene, src, box, x, z, rotY, targetH / Math.max(0.1, box.h));
  window.__glbLoaded = (window.__glbLoaded || 0) + 1;
  return true;
}
function gltfBox(url) {
  return loadGLBScene(url).then(m => {
    if (!m) return null;
    const wb = new THREE.Box3().setFromObject(m);
    const c = wb.getCenter(new THREE.Vector3()), sz = wb.getSize(new THREE.Vector3());
    return { cx: c.x, cy: c.y, cz: c.z, w: sz.x, h: sz.y, d: sz.z };
  });
}
const ASSET_READY = (() => {
  let resolve; const p = new Promise(r => resolve = r);
  return { p, resolve };
})();
{
  const spots = treeSpots();
  // P8: Quaternius trees (birch/pine by biome) via run-time clones; colliders unchanged
  (async () => {
    const treeDefs = spots.map(sp => ({ sp, rot: rand() * 6.28, s: 0.9 + rand() * 0.5 }));
    const byUrl = new Map();
    for (const td of treeDefs) {
      const { x, z, pine } = td.sp;
      const snowy = z < -72 || heightAt(x, z) > 7.5;                       // Frostmere / high ground
      const blackroot = Math.hypot(x + 195, z + 40) < 55;                  // Blackroot dead woods
      const url = blackroot ? '/models/nature/BirchTree_Dead_1.glb'
        : snowy ? (pine ? '/models/nature/PineTree_Snow_1.glb' : '/models/nature/BirchTree_Snow_1.glb')
        : pine ? '/models/nature/PineTree_1.glb'
        : (Math.abs(Math.sin(x * 12.9898 + z * 78.233)) > 0.5 ? '/models/nature/BirchTree_1.glb' : '/models/nature/BirchTree_2.glb');
      if (!byUrl.has(url)) byUrl.set(url, []);
      byUrl.get(url).push(td);
    }
    let placedTrees = 0;
    for (const [url, list] of byUrl) {
      const [src, box] = await Promise.all([loadGLBScene(url), gltfBox(url)]);
      if (!src || !box) continue;
      const hNeed = 7.7;
      const base = hNeed / Math.max(0.1, box.h);
      instancePlacements(src, box, list.map(td => ({ x: td.sp.x, z: td.sp.z, rotY: td.rot, k: base * td.s })));
      placedTrees += list.length;
    }
    if (placedTrees >= treeDefs.length * 0.5) (window.__treeIMs || []).forEach(m => { m.visible = false; });
  })();
  for (const t of spots) treeColliders.push({ x: t.x, z: t.z, r: 0.62 * t.s });
  const leafy = spots.filter(t => !t.pine), pines = spots.filter(t => t.pine);
  const barkM = stdBark();
  const canopyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, bumpMap: barkTex, bumpScale: 0.3 });
  canopyMat.envMapIntensity = 0.3;
  const skelA = new THREE.InstancedMesh(treeSkeletonGeo(1.7), barkM, Math.ceil(spots.length / 2) + 1);
  const skelB = new THREE.InstancedMesh(treeSkeletonGeo(4.2), barkM, Math.ceil(spots.length / 2) + 1);
  const canopyIM = new THREE.InstancedMesh(canopyGeo(2.3), canopyMat, Math.max(1, leafy.length));
  const pineIM = new THREE.InstancedMesh(pineGeo(3.1), canopyMat, Math.max(1, pines.length));
  const cTmp = new THREE.Color();
  let ia = 0, ib = 0;
  spots.forEach((t, i) => {
    const y = heightAt(t.x, t.z);
    dummy.position.set(t.x, y - 0.06, t.z);
    dummy.rotation.set((rand() - .5) * 0.05, t.rot, (rand() - .5) * 0.05);
    dummy.scale.setScalar(t.s);
    dummy.updateMatrix();
    if (i % 2 === 0) skelA.setMatrixAt(ia++, dummy.matrix); else skelB.setMatrixAt(ib++, dummy.matrix);
  });
  skelA.count = ia; skelB.count = ib;
  leafy.forEach((t, i) => {
    const y = heightAt(t.x, t.z);
    dummy.position.set(t.x, y - 0.06, t.z); dummy.rotation.set(0, t.rot, 0); dummy.scale.setScalar(t.s);
    dummy.updateMatrix(); canopyIM.setMatrixAt(i, dummy.matrix);
    canopyIM.setColorAt(i, cTmp.setRGB(0.82 + rand() * 0.35, 0.88 + rand() * 0.3, 0.78 + rand() * 0.3));
    if (Math.hypot(t.x + 195, t.z + 40) < 55) canopyIM.setColorAt(i, cTmp.setRGB(0.42, 0.5, 0.55)); // Blackroot blight
    else if (Math.hypot(t.x + 185, t.z - 175) < 58) canopyIM.setColorAt(i, cTmp.setRGB(0.7, 0.8, 0.55)); // swamp olive
    else if (t.z < -80 || heightAt(t.x, t.z) > 8) canopyIM.setColorAt(i, cTmp.setRGB(0.75, 0.82, 0.78)); // frost-pale
  });
  pines.forEach((t, i) => {
    const y = heightAt(t.x, t.z);
    dummy.position.set(t.x, y - 0.06, t.z); dummy.rotation.set((rand() - .5) * 0.04, t.rot, 0); dummy.scale.setScalar(t.s);
    dummy.updateMatrix(); pineIM.setMatrixAt(i, dummy.matrix);
    const snowy = t.z < -72 || y > 7.5;
    if (snowy) cTmp.setRGB(1.05, 1.1, 1.18); else cTmp.setRGB(0.85 + rand() * 0.3, 0.9 + rand() * 0.25, 0.85 + rand() * 0.25);
    pineIM.setColorAt(i, cTmp);
  });
  for (const im of [skelA, skelB, canopyIM, pineIM]) {
    im.castShadow = true; im.receiveShadow = true; im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    scene.add(im);
  }
  window.__treeIMs = [skelA, skelB, canopyIM, pineIM];
  // rocks — faceted sculpted boulders
  const rockPts = scatter(240, () => { const x = rand() * 520 - 260, z = rand() * 520 - 260; if (Math.hypot(x, z - 82) < 13) return null; return { x, z, s: 0.35 + rand() * 1.6, rot: rand() * 6.28 }; });
  const rockIM = new THREE.InstancedMesh(blobGeo(0.85, 1, 0.3, 3.3, 0.35), texMat(stoneTex, 0xb5b0a6, 1, { flat: true, bump: 0.5 }), rockPts.length);
  rockPts.forEach((p, i) => {
    dummy.position.set(p.x, heightAt(p.x, p.z) + 0.22 * p.s, p.z);
    dummy.rotation.set(p.rot, p.rot * 2.3, p.rot * 0.7);
    dummy.scale.set(p.s, p.s * (0.6 + rand() * 0.4), p.s);
    dummy.updateMatrix(); rockIM.setMatrixAt(i, dummy.matrix);
    rockIM.setColorAt(i, cTmp.setRGB(0.85 + rand() * 0.3, 0.85 + rand() * 0.28, 0.85 + rand() * 0.3));
  });
  rockIM.castShadow = true; rockIM.receiveShadow = true; scene.add(rockIM);
  (async () => {
    const urls = ['/models/nature/Rock_1.glb', '/models/nature/Rock_2.glb', '/models/nature/Rock_3.glb', '/models/nature/Rock_Moss_1.glb', '/models/nature/Rock_Moss_2.glb'];
    const loaded = [];
    for (const u of urls) { const cb = await gltfBox(u); if (cb) loaded.push([u, cb]); }
    if (!loaded.length) return;
    const byUrl = new Map();
    for (const rp of rockPts) {
      const [u, cb] = loaded[(rand() * loaded.length) | 0];
      if (!byUrl.has(u)) byUrl.set(u, { cb, list: [] });
      byUrl.get(u).list.push({ x: rp.x, z: rp.z, rotY: rp.rot, k: (0.9 + rp.s * 0.5) / Math.max(0.1, cb.h) });
    }
    let placedRocks = 0;
    for (const [u, { cb, list }] of byUrl) {
      const src = await loadGLBScene(u);
      if (!src) continue;
      instancePlacements(src, cb, list);
      placedRocks += list.length;
    }
    if (placedRocks > 0) rockIM.visible = false;
    ASSET_READY.resolve();
  })();
  // grass tufts with wind sway (onBeforeCompile bend by instance phase)
  const grassMat = new THREE.MeshStandardMaterial({ map: leafTex, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 1 });
  grassMat.envMapIntensity = 0.25;
  grassMat.onBeforeCompile = sh => {
    sh.uniforms.uTime = { value: 0 };
    grassWindShader = sh;
    sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', [
      '#include <begin_vertex>',
      '{ float ph = 0.0;',
      '#ifdef USE_INSTANCING',
      ' ph = instanceMatrix[3].x * 0.35 + instanceMatrix[3].z * 0.29;',
      '#endif',
      ' float bendAmt = pow(clamp(position.y / 0.62, 0.0, 1.0), 1.6);',
      ' transformed.x += sin(uTime * 1.7 + ph) * 0.1 * bendAmt;',
      ' transformed.z += cos(uTime * 1.3 + ph * 1.3) * 0.06 * bendAmt; }',
    ].join('\n'));
  };
  const tuft = tuftGeo();
  const awayFromStuff = (x, z) => {
    if (!clearOfTown(x, z)) return false;
    if (Math.hypot(x - 48, z - 54) < 15.5) return false;
    if (distToRoad(x, z) < 2.2) return false;
    for (const b of BUILDINGS) if (Math.abs(x - b.x) < b.w / 2 + 1 && Math.abs(z - b.z) < b.d / 2 + 1) return false;
    return true;
  };
  const grassPts = scatter(3000, () => {
    let x, z;
    if (rand() < 0.3) { const c = OUTER_CENTERS[Math.floor(rand() * OUTER_CENTERS.length)]; const a = rand() * 6.28, rr = rand() * 52; x = c[0] + Math.cos(a) * rr; z = c[1] + Math.sin(a) * rr; }
    else { x = rand() * 230 - 115; z = rand() * 230 - 115; }
    if (z < -80 && Math.hypot(x - 185, z + 185) > 55) return null;
    if (!awayFromStuff(x, z)) return null;
    if (Math.hypot(x - 185, z + 185) < 50 && rand() < 0.75) return null; // thin grass in frost
    if (x < -30 && z > -32 && z < 34 && rand() < 0.55) return null; // sparser in deep forest
    return { x, z };
  });
  const grassIM = new THREE.InstancedMesh(tuft, grassMat, grassPts.length);
  grassPts.forEach((p, i) => {
    dummy.position.set(p.x, heightAt(p.x, p.z) - 0.02, p.z);
    dummy.rotation.set((rand() - .5) * 0.25, rand() * 6.28, (rand() - .5) * 0.25);
    dummy.scale.setScalar(0.75 + rand() * 0.9);
    dummy.updateMatrix(); grassIM.setMatrixAt(i, dummy.matrix);
    grassIM.setColorAt(i, cTmp.setHSL(0.27 + rand() * 0.05, 0.5, 0.32 + rand() * 0.2));
  });
  grassIM.receiveShadow = true; scene.add(grassIM);
  // ferns in the damp forest & ruins
  const fernPts = scatter(420, () => {
    const x = -105 + rand() * 95, z = -95 + rand() * 140;
    if (!awayFromStuff(x, z)) return null;
    if (!(x < -28 || (x < -55 && z < -55)) && rand() < 0.8) return null;
    return { x, z };
  });
  const fernIM = new THREE.InstancedMesh(tuft, grassMat, Math.max(1, fernPts.length));
  fernPts.forEach((p, i) => {
    dummy.position.set(p.x, heightAt(p.x, p.z) - 0.02, p.z);
    dummy.rotation.set((rand() - .5) * 0.2, rand() * 6.28, (rand() - .5) * 0.2);
    dummy.scale.set(1.5 + rand(), 1.3 + rand() * 0.9, 1.5 + rand());
    dummy.updateMatrix(); fernIM.setMatrixAt(i, dummy.matrix);
    fernIM.setColorAt(i, cTmp.setHSL(0.34 + rand() * 0.04, 0.45, 0.22 + rand() * 0.12));
  });
  fernIM.receiveShadow = true; scene.add(fernIM);
  // flowers — stems + coloured heads (two instanced meshes sharing matrices)
  const flPts = scatter(300, () => {
    let x, z;
    if (rand() < 0.34) { const c = OUTER_CENTERS[Math.floor(rand() * OUTER_CENTERS.length)]; const a = rand() * 6.28, rr = rand() * 48; x = c[0] + Math.cos(a) * rr; z = c[1] + Math.sin(a) * rr; }
    else { x = rand() * 190 - 80; z = 18 + rand() * 95; }
    if (!awayFromStuff(x, z)) return null;
    return { x, z };
  });
  const stemIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.014, 0.02, 0.32, 5), mat(0x3d7a34, 1), flPts.length);
  const headIM = new THREE.InstancedMesh(blobGeo(0.075, 0, 0.25, 1.2), new THREE.MeshStandardMaterial({ roughness: 0.55, emissiveIntensity: 0.6, emissive: 0x222222 }), flPts.length);
  const flCols = [0xffd34d, 0xff9ecb, 0xffffff, 0xb79cff, 0xff8a5e];
  flPts.forEach((p, i) => {
    const y = heightAt(p.x, p.z), s = 0.8 + rand();
    dummy.position.set(p.x, y + 0.16 * s, p.z); dummy.rotation.set((rand() - .5) * .3, 0, (rand() - .5) * .3); dummy.scale.setScalar(s); dummy.updateMatrix();
    stemIM.setMatrixAt(i, dummy.matrix);
    dummy.position.set(p.x + (rand() - .5) * .06, y + 0.36 * s, p.z + (rand() - .5) * .06); dummy.updateMatrix();
    headIM.setMatrixAt(i, dummy.matrix); headIM.setColorAt(i, cTmp.set(flCols[i % flCols.length]));
  });
  scene.add(stemIM); scene.add(headIM);
  // stumps + fallen logs
  const stumpPts = scatter(52, () => { const x = -100 + rand() * 150, z = -60 + rand() * 150; if (Math.hypot(x, z - 82) < 12) return null; return { x, z, s: 0.8 + rand() * 0.9, rot: rand() * 6.28 }; });
  const stumpIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.27, 0.36, 0.55, 9), barkM, stumpPts.length);
  const stumpTopIM = new THREE.InstancedMesh(new THREE.CircleGeometry(0.27, 12), texMat(ringsTex, 0xffffff, 0.95, { noBump: true }), stumpPts.length);
  stumpPts.forEach((p, i) => {
    const y = heightAt(p.x, p.z);
    dummy.position.set(p.x, y + 0.27 * p.s, p.z); dummy.rotation.set(0, p.rot, 0); dummy.scale.setScalar(p.s); dummy.updateMatrix();
    stumpIM.setMatrixAt(i, dummy.matrix);
    dummy.position.set(p.x, y + 0.555 * p.s, p.z); dummy.rotation.set(-Math.PI / 2, 0, p.rot); dummy.updateMatrix();
    stumpTopIM.setMatrixAt(i, dummy.matrix);
  });
  stumpIM.castShadow = true; stumpTopIM.receiveShadow = true; scene.add(stumpIM); scene.add(stumpTopIM);
  const logPts = scatter(26, () => { const x = -95 + rand() * 140, z = -40 + rand() * 130; if (Math.hypot(x, z - 82) < 13) return null; return { x, z, s: 0.9 + rand() * 0.7, rot: rand() * 6.28 }; });
  const logIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.15, 0.2, 2.3, 8), barkM, logPts.length);
  logPts.forEach((p, i) => {
    dummy.position.set(p.x, heightAt(p.x, p.z) + 0.17 * p.s, p.z);
    dummy.rotation.set(0, p.rot, Math.PI / 2); dummy.scale.setScalar(p.s); dummy.updateMatrix();
    logIM.setMatrixAt(i, dummy.matrix);
  });
  logIM.castShadow = true; logIM.receiveShadow = true; scene.add(logIM);
  // glowing mushrooms (forest / ruins damp)
  const mushPts = scatter(40, () => { const x = -100 + rand() * 170, z = -55 + rand() * 105; return { x, z }; });
  const stemMiM = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.05, 0.085, 0.32, 6), mat(0xdcd4c2, 0.9), mushPts.length);
  const capMiM = new THREE.InstancedMesh(blobGeo(0.17, 1, 0.14, 5.1, 0.3), new THREE.MeshStandardMaterial({ roughness: 0.5, emissive: 0x2a9a94, emissiveIntensity: 1.3 }), mushPts.length);
  mushPts.forEach((p, i) => {
    const y = heightAt(p.x, p.z), s = 0.8 + rand() * 1.4;
    dummy.position.set(p.x, y + 0.16 * s, p.z); dummy.rotation.set(0, 0, 0); dummy.scale.setScalar(s); dummy.updateMatrix(); stemMiM.setMatrixAt(i, dummy.matrix);
    dummy.position.set(p.x, y + 0.34 * s, p.z); dummy.scale.set(s, s * 0.62, s); dummy.updateMatrix(); capMiM.setMatrixAt(i, dummy.matrix);
    capMiM.setColorAt(i, cTmp.set(rand() < 0.2 ? 0xb79cff : 0x67e0d8));
  });
  scene.add(stemMiM); scene.add(capMiM);
}
// dead trees (village / ruins / snow edge) — sculpted bare skeletons
for (let i = 0; i < 14; i++) {
  const zones = [[-45, -60], [-68, -78], [0, -130]];
  const zn = zones[i % 3];
  const x = zn[0] + (rand() - .5) * 46, z = zn[1] + (rand() - .5) * 40;
  const dead = new THREE.Mesh(treeSkeletonGeo(6.3 + i * 1.7), texMat(barkTex, 0x8a8078, 1, { bump: 0.7 }));
  dead.position.set(x, heightAt(x, z) - 0.05, z);
  dead.rotation.set((rand() - .5) * 0.16, rand() * 6.28, (rand() - .5) * 0.2);
  dead.scale.setScalar(1.0 + rand() * 0.5);
  dead.castShadow = true; dead.receiveShadow = true;
  scene.add(dead);
}

// fake volumetric light shafts (forest + ruins)
const shafts = [];
{
  const sm = new THREE.MeshBasicMaterial({ color: 0xfff2c0, transparent: true, opacity: 0.05, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  for (const [x, z] of [[-95, 20], [-88, 34], [-68, -78], [-45, -60], [30, 44]]) {
    const s = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 4.5, 16, 10, 1, true), sm.clone());
    s.position.set(x, heightAt(x, z) + 8, z); s.rotation.z = 0.32;
    scene.add(s); shafts.push(s);
  }
}

// ───────────────────────── architecture ─────────────────────────
const lampMats = [];
const lampGlowTex = makeGlowTexture();
function clothBanner(w, h, material, mode = 'hang', amp = 0.09) {
  const geo = new THREE.PlaneGeometry(w, h, 6, 8);
  if (mode === 'hang') geo.translate(0, -h / 2, 0);
  else if (mode === 'side') geo.translate(w / 2, 0, 0);
  const m = new THREE.Mesh(geo, material);
  m.castShadow = true; m.receiveShadow = true;
  registerCloth(m, mode, amp, 2.4 + artRand() * 1.2);
  return m;
}
function makeBarrel(parent, x, y, z, s = 1) {
  const g = new THREE.Group(); g.position.set(x, y, z); g.scale.setScalar(s); if (parent) parent.add(g);
  latheMesh([[0.26, 0], [0.33, 0.18], [0.36, 0.45], [0.33, 0.72], [0.26, 0.9]], stdWood(0xa87c50), g, 12);
  for (const by of [0.14, 0.45, 0.76]) {
    const band = new THREE.Mesh(new THREE.TorusGeometry(by === 0.45 ? 0.365 : 0.335, 0.022, 6, 18), mat(0x3a3630, 0.5, 0.7));
    band.rotation.x = Math.PI / 2; band.position.y = by; band.castShadow = true; g.add(band);
  }
  cyl(0.25, 0.25, 0.05, stdWood(0x8a6a44), 0, 0.9, 0, g, 12);
  return g;
}
function makeCrate(parent, x, y, z, s = 0.85, ry = 0) {
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry; g.scale.setScalar(s); if (parent) parent.add(g);
  box(0.9, 0.9, 0.9, stdWood(0xb08a5e), 0, 0.45, 0, g);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(0.13, 0.92, 0.13, stdWood(0x7d5a36), sx * 0.4, 0.45, sz * 0.4, g);
  box(0.94, 0.12, 0.94, stdWood(0x8a6a44), 0, 0.88, 0, g);
  return g;
}
function makeHouse(b, opts = {}) {
  const g = new THREE.Group();
  const y = heightAt(b.x, b.z);
  g.position.set(b.x, y, b.z); g.rotation.y = opts.rot ?? (rand() * 0.5 - 0.25);
  const W = b.w, D = b.d, H = opts.h || 3.4, stone = !!opts.stone;
  const wallM = stone ? stdStone(Math.max(2, W / 2.4), Math.max(1.5, H / 2.4)) : texMat(plasterTex, [0xffffff, 0xf3e3c2, 0xead9b8, 0xf7ead0][(rand() * 4) | 0], 0.96, { bump: 0.25 });
  const roofM = stdShingle(opts.roof ?? [0x9a6a44, 0x8a5568, 0x61779c, 0xa87a4e][(rand() * 4) | 0]);
  const beamM = stdWood(0x9a7a52), darkWood = stdWood(0x74563a);
  // stone foundation + main walls
  box(W + 0.6, 0.75, D + 0.6, stdStone(3, 1, 0xb0aa9e), 0, 0.36, 0, g);
  box(W, H, D, wallM, 0, 0.7 + H / 2, 0, g);
  const topY = 0.7 + H;
  if (!stone) { // timber frame: posts, rails, studs, diagonal braces
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(0.26, H, 0.26, beamM, sx * (W / 2 - 0.08), 0.7 + H / 2, sz * (D / 2 - 0.08), g);
    for (const sz of [-1, 1]) {
      box(W + 0.08, 0.26, 0.1, beamM, 0, topY - 0.16, sz * (D / 2 + 0.03), g);
      box(W + 0.08, 0.2, 0.1, beamM, 0, 0.7 + H * 0.48, sz * (D / 2 + 0.03), g);
      for (let i = -1; i <= 1; i++) box(0.16, H * 0.42, 0.08, beamM, i * W * 0.28, 0.7 + H * 0.68, sz * (D / 2 + 0.03), g);
      for (const sx of [-1, 1]) { const br = box(0.14, H * 0.4, 0.07, beamM, sx * (W / 2 - 0.55), 0.7 + H * 0.72, sz * (D / 2 + 0.04), g); br.rotation.z = sx * 0.62; }
    }
    for (const sx of [-1, 1]) {
      box(0.1, 0.26, D + 0.08, beamM, sx * (W / 2 + 0.03), topY - 0.16, 0, g);
      box(0.1, 0.2, D + 0.08, beamM, sx * (W / 2 + 0.03), 0.7 + H * 0.48, 0, g);
    }
  } else { // stone quoins + cornice
    const qm = stdStone(1, 1, 0xcfc9bb);
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      for (let i = 0; i < Math.floor(H / 0.62); i++) box(0.54, 0.3, 0.54, qm, sx * (W / 2 - 0.1), 0.98 + i * 0.62, sz * (D / 2 - 0.1), g);
    box(W + 0.35, 0.3, D + 0.35, stdStone(3, 1, 0xbdb6a8), 0, topY - 0.12, 0, g);
  }
  // jettied upper floor on tall houses
  let roofBaseY = topY;
  if (H > 4.2) {
    const jh = H * 0.42;
    box(W + 0.45, jh, D + 0.45, wallM, 0, topY - jh / 2 + 0.18, 0, g);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const cb = cyl(0.07, 0.09, 0.5, darkWood, sx * (W / 2 + 0.12), topY - jh - 0.02, sz * (D / 2 + 0.12), g, 6); cb.rotation.z = -sx * 0.5; cb.rotation.x = sz * 0.5; }
    roofBaseY = topY + 0.18;
  }
  // shingled gable roof + gable ends + ridge + eaves
  const roofH = 1.7 + rand() * 0.7 + (W > 9 ? 0.4 : 0);
  const roof = new THREE.Mesh(prismGeo(W + 1.25, roofH, D + 1.25), roofM);
  roof.position.y = roofBaseY; roof.castShadow = true; roof.receiveShadow = true; g.add(roof);
  const gShape = new THREE.Shape([new THREE.Vector2(-W / 2, 0), new THREE.Vector2(W / 2, 0), new THREE.Vector2(0, roofH - 0.02)]);
  const gGeo = new THREE.ShapeGeometry(gShape);
  const gableM = stone ? texMat(repTex(stoneTex, 0.24, 0.24), 0xffffff, 0.98, { bump: 0.4 }) : texMat(repTex(plasterTex, 0.3, 0.3), 0xf3e3c2, 0.96, { bump: 0.2 });
  for (const sz of [-1, 1]) {
    const gm = new THREE.Mesh(gGeo, gableM);
    gm.position.set(0, roofBaseY, sz * (D / 2 - 0.02)); if (sz < 0) gm.rotation.y = Math.PI;
    gm.castShadow = true; gm.receiveShadow = true; g.add(gm);
  }
  const ridge = cyl(0.09, 0.09, D + 1.5, darkWood, 0, roofBaseY + roofH + 0.02, 0, g, 7); ridge.rotation.x = Math.PI / 2;
  box(W + 1.32, 0.14, 0.18, darkWood, 0, roofBaseY + 0.05, (D + 1.25) / 2 - 0.02, g);
  box(W + 1.32, 0.14, 0.18, darkWood, 0, roofBaseY + 0.05, -(D + 1.25) / 2 + 0.02, g);
  // door with frame, iron bands, handle, step
  const doorX = (rand() - .5) * W * 0.3;
  box(1.26, 2.16, 0.16, darkWood, doorX, 0.7 + 1.08, D / 2 + 0.05, g);
  box(0.98, 1.94, 0.1, stdWood(0x86623c), doorX, 0.7 + 0.99, D / 2 + 0.1, g);
  const ironM = mat(0x2e2c38, 0.5, 0.7);
  box(0.98, 0.09, 0.04, ironM, doorX, 0.7 + 1.58, D / 2 + 0.16, g);
  box(0.98, 0.09, 0.04, ironM, doorX, 0.7 + 0.46, D / 2 + 0.16, g);
  sph(0.055, mat(0xd8a83c, 0.35, 0.85), doorX + 0.34, 0.7 + 0.99, D / 2 + 0.18, g, 8, 6);
  box(1.55, 0.2, 0.6, stdStone(1, 1, 0xa8a294), doorX, 0.66, D / 2 + 0.36, g);
  if (rand() < 0.45) { // porch
    for (const sx of [-1, 1]) cyl(0.07, 0.09, 2.25, darkWood, doorX + sx * 0.95, 0.7 + 1.12, D / 2 + 0.88, g, 7);
    const pr = box(2.45, 0.1, 1.2, roofM, doorX, 0.7 + 2.3, D / 2 + 0.45, g); pr.rotation.x = 0.28;
  }
  // windows: framed, mullioned, shuttered, flower boxes
  const winM = mat(0xffc46a, 0.35, 0, 0xffa83c, opts.dark ? 0.15 : 1.3); winM.envMapIntensity = 0.4; lampMats.push(winM);
  const mkWin = (x, y, z, ry) => {
    const wg = new THREE.Group(); wg.position.set(x, y, z); wg.rotation.y = ry; g.add(wg);
    box(0.74, 0.94, 0.1, darkWood, 0, 0, 0, wg);
    const gl = box(0.58, 0.78, 0.06, winM, 0, 0, 0.03, wg); gl.castShadow = false;
    box(0.05, 0.78, 0.03, darkWood, 0, 0, 0.07, wg); box(0.58, 0.05, 0.03, darkWood, 0, 0, 0.07, wg);
    box(0.86, 0.09, 0.17, darkWood, 0, -0.53, 0.04, wg);
    if (rand() < 0.5) for (const sx of [-1, 1]) { const sh = box(0.3, 0.86, 0.05, stdWood(0x5d7a5a), sx * 0.56, 0, 0.03, wg); sh.rotation.y = sx * 0.16; }
    if (rand() < 0.4) {
      box(0.68, 0.15, 0.2, darkWood, 0, -0.64, 0.09, wg);
      for (let i = 0; i < 4; i++) sph(0.07, mat([0xe8643c, 0xffd34d, 0xff9ecb][i % 3], 0.7), -0.24 + i * 0.16, -0.51, 0.09, wg, 6, 5);
    }
  };
  mkWin(-W * 0.28, 0.7 + H * 0.62, D / 2 + 0.05, 0);
  mkWin(W * 0.3, 0.7 + H * 0.58, D / 2 + 0.05, 0);
  mkWin(W / 2 + 0.05, 0.7 + H * 0.55, D * 0.18, Math.PI / 2);
  mkWin(-W / 2 - 0.05, 0.7 + H * 0.55, -D * 0.1, -Math.PI / 2);
  if (H > 4) mkWin(doorX * 0.5, 0.7 + H * 0.8, D / 2 + 0.26, 0);
  // door lantern
  const lg = new THREE.Group(); lg.position.set(doorX + 0.85, 0.7 + 1.85, D / 2 + 0.3); g.add(lg);
  box(0.2, 0.27, 0.2, ironM, 0, 0, 0, lg);
  const lglass = box(0.14, 0.19, 0.14, winM, 0, 0, 0, lg); lglass.castShadow = false;
  cone(0.18, 0.13, ironM, 0, 0.2, 0, lg, 4);
  // chimney with cap + pot
  if (rand() < 0.75) {
    const cx = (rand() < 0.5 ? -1 : 1) * W * 0.3;
    box(0.55, 1.5, 0.55, stdStone(1, 2, 0xa8a294), cx, roofBaseY + roofH * 0.6, 0, g);
    box(0.76, 0.14, 0.76, stdStone(1, 1, 0x8f897c), cx, roofBaseY + roofH * 0.6 + 0.8, 0, g);
    cyl(0.13, 0.17, 0.36, mat(0x9a6a52, 0.9), cx, roofBaseY + roofH * 0.6 + 1.03, 0, g, 8);
  }
  scene.add(g);
  return g;
}
function makeDungeonWall(b) {
  const g = new THREE.Group();
  const y = heightAt(b.x, b.z);
  g.position.set(b.x, y, b.z);
  const den = b.x < -100;
  const wallM = stdStone(Math.max(2, Math.max(b.w, b.d) / 2.2), 1.6, den ? 0x6a6258 : 0x8f897c);
  const H = 3.4;
  box(b.w, H, b.d, wallM, 0, H / 2, 0, g);
  box(b.w + 0.35, 0.42, b.d + 0.35, stdStone(2, 1, den ? 0x59534c : 0x7d7669), 0, H + 0.18, 0, g); // cornice cap
  box(b.w + 0.2, 0.3, b.d + 0.2, stdStone(2, 1, 0x4c463f), 0, 0.15, 0, g); // damp plinth
  // recessed blind-arch panels on the long faces
  const panelM = mat(den ? 0x3d3833 : 0x655e54, 0.95);
  const alongX = b.w >= b.d, len = alongX ? b.w : b.d, n = Math.max(2, Math.round(len / 3.2));
  for (let i = 0; i < n; i++) {
    const off = -len / 2 + (i + 0.5) * (len / n);
    for (const s of [-1, 1]) {
      const px = alongX ? off : s * (b.w / 2 + 0.02), pz = alongX ? s * (b.d / 2 + 0.02) : off;
      const p = box(alongX ? 1.5 : 0.06, 2.1, alongX ? 0.06 : 1.5, panelM, px, 1.55, pz, g);
      p.castShadow = false; p.receiveShadow = false;
    }
  }
  scene.add(g);
  return g;
}
const dungeonGates = {};
function makeDungeonGate(dg) {
  const g = new THREE.Group();
  const y = heightAt(dg.gate.x, dg.gate.z);
  g.position.set(dg.gate.x, y, dg.gate.z);
  const ironM = mat(0x23222e, 0.45, 0.8);
  const stoneM2 = stdStone(1, 2, 0x8f897c);
  for (const sx of [-1, 1]) {
    box(0.55, 3.5, 0.55, stoneM2, sx * (dg.gate.w / 2 + 0.25), 1.75, 0, g);
    cone(0.5, 0.65, stoneM2, sx * (dg.gate.w / 2 + 0.25), 3.85, 0, g, 4);
  }
  box(dg.gate.w + 1.1, 0.5, 0.5, stoneM2, 0, 3.55, 0, g); // lintel
  const barN = 7;
  for (let i = 0; i <= barN; i++) {
    const bx = -dg.gate.w / 2 + (i / barN) * dg.gate.w;
    cyl(0.045, 0.045, 3.1, ironM, bx, 1.6, 0, g, 6);
    cone(0.09, 0.3, ironM, bx, 3.28, 0, g, 6);
  }
  for (const by of [0.7, 1.9, 3.0]) box(dg.gate.w, 0.12, 0.08, ironM, 0, by, 0, g);
  // glowing seal disc (fades when the guardian falls)
  const seal = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.8, 24), new THREE.MeshBasicMaterial({ color: dg.light, transparent: true, opacity: 0.9, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }));
  seal.position.set(0, 1.9, 0.12); g.add(seal);
  const sealGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: dg.light, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
  sealGlow.scale.set(3.2, 3.2, 1); sealGlow.position.set(0, 1.9, 0.2); g.add(sealGlow);
  // entrance braziers with flame cones
  const flameM = new THREE.MeshStandardMaterial({ color: 0xff8a3c, emissive: 0xff6a1a, emissiveIntensity: 2.4, roughness: 0.6 });
  for (const sx of [-1, 1]) {
    cyl(0.09, 0.16, 1.15, ironM, sx * (dg.gate.w / 2 + 1.1), 0.58, 1.1, g, 7);
    cyl(0.34, 0.18, 0.3, ironM, sx * (dg.gate.w / 2 + 1.1), 1.25, 1.1, g, 8);
    const fl = cone(0.2, 0.75, flameM, sx * (dg.gate.w / 2 + 1.1), 1.72, 1.1, g, 8);
    fl.castShadow = false;
  }
  scene.add(g);
  // broken roof slabs over the crypt halls (open-air ruins, partial cover)
  const slabM = stdStone(3, 1.4, 0x7d7669);
  for (let i = 0; i < 4; i++) {
    const sx = dg.x + (rand() - .5) * dg.w * 0.55, sz = dg.z + (rand() - .5) * dg.d * 0.55;
    const sl = box(5 + rand() * 3, 0.35, 3.4 + rand() * 1.6, slabM, sx, heightAt(sx, sz) + 3.9, sz, scene, 0);
    sl.position.sx = sx;
    sl.rotation.set((rand() - .5) * 0.09, rand() * 6.28, (rand() - .5) * 0.09);
    sl.castShadow = true; sl.receiveShadow = true;
  }
  dungeonGates[dg.id] = { group: g, seal, sealGlow, light: dg.light };
  return g;
}

for (const b of BUILDINGS) {
  if (b.kind === 'house') b._group = makeHouse(b, { dark: b.z < -20 && b.x < 30, stone: b.x > 40 });
  else if (b.kind === 'towerHouse') b._group = makeHouse(b, { h: 5.2, roof: 0x61779c });
  else if (b.kind === 'hall') b._group = makeHouse(b, { h: 5.4, stone: true, roof: 0x8a3a46 });
  else if (b.kind === 'market') b._group = makeHouse(b, { h: 3.2, roof: 0xb45a34 });
  else if (b.kind === 'dungeonWall') b._group = makeDungeonWall(b);
  else if (b.kind === 'pillar') {
    const g = new THREE.Group(); g.position.set(b.x, heightAt(b.x, b.z), b.z); g.rotation.y = rand() * 6.28;
    const sm = stdStone(1, 2, 0xa39a8a);
    box(2.2, 0.55, 2.2, sm, 0, 0.28, 0, g);
    const hgt = 2.6 + rand() * 2.2;
    cyl(0.55, 0.68, hgt, sm, 0, 0.55 + hgt / 2, 0, g, 12);
    box(1.6, 0.45, 1.6, sm, 0, 0.78 + hgt, 0, g);
    // fallen drum + shards + moss
    const drum = cyl(0.55, 0.55, 1.1, sm, 1.8, 0.55, 0.9, g, 12); drum.rotation.z = Math.PI / 2; drum.rotation.y = 0.7;
    for (let i = 0; i < 3; i++) { const sh2 = box(0.5, 0.22, 0.4, sm, (rand() - .5) * 3.4, 0.12, 1 + (rand() - .5) * 2, g); sh2.rotation.set(rand(), rand() * 3, rand()); }
    for (let i = 0; i < 3; i++) { const mo = sph(0.4, mat(0x4a7a3c, 1), (rand() - .5) * 1.6, 0.6 + rand() * hgt * 0.7, (rand() - .5) * 1.6, g, 7, 6); mo.scale.y = 0.5; }
    if (rand() < 0.65) {
      const cm = mat(0x6fe8dc, 0.25, 0.3, 0x2a9a94, 1.8);
      for (let i = 0; i < 3; i++) { const cr = new THREE.Mesh(new THREE.OctahedronGeometry(0.34), cm); cr.position.set(1.3 + (rand() - .5), 0.35 + i * 0.22, 1.2 + (rand() - .5)); cr.scale.y = 1.7; cr.rotation.set(rand(), rand(), rand()); cr.castShadow = true; g.add(cr); }
    }
    b._group = g;
    scene.add(g);
  }
}
// Bell tower (mission landmark) at Ashwick (-55,-74)
const bellCrystal = (() => {
  const g = new THREE.Group(); const y = heightAt(-55, -74); g.position.set(-55, y, -74);
  const stone = stdStone(3, 5, 0xaaa292), stoneTrim = stdStone(2, 1, 0xbfb9aa), dark = mat(0x1e1c26, 1);
  const goldM = mat(0xd8a83c, 0.3, 0.9, 0x442a00, 0.4); goldM.side = THREE.DoubleSide;
  // plinth + steps
  box(6.4, 0.8, 6.4, stoneTrim, 0, 0.4, 0, g);
  box(2.2, 0.35, 0.8, stoneTrim, 0, 0.18, 3.8, g); box(2.2, 0.35, 0.8, stoneTrim, 0, 0.5, 3.45, g);
  // shaft with corner buttresses
  box(5.4, 10.2, 5.4, stone, 0, 0.8 + 5.1, 0, g);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const bt = box(1.0, 7.5, 1.0, stone, sx * 2.55, 4.4, sz * 2.55, g); bt.rotation.y = Math.PI / 4;
    box(1.15, 0.5, 1.15, stoneTrim, sx * 2.55, 8.0, sz * 2.55, g);
  }
  // string courses
  box(5.8, 0.35, 5.8, stoneTrim, 0, 4.6, 0, g);
  box(5.8, 0.35, 5.8, stoneTrim, 0, 8.2, 0, g);
  // arched doorway (front) with trim + plank door
  box(1.5, 2.7, 0.25, dark, 0, 2.05, 2.72, g);
  const arch = new THREE.Mesh(new THREE.TorusGeometry(0.78, 0.14, 8, 14, Math.PI), stoneTrim);
  arch.position.set(0, 3.35, 2.74); g.add(arch);
  box(1.3, 2.5, 0.16, stdWood(0x6e4e2e), 0, 1.95, 2.78, g);
  const ironM = mat(0x2e2c38, 0.5, 0.7);
  box(1.3, 0.1, 0.05, ironM, 0, 2.7, 2.88, g); box(1.3, 0.1, 0.05, ironM, 0, 1.3, 2.88, g);
  sph(0.07, mat(0xd8a83c, 0.35, 0.85), 0.42, 1.95, 2.9, g, 8, 6);
  // narrow slit windows up the shaft
  for (const wy of [5.6, 7.0]) { box(0.4, 0.9, 0.2, dark, 0, wy, 2.72, g); box(0.2, 0.9, 0.4, dark, 2.72, wy, 0, g); }
  // belfry: recessed arched openings on all faces + corner columns
  box(6.1, 0.5, 6.1, stoneTrim, 0, 11.1, 0, g);
  const belfryY = 9.55;
  for (let f = 0; f < 4; f++) {
    const fg = new THREE.Group(); fg.rotation.y = f * Math.PI / 2; g.add(fg);
    box(2.3, 2.5, 0.25, dark, 0, belfryY, 2.68, fg);
    const fa = new THREE.Mesh(new THREE.TorusGeometry(1.15, 0.16, 8, 16, Math.PI), stoneTrim);
    fa.position.set(0, belfryY + 1.25, 2.7); fg.add(fa);
    box(0.28, 2.5, 0.3, stoneTrim, -1.15, belfryY, 2.68, fg); box(0.28, 2.5, 0.3, stoneTrim, 1.15, belfryY, 2.68, fg);
    box(0.18, 2.4, 0.18, stone, 0, belfryY, 2.7, fg); // mullion
  }
  // the bell (lathe profile) on its beam
  const beam = box(3.4, 0.32, 0.4, stdWood(0x5a3d24), 0, belfryY + 1.15, 0, g);
  const bell = latheMesh([[0.02, 0.62], [0.3, 0.58], [0.38, 0.42], [0.4, 0.15], [0.5, -0.25], [0.64, -0.52], [0.66, -0.6]], goldM, g, 20);
  bell.position.set(0, belfryY + 0.45, 0);
  sph(0.16, goldM, 0, belfryY - 0.25, 0, g, 8, 6);
  // cornice, pinnacles, spire + finial
  box(6.2, 0.55, 6.2, stoneTrim, 0, 11.35, 0, g);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) cone(0.34, 1.1, stdShingle(0x61779c), sx * 2.85, 12.1, sz * 2.85, g, 6);
  const spire = cone(4.15, 4.8, stdShingle(0x61779c), 0, 13.9, 0, g, 4); spire.rotation.y = Math.PI / 4;
  sph(0.22, goldM, 0, 16.5, 0, g, 10, 8);
  cyl(0.035, 0.035, 0.8, mat(0xd8a83c, 0.3, 0.9), 0, 16.95, 0, g, 6);
  // hanging bell banners (front face)
  const banM = texMat(emblemTex, 0xffffff, 0.95, { side: THREE.DoubleSide, noBump: true });
  for (const sx of [-1, 1]) {
    const bn = clothBanner(0.95, 2.3, banM, 'hang', 0.07);
    bn.position.set(sx * 1.85, 10.9, 2.95); g.add(bn);
  }
  // ivy patches
  const ivyM = mat(0x3d6b34, 1);
  for (let i = 0; i < 6; i++) {
    const iv = sph(0.55 + rand() * 0.4, ivyM, (rand() - .5) * 4.6, 1.6 + rand() * 6.5, 2.62, g, 8, 6);
    iv.scale.set(1, 1.4, 0.35);
  }
  // the Bell Shard crystal at its base (mission finale interact point) on a pedestal
  const bellPed = cyl(0.55, 0.7, 0.9, stoneTrim, 0, 1.15, 4.3, g, 8); bellPed.name = 'p8keepPed';
  const shard = new THREE.Mesh(new THREE.OctahedronGeometry(0.55), mat(0xffd98a, 0.25, 0.4, 0xffb33c, 2.2));
  shard.scale.y = 1.5;
  shard.name = 'p8keepShard'; shard.position.set(0, 1.5, 4.3); shard.castShadow = true; g.add(shard);
  const shardGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: lampGlowTex, color: 0xffc46a, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
  shardGlow.name = 'p8keepGlow'; shardGlow.scale.set(3.2, 3.2, 1); shardGlow.position.set(0, 2.1, 4.3); g.add(shardGlow);
  window.__bellGroup = g;
  scene.add(g);
  return shard;
})();
// ── P9 village/dungeon dressing (instanced repeats; procedural hidden on GLB success) ──
(async () => {
  const HOUSE_MAP = {
    house: ['House_1', 'House_2', 'House_3', 'House_4'],
    towerHouse: ['Inn', 'House_2'],
    hall: ['Inn'],
    market: ['House_4'],
  };
  const HOUSE_H = { house: 5.4, towerHouse: 7.0, hall: 7.2, market: 5.2 };
  const wallGroups = [], pillarGroups = [];
  const houseByUrl = new Map();
  let hi = 0;
  for (const b of BUILDINGS) {
    if (b.kind === 'dungeonWall') { wallGroups.push(b); continue; }
    if (b.kind === 'pillar') { pillarGroups.push(b); continue; }
    const names = HOUSE_MAP[b.kind];
    if (!names) continue;
    const url = `/models/village/${names[(hi++) % names.length]}.glb`;
    if (!houseByUrl.has(url)) houseByUrl.set(url, []);
    houseByUrl.get(url).push(b);
  }
  // dungeon walls — instanced segments along each wall run
  {
    const url = '/models/dungeon/wall.glb';
    const [src, box] = await Promise.all([loadGLBScene(url), gltfBox(url)]);
    if (src && box) {
      const k = 4 / Math.max(0.1, box.h);
      const pls = [];
      for (const b of wallGroups) {
        const alongX = b.w >= b.d, len = alongX ? b.w : b.d;
        const n = Math.max(1, Math.ceil(len / (box.w * k * 0.96)));
        for (let i = 0; i < n; i++) {
          const off = -len / 2 + (i + 0.5) * (len / n);
          pls.push({ x: alongX ? b.x + off : b.x, z: alongX ? b.z : b.z + off, rotY: alongX ? 0 : Math.PI / 2, k });
        }
      }
      if (instancePlacements(src, box, pls)) for (const b of wallGroups) if (b._group) b._group.visible = false;
    }
  }
  // ruins pillars — instanced
  {
    const url = '/models/dungeon/pillar_decorated.glb';
    const [src, box] = await Promise.all([loadGLBScene(url), gltfBox(url)]);
    if (src && box) {
      const k = 3.6 / Math.max(0.1, box.h);
      const pls = pillarGroups.map(b => ({ x: b.x, z: b.z, rotY: rand() * 6.28, k }));
      if (instancePlacements(src, box, pls)) for (const b of pillarGroups) if (b._group) b._group.visible = false;
    }
  }
  // houses — instanced per archetype (per-instance scale by kind)
  for (const [url, list] of houseByUrl) {
    const [src, box] = await Promise.all([loadGLBScene(url), gltfBox(url)]);
    if (!src || !box) continue;
    const pls = list.map(b => ({ x: b.x, z: b.z, rotY: Math.PI + (b._group ? b._group.rotation.y : 0), k: HOUSE_H[b.kind] / Math.max(0.1, box.h), b }));
    if (instancePlacements(src, box, pls)) for (const pl of pls) if (pl.b._group) pl.b._group.visible = false;
  }
  // Bell Tower landmark (shard + pedestal + glow stay: finale interact visual)
  {
    const url = '/models/village/Bell_Tower.glb';
    const [src, box] = await Promise.all([loadGLBScene(url), gltfBox(url)]);
    if (src && box) {
      const k = 13.5 / Math.max(0.1, box.h);
      placeGLB(scene, src, box, -12, -40, Math.PI, k);
      const bg = window.__bellGroup;
      if (bg) for (const c of bg.children) if (!c.name.startsWith('p8keep')) c.visible = false;
      window.__glbLoaded++;
    }
  }
  // Dungeon dressing: torches, golden chests, furniture (P9.4)
  for (const dg of DUNGEONS) {
    const [tsrc, tbox] = await Promise.all([loadGLBScene('/models/dungeon/torch.glb'), gltfBox('/models/dungeon/torch.glb')]);
    if (tsrc && tbox) {
      const k = 1.5 / Math.max(0.1, tbox.h);
      for (const sx of [-1, 1]) placeGLB(scene, tsrc, tbox, dg.entrance.x + sx * 3.0, dg.entrance.z + 0.5, sx * 0.4, k);
    }
    const [csrc, cbox] = await Promise.all([loadGLBScene('/models/dungeon/chest_gold.glb'), gltfBox('/models/dungeon/chest_gold.glb')]);
    if (csrc && cbox) {
      const k = 1.1 / Math.max(0.1, cbox.h);
      placeGLB(scene, csrc, cbox, dg.bossHome.x + 2.5, dg.bossHome.z + 1.5, 0.6, k);
    }
    window.__glbLoaded += 2;
    await placeByHeight('/models/dungeon/table_long.glb', dg.bossHome.x - 3.2, dg.bossHome.z + 1.2, 0.5, 0.85);
    await placeByHeight('/models/dungeon/chair.glb', dg.bossHome.x - 4.0, dg.bossHome.z + 0.4, 2.8, 1.0);
    await placeByHeight('/models/dungeon/chair.glb', dg.bossHome.x - 2.4, dg.bossHome.z + 2.1, -0.4, 1.0);
    await placeByHeight('/models/dungeon/candle_lit.glb', dg.bossHome.x - 3.4, dg.bossHome.z + 1.3, 0, 0.4);
    await placeByHeight('/models/dungeon/barrel_large.glb', dg.entrance.x + 3.4, dg.entrance.z + 3.6, 0, 1.05);
    await placeByHeight('/models/dungeon/barrel_small.glb', dg.entrance.x + 4.3, dg.entrance.z + 3.3, 1.2, 0.75);
    await placeByHeight('/models/dungeon/crates_stacked.glb', dg.entrance.x - 3.6, dg.entrance.z + 4.0, 0.4, 1.35);
    await placeByHeight('/models/dungeon/rubble_large.glb', dg.bossHome.x + 4.2, dg.bossHome.z - 2.2, 1.1, 1.1);
    await placeByHeight('/models/dungeon/floor_tile_big_spikes.glb', dg.entrance.x - 5.2, dg.entrance.z + 5.2, 0.3, 1.5);
  }
  // ancient-ruin rubble by the pillars
  for (const b of pillarGroups) {
    await placeByHeight('/models/dungeon/rubble_half.glb', b.x + 2.3, b.z + 1.6, rand() * 6.28, 0.75);
    await placeByHeight('/models/dungeon/rubble_large.glb', b.x - 2.6, b.z - 1.3, rand() * 6.28, 1.05);
  }
  // inhabited-settlement props (P9.4)
  const PROPS = [
    ['MarketStand_1', 79, -11.5, 2.7, 2.4], ['MarketStand_2', 91, -11.5, Math.PI + 0.3, 2.4],
    ['Blacksmith', 56, -52, 0.5, 3.6], ['Stable', 108, -14, Math.PI, 3.0],
    ['Well', 78, -33, 0, 1.4], ['Well', 6.8, 80, 1.2, 1.4], ['Well', 185, -184, 0.6, 1.4], ['Well', -45, -52, 2.2, 1.4],
    ['Cart', 72, -22, 1.1, 1.6], ['Cart', -52, -56, 2.4, 1.6], ['Cart', 9.5, 80, -0.8, 1.6],
    ['Gazebo', 95, -32, 0.7, 3.8], ['Mill', 33, 43, 0.95, 5.6],
    ['Bench_1', 80, -30, 1.4, 0.85], ['Bench_1', -4.2, 80.6, 2.9, 0.85], ['Bench_1', 4.0, 85.2, -2.4, 0.85], ['Bench_1', -40, -55, 0.9, 0.85],
  ];
  for (const [n, x, z, r, h] of PROPS) await placeByHeight(`/models/village/${n}.glb`, x, z, r, h);
  // stable paddock (capital SE) + camp fence lines
  for (let i = 0; i < 5; i++) await placeByHeight('/models/village/Fence.glb', 100 + i * 2.35, -11, 0, 1.05);
  for (let i = 0; i < 3; i++) await placeByHeight('/models/village/Fence.glb', 110.5, -11 - i * 2.35, Math.PI / 2, 1.05);
  for (let i = 0; i < 3; i++) await placeByHeight('/models/village/Fence.glb', -6.5 + i * 2.35, 71.5, 0.15, 1.05);
  // forest undergrowth — instanced scatter (P9.4)
  function dressFreeSpot(x, z) {
    if (Math.hypot(x, z - 82) < 7) return false;
    for (const b of BUILDINGS) if (Math.abs(x - b.x) < b.w / 2 + 1.8 && Math.abs(z - b.z) < b.d / 2 + 1.8) return false;
    if (distToRoad(x, z) < 2.6) return false;
    for (const dg of DUNGEONS) if (Math.abs(x - dg.x) < dg.w / 2 + 2 && Math.abs(z - dg.z) < dg.d / 2 + 2) return false;
    return heightAt(x, z) >= waterLevelAt(x, z) - 0.05;
  }
  {
    const bushByUrl = new Map();
    let placedB = 0, tries = 0;
    while (placedB < 150 && tries++ < 1400) {
      const x = rand() * 520 - 260, z = rand() * 520 - 260;
      if (!dressFreeSpot(x, z)) continue;
      const snowy = z < -72 || heightAt(x, z) > 7.5;
      const url = snowy ? '/models/nature/Bush_Snow_1.glb' : (rand() < 0.22 ? '/models/nature/BushBerries_1.glb' : '/models/nature/Bush_1.glb');
      if (!bushByUrl.has(url)) bushByUrl.set(url, []);
      bushByUrl.get(url).push({ x, z, rotY: rand() * 6.28, k: 0, h: 1.05 + rand() * 0.55 });
      placedB++;
    }
    for (const [url, list] of bushByUrl) {
      const [src, box] = await Promise.all([loadGLBScene(url), gltfBox(url)]);
      if (!src || !box) continue;
      instancePlacements(src, box, list.map(pl => ({ ...pl, k: pl.h / Math.max(0.1, box.h) })), false);
    }
    const flowerPls = [];
    let placedF = 0; tries = 0;
    while (placedF < 90 && tries++ < 900) {
      const x = rand() * 460 - 230, z = rand() * 300 - 140;
      if (z < -62 || heightAt(x, z) > 6 || !dressFreeSpot(x, z)) continue;
      flowerPls.push({ x, z, rotY: rand() * 6.28, k: 0, h: 0.42 + rand() * 0.3 });
      placedF++;
    }
    const url = '/models/nature/Flowers.glb';
    const [src, box] = await Promise.all([loadGLBScene(url), gltfBox(url)]);
    if (src && box && flowerPls.length) instancePlacements(src, box, flowerPls.map(pl => ({ ...pl, k: pl.h / Math.max(0.1, box.h) })), false);
  }
  ASSET_READY.resolve();
})();

const brazierFlames = [];
// Velhaven capital walls with south gate (gap at x 81..89, z -8) + crenellations + towers
{
  const wallM = stdStone(4, 2, 0xa8a294), trimM = stdStone(4, 1, 0x8f897c);
  const seg = (x, z, w, d) => { box(w, 4.4, d, wallM, x, heightAt(x, z) + 2.2, z, scene); box(w + 0.15, 0.5, d + 0.35, trimM, x, heightAt(x, z) + 4.55, z, scene); };
  seg(65, -8, 32, 1.6); seg(105, -8, 32, 1.6); // south face, gate gap x[81,89]
  seg(85, -62, 72, 1.6); // north face
  seg(49, -35, 1.6, 54); seg(121, -35, 1.6, 54); // west + east faces
  // merlons (instanced)
  const merlonPts = [];
  for (let x = 50; x <= 80; x += 1.9) merlonPts.push([x, -8, 0]);
  for (let x = 90; x <= 120; x += 1.9) merlonPts.push([x, -8, 0]);
  for (let x = 50; x <= 120; x += 1.9) merlonPts.push([x, -62, 0]);
  for (let z = -61; z <= -9; z += 1.9) { merlonPts.push([49, z, 1]); merlonPts.push([121, z, 1]); }
  const merIM = new THREE.InstancedMesh(new THREE.BoxGeometry(0.95, 0.55, 0.42), trimM, merlonPts.length);
  merlonPts.forEach(([x, z, rot], i) => {
    dummy.position.set(x, heightAt(x, z) + 5.05, z);
    dummy.rotation.set(0, rot ? Math.PI / 2 : 0, 0); dummy.scale.setScalar(1); dummy.updateMatrix();
    merIM.setMatrixAt(i, dummy.matrix);
  });
  merIM.castShadow = true; merIM.receiveShadow = true; scene.add(merIM);
  // corner + gate towers
  const towerAt = (x, z, withBanner) => {
    const g = new THREE.Group(); g.position.set(x, heightAt(x, z), z);
    cyl(1.95, 2.3, 6.6, wallM, 0, 3.3, 0, g, 12);
    const corbel = new THREE.Mesh(new THREE.TorusGeometry(2.05, 0.24, 8, 18), trimM);
    corbel.rotation.x = Math.PI / 2; corbel.position.y = 6.35; corbel.castShadow = true; g.add(corbel);
    cone(2.7, 2.4, stdShingle(0x61779c), 0, 7.9, 0, g, 12);
    sph(0.18, mat(0xd8a83c, 0.3, 0.9), 0, 9.25, 0, g, 8, 6);
    box(0.32, 0.85, 0.2, mat(0x1e1c26, 1), 0, 4.6, 2.12, g); // arrow slit
    if (withBanner) {
      const bn = clothBanner(0.85, 2.1, texMat(emblemTex, 0xffffff, 0.95, { side: THREE.DoubleSide, noBump: true }), 'hang', 0.08);
      bn.position.set(0, 5.9, 2.35); g.add(bn);
    }
    scene.add(g);
    return g;
  };
  for (const [x, z] of [[49, -62], [121, -62], [49, -8], [121, -8]]) towerAt(x, z, false);
  towerAt(81, -8, true); towerAt(89, -8, true); // gate towers flank the south gate
  // gate: stone lintel, raised portcullis, winch, royal banner, braziers
  const gy = heightAt(85, -8);
  box(11.5, 1.1, 1.3, trimM, 85, gy + 5.5, -8, scene);
  box(0.09, 2.6, 0.09, mat(0xd8a83c, 0.35, 0.85), 79.4, gy + 6.4, -8, scene);
  const portM = mat(0x2e2c38, 0.45, 0.75);
  for (let i = 0; i < 15; i++) {
    const px = 81.6 + i * 0.49;
    cyl(0.05, 0.05, 2.7, portM, px, gy + 3.6, -8, scene, 6);
    cone(0.09, 0.4, portM, px, gy + 2.1, -8, scene, 6).rotation.x = Math.PI;
  }
  box(8.6, 0.16, 0.12, portM, 85, gy + 3.1, -8, scene);
  box(8.6, 0.16, 0.12, portM, 85, gy + 4.2, -8, scene);
  const winch = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.09, 8, 18), stdWood(0x74563a));
  winch.position.set(85, gy + 6.3, -7.2); winch.castShadow = true; scene.add(winch);
  const gb = clothBanner(1.8, 3.3, texMat(emblemTex, 0xffffff, 0.95, { side: THREE.DoubleSide, noBump: true }), 'hang', 0.06);
  gb.position.set(85, gy + 5.0, -7.25); gb.name = 'gateBanner'; scene.add(gb);
  // braziers flanking the gate (inside)
  for (const bx of [82, 88]) {
    const bg = new THREE.Group(); bg.position.set(bx, heightAt(bx, -11.5), -11.5); scene.add(bg);
    cyl(0.09, 0.14, 1.15, portM, 0, 0.57, 0, bg, 8);
    latheMesh([[0.1, 0], [0.42, 0.12], [0.5, 0.3], [0.46, 0.36]], portM, bg, 12).position.y = 1.12;
    const fl = cone(0.3, 0.85, new THREE.MeshBasicMaterial({ color: 0xff8a3c, transparent: true, opacity: 0.85 }), 0, 1.75, 0, bg, 8); fl.castShadow = false;
    const fl2 = cone(0.17, 0.55, new THREE.MeshBasicMaterial({ color: 0xffd34d, transparent: true, opacity: 0.95 }), 0, 1.72, 0, bg, 8); fl2.castShadow = false;
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: lampGlowTex, color: 0xff9a40, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
    spr.scale.set(2.6, 2.6, 1); spr.position.y = 1.9; bg.add(spr);
    brazierFlames.push(fl, fl2);
  }
  // market stalls near gate inside
  for (const [x, z, c] of [[76, -13, 0xb45a34], [94, -13, 0x51607e], [72, -19, 0x7a8a4a]]) {
    const g = new THREE.Group(); g.position.set(x, heightAt(x, z), z); g.rotation.y = rand() * 6.28;
    box(3.4, 0.85, 1.7, stdWood(0x9a7a52), 0, 0.62, 0, g);
    box(3.5, 0.1, 1.8, stdWood(0x74563a), 0, 1.08, 0, g);
    for (const [px, pz] of [[-1.8, -0.95], [1.8, -0.95], [-1.8, 0.95], [1.8, 0.95]]) cyl(0.07, 0.09, 2.7, stdWood(0x74563a), px, 1.35, pz, g, 7);
    const can = box(4.1, 0.08, 2.6, texMat(stripeTex, c, 0.95, { side: THREE.DoubleSide }), 0, 2.85, 0, g);
    can.rotation.x = -0.3;
    box(4.1, 0.34, 0.05, texMat(stripeTex, c, 0.95, { side: THREE.DoubleSide }), 0, 2.42, 1.32, g); // valance
    for (let i = 0; i < 6; i++) sph(0.17, mat([0xe8643c, 0xf2b23e, 0x7ab87a, 0xc44a6a, 0xffd34d][i % 5], 0.65), -1.35 + i * 0.55, 1.3, (rand() - .5) * 0.9, g, 8, 6);
    makeCrate(g, -1.9, 0, 0.7, 0.8, 0.4); makeCrate(g, 1.9, 0, -0.6, 0.7, -0.3);
    const sack = sph(0.42, stdCloth(0xb39a72), 1.2, 0.32, 1.15, g, 9, 7); sack.scale.y = 0.78;
    scene.add(g);
  }
  // town fountain (visual storytelling, clear of patrol loop)
  {
    const g = new THREE.Group(); g.position.set(70, heightAt(70, -40), -40); // capital green
    const rim = new THREE.Mesh(new THREE.TorusGeometry(1.7, 0.32, 8, 20), stdStone(2, 1, 0xa8a294));
    rim.rotation.x = Math.PI / 2; rim.position.y = 0.55; rim.castShadow = true; g.add(rim);
    cyl(1.75, 1.9, 0.55, stdStone(2, 1, 0x9a958a), 0, 0.28, 0, g, 16);
    const wtr = new THREE.Mesh(new THREE.CircleGeometry(1.6, 20), new THREE.MeshStandardMaterial({ color: 0x4d90c2, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.85 }));
    wtr.rotation.x = -Math.PI / 2; wtr.position.y = 0.48; g.add(wtr);
    cyl(0.22, 0.34, 1.5, stdStone(1, 2, 0xa8a294), 0, 1.1, 0, g, 10);
    sph(0.3, mat(0xd8a83c, 0.35, 0.85), 0, 2.05, 0, g, 10, 8);
    scene.add(g);
  }
}
// fences & clutter in village — post-and-rail runs, barrels, crates, well, cart
function fenceRun(x1, z1, x2, z2) {
  const g = new THREE.Group(); scene.add(g);
  const len = Math.hypot(x2 - x1, z2 - z1), ang = Math.atan2(x2 - x1, z2 - z1);
  const postM = stdWood(0x8a6a44);
  const n = Math.max(2, Math.round(len / 1.9));
  for (let i = 0; i <= n; i++) {
    const f = i / n, x = lerp(x1, x2, f), z = lerp(z1, z2, f);
    const post = cyl(0.055, 0.075, 1.05, postM, x, heightAt(x, z) + 0.5, z, g, 6);
    post.rotation.set((rand() - .5) * 0.14, 0, (rand() - .5) * 0.14);
  }
  for (const ry of [0.38, 0.78]) {
    const rail = box(0.07, 0.11, len, postM, (x1 + x2) / 2, heightAt((x1 + x2) / 2, (z1 + z2) / 2) + ry, (z1 + z2) / 2, g);
    rail.rotation.y = ang;
  }
}
fenceRun(-62, -58, -52, -48); fenceRun(-52, -48, -44, -56); fenceRun(-38, -64, -30, -58);
fenceRun(-62, -70, -56, -64); fenceRun(-34, -50, -26, -56); fenceRun(-58, -48, -48, -44);
for (const [x, z] of [[-52, -60], [-40, -66], [-50, -46], [-36, -52], [-60, -72]]) {
  makeBarrel(scene, x, heightAt(x, z), z, 0.95 + rand() * 0.15);
  if (rand() < 0.6) makeCrate(scene, x + 0.9, heightAt(x + 0.9, z + 0.4), z + 0.4, 0.8, rand() * 3);
}
{ // village well
  const g = new THREE.Group(); g.position.set(-36, heightAt(-36, -58), -58); scene.add(g); // Ashwick well
  cyl(0.95, 1.1, 0.85, stdStone(3, 1, 0xa39a8a), 0, 0.42, 0, g, 12);
  const hole = new THREE.Mesh(new THREE.CircleGeometry(0.78, 16), mat(0x141018, 1));
  hole.rotation.x = -Math.PI / 2; hole.position.y = 0.82; g.add(hole);
  for (const sx of [-1, 1]) cyl(0.07, 0.09, 2.3, stdWood(0x74563a), sx * 1.05, 1.5, 0, g, 7);
  const wr = cyl(0.06, 0.06, 2.3, stdWood(0x8a6a44), 0, 2.45, 0, g, 7); wr.rotation.z = Math.PI / 2;
  const wr2 = box(2.9, 0.09, 1.9, stdShingle(0x8a5a3c), 0, 2.78, 0, g);
  cyl(0.02, 0.02, 0.9, mat(0x3a3630, 0.8), 0, 2.0, 0, g, 5);
  cyl(0.16, 0.2, 0.3, stdWood(0x9a7a52), 0, 1.45, 0, g, 8);
}
{ // hand cart with hay
  const g = new THREE.Group(); g.position.set(3, heightAt(3, -21), -21); g.rotation.y = 0.8; scene.add(g);
  box(2.4, 0.14, 1.5, stdWood(0x9a7a52), 0, 0.95, 0, g);
  for (const sz of [-1, 1]) box(2.4, 0.5, 0.08, stdWood(0x86623c), 0, 1.25, sz * 0.72, g);
  for (const sx of [-1, 1]) {
    const wheel = new THREE.Group(); wheel.position.set(sx * 0.2, 0.62, sx > 0 ? 0.85 : -0.85); wheel.position.x = -0.6; wheel.rotation.y = Math.PI / 2; g.add(wheel);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.58, 0.07, 8, 20), stdWood(0x74563a)); rim.castShadow = true; wheel.add(rim);
    cyl(0.11, 0.11, 0.16, stdWood(0x5a3d24), 0, 0, 0, wheel, 8).rotation.x = Math.PI / 2;
    for (let i = 0; i < 3; i++) { const sp = box(1.05, 0.07, 0.06, stdWood(0x86623c), 0, 0, 0, wheel); sp.rotation.z = i * Math.PI / 3; }
  }
  for (const sz of [-1, 1]) { const shaft2 = cyl(0.045, 0.06, 2.0, stdWood(0x74563a), 1.9, 0.72, sz * 0.5, g, 6); shaft2.rotation.z = 1.25; }
  for (let i = 0; i < 3; i++) { const hay = sph(0.55, mat(0xc9a858, 1), -0.7 + i * 0.7, 1.3, (rand() - .5) * 0.5, g, 8, 6); hay.scale.set(1.2, 0.7, 1); }
}
// street lamps — curved arm lanterns (emissive + glow sprite; intensity driven by day cycle)
const lampHeads = [];
for (const [x, z] of [[60, -30], [72, -30], [52, -52], [80, -52], [66, -66], [-6, -32], [-18, -44], [4, 78], [-6, 88], [44, 50], [57, -60], [75, -60]]) {
  const g = new THREE.Group(); g.position.set(x, heightAt(x, z), z); g.rotation.y = rand() * 6.28;
  const ironM = mat(0x2e2c38, 0.55, 0.65);
  cyl(0.16, 0.22, 0.5, ironM, 0, 0.25, 0, g, 8);
  cyl(0.055, 0.09, 2.9, ironM, 0, 1.8, 0, g, 8);
  tubeMesh([[0, 3.2, 0], [0.1, 3.55, 0.3], [0.12, 3.6, 0.62]], 0.05, 0.035, ironM, g, 6, 8);
  const hm = mat(0xffd98a, 0.35, 0, 0xffb33c, 0.2); hm.envMapIntensity = 0.4; lampMats.push(hm); lampHeads.push(hm);
  const lg = new THREE.Group(); lg.position.set(0.12, 3.3, 0.66); g.add(lg);
  cone(0.3, 0.22, ironM, 0, 0.24, 0, lg, 4);
  const glass = box(0.24, 0.32, 0.24, hm, 0, 0, 0, lg); glass.castShadow = false;
  box(0.26, 0.05, 0.26, ironM, 0, -0.18, 0, lg);
  sph(0.05, ironM, 0, -0.26, 0, lg, 6, 5);
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: lampGlowTex, color: 0xffc06a, transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false }));
  spr.scale.set(2.1, 2.1, 1); spr.position.copy(lg.position); g.add(spr);
  scene.add(g);
}
// campfires (main camp + Ashwick) — builder shared by both
function makeCampfire(x, z, withTripod, big) {
  const g = new THREE.Group(); g.position.set(x, heightAt(x, z), z); scene.add(g);
  const ash = new THREE.Mesh(new THREE.CircleGeometry(big ? 1.5 : 1.1, 18), mat(0x3a342c, 1));
  ash.rotation.x = -Math.PI / 2; ash.position.y = 0.04; ash.receiveShadow = true; g.add(ash);
  const stoneM = texMat(stoneTex, 0xa8a294, 1, { flat: true });
  const n = big ? 10 : 8;
  for (let i = 0; i < n; i++) {
    const a = i / n * Math.PI * 2, r = big ? 1.2 : 0.9;
    const s = new THREE.Mesh(blobGeo(0.3, 0, 0.3, i * 1.3), stoneM);
    s.position.set(Math.cos(a) * r, 0.16, Math.sin(a) * r);
    s.scale.set(1, 0.75, 1); s.rotation.y = i * 1.7; s.castShadow = true; s.receiveShadow = true; g.add(s);
  }
  const logM = stdBark();
  for (let i = 0; i < 5; i++) {
    const a = i / 5 * Math.PI * 2;
    const l = cyl(0.07, 0.1, 1.25, logM, Math.cos(a) * 0.3, 0.3, Math.sin(a) * 0.3, g, 7);
    l.rotation.set(Math.sin(a) * 0.7, 0, -Math.cos(a) * 0.7);
  }
  const flames = [];
  const mkFlame = (r, h, col, op, ox, oz) => {
    const f = cone(r * (big ? 1.25 : 1), h * (big ? 1.25 : 1), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: op }), ox, h * 0.62, oz, g, 8);
    f.castShadow = false; flames.push(f); return f;
  };
  mkFlame(0.55, 1.5, 0xff7a26, 0.8, 0, 0);
  mkFlame(0.36, 1.1, 0xffa63c, 0.9, 0.1, 0.06);
  mkFlame(0.2, 0.7, 0xffe9a8, 0.95, -0.05, -0.04);
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: lampGlowTex, color: 0xff9a40, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
  spr.scale.set(big ? 5.2 : 3.6, big ? 5.2 : 3.6, 1); spr.position.y = 1.1; g.add(spr);
  if (withTripod) {
    const ironM = mat(0x3a3630, 0.5, 0.7);
    for (let i = 0; i < 3; i++) {
      const a = i / 3 * Math.PI * 2 + 0.5;
      const leg = cyl(0.04, 0.04, 2.1, ironM, Math.cos(a) * 0.62, 0.95, Math.sin(a) * 0.62, g, 6);
      leg.rotation.z = Math.cos(a) * 0.38; leg.rotation.x = -Math.sin(a) * 0.38;
    }
    cyl(0.02, 0.02, 0.55, ironM, 0, 1.62, 0, g, 5);
    latheMesh([[0.02, 0], [0.3, 0.06], [0.36, 0.2], [0.3, 0.42], [0.34, 0.48]], mat(0x3c3f4a, 0.4, 0.8), g, 12).position.y = 1.02;
  }
  return { group: g, flames };
}
const campfireLight = new THREE.PointLight(0xff9540, 2.4, 24, 1.6);
let campfireFlames = [];
{
  const main = makeCampfire(0, 82, true, true);
  campfireLight.position.set(0, 1.7, 0); main.group.add(campfireLight);
  campfireFlames = [...main.flames];
  // seating logs + supply clutter around the fire
  const logM = stdBark();
  for (const [lx, lz, ry] of [[-2.6, 0.8, 0.9], [2.4, 1.4, -0.7], [0.4, -2.8, 0.15]]) {
    const seat = cyl(0.17, 0.2, 2.1, logM, lx, 0.2, lz, main.group, 8);
    seat.rotation.z = Math.PI / 2; seat.rotation.y = ry;
  }
  makeBarrel(main.group, -3.4, 0, -1.6, 1);
  makeCrate(main.group, 3.2, 0, -2.0, 0.85, 0.4);
  makeCrate(main.group, 3.1, 0.78, -1.9, 0.7, -0.2);
  // drying rack with meat (camp storytelling)
  const rack = new THREE.Group(); rack.position.set(-3.2, 0, 2.6); rack.rotation.y = 0.6; main.group.add(rack);
  for (const sx of [-1, 1]) cyl(0.05, 0.07, 1.7, stdWood(0x74563a), sx * 0.9, 0.85, 0, rack, 6);
  const bar2 = cyl(0.04, 0.04, 2.0, stdWood(0x86623c), 0, 1.62, 0, rack, 6); bar2.rotation.z = Math.PI / 2;
  for (let i = 0; i < 3; i++) {
    const meatM = mat(0xa84a3c, 0.75);
    const slab = box(0.34, 0.55, 0.09, meatM, -0.55 + i * 0.55, 1.25, 0, rack);
    slab.rotation.z = (rand() - .5) * 0.2;
    cyl(0.015, 0.015, 0.22, mat(0x3a3630, 0.8), -0.55 + i * 0.55, 1.6, 0, rack, 4);
  }
  // canvas tents: ridged prism + dark opening + flap + guy ropes
  const tentAt = (x, z, tint, ry) => {
    const t = new THREE.Group(); t.position.set(x, heightAt(x, z), z); t.rotation.y = ry; scene.add(t);
    const bodyM = texMat(clothTex, tint, 1, { side: THREE.DoubleSide, bump: 0.3 });
    const body = new THREE.Mesh(prismGeo(3.1, 2.15, 3.6), bodyM);
    body.castShadow = true; body.receiveShadow = true; t.add(body);
    box(3.4, 0.08, 3.9, mat(0x5a4a36, 1), 0, 0.04, 0, t); // groundsheet
    const openShape = new THREE.Shape([new THREE.Vector2(-0.72, 0), new THREE.Vector2(0.72, 0), new THREE.Vector2(0, 1.25)]);
    const opening = new THREE.Mesh(new THREE.ShapeGeometry(openShape), mat(0x241a12, 1));
    opening.position.set(0, 0.02, 1.82); t.add(opening);
    const flap = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(0.66, 0), new THREE.Vector2(0.1, 1.2)])), bodyM);
    flap.position.set(0.05, 0.03, 1.85); flap.rotation.y = -0.55; flap.castShadow = true; t.add(flap);
    const pole1 = cyl(0.045, 0.055, 4.3, stdWood(0x74563a), 0, 2.22, 0, t, 7); pole1.rotation.x = Math.PI / 2;
    const ropeM = mat(0xcbbfa5, 0.9);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const rope = cyl(0.015, 0.015, 1.9, ropeM, sx * 1.95, 1.15, sz * 1.95, t, 4);
      rope.rotation.set(sz * 0.7, 0, -sx * 0.7);
    }
    return t;
  };
  tentAt(-7, 76, 0xd8b088, 0.6); tentAt(8, 88, 0x8aa678, -0.8); tentAt(-9.5, 88, 0xc08a64, 2.4);
  tentAt(7.5, 74, 0xbfae8e, 2.9);
  // banner pole with waving pennant + ember gem (top)
  const bp = new THREE.Group(); bp.position.set(3.5, heightAt(3.5, 79), 79); scene.add(bp);
  cyl(0.07, 0.11, 4.3, stdWood(0x74563a), 0, 2.15, 0, bp, 7);
  const cross = cyl(0.04, 0.04, 1.7, stdWood(0x86623c), 0.8, 4.12, 0, bp, 6); cross.rotation.z = Math.PI / 2;
  const flag = clothBanner(1.55, 0.9, texMat(emblemTex, 0xffffff, 0.95, { side: THREE.DoubleSide, noBump: true }), 'side', 0.13);
  flag.position.set(0.06, 3.62, 0); flag.name = 'campFlag'; bp.add(flag);
  const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.3), mat(0xffb33c, 0.3, 0.3, 0xff8a20, 2));
  gem.scale.y = 1.5; gem.position.y = 4.62; bp.add(gem);
  const gemGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: lampGlowTex, color: 0xffb050, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
  gemGlow.scale.set(1.8, 1.8, 1); gemGlow.position.y = 4.62; bp.add(gemGlow);
}
// second smaller campfire in Ashwick
{
  const small = makeCampfire(-45, -60, false, false);
  campfireFlames.push(...small.flames);
  campfireFlames.push(...brazierFlames);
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
for (const dg of DUNGEONS) makeDungeonGate(dg); // gates built after textures exist (glowTex TDZ)
// ── P7 street torches (Velhaven + camp), chimney smoke, corrupted deadwood ──
const torchFlames = [];
function makeTorch(x, z) {
  const g = new THREE.Group();
  g.position.set(x, heightAt(x, z), z);
  const postM = stdWood(0x5d4630);
  cyl(0.05, 0.075, 2.3, postM, 0, 1.15, 0, g, 8);
  cyl(0.11, 0.07, 0.22, mat(0x2e2c38, 0.5, 0.7), 0, 2.36, 0, g, 8);
  const fl = cone(0.13, 0.52, new THREE.MeshStandardMaterial({ color: 0xff9a3c, emissive: 0xff7a1a, emissiveIntensity: 2.2, roughness: 0.6 }), 0, 2.68, 0, g, 8);
  fl.castShadow = false;
  torchFlames.push(fl);
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffa84d, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
  glow.scale.set(2.4, 2.4, 1); glow.position.y = 2.55; g.add(glow);
  torchFlames.push(glow);
  scene.add(g);
}
for (const tz of [-40, -47, -54, -61]) { makeTorch(60.5, tz); makeTorch(71.5, tz); }
makeTorch(3.2, 76); makeTorch(-3.4, 88); makeTorch(6, -33); makeTorch(-18, -30);

const smokePuffs = [];
{
  const emitters = [[-30, -48, 5.6], [-2, -52, 5.6], [66, -70, 7.0], [172, -172, 5.6], [196, 178, 5.6], [-12, -64, 6.2]];
  const smokeTexC = document.createElement('canvas'); smokeTexC.width = smokeTexC.height = 64;
  const sx2 = smokeTexC.getContext('2d');
  const sgrad = sx2.createRadialGradient(32, 32, 4, 32, 32, 32);
  sgrad.addColorStop(0, 'rgba(255,255,255,0.85)'); sgrad.addColorStop(0.6, 'rgba(255,255,255,0.4)'); sgrad.addColorStop(1, 'rgba(255,255,255,0)');
  sx2.fillStyle = sgrad; sx2.fillRect(0, 0, 64, 64);
  const smokeTex = new THREE.CanvasTexture(smokeTexC);
  for (const [ex, ez, ey] of emitters) {
    const baseY = heightAt(ex, ez) + ey;
    for (let i = 0; i < 4; i++) {
      const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: smokeTex, color: 0xb8bcc4, transparent: true, opacity: 0, depthWrite: false }));
      scene.add(spr);
      smokePuffs.push({ spr, x: ex, y: baseY, z: ez, age: rand() * 5, life: 4.5 + rand() * 2.5, seed: rand() * 10 });
    }
  }
}
function stepSmoke(dt, t) {
  for (const p of smokePuffs) {
    p.age += dt;
    if (p.age > p.life) { p.age = 0; p.life = 4.5 + Math.random() * 2.5; }
    const f = p.age / p.life;
    p.spr.position.set(p.x + Math.sin(t * 0.7 + p.seed) * 0.3 + f * 1.6, p.y + f * 3.4, p.z + f * 0.7);
    const sc = 0.7 + f * 2.2;
    p.spr.scale.set(sc, sc * 0.8, 1);
    p.spr.material.opacity = 0.3 * Math.sin(Math.min(1, f * 1.15) * Math.PI);
  }
}
{ // Blackroot & Hollow Lands deadwood + dense undergrowth (corrupted forest read)
  const deadM = texMat(barkTex, 0x55483c, 1, { bump: 0.6 });
  const deadPts = scatter(74, () => {
    const c = rand() < 0.62 ? [-195, -40, 52] : [-170, -185, 44];
    const a = rand() * 6.28, rr = rand() * c[2];
    const x = c[0] + Math.cos(a) * rr, z = c[1] + Math.sin(a) * rr;
    for (const b of BUILDINGS) if (Math.abs(x - b.x) < b.w / 2 + 2.5 && Math.abs(z - b.z) < b.d / 2 + 2.5) return null;
    if (distToRoad(x, z) < 3) return null;
    return { x, z, s: 0.8 + rand() * 0.9, rot: rand() * 6.28 };
  });
  const deadIM = new THREE.InstancedMesh(treeSkeletonGeo(7.7), deadM, Math.max(1, deadPts.length));
  const cTmpD = new THREE.Color();
  deadPts.forEach((t2, i) => {
    dummy.position.set(t2.x, heightAt(t2.x, t2.z) - 0.05, t2.z);
    dummy.rotation.set((rand() - .5) * 0.16, t2.rot, (rand() - .5) * 0.16);
    dummy.scale.setScalar(t2.s); dummy.updateMatrix();
    deadIM.setMatrixAt(i, dummy.matrix);
    deadIM.setColorAt(i, cTmpD.setRGB(0.55 + rand() * 0.2, 0.5 + rand() * 0.15, 0.62 + rand() * 0.2));
  });
  deadIM.castShadow = true; deadIM.receiveShadow = true;
  scene.add(deadIM);
  const underPts = scatter(150, () => {
    const inBlack = rand() < 0.55;
    const x = inBlack ? -195 + (rand() - .5) * 110 : -110 + rand() * 150;
    const z = inBlack ? -40 + (rand() - .5) * 110 : -70 + rand() * 140;
    for (const b of BUILDINGS) if (Math.abs(x - b.x) < b.w / 2 + 2 && Math.abs(z - b.z) < b.d / 2 + 2) return null;
    if (distToRoad(x, z) < 2.6) return null;
    return { x, z, s: 0.9 + rand() * 0.9, rot: rand() * 6.28, dark: inBlack };
  });
  const underIM = new THREE.InstancedMesh(canopyGeo(5.5), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, bumpMap: barkTex, bumpScale: 0.3 }), Math.max(1, underPts.length));
  underPts.forEach((t2, i) => {
    dummy.position.set(t2.x, heightAt(t2.x, t2.z) + 0.32, t2.z);
    dummy.rotation.set(0, t2.rot, 0);
    dummy.scale.set(t2.s * 1.5, t2.s * 0.5, t2.s * 1.5); dummy.updateMatrix();
    underIM.setMatrixAt(i, dummy.matrix);
    underIM.setColorAt(i, t2.dark ? cTmpD.setRGB(0.3, 0.38, 0.42) : cTmpD.setRGB(0.4, 0.62, 0.4));
  });
  underIM.receiveShadow = true;
  scene.add(underIM);
}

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
  const L = 1.02 * scale, Wd = 0.115 * scale;
  const shape = new THREE.Shape();
  shape.moveTo(-Wd / 2, 0); shape.lineTo(Wd / 2, 0); shape.lineTo(Wd * 0.2, L * 0.8);
  shape.lineTo(0, L); shape.lineTo(-Wd * 0.2, L * 0.8); shape.closePath();
  const bladeGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.02 * scale, bevelEnabled: true, bevelThickness: 0.009 * scale, bevelSize: 0.009 * scale, bevelSegments: 1 });
  bladeGeo.translate(0, 0, -0.01 * scale);
  const bladeM = mat(0xc9cede, 0.28, 0.92, glowCol, glowCol ? 0.85 : 0); bladeM.envMapIntensity = 0.8;
  const blade = new THREE.Mesh(bladeGeo, bladeM);
  blade.castShadow = true; blade.position.y = 0.17 * scale; g.add(blade);
  const ful = box(0.02 * scale, L * 0.6, 0.006, mat(0x767c8c, 0.4, 0.85), 0, 0.17 * scale + L * 0.35, 0.022 * scale, g);
  ful.castShadow = false;
  const guard = new THREE.Mesh(new THREE.TorusGeometry(0.135 * scale, 0.027 * scale, 8, 16, Math.PI), mat(0xd8a83c, 0.3, 0.9));
  guard.rotation.z = Math.PI; guard.position.y = 0.17 * scale; guard.castShadow = true; g.add(guard);
  cyl(0.031 * scale, 0.037 * scale, 0.24 * scale, texMat(woodTex, 0x8a5a34, 0.9), 0, 0.0, 0, g, 8);
  sph(0.052 * scale, mat(glowCol || 0xe8643c, 0.35, 0.3, glowCol || 0xaa2c00, 0.9), 0, -0.17 * scale, 0, g, 10, 8);
  return g;
}
function makeStaff() {
  const g = new THREE.Group();
  const woodM = texMat(barkTex, 0xa3825c, 0.9, { bump: 0.5 });
  tubeMesh([[0, -0.55, 0], [0.035, 0.1, 0.012], [-0.03, 0.75, -0.01], [0.05, 1.24, 0.02]], 0.042, 0.027, woodM, g, 8, 20);
  for (let i = 0; i < 3; i++) {
    const a = i / 3 * Math.PI * 2 + 0.5;
    tubeMesh([[Math.cos(a) * 0.045, 1.2, Math.sin(a) * 0.045], [Math.cos(a) * 0.135, 1.4, Math.sin(a) * 0.135], [Math.cos(a) * 0.095, 1.6, Math.sin(a) * 0.095]], 0.027, 0.009, woodM, g, 6, 8);
  }
  const orb = new THREE.Mesh(new THREE.OctahedronGeometry(0.16), mat(0xffc46a, 0.25, 0.25, 0xff9a20, 2.4));
  orb.scale.y = 1.45; orb.position.y = 1.47; orb.castShadow = true; g.add(orb);
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffb050, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false }));
  spr.scale.set(1.1, 1.1, 1); spr.position.y = 1.47; g.add(spr);
  const charm = new THREE.Group(); charm.position.set(0.09, 1.02, 0.03); g.add(charm);
  cyl(0.008, 0.008, 0.16, mat(0x8a6a44, 0.9), 0, -0.08, 0, charm, 4);
  sph(0.035, mat(0x7ad4ff, 0.3, 0.2, 0x2a7ab8, 1.2), 0, -0.19, 0, charm, 8, 6);
  g.userData.orb = orb; g.userData.glow = spr; g.userData.charm = charm;
  return g;
}
// Stylised animated-film humanoid: articulated rig (hips→knees→ankles, shoulders→elbows→hands),
// sculpted face, layered lathe-built clothing, hood/helmet variants, detailed weapons.
function makeHumanoid(o = {}) {
  const cloakCol = o.cloak ?? 0xe8643c, scale = o.scale || 1;
  const root = new THREE.Group();
  const clothM = texMat(clothTex, cloakCol, 0.95, { bump: 0.3 });
  const clothDarkM = texMat(clothTex, new THREE.Color(cloakCol).multiplyScalar(0.6).getHex(), 0.98, { bump: 0.3, side: THREE.DoubleSide });
  const armorM = mat(o.armor ?? 0x8a90a4, o.metal ? 0.38 : 0.55, o.metal ? 0.78 : 0.5); armorM.envMapIntensity = 0.65;
  const skinM = mat(o.skin ?? 0xf2c89b, 0.58); skinM.envMapIntensity = 0.3;
  const leatherM = texMat(clothTex, 0x7d5a36, 0.85, { bump: 0.35 });
  const trouserM = texMat(clothTex, 0x5d4c38, 0.98, { bump: 0.3 });
  const bootM = texMat(clothTex, 0x54382a, 0.82, { bump: 0.35 });
  const hairM = mat(o.hair ?? 0x5a3d24, 0.82); hairM.envMapIntensity = 0.5;
  const goldM = mat(0xd8a83c, 0.32, 0.88); goldM.envMapIntensity = 0.7;
  // pelvis + articulated legs (hip→knee→ankle)
  const pelvis = sph(0.17, trouserM, 0, 0.98, 0, root, 12, 10); pelvis.scale.set(1.1, 0.74, 0.85);
  function mkLeg(sx) {
    const hip = new THREE.Group(); hip.position.set(sx * 0.105, 0.96, 0); root.add(hip);
    cyl(0.074, 0.058, 0.46, trouserM, 0, -0.23, 0, hip, 10);
    const knee = new THREE.Group(); knee.position.set(0, -0.46, 0); hip.add(knee);
    if (o.metal) {
      cyl(0.064, 0.05, 0.4, armorM, 0, -0.2, 0, knee, 10);
      sph(0.06, armorM, 0, 0, 0.045, knee, 8, 6);
    } else cyl(0.056, 0.045, 0.4, trouserM, 0, -0.2, 0, knee, 10);
    const ankle = new THREE.Group(); ankle.position.set(0, -0.42, 0); knee.add(ankle);
    cyl(0.056, 0.063, 0.2, bootM, 0, 0.05, 0, ankle, 9); // boot shaft
    box(0.11, 0.07, 0.27, bootM, 0, -0.045, 0.055, ankle);
    const toe = sph(0.056, bootM, 0, -0.05, 0.175, ankle, 8, 6); toe.scale.set(0.95, 0.6, 1.05);
    return { hip, knee, ankle };
  }
  const legLr = mkLeg(-1), legRr = mkLeg(1);
  // torso: layered lathe tunic (+breastplate for metal), belt, pouch, harness
  const torso = new THREE.Group(); torso.position.y = 0.98; root.add(torso);
  latheMesh([[0.30, -0.17], [0.27, -0.02], [0.205, 0.14], [0.19, 0.27], [0.228, 0.42], [0.21, 0.52], [0.11, 0.60], [0.06, 0.64]], o.metal ? clothDarkM : clothM, torso, 18);
  if (o.armor) {
    latheMesh([[0.215, 0.15], [0.205, 0.27], [0.248, 0.43], [0.228, 0.53], [0.12, 0.60], [0.07, 0.64]], armorM, torso, 18);
    box(0.035, 0.34, 0.03, armorM, 0, 0.42, 0.235, torso); // centre ridge
    const trim1 = new THREE.Mesh(new THREE.TorusGeometry(0.212, 0.022, 8, 20), goldM);
    trim1.rotation.x = Math.PI / 2; trim1.position.y = 0.17; torso.add(trim1);
    const trim2 = new THREE.Mesh(new THREE.TorusGeometry(0.095, 0.02, 8, 16), goldM);
    trim2.rotation.x = Math.PI / 2; trim2.position.y = 0.605; torso.add(trim2);
  } else {
    const strap = box(0.085, 0.52, 0.025, leatherM, 0, 0.4, 0.215, torso); strap.rotation.z = 0.62; strap.rotation.x = -0.1;
    box(0.1, 0.09, 0.03, goldM, 0.02, 0.38, 0.235, torso);
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.105, 0.032, 8, 16), clothDarkM);
    collar.rotation.x = Math.PI / 2 - 0.15; collar.position.y = 0.585; torso.add(collar);
  }
  const belt = new THREE.Mesh(new THREE.TorusGeometry(0.208, 0.04, 10, 20), leatherM);
  belt.rotation.x = Math.PI / 2; belt.position.y = 0.17; belt.castShadow = true; torso.add(belt);
  box(0.095, 0.07, 0.03, goldM, 0, 0.17, 0.215, torso);
  { // hip pouch + waterskin
    const pouch = box(0.15, 0.17, 0.08, leatherM, 0.2, 0.05, 0.06, torso); pouch.rotation.y = -0.45;
    box(0.16, 0.06, 0.09, leatherM, 0.2, 0.15, 0.06, torso).rotation.y = -0.45;
    const skin2 = sph(0.085, leatherM, -0.21, 0.04, 0.04, torso, 9, 7); skin2.scale.set(0.8, 1.1, 0.65);
    cyl(0.025, 0.035, 0.07, leatherM, -0.21, 0.15, 0.04, torso, 7);
  }
  { // swaying tunic skirt below the belt line (cloth-registered so it moves with motion)
    const skirtM = texMat(clothTex, o.metal ? 0x4a4f5e : (o.cloak ?? 0x8a5a3a), 1, { side: THREE.DoubleSide, bump: 0.35 });
    const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.235, 0.315, 0.36, 14, 1, true), skirtM);
    skirt.position.y = -0.02; skirt.castShadow = true; torso.add(skirt);
    registerCloth(skirt, 'hang', 0.03, 2.8);
  }
  // articulated arms (shoulder→elbow→hand with fingers)
  function mkArm(sx) {
    const sh = new THREE.Group(); sh.position.set(sx * 0.245, 0.52, 0); torso.add(sh);
    if (o.metal) {
      for (let i = 0; i < 3; i++) { const lame = sph(0.105 - i * 0.013, armorM, sx * (0.008 + i * 0.011), 0.02 - i * 0.055, 0, sh, 10, 8); lame.scale.set(1.05, 0.6, 1.05); }
    } else { const cap = sph(0.088, clothDarkM, 0, 0.015, 0, sh, 10, 8); cap.scale.set(1, 0.82, 1); }
    cyl(0.06, 0.05, 0.3, o.metal ? armorM : clothM, 0, -0.15, 0, sh, 10); // upper arm / sleeve
    const el = new THREE.Group(); el.position.set(0, -0.3, 0); sh.add(el);
    if (o.metal) cyl(0.054, 0.047, 0.27, armorM, 0, -0.135, 0, el, 10);
    else { cyl(0.052, 0.056, 0.15, clothM, 0, -0.07, 0, el, 10); cyl(0.043, 0.038, 0.15, skinM, 0, -0.2, 0, el, 9); }
    cyl(0.057, 0.05, 0.13, o.metal ? armorM : leatherM, 0, -0.17, 0, el, 10); // bracer
    const hand = new THREE.Group(); hand.position.set(0, -0.29, 0); el.add(hand);
    const handM2 = o.metal ? armorM : skinM;
    const palm = sph(0.046, handM2, 0, -0.018, 0.004, hand, 9, 7); palm.scale.set(0.95, 1.18, 0.55);
    const fingerGeos = [];
    for (let f = 0; f < 4; f++) {
      const fg = new THREE.CylinderGeometry(0.0085, 0.0105, 0.062, 6);
      xformGeo(fg, (f - 1.5) * 0.021, -0.072, 0.014, -0.55, 0, (f - 1.5) * 0.05);
      fingerGeos.push(fg);
    }
    const thumb = new THREE.CylinderGeometry(0.009, 0.0115, 0.05, 6);
    xformGeo(thumb, -sx * 0.044, -0.04, 0.022, -0.6, 0, sx * 0.7);
    fingerGeos.push(thumb);
    mergedMesh(fingerGeos, handM2, hand);
    return { sh, el, hand };
  }
  const armLr = mkArm(-1), armRr = mkArm(1);
  // neck + head
  cyl(0.046, 0.056, 0.11, skinM, 0, 0.63, 0, torso, 9);
  const headG = new THREE.Group(); headG.position.set(0, 0.66, 0); torso.add(headG);
  const skullGeo = new THREE.SphereGeometry(0.118, 20, 16);
  {
    const p = skullGeo.attributes.position, v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.set(p.getX(i), p.getY(i), p.getZ(i));
      const t = clamp(-v.y / 0.118, 0, 1);
      v.x *= (1 - t * t * 0.17) * 0.94; v.z *= (1 - t * t * 0.11) * 0.98; v.y *= 1.07;
      v.z += t * t * 0.012;
      p.setXYZ(i, v.x, v.y, v.z);
    }
    skullGeo.computeVertexNormals();
  }
  const skull = new THREE.Mesh(skullGeo, skinM); skull.position.y = 0.07; skull.castShadow = true; headG.add(skull);
  let eyeL = null, eyeR = null, hairBack = null;
  if (!o.helmet || !o.glowEyes) {
    // face: eyes (white/iris/pupil + lid line), brows, nose, mouth, ears, cheeks
    const eyeCol = o.eyeColor ?? 0x503420;
    const mkEye = sx => {
      const eg = new THREE.Group(); eg.position.set(sx * 0.0435, 0.075, 0.103); headG.add(eg);
      const white = sph(0.0205, mat(0xffffff, 0.35), 0, 0, 0, eg, 10, 8); white.scale.set(1, 1.08, 0.55); white.castShadow = false;
      const iris = sph(0.0105, mat(eyeCol, 0.3), 0, 0.001, 0.0095, eg, 8, 6); iris.scale.set(1, 1.12, 0.5); iris.castShadow = false;
      const pupil = sph(0.0052, mat(0x14100c, 0.3), 0, 0.001, 0.0145, eg, 6, 5); pupil.scale.set(1, 1.15, 0.4); pupil.castShadow = false;
      const lid = new THREE.Mesh(new THREE.TorusGeometry(0.0215, 0.0038, 6, 12, Math.PI * 0.9), mat(0x2c2016, 0.7));
      lid.position.set(0, 0.007, 0.008); lid.castShadow = false; eg.add(lid);
      const glint = sph(0.0045, mat(0xffffff, 0.15, 0, 0xffffff, 1.7), 0.005, 0.007, 0.016, eg, 6, 5); glint.castShadow = false;
      const lidCap = new THREE.Mesh(new THREE.SphereGeometry(0.0218, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.52), skinM);
      lidCap.position.set(0, 0.004, 0.001); lidCap.scale.set(1, 1.12, 0.62); lidCap.castShadow = false; eg.add(lidCap);
      eg.userData.lid = lidCap;
      return eg;
    };
    eyeL = mkEye(-1); eyeR = mkEye(1);
    for (const sx of [-1, 1]) {
      const brow = box(0.046, 0.0095, 0.009, mat(o.hair ?? 0x4a3220, 0.9), sx * 0.044, 0.114, 0.11, headG);
      brow.rotation.set(-0.25, sx * 0.2, sx * -0.1); brow.castShadow = false;
      const ear = sph(0.026, skinM, sx * 0.107, 0.055, 0, headG, 8, 6); ear.scale.set(0.45, 0.8, 0.65);
      const cheekM = new THREE.MeshStandardMaterial({ color: 0xe88a6a, roughness: 0.8, transparent: true, opacity: 0.4 });
      const cheek = sph(0.024, cheekM, sx * 0.062, 0.028, 0.099, headG, 8, 6); cheek.scale.set(1, 0.65, 0.35); cheek.castShadow = false;
    }
    const nose = cone(0.0135, 0.042, skinM, 0, 0.038, 0.116, headG, 7); nose.rotation.x = 2.05;
    const mouth = new THREE.Mesh(new THREE.TorusGeometry(0.02, 0.0038, 6, 12, Math.PI * 0.8), mat(0x8a4a3c, 0.7));
    mouth.position.set(0, 0.002, 0.106); mouth.rotation.set(-0.15, 0, Math.PI * 1.1); mouth.castShadow = false; headG.add(mouth);
  }
  if (!o.helmet) {
    const style = o.hairStyle || 'long';
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.127, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.58), hairM);
    cap.position.set(0, 0.084, -0.014); cap.rotation.x = -0.2; cap.scale.set(0.99, 1.05, 1.02); cap.castShadow = true; headG.add(cap);
    if (style === 'long') {
      hairBack = new THREE.Group(); hairBack.position.set(0, 0.15, -0.07); headG.add(hairBack);
      const bp2 = sph(0.108, hairM, 0, -0.15, -0.035, hairBack, 12, 10); bp2.scale.set(1.08, 1.95, 0.55);
      sph(0.06, hairM, 0, -0.34, -0.03, hairBack, 8, 6).scale.set(1.15, 1.3, 0.6);
      for (const sx of [-1, 1])
        tubeMesh([[sx * 0.098, 0.1, 0.07], [sx * 0.108, -0.06, 0.088], [sx * 0.1, -0.2, 0.078]], 0.021, 0.008, hairM, headG, 6, 10);
      for (let i = 0; i < 5; i++) { // fringe strands over the forehead
        const fx = -0.068 + i * 0.034;
        const strand = tubeMesh([[fx, 0.175, 0.072], [fx * 1.06, 0.105, 0.104], [fx * 0.95, 0.05, 0.1]], 0.011, 0.0035, hairM, headG, 5, 6);
        strand.castShadow = false;
      }
    } else if (style === 'bun') {
      sph(0.054, hairM, 0, 0.2, -0.085, headG, 10, 8);
      const tie = new THREE.Mesh(new THREE.TorusGeometry(0.04, 0.012, 6, 12), mat(0xb43a3a, 0.8));
      tie.position.set(0, 0.185, -0.075); tie.rotation.x = 0.8; headG.add(tie);
    } else if (style === 'short') {
      const fr = box(0.12, 0.045, 0.03, hairM, 0, 0.152, 0.1, headG); fr.rotation.x = -0.35;
    }
    if (o.hood) {
      const hood = new THREE.Mesh(new THREE.ConeGeometry(0.168, 0.36, 14, 1, true), clothDarkM);
      hood.position.set(0, 0.14, -0.045); hood.rotation.x = -0.3; hood.castShadow = true; headG.add(hood);
      const mantle = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.24, 0.18, 14, 1, true), clothDarkM);
      mantle.position.set(0, -0.05, -0.02); mantle.castShadow = true; headG.add(mantle);
    }
  } else {
    const helmM = mat(0x9aa2b5, 0.35, 0.85); helmM.envMapIntensity = 0.7;
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.131, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), helmM);
    dome.position.set(0, 0.088, 0); dome.rotation.x = o.glowEyes ? -0.06 : -0.14; dome.castShadow = true; headG.add(dome);
    const brim = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.017, 8, 20), helmM);
    brim.rotation.x = Math.PI / 2; brim.position.y = 0.088; headG.add(brim);
    if (o.glowEyes) { // Corrupted Knight full helm: face plate, slit, glowing eyes, curved horns
      const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.123, 0.13, 0.19, 14, 1, true, -0.98, 1.96), helmM);
      plate.position.set(0, 0.015, 0.004); plate.material = helmM; plate.castShadow = true; headG.add(plate);
      box(0.135, 0.03, 0.025, mat(0x14100c, 0.6, 0.3), 0, 0.088, 0.117, headG).castShadow = false;
      for (const sx of [-1, 1]) {
        sph(0.017, mat(0xff3c1e, 0.4, 0, 0xff2200, 3.4), sx * 0.042, 0.088, 0.116, headG, 8, 6).castShadow = false;
        const boneM = mat(0xd8cdb2, 0.6);
        tubeMesh([[sx * 0.1, 0.17, -0.02], [sx * 0.2, 0.26, -0.11], [sx * 0.27, 0.4, -0.17], [sx * 0.29, 0.53, -0.15]], 0.034, 0.006, boneM, headG, 7, 12);
      }
      box(0.032, 0.13, 0.02, helmM, 0, 0.03, 0.122, headG); // nasal ridge over plate
      // glowing corruption cracks on breastplate/helm (thin emissive shards)
      const crackM = mat(0xff5a26, 0.4, 0, 0xff3800, 1.8);
      for (let i = 0; i < 5; i++) {
        const cr = box(0.018, 0.1 + rand() * 0.12, 0.012, crackM, (rand() - .5) * 0.3, 0.3 + rand() * 0.25, 0.225, torso);
        cr.rotation.z = (rand() - .5) * 1.2; cr.castShadow = false;
      }
    } else { // guard open helm: nasal guard + crest plume
      box(0.032, 0.1, 0.016, helmM, 0, 0.055, 0.121, headG);
      for (const sx of [-1, 1]) { const ch = box(0.02, 0.11, 0.09, helmM, sx * 0.115, 0.01, 0.03, headG); ch.rotation.z = sx * 0.1; }
      if (o.plume) {
        const crest = box(0.028, 0.17, 0.34, mat(0xb43a3a, 0.9), 0, 0.26, -0.03, headG);
        crest.rotation.x = 0.12;
        const crest2 = box(0.028, 0.12, 0.22, mat(0xc44a4a, 0.9), 0, 0.22, -0.16, headG);
        crest2.rotation.x = 0.45;
      }
    }
  }
  // scarf + tail
  const scarfM = texMat(clothTex, o.scarf ?? 0xf2e3c2, 1, { bump: 0.3 });
  const scarf = new THREE.Mesh(new THREE.TorusGeometry(0.108, 0.043, 10, 18), scarfM);
  scarf.rotation.x = Math.PI / 2 - 0.18; scarf.position.y = 0.585; scarf.castShadow = true; torso.add(scarf);
  {
    const tailGeo = new THREE.PlaneGeometry(0.11, 0.34, 2, 6); tailGeo.translate(0, -0.17, 0);
    const tail = new THREE.Mesh(tailGeo, texMat(clothTex, o.scarf ?? 0xf2e3c2, 1, { side: THREE.DoubleSide }));
    tail.position.set(0.1, 0.555, 0.125); tail.rotation.x = 0.16; tail.castShadow = true; torso.add(tail);
    registerCloth(tail, 'hang', 0.05, 3.4);
  }
  // cape (knight)
  let capeMesh = null;
  if (o.cape) {
    const capeGeo = new THREE.PlaneGeometry(0.62, 1.18, 8, 10); capeGeo.translate(0, -0.59, 0);
    capeMesh = new THREE.Mesh(capeGeo, texMat(clothTex, 0x5e1f28, 1, { side: THREE.DoubleSide, bump: 0.3 }));
    capeMesh.position.set(0, 0.56, -0.195); capeMesh.rotation.x = 0.12; capeMesh.name = 'cape';
    capeMesh.castShadow = true; torso.add(capeMesh);
    registerCloth(capeMesh, 'hang', 0.07, 2.1);
  }
  // weapon in right hand
  let weapon = null;
  if (o.weapon === 'greatsword') { weapon = makeSword(1.5, o.glowEyes ? 0xff4400 : 0); armRr.hand.add(weapon); weapon.position.set(0, -0.05, 0.01); weapon.rotation.x = Math.PI * 0.88; }
  else if (o.weapon === 'sword') { weapon = makeSword(1.05); armRr.hand.add(weapon); weapon.position.set(0, -0.05, 0.01); weapon.rotation.x = Math.PI * 0.9; }
  else { weapon = makeStaff(); armRr.hand.add(weapon); weapon.position.set(0, -0.13, 0.02); weapon.rotation.x = 0.18; }
  // shield on left forearm (knight)
  if (o.shield) {
    const sg = new THREE.Group(); sg.position.set(-0.03, -0.18, 0.14); sg.rotation.x = 0.08; armLr.el.add(sg);
    const sh2 = new THREE.Shape();
    sh2.moveTo(-0.3, 0.42); sh2.lineTo(0.3, 0.42); sh2.lineTo(0.3, 0.05);
    sh2.quadraticCurveTo(0.3, -0.34, 0, -0.48); sh2.quadraticCurveTo(-0.3, -0.34, -0.3, 0.05); sh2.closePath();
    const shieldGeo = new THREE.ExtrudeGeometry(sh2, { depth: 0.04, bevelEnabled: true, bevelThickness: 0.014, bevelSize: 0.014, bevelSegments: 1 });
    const face = new THREE.Mesh(shieldGeo, texMat(woodTex, 0x8a4038, 0.6, { metal: 0.4 })); face.castShadow = true; sg.add(face);
    sph(0.09, armorM, 0, 0.08, 0.07, sg, 10, 8);
    const emb = new THREE.Mesh(new THREE.PlaneGeometry(0.38, 0.5), texMat(emblemTex, 0xffffff, 0.7, { noBump: true }));
    emb.position.set(0, 0.02, 0.062); sg.add(emb);
  }
  root.scale.setScalar(scale);
  const mats = [];
  root.traverse(m => { if (m.isMesh && m.material && m.material.emissive) mats.push({ m: m.material, e: m.material.emissive.getHex(), i: m.material.emissiveIntensity }); });
  return {
    group: root, legL: legLr.hip, legR: legRr.hip, kneeL: legLr.knee, kneeR: legRr.knee, ankleL: legLr.ankle, ankleR: legRr.ankle,
    armL: armLr.sh, armR: armRr.sh, elbowL: armLr.el, elbowR: armRr.el, handL: armLr.hand, handR: armRr.hand,
    headG, torso, weapon, eyeL, eyeR, lidL: eyeL?.userData.lid ?? null, lidR: eyeR?.userData.lid ?? null, hairBack, capeMesh, mats, kind: 'humanoid',
  };
}
function makeThornback() {
  const root = new THREE.Group();
  const furM = texMat(barkTex, 0x8f7350, 1, { bump: 0.7 });
  const darkM = texMat(barkTex, 0x6e563c, 1, { bump: 0.7 });
  const bellyM = texMat(barkTex, 0xbdA67f, 1, { bump: 0.45 });
  const boneM = mat(0xd8cdb2, 0.6);
  const mossM = mat(0x4a7a3c, 1);
  const body = new THREE.Mesh(blobGeo(1.25, 2, 0.07, 2.2, 0.25), furM);
  body.position.y = 1.75; body.scale.set(1.02, 0.92, 1.45); body.castShadow = true; body.receiveShadow = true; root.add(body);
  const hump = new THREE.Mesh(blobGeo(0.95, 1, 0.08, 4.4), furM);
  hump.position.set(0, 2.3, 0.85); hump.scale.set(1.1, 0.8, 1.05); hump.castShadow = true; root.add(hump);
  const belly = new THREE.Mesh(blobGeo(0.95, 1, 0.05, 1.1, 0.3), bellyM);
  belly.position.set(0, 1.22, 0.25); belly.scale.set(1.0, 0.72, 1.35); belly.castShadow = true; root.add(belly);
  // overlapping bark plates along the back and flanks
  const plateMats = [texMat(barkTex, 0x7d6244, 1, { bump: 0.8 }), texMat(barkTex, 0x8f7350, 1, { bump: 0.8 }), texMat(barkTex, 0x6b543a, 1, { bump: 0.8 })];
  for (let i = 0; i < 6; i++) {
    const z = 1.35 - i * 0.6;
    const topY = 1.75 + 1.15 * Math.sqrt(Math.max(0.05, 1 - (z / 1.85) * (z / 1.85))) - 0.22;
    const plate = new THREE.Mesh(blobGeo(0.58, 1, 0.1, i * 2.3 + 1), plateMats[i % 3]);
    plate.position.set((i % 2 ? 0.12 : -0.12), topY, z);
    plate.scale.set(1.3, 0.34, 1.15);
    plate.rotation.x = -z * 0.22; plate.rotation.y = (i % 2 ? 0.18 : -0.18);
    plate.castShadow = true; plate.receiveShadow = true; root.add(plate);
    for (const sx of [-1, 1]) {
      const sp = new THREE.Mesh(blobGeo(0.42, 1, 0.1, i + sx), plateMats[(i + 1) % 3]);
      sp.position.set(sx * 1.12, topY - 0.55, z - 0.2);
      sp.scale.set(0.8, 0.3, 1.1); sp.rotation.z = -sx * 0.7; sp.rotation.x = -z * 0.2;
      sp.castShadow = true; root.add(sp);
    }
  }
  // moss cushions + tiny glowcap mushrooms on the back
  for (let i = 0; i < 6; i++) {
    const mo = new THREE.Mesh(blobGeo(0.4, 1, 0.18, i * 3.1), mossM);
    mo.position.set((rand() - .5) * 1.7, 2.55 + rand() * 0.4, (rand() - .5) * 2.6);
    mo.scale.y = 0.45; mo.castShadow = true; root.add(mo);
  }
  for (let i = 0; i < 4; i++) {
    const mx = (rand() - .5) * 1.4, mz = 0.4 + rand() * 1.3;
    cyl(0.03, 0.045, 0.16, mat(0xdcd4c2, 0.9), mx, 2.82, mz, root, 6);
    const cap = sph(0.09, mat(0x67e0d8, 0.5, 0, 0x2a9a94, 1.5), mx, 2.94, mz, root, 8, 6); cap.scale.y = 0.6;
  }
  // curved spine thorns sweeping backward
  for (let i = 0; i < 6; i++) {
    const z = 1.25 - i * 0.55, topY = 1.75 + 1.15 * Math.sqrt(Math.max(0.05, 1 - (z / 1.85) * (z / 1.85))) + 0.12;
    tubeMesh([[0, topY - 0.25, z], [0, topY + 0.35, z - 0.22], [0, topY + 0.62 - i * 0.03, z - 0.55]], 0.11, 0.015, boneM, root, 7, 10);
    if (i % 2 === 0) for (const sx of [-1, 1])
      tubeMesh([[sx * 0.5, topY - 0.45, z - 0.1], [sx * 0.78, topY - 0.1, z - 0.3]], 0.06, 0.01, boneM, root, 6, 6);
  }
  // head: skull, ridged brows, snout, hinged jaw with teeth, glow eyes, swept horns
  const headG = new THREE.Group(); headG.position.set(0, 1.85, 2.05); root.add(headG);
  const skull = new THREE.Mesh(blobGeo(0.62, 2, 0.07, 7.7), furM);
  skull.scale.set(1, 0.88, 1.08); skull.castShadow = true; headG.add(skull);
  for (const sx of [-1, 1]) {
    const brow = box(0.36, 0.13, 0.22, darkM, sx * 0.3, 0.3, 0.4, headG);
    brow.rotation.set(0.3, 0, -sx * 0.35);
    const eyeG = new THREE.Group(); eyeG.position.set(sx * 0.34, 0.13, 0.5); headG.add(eyeG);
    sph(0.105, mat(0xffb33c, 0.35, 0, 0xff9a00, 2.2), 0, 0, 0, eyeG, 10, 8).castShadow = false;
    box(0.026, 0.115, 0.02, mat(0x14100c, 0.4), 0, 0, 0.095, eyeG).castShadow = false;
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffa030, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false }));
    spr.scale.set(0.55, 0.55, 1); spr.position.z = 0.1; eyeG.add(spr);
    // swept-back main horn + cheek spike
    tubeMesh([[sx * 0.44, 0.34, -0.05], [sx * 0.84, 0.52, -0.5], [sx * 1.04, 0.44, -1.18]], 0.115, 0.018, boneM, headG, 8, 14);
    tubeMesh([[sx * 0.5, -0.16, 0.28], [sx * 0.8, -0.32, -0.12]], 0.062, 0.012, boneM, headG, 6, 8);
  }
  const snout = new THREE.Mesh(blobGeo(0.42, 1, 0.05, 3.3), bellyM);
  snout.position.set(0, -0.14, 0.62); snout.scale.set(1.12, 0.72, 1.5); snout.castShadow = true; headG.add(snout);
  const nose = sph(0.2, mat(0x6e4a3c, 0.5), 0, -0.03, 1.08, headG, 12, 9); nose.scale.set(1.3, 0.62, 0.72);
  for (const sx of [-1, 1]) sph(0.07, mat(0x241a12, 0.55), sx * 0.13, 0.0, 1.2, headG, 7, 6);
  // upper fangs + front teeth (merged)
  const teethGeos = [];
  for (let i = 0; i < 5; i++) {
    const tc = new THREE.ConeGeometry(0.045, 0.17, 6);
    xformGeo(tc, -0.26 + i * 0.13, -0.36, 0.85 - Math.abs(i - 2) * 0.05, Math.PI + (i - 2) * 0.08, 0, (i - 2) * 0.1);
    teethGeos.push(tc);
  }
  for (const sx of [-1, 1]) {
    const fg = new THREE.ConeGeometry(0.075, 0.36, 7);
    xformGeo(fg, sx * 0.42, -0.32, 0.66, Math.PI - 0.25, 0, sx * 0.22);
    teethGeos.push(fg);
  }
  mergedMesh(teethGeos, boneM, headG);
  // hinged jaw
  const jawG = new THREE.Group(); jawG.position.set(0, -0.3, 0.14); headG.add(jawG);
  const jaw = new THREE.Mesh(blobGeo(0.4, 1, 0.05, 5.5), darkM);
  jaw.position.set(0, -0.09, 0.44); jaw.scale.set(1.12, 0.52, 1.75); jaw.castShadow = true; jawG.add(jaw);
  const lowTeeth = [];
  for (let i = 0; i < 6; i++) {
    const tc = new THREE.ConeGeometry(0.04, 0.15, 6);
    xformGeo(tc, -0.28 + i * 0.115, 0.03, 0.82 - Math.abs(i - 2.5) * 0.06, (i - 2.5) * 0.09, 0, (2.5 - i) * 0.07);
    lowTeeth.push(tc);
  }
  for (const sx of [-1, 1]) {
    const fg = new THREE.ConeGeometry(0.062, 0.28, 7);
    xformGeo(fg, sx * 0.34, 0.06, 0.72, -0.2, 0, -sx * 0.25);
    lowTeeth.push(fg);
  }
  mergedMesh(lowTeeth, boneM, jawG);
  // ear fins
  const mkEar = sx => {
    const eg = new THREE.Group(); eg.position.set(sx * 0.54, 0.2, -0.18); headG.add(eg);
    const fin = cone(0.17, 0.46, mat(0x7a6a4a, 0.8), sx * 0.12, 0.08, 0, eg, 7);
    fin.scale.z = 0.35; fin.rotation.z = -sx * 1.25;
    return eg;
  };
  const earL = mkEar(-1), earR = mkEar(1);
  // legs: hip→knee→foot with claws (diagonal gait in animateMonster)
  const legs = [], knees = [];
  for (const [lx, lz] of [[-0.82, 1.12], [0.82, 1.12], [-0.86, -1.2], [0.86, -1.2]]) {
    const hip = new THREE.Group(); hip.position.set(lx, 1.5, lz); root.add(hip);
    cyl(0.3, 0.21, 0.74, darkM, 0, -0.36, 0, hip, 10);
    const knee = new THREE.Group(); knee.position.set(0, -0.72, 0); hip.add(knee);
    cyl(0.19, 0.13, 0.6, furM, 0, -0.3, 0, knee, 9);
    const foot = new THREE.Group(); foot.position.set(0, -0.6, 0); knee.add(foot);
    const pad = sph(0.24, darkM, 0, -0.05, 0.08, foot, 10, 8); pad.scale.set(1.15, 0.55, 1.5);
    const clawGeos = [];
    for (let c = -1; c <= 1; c++) {
      const cg = new THREE.ConeGeometry(0.07, 0.32, 6);
      xformGeo(cg, c * 0.16, -0.08, 0.42, 1.95, 0, c * 0.12);
      clawGeos.push(cg);
    }
    mergedMesh(clawGeos, boneM, foot);
    legs.push(hip); knees.push(knee);
  }
  // segmented tail with spade tip
  const tailBase = new THREE.Group(); tailBase.position.set(0, 2.0, -1.85); root.add(tailBase);
  tubeMesh([[0, 0, 0], [0, -0.28, -0.8], [0, -0.52, -1.45]], 0.27, 0.15, darkM, tailBase, 9, 12);
  tubeMesh([[0, 0.18, -0.15], [0, 0.42, -0.55]], 0.09, 0.015, boneM, tailBase, 6, 6);
  const tailMid = new THREE.Group(); tailMid.position.set(0, -0.52, -1.45); tailBase.add(tailMid);
  tubeMesh([[0, 0, 0], [0, -0.18, -0.7], [0, -0.3, -1.25]], 0.15, 0.07, furM, tailMid, 8, 10);
  const spade = cone(0.3, 0.75, boneM, 0, -0.35, -1.55, tailMid, 7);
  spade.scale.z = 0.4; spade.rotation.x = -2.3;
  // hanging chest vines
  const vines = [];
  for (const vx of [-0.45, 0.05, 0.5]) {
    const vg = new THREE.Group(); vg.position.set(vx, 1.55, 1.62); root.add(vg);
    tubeMesh([[0, 0, 0], [0.07, -0.65, 0.1], [-0.03, -1.2, 0.16]], 0.035, 0.014, mat(0x4a6b34, 1), vg, 6, 10);
    const leaf = sph(0.13, mossM, -0.03, -1.22, 0.16, vg, 7, 6); leaf.scale.set(1.2, 0.5, 0.8);
    vines.push(vg);
  }
  const mats = [];
  root.traverse(m => { if (m.isMesh && m.material && m.material.emissive) mats.push({ m: m.material, e: m.material.emissive.getHex(), i: m.material.emissiveIntensity }); });
  return { group: root, headG, legs, knees, tail: tailBase, tailSegs: [tailBase, tailMid], jawG, earL, earR, vines, bodyMesh: body, mats, kind: 'thornback' };
}
function makeWraith() {
  const root = new THREE.Group();
  const hoverG = new THREE.Group(); root.add(hoverG);
  const robeM = new THREE.MeshStandardMaterial({ color: 0x5f4f94, roughness: 0.85, transparent: true, opacity: 0.96, emissive: 0x2a1a4e, emissiveIntensity: 0.7, bumpMap: clothTex, bumpScale: 0.3, side: THREE.DoubleSide });
  robeM.envMapIntensity = 0.35;
  const robeDarkM = texMat(clothTex, 0x3d3358, 1, { side: THREE.DoubleSide, bump: 0.3 });
  // flowing lathe robe with wavy tattered hem
  const robeGeo = new THREE.LatheGeometry([[0.78, 0.1], [0.73, 0.34], [0.56, 0.7], [0.45, 1.1], [0.38, 1.5], [0.34, 1.85], [0.27, 2.15], [0.16, 2.32]].map(p => new THREE.Vector2(p[0], p[1])), 22);
  {
    const p = robeGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      if (y < 0.65) {
        const a = Math.atan2(z, x);
        p.setY(i, y + Math.sin(a * 7) * (0.65 - y) * 0.4);
      }
    }
    robeGeo.computeVertexNormals();
  }
  const robe = new THREE.Mesh(robeGeo, robeM);
  robe.castShadow = true; robe.receiveShadow = true; hoverG.add(robe);
  // tattered strips around the hem
  const strips = [];
  for (let i = 0; i < 7; i++) {
    const a = i / 7 * Math.PI * 2 + 0.3;
    const sgeo = new THREE.PlaneGeometry(0.16, 0.7, 1, 3); sgeo.translate(0, -0.35, 0);
    const strip = new THREE.Mesh(sgeo, robeDarkM);
    strip.position.set(Math.cos(a) * 0.7, 0.42, Math.sin(a) * 0.7);
    strip.rotation.y = Math.atan2(Math.cos(a), Math.sin(a));
    strip.rotation.x = 0.12;
    strip.castShadow = true; hoverG.add(strip); strips.push(strip);
  }
  // shoulder mantle
  const mantle = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.46, 0.5, 14, 1, true), robeDarkM);
  mantle.position.y = 2.02; mantle.castShadow = true; hoverG.add(mantle);
  // head: pale mask over shadow void, scream mouth, glowing eyes, peaked hood
  const headG = new THREE.Group(); headG.position.y = 2.44; hoverG.add(headG);
  const skull = sph(0.2, mat(0xd9cfe8, 0.65, 0, 0x4a3a6e, 0.35), 0, 0, -0.015, headG, 16, 12); skull.scale.set(0.9, 1.06, 0.95);
  const voidFace = sph(0.175, mat(0x17121f, 1), 0, -0.01, 0.05, headG, 14, 10); voidFace.scale.set(0.85, 1.0, 0.62); voidFace.castShadow = false;
  const mouth = sph(0.055, mat(0x0a0710, 1), 0, -0.08, 0.165, headG, 10, 8); mouth.scale.set(0.8, 1.5, 0.4); mouth.castShadow = false;
  for (const sx of [-1, 1]) {
    sph(0.033, mat(0xc49aff, 0.4, 0, 0x9a4aff, 3.4), sx * 0.07, 0.035, 0.158, headG, 8, 6).castShadow = false;
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xa060ff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
    spr.scale.set(0.42, 0.42, 1); spr.position.set(sx * 0.07, 0.035, 0.18); headG.add(spr);
    const crack = box(0.014, 0.09, 0.01, mat(0x9a4aff, 0.4, 0, 0x8a3aff, 1.6), sx * 0.13, 0.1, 0.12, headG);
    crack.rotation.z = sx * 0.5; crack.castShadow = false;
  }
  const hood = latheMesh([[0.3, 0], [0.285, 0.18], [0.21, 0.38], [0.11, 0.56], [0.02, 0.67]], robeDarkM, headG, 14);
  hood.position.set(0, -0.02, -0.04); hood.rotation.x = -0.16;
  // long sleeves + skeletal hands (two-segment fingers)
  const boneM = mat(0xd9cfe8, 0.65);
  const arms = [], elbows = [], fingerBases = [];
  for (const sx of [-1, 1]) {
    const sh = new THREE.Group(); sh.position.set(sx * 0.33, 1.98, 0); hoverG.add(sh);
    cyl(0.085, 0.19, 1.0, robeM, 0, -0.5, 0, sh, 10);
    const el = new THREE.Group(); el.position.set(0, -0.98, 0); sh.add(el);
    cyl(0.06, 0.115, 0.55, robeM, 0, -0.27, 0, el, 9);
    const hand = new THREE.Group(); hand.position.set(0, -0.56, 0); el.add(hand);
    const palm = sph(0.056, boneM, 0, -0.03, 0, hand, 9, 7); palm.scale.set(1, 1.25, 0.5);
    for (let f = 0; f < 3; f++) {
      const fb = new THREE.Group(); fb.position.set((f - 1) * 0.037, -0.08, 0.005); hand.add(fb);
      cyl(0.011, 0.014, 0.2, boneM, 0, -0.1, 0, fb, 6);
      const fj = new THREE.Group(); fj.position.set(0, -0.2, 0); fb.add(fj);
      cyl(0.009, 0.011, 0.17, boneM, 0, -0.085, 0, fj, 6);
      fingerBases.push(fb);
    }
    arms.push(sh); elbows.push(el);
  }
  // chest spectral core in rotating rings
  const coreG = new THREE.Group(); coreG.position.set(0, 1.62, 0.3); hoverG.add(coreG);
  const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.15), mat(0xc49aff, 0.35, 0, 0x9a4aff, 2.6));
  core.scale.y = 1.45; core.castShadow = false; coreG.add(core);
  const coreRings = [];
  for (const [rr, tt, ry] of [[0.27, 0.02, 0.4], [0.34, 0.014, 1.1]]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(rr, tt, 8, 24), mat(0x8a6aff, 0.4, 0.3, 0x6a3aff, 1.4));
    ring.rotation.set(ry, ry * 1.7, 0); ring.castShadow = false; coreG.add(ring); coreRings.push(ring);
  }
  const coreGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xa060ff, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
  coreGlow.scale.set(1.5, 1.5, 1); coreG.add(coreGlow);
  // trailing wisps below the hem
  const wisps = [];
  for (let i = 0; i < 3; i++) {
    const a = i / 3 * Math.PI * 2 + 1.1;
    const wgeo = new THREE.PlaneGeometry(0.22, 1.15, 1, 6); wgeo.translate(0, -0.57, 0);
    const wisp = new THREE.Mesh(wgeo, new THREE.MeshBasicMaterial({ color: 0x9a6aff, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
    wisp.position.set(Math.cos(a) * 0.55, 0.35, Math.sin(a) * 0.55);
    wisp.rotation.y = Math.atan2(Math.cos(a), Math.sin(a));
    hoverG.add(wisp); wisps.push(wisp);
  }
  const mats = [];
  root.traverse(m => { if (m.isMesh && m.material && m.material.emissive) mats.push({ m: m.material, e: m.material.emissive.getHex(), i: m.material.emissiveIntensity }); });
  return { group: root, headG, arms, elbows, robe, mats, kind: 'wraith', hoverG, strips, wisps, coreG, coreRings, fingerBases };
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
const rainPts = makeAmbient(560, 0xa9c6e0, 0.13, 0.0);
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
// Detailed FP arms: flared sleeve, bracer, forearm, gripping hand (right, staff/sword)
// and an open casting hand (left) with a charge orb used while channeling spells.
const fpRig = new THREE.Group();
{
  const skinM = mat(0xf2c89b, 0.58); skinM.envMapIntensity = 0.3;
  const sleeveM = texMat(clothTex, 0xe8643c, 0.95, { bump: 0.3 });
  const leatherM = texMat(clothTex, 0x7d5a36, 0.85, { bump: 0.35 });
  const mkFinger = (len, r, material) => {
    const fg = new THREE.Group();
    cyl(r, r * 1.15, len, material, 0, -len / 2, 0, fg, 7);
    const j = new THREE.Group(); j.position.y = -len; fg.add(j);
    cyl(r * 0.85, r * 0.7, len * 0.8, material, 0, -len * 0.4, 0, j, 7);
    fg.userData.joint = j;
    return fg;
  };
  // ── right arm (weapon hand) ──
  const armG = new THREE.Group(); armG.name = 'fpArm';
  const sleeve = cyl(0.075, 0.108, 0.42, sleeveM, 0, 0.03, 0.14, armG, 12); sleeve.rotation.x = 1.22;
  const cuff = cyl(0.095, 0.088, 0.1, leatherM, 0, -0.1, -0.1, armG, 12); cuff.rotation.x = 1.22;
  const bracer = cyl(0.054, 0.066, 0.18, leatherM, 0, -0.15, -0.14, armG, 12); bracer.rotation.x = 1.28;
  const fore = cyl(0.041, 0.05, 0.24, skinM, 0, -0.22, -0.2, armG, 12); fore.rotation.x = 1.3;
  const handG = new THREE.Group(); handG.position.set(0, -0.28, -0.3); handG.rotation.x = -0.35; armG.add(handG);
  const palm = sph(0.056, skinM, 0, -0.01, 0, handG, 12, 10); palm.scale.set(0.95, 1.22, 0.58); palm.rotation.x = 0.5;
  // fingers curled around the grip
  for (let f = 0; f < 4; f++) {
    const fin = mkFinger(0.045, 0.0115, skinM);
    fin.position.set((f - 1.5) * 0.024, -0.055, 0.028);
    fin.rotation.x = -1.9; fin.rotation.z = (f - 1.5) * 0.08;
    fin.userData.joint.rotation.x = -1.4;
    handG.add(fin);
  }
  const thumb = mkFinger(0.04, 0.013, skinM);
  thumb.position.set(0.052, -0.03, 0.03); thumb.rotation.set(-1.2, 0, -0.9); thumb.userData.joint.rotation.x = -0.9;
  handG.add(thumb);
  const staff = makeStaff(); staff.scale.setScalar(1.12);
  staff.position.set(0.015, -0.3, -0.33); staff.rotation.set(0.3, 0, -0.07); armG.add(staff);
  const sword = makeSword(1.0); sword.position.set(0.015, -0.3, -0.33); sword.rotation.x = Math.PI * 0.62; sword.visible = false; armG.add(sword);
  armG.userData = { staff, sword };
  armG.position.set(0.38, -0.34, -0.55);
  fpRig.add(armG);
  // ── left arm (casting hand) ──
  const armL = new THREE.Group(); armL.name = 'fpArmL';
  const sleeveL = cyl(0.07, 0.1, 0.38, sleeveM, 0, 0.02, 0.12, armL, 12); sleeveL.rotation.x = 1.18;
  const bracerL = cyl(0.05, 0.062, 0.16, leatherM, 0, -0.12, -0.1, armL, 12); bracerL.rotation.x = 1.24;
  const foreL = cyl(0.039, 0.048, 0.22, skinM, 0, -0.19, -0.18, armL, 12); foreL.rotation.x = 1.26;
  const handL = new THREE.Group(); handL.position.set(0, -0.26, -0.29); handL.rotation.x = -0.5; armL.add(handL);
  const palmL = sph(0.056, skinM, 0, -0.01, 0, handL, 12, 10); palmL.scale.set(1, 1.2, 0.55);
  for (let f = 0; f < 5; f++) {
    const fin = mkFinger(0.055, 0.011, skinM);
    const spread = (f - 2) * 0.22;
    fin.position.set(Math.sin(spread) * 0.055, -0.062, 0.01);
    fin.rotation.set(-0.55, 0, spread);
    fin.userData.joint.rotation.x = -0.45;
    handL.add(fin);
  }
  const orb = sph(0.045, mat(0xc9a2ff, 0.3, 0, 0x9a4aff, 2.6), 0, -0.09, -0.05, handL, 12, 10);
  orb.castShadow = false;
  const orbGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xb07aff, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }));
  orbGlow.scale.set(0.5, 0.5, 1); orbGlow.position.copy(orb.position); handL.add(orbGlow);
  armL.userData = { orb, orbGlow, hand: handL };
  armL.position.set(-0.42, -0.92, -0.5);
  armL.visible = false;
  fpRig.add(armL);
  fpRig.visible = false;
  scene.add(fpRig);
  camera.add(fpRig);
}

// ───────────────────────── entity pools ─────────────────────────
const playerEnts = new Map(), monsterEnts = new Map(), guardEnts = new Map(), petEnts = new Map();
const nodeEnts = new Map(), dropEnts = new Map(), projEnts = new Map();
const ELEMENT_COLORS = { fire: 0xff7a2a, frost: 0x7ad4ff, lightning: 0xc9a2ff, shadow: 0xa06aff, physical: 0xffe9b8, heal: 0x7aff9a, nature: 0x8adf5a };

function entBase(parts, barW, barY, barColor) {
  const bar = makeHpBar(barW, barY, barColor);
  parts.group.add(bar);
  return { ...parts, bar, barY, tx: 0, ty: 0, tz: 0, tyaw: 0, speedNow: 0, animT: rand() * 5, lastState: '', atkPhase: 1, castPhase: 1, deadT: 0, hpRatio: 1, flashNow: false };
}


// ════════════════════════ P8 GLB RIG SYSTEM (KayKit + Quaternius, CC0) ════════════════════════
// Procedural humanoids remain as instant placeholders; when the real GLB arrives the
// procedural meshes are hidden and the skinned rig takes over (see docs/assets/ASSET-REGISTER.md).
function loadGLB(url) {
  if (!glbCache.has(url)) {
    glbCache.set(url, gltfLoader.loadAsync(url)
      .then(g => { window.__glbLoaded = (window.__glbLoaded || 0) + 1; return g; })
      .catch(err => { console.warn('[p8] GLB load failed:', url, err); window.__glbFailed = (window.__glbFailed || 0) + 1; return null; }));
  }
  return glbCache.get(url);
}
function findBoneDeep(root, pred) {
  let found = null;
  root.traverse(o => { if (!found && pred(o)) found = o; });
  return found;
}
const _wv = new THREE.Vector3(), _wv2 = new THREE.Vector3();
function boneWorldPos(bone) { return bone.getWorldPosition(new THREE.Vector3()); }
function normBoneName(o) { return o.name.toLowerCase().replace(/[^a-z0-9]/g, ''); }

// True rendered bounds: union of skinned vertex positions (getVertexPosition applies
// the full skeleton). Neither geometry-node bounds nor Box3.setFromObject is reliable
// across KayKit/Quaternius rigs — this is ground truth of what the GPU draws.
const _sv = new THREE.Vector3();
function measureSkinnedBox(model) {
  const box = new THREE.Box3();
  model.traverse(o => {
    if (o.isSkinnedMesh && o.geometry?.attributes?.position) {
      const cnt = o.geometry.attributes.position.count;
      for (let i = 0; i < cnt; i += 2) {
        o.getVertexPosition(i, _sv);
        if (Number.isFinite(_sv.x) && Number.isFinite(_sv.y) && Number.isFinite(_sv.z)) box.expandByPoint(_sv); // guard: one bad vertex must not NaN-poison calibration (women_adventurer)
      }
    }
  });
  return box;
}
const rigScaleCache = new Map();
// Forward calibration, MEASURED from bind pose: bipeds face toeAvg-head direction;
// quadrupeds face head-centroid direction. Wrapper yaw = -atan2(dx,dz) aligns model to +Z.
function calibForwardYaw(model) {
  model.updateWorldMatrix(true, true);
  const head = findBoneDeep(model, o => o.isBone && normBoneName(o) === 'head');
  const toes = [];
  model.traverse(o => { if (o.isBone && normBoneName(o).startsWith('toes')) toes.push(boneWorldPos(o)); });
  if (head && toes.length >= 1) {
    const hp = boneWorldPos(head);
    const tp = toes.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / toes.length);
    const dx = tp.x - hp.x, dz = tp.z - hp.z;
    if (Math.hypot(dx, dz) > 0.04) return -Math.atan2(dx, dz);
  }
  if (head) {
    const bones = [];
    model.traverse(o => { if (o.isBone) bones.push(boneWorldPos(o)); });
    if (bones.length) {
      const c = bones.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / bones.length);
      const hp = boneWorldPos(head);
      const dx = hp.x - c.x, dz = hp.z - c.z;
      if (Math.hypot(dx, dz) > 0.04) return -Math.atan2(dx, dz);
    }
  }
  return 0;
}
const WEAPON_ATTACH = {
  staff: { rot: [-Math.PI / 2, 0, 0], pos: [0, 0, 0] },
  wand: { rot: [-Math.PI / 2, 0, 0], pos: [0, 0, 0] },
  sword_1handed: { rot: [-Math.PI / 2, 0, 0], pos: [0, 0, 0] },
  sword_2handed: { rot: [-Math.PI / 2, 0, 0], pos: [0, 0, 0] },
  axe_2handed: { rot: [-Math.PI / 2, 0, 0], pos: [0, 0, 0] },
  shield_round: { rot: [0, 0, 0], pos: [0, -0.06, 0.02] },
  bow: { rot: [-Math.PI / 2, 0, 0], pos: [0, 0, 0] },
};
// Off-hand grip points for IK two-handed weapon holds (position in the weapon mesh's local space)
const WEAPON_GRIP2 = { sword_2handed: [0, -0.2, 0], axe_2handed: [0, -0.1, 0] }; // just below the top hand on the haft (within anatomical reach)
function prepRigMaterials(model, cfg) {
  const mats = [];
  model.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = true; o.receiveShadow = false;
    if (!o.material) return;
    const cloneMats = m => {
      const c = m.clone();
      if ('envMapIntensity' in c) c.envMapIntensity = 0.55;
      if (cfg.tint) c.color.multiply(new THREE.Color(cfg.tint));
      if (cfg.emissive) { c.emissive = new THREE.Color(cfg.emissive); c.emissiveIntensity = cfg.emissiveI ?? 0.35; }
      c.userData.baseEmissive = c.emissive ? c.emissive.getHex() : 0;
      c.userData.baseEI = c.emissiveIntensity ?? 1;
      mats.push(c);
      return c;
    };
    o.material = Array.isArray(o.material) ? o.material.map(cloneMats) : cloneMats(o.material);
  });
  return mats;
}

// ── P10 FK retargeting: bake KayKit clips onto Quaternius modular skeletons ──
// Method: world-space rotation retarget sampled at 30 Hz — for each mapped bone,
// targetWorldQ = srcWorldQ * srcBindWorldQ⁻¹ * tgtBindWorldQ, decomposed top-down
// into local quats; hips height follows the source hips delta scaled by the
// bind-height ratio. Baked clips are ordinary AnimationClips on sanitized bone
// names, so the existing mixer/blend/loco machinery consumes them unchanged.
const RETARGET_MAP = {
  hips: 'hips', spine: 'abdomen', chest: 'chest', head: 'head',
  upperarml: 'upperarml', lowerarml: 'lowerarml', handl: 'handl',
  upperarmr: 'upperarmr', lowerarmr: 'lowerarmr', handr: 'handr',
  upperlegl: 'upperlegl', lowerlegl: 'lowerlegl', footl: 'footl',
  upperlegr: 'upperlegr', lowerlegr: 'lowerlegr', footr: 'footr',
};
const RETARGET_CLIPS = ['Idle', 'Unarmed_Idle', 'Walking_A', 'Walking_B', 'Walking_C', 'Running_A', 'Running_B',
  '1H_Melee_Attack_Chop', '2H_Melee_Attack_Chop', 'Spellcasting', 'Spellcast_Shoot', 'PickUp',
  'Jump_Full_Short', 'Jump_Idle', 'Jump_Land', 'Dodge_Forward', 'Dodge_Backward', 'Hit_A', 'Death_A'];
const _rtShort = n => n.includes('|') ? n.split('|').pop() : n;
const _rtCache = new Map(); // target url -> Promise<AnimationClip[]>
let _rtSrcPromise = null;
function retargetSource() {
  if (!_rtSrcPromise) _rtSrcPromise = loadGLB('/models/characters/rogue.glb').then(gltf => {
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
    return { gltf, model, bones, bindQ, bindPos, mixer: new THREE.AnimationMixer(model) };
  });
  return _rtSrcPromise;
}
function sanitizeBoneNames(model) {
  model.traverse(o => { if (o.isBone) o.name = o.name.replace(/[^a-zA-Z0-9_]/g, '_'); });
}
function boneDepthOf(o) { let d = 0; while (o.parent) { d++; o = o.parent; } return d; }
async function bakeKayKitClips(tgtModel, cacheKey) {
  if (cacheKey && _rtCache.has(cacheKey)) return _rtCache.get(cacheKey);
  const promise = (async () => {
    const src = await retargetSource();
    tgtModel.updateWorldMatrix(true, true);
    const tBones = {}, tBindQ = new Map();
    tgtModel.traverse(o => {
      if (o.isBone) {
        tBones[normBoneName(o)] = o;
        tBindQ.set(o, o.getWorldQuaternion(new THREE.Quaternion()));
      }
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
      const clip = src.gltf.animations.find(a => _rtShort(a.name) === clipName);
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
  })();
  if (cacheKey) _rtCache.set(cacheKey, promise);
  return promise;
}
// Small procedural hand props for NPC/class identity (attached like weapons).
function buildProp(name) {
  const g = new THREE.Group();
  g.rotation.x = -Math.PI / 2;
  if (name === 'orb') {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.085, 14, 10),
      new THREE.MeshStandardMaterial({ color: 0x7a4ae8, emissive: 0x9a5aff, emissiveIntensity: 2.2, roughness: 0.25 }));
    m.position.set(0, 0.16, 0); m.castShadow = true; g.add(m);
  } else if (name === 'hammer') {
    cyl(0.022, 0.03, 0.48, stdWood(0x74563a), 0, 0.24, 0, g, 7);
    box(0.17, 0.1, 0.1, mat(0x4a4d55, 0.45, 0.85), 0, 0.5, 0, g);
  } else if (name === 'book') {
    box(0.17, 0.24, 0.05, mat(0x5a3a28, 0.8), 0, 0.14, 0, g);
    box(0.15, 0.22, 0.055, mat(0xd8cdb2, 0.9), 0.008, 0.14, 0, g);
  } else if (name === 'pitchfork') {
    cyl(0.018, 0.024, 1.5, stdWood(0x8a6a44), 0, 0.75, 0, g, 7);
    for (const px of [-0.07, 0, 0.07]) cyl(0.006, 0.01, 0.3, mat(0x8a8d94, 0.4, 0.8), px, 1.62, 0, g, 5);
  }
  return g;
}
function attachRig(e, cfg) {
  if (e.rig || e.rigPending) return;
  e.rigPending = true;
  const tok = (e.rigToken = (e.rigToken || 0) + 1);
  loadGLB(cfg.url).then(async gltf => {
    e.rigPending = false;
    if (!gltf || !e.group.parent || e.rigToken !== tok) return;
    const model = SkeletonUtils.clone(gltf.scene);
    model.traverse(o => { if (o.isMesh && /_LOD[1-9]$/.test(o.name)) o.visible = false; });
    model.updateWorldMatrix(true, true);
    const fwd = (cfg.fwd !== undefined) ? cfg.fwd : calibForwardYaw(model);
    // scale calibration from POSED true bounds (cached per URL)
    let k = rigScaleCache.get(cfg.url);
    if (k === undefined) {
      const probeMixer = new THREE.AnimationMixer(model);
      const idleName = cfg.idleClip || gltf.animations.find(a => /(^|\|)idle$/i.test(a.name) || /_idle$/i.test(a.name))?.name || gltf.animations[0]?.name;
      if (idleName) {
        const clip = gltf.animations.find(a => a.name === idleName);
        probeMixer.clipAction(clip).play();
        probeMixer.setTime(0.25);
      }
      model.updateWorldMatrix(true, true);
      const box = measureSkinnedBox(model);
      const sz = box.getSize(new THREE.Vector3());
      window.__rigNative = window.__rigNative || {};
      window.__rigNative[cfg.url] = [sz.x, sz.y, sz.z].map(v => Math.round(v * 100) / 100);
      let native = cfg.fit === 'length' ? Math.max(sz.x, sz.z) : sz.y;
      if (!Number.isFinite(native) || native < 0.05) { // fallback: head-bone to foot-bone span (bind pose)
        model.updateWorldMatrix(true, true);
        const hb = findBone(model, 'head'), fb = findBone(model, 'footl') || findBone(model, 'footr');
        const p1 = hb ? hb.getWorldPosition(new THREE.Vector3()) : null;
        const p2 = fb ? fb.getWorldPosition(new THREE.Vector3()) : null;
        native = (p1 && p2) ? Math.abs(p1.y - p2.y) * 1.22 : 1.7;
        console.warn('[rig] skinned measure invalid for', cfg.url, '— bone-span fallback native=', native);
      }
      k = cfg.height / Math.max(0.05, native);
      rigScaleCache.set(cfg.url, k);
      probeMixer.stopAllAction();
    }
    model.scale.setScalar(k);
    const wrap = new THREE.Group();
    wrap.rotation.y = fwd;
    wrap.add(model);
    const mats = prepRigMaterials(model, cfg);
    // hide procedural body (keep HP bar + label sprites + flame sprite visible)
    for (const c of [...e.group.children]) {
      if (c === wrap || c === e.bar || c.isSprite) continue;
      c.visible = false;
    }
    e.group.add(wrap);
    // label sprites + HP bar + burn flame ride at heights matched to the new model
    for (const c of e.group.children) {
      if (c.isSprite && c !== e.flame) c.position.y = cfg.height + (cfg.labelOff ?? 0.85);
    }
    if (e.bar) e.bar.position.y = cfg.height + 0.38;
    if (e.flame) e.flame.position.y = cfg.height * 0.62;
    const mixer = new THREE.AnimationMixer(model);
    const actions = {};
    let clipList = gltf.animations;
    if (cfg.retarget === 'kaykit') {
      sanitizeBoneNames(model);
      try { clipList = await bakeKayKitClips(model, cfg.url); } catch (err) { console.warn('[retarget] bake failed:', err); clipList = []; }
      if (!e.group.parent || e.rigToken !== tok) return;
    }
    for (const clip of clipList) {
      const short = clip.name.includes('|') ? clip.name.split('|').pop() : clip.name;
      actions[short] = mixer.clipAction(clip);
      actions[short].setEffectiveWeight(0);
    }
    const headBone = findBoneDeep(model, o => o.isBone && normBoneName(o) === 'head');
    const handR = findBoneDeep(model, o => o.isBone && ['handslotr', 'handr', 'palmr'].includes(normBoneName(o))); // palmr: Quaternius KnightCharacter hands
    const handL = findBoneDeep(model, o => o.isBone && ['handslotl', 'handl', 'palml'].includes(normBoneName(o)));
    const headMeshes = [];
    model.traverse(o => { if (o.isMesh && /head|hair|hood/i.test(o.name)) headMeshes.push(o); });
    e.rig = { model, wrap, mixer, actions, mats, headBone, handR, handL, headMeshes, cfg, loco: '', once: null, lastHp: 1, airT: 0, wasGrounded: true, k, fwd };
    window.__rigsReady = (window.__rigsReady || 0) + 1;
    // weapons onto hand bones
    const attachWeapon = (bone, wname, side) => {
      if (!bone || !wname) return;
      // compensate inherited bone world scale so weapons/props render at authored metres
      // (Quaternius modular/KnightCharacter rigs carry a x100 armature node — GLB weapons would be 100x otherwise)
      const compensateScale = obj => {
        bone.updateWorldMatrix(true, false);
        const bs = bone.getWorldScale(new THREE.Vector3()).x || 1;
        obj.scale.setScalar(((cfg.weaponScale || 1) * (e.rig.k || 1)) / bs);
      };
      if (['orb', 'hammer', 'book', 'pitchfork'].includes(wname)) {
        const prop = buildProp(wname);
        if (prop) { bone.add(prop); compensateScale(prop); e.rig['weapon' + side] = prop; }
        return;
      }
      loadGLB('/models/weapons/' + wname + '.glb').then(wg => {
        if (!wg || !e.rig) return;
        const wm = SkeletonUtils.clone(wg.scene);
        const att = WEAPON_ATTACH[wname] || WEAPON_ATTACH.sword_1handed;
        wm.position.set(...(att.pos || [0, 0, 0]));
        wm.rotation.set(...(att.rot || [0, 0, 0]));
        if (side === 'L') wm.rotation.y += Math.PI;
        wm.traverse(o => { if (o.isMesh) { o.castShadow = true; } });
        wm.userData.baseQ = wm.quaternion.clone(); // authored carry orientation (cast tilt slerps from here)
        bone.add(wm);
        compensateScale(wm);
        e.rig['weapon' + side] = wm;
      });
    };
    attachWeapon(handR, cfg.weaponR, 'R');
    attachWeapon(handL, cfg.weaponL, 'L');
    if (cfg.propR) attachWeapon(handR, cfg.propR, 'R');
    if (cfg.propL) attachWeapon(handL, cfg.propL, 'L');
    cacheIkBones(e.rig);
    if (cfg.dress) dressMonsterRig(e);
  });
}
// ── P9 monster identity dressing: bone-anchored custom geometry + materials ──
function findBone(model, name) { return findBoneDeep(model, o => o.isBone && normBoneName(o) === name); }
function boneModelPos(model, bone) {
  model.updateWorldMatrix(true, true);
  const p = new THREE.Vector3();
  bone.getWorldPosition(p);
  return model.worldToLocal(p);
}
function boneAnchor(model, bone, modelPos, modelQuat, obj) {
  model.updateWorldMatrix(true, true);
  const rel = new THREE.Matrix4().copy(model.matrixWorld).invert().multiply(bone.matrixWorld);
  const inv = rel.clone().invert();
  obj.position.copy(modelPos.clone().applyMatrix4(inv));
  const relQ = new THREE.Quaternion().setFromRotationMatrix(rel);
  obj.quaternion.copy((modelQuat || new THREE.Quaternion()).clone().premultiply(relQ.invert()));
  bone.add(obj);
  return obj;
}
function dressMesh(geo, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
function dressThornback(e) {
  const rig = e.rig, model = rig.model, k = rig.k;
  const szU = measureSkinnedBox(model).getSize(new THREE.Vector3()).divideScalar(k);
  const u = szU.y;
  const dress = (rig.dress = {});
  const barkM1 = texMat(barkTex, 0x77603f, 1, { bump: 0.8 });
  const barkM2 = texMat(barkTex, 0x54432b, 1, { bump: 0.8 });
  const thornM = mat(0xd8cfb8, 0.8);
  const crystalM = new THREE.MeshStandardMaterial({ color: 0x571f08, emissive: 0xff5a1a, emissiveIntensity: 2.2, roughness: 0.35 });
  dress.crystalMat = crystalM; dress.crystals = [];
  const chainNames = ['hips', 'body', 'torso', 'shoulders', 'neck'];
  const chainBones = chainNames.map(n => findBone(model, n)).filter(Boolean);
  const pts = chainBones.map(b => boneModelPos(model, b)).sort((a, b) => a.z - b.z);
  if (pts.length < 2) return;
  const boneFor = (p) => {
    let best = chainBones[0], bd = 1e9;
    for (const b of chainBones) { const d = boneModelPos(model, b).distanceTo(p); if (d < bd) { bd = d; best = b; } }
    return best;
  };
  const pAt = (t) => {
    const ft = t * (pts.length - 1), i0 = Math.min(pts.length - 2, Math.floor(ft)), fr = ft - i0;
    return pts[i0].clone().lerp(pts[i0 + 1], fr);
  };
  const N = 6;
  for (let i = 0; i < N; i++) {
    const t0 = 0.08 + (i / N) * 0.8, t1 = 0.08 + ((i + 1) / N) * 0.8;
    const pa = pAt(t0), pb = pAt(t1);
    const mid = pa.clone().add(pb).multiplyScalar(0.5);
    const dir = pb.clone().sub(pa);
    const segLen = dir.length() || szU.z / N;
    const backY = szU.y * (0.30 - Math.abs(t0 - 0.5) * 0.10);
    const pos = mid.clone(); pos.y += backY;
    const quat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(new THREE.Vector3(), dir.clone().negate(), new THREE.Vector3(0, 1, 0)));
    const g = new THREE.Group();
    const bw = szU.x * (0.37 - Math.abs(t0 - 0.45) * 0.13);
    const bt = szU.y * 0.035, bl = segLen * 1.3;
    const plate = dressMesh(new THREE.BoxGeometry(bw, bt, bl), i % 2 ? barkM2 : barkM1);
    plate.rotation.y = (i % 2 ? 1 : -1) * 0.05;
    g.add(plate);
    const thornGeo = new THREE.ConeGeometry(bw * 0.10, szU.y * 0.15, 6);
    for (const sx of [-0.28, 0.28]) {
      const th = dressMesh(thornGeo, thornM, sx * bw, bt * 0.4 + szU.y * 0.055, -bl * 0.16);
      th.rotation.set(-0.55, 0, sx * 0.5);
      g.add(th);
    }
    boneAnchor(model, boneFor(mid), pos, quat, g);
    if (i < N - 1) {
      const cp = pAt((t0 + t1) / 2); cp.y += backY * 0.90;
      const cry = dressMesh(new THREE.OctahedronGeometry(szU.y * 0.045), crystalM);
      cry.castShadow = false;
      cry.scale.set(1, 2.1, 1);
      cry.rotation.set(0.4, i * 1.3, 0.25);
      boneAnchor(model, boneFor(cp), cp, quat, cry);
      dress.crystals.push(cry);
    }
  }
  const head = findBone(model, 'head');
  if (head) {
    const headP = boneModelPos(model, head);
    const eyeM = mat(0x201004, 0.4, 0, 0xffb03a, 2.6);
    const iq = new THREE.Quaternion();
    for (const sx of [-1, 1]) {
      const eye = dressMesh(new THREE.SphereGeometry(u * 0.024, 10, 8), eyeM);
      eye.castShadow = false;
      boneAnchor(model, head, headP.clone().add(new THREE.Vector3(sx * u * 0.105, u * 0.035, u * 0.115)), iq, eye);
      const horn = dressMesh(new THREE.ConeGeometry(u * 0.028, u * 0.17, 6), thornM);
      boneAnchor(model, head, headP.clone().add(new THREE.Vector3(sx * u * 0.13, u * 0.15, -u * 0.05)), new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.85, 0, sx * 0.35)), horn);
    }
    const brow = dressMesh(new THREE.BoxGeometry(u * 0.20, u * 0.045, u * 0.07), barkM2);
    boneAnchor(model, head, headP.clone().add(new THREE.Vector3(0, u * 0.085, u * 0.12)), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.25, 0, 0)), brow);
    const jaw = dressMesh(new THREE.BoxGeometry(u * 0.17, u * 0.05, u * 0.24), barkM1);
    boneAnchor(model, head, headP.clone().add(new THREE.Vector3(0, -u * 0.085, u * 0.10)), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.12, 0, 0)), jaw);
  }
}
function dressCorruptKnight(e) {
  const rig = e.rig, model = rig.model, k = rig.k;
  const szU = measureSkinnedBox(model).getSize(new THREE.Vector3()).divideScalar(k);
  const u = szU.y;
  const dress = (rig.dress = {});
  const steelM = new THREE.MeshStandardMaterial({ color: 0x474d5e, metalness: 0.72, roughness: 0.52 });
  const darkSteelM = new THREE.MeshStandardMaterial({ color: 0x2e3240, metalness: 0.6, roughness: 0.62 });
  const crackM = new THREE.MeshStandardMaterial({ color: 0x1c0d04, emissive: 0xff6a2a, emissiveIntensity: 2.3, roughness: 0.5 });
  dress.crackMat = crackM;
  const iq = new THREE.Quaternion();
  const chest = findBone(model, 'chest') || findBone(model, 'spine');
  if (chest) {
    const cp = boneModelPos(model, chest);
    const g = new THREE.Group();
    const plate = dressMesh(new THREE.BoxGeometry(u * 0.33, u * 0.36, u * 0.045), steelM);
    plate.rotation.x = 0.06;
    g.add(plate);
    g.add(dressMesh(new THREE.BoxGeometry(u * 0.37, u * 0.07, u * 0.05), darkSteelM, 0, u * 0.16, -u * 0.004));
    g.add(dressMesh(new THREE.BoxGeometry(u * 0.33, u * 0.36, u * 0.04), darkSteelM, 0, 0, -u * 0.27));
    const crackGeo = new THREE.BoxGeometry(u * 0.012, u * 0.13, u * 0.01);
    for (const [cx, cy, rz] of [[-0.09, 0.10, 0.5], [0.02, 0.02, -0.4], [0.10, -0.08, 0.9], [-0.04, -0.13, 0.2], [0.07, 0.13, 1.2], [-0.12, -0.03, -0.8]]) {
      const cr = dressMesh(crackGeo, crackM, cx * u, cy * u, u * 0.026);
      cr.castShadow = false;
      cr.rotation.z = rz; cr.scale.set(1, 0.7 + Math.abs(cx) * 3, 1);
      g.add(cr);
    }
    boneAnchor(model, chest, cp.clone().add(new THREE.Vector3(0, u * 0.01, u * 0.145)), iq, g);
  }
  for (const side of ['l', 'r']) {
    const ua = findBone(model, 'upperarm' + side);
    if (!ua) continue;
    const p = boneModelPos(model, ua);
    const sgn = side === 'l' ? -1 : 1;
    const pau = dressMesh(new THREE.SphereGeometry(u * 0.115, 12, 9), steelM);
    pau.scale.set(1.15, 0.72, 1.15);
    boneAnchor(model, ua, p.clone().add(new THREE.Vector3(sgn * u * 0.045, u * 0.055, 0)), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, sgn * 0.45)), pau);
  }
  const head = findBone(model, 'head');
  if (head) {
    const hp = boneModelPos(model, head);
    const eyeM = mat(0x1c0800, 0.4, 0, 0xff7a2a, 2.8);
    for (const sx of [-1, 1]) {
      const eye = dressMesh(new THREE.SphereGeometry(u * 0.016, 8, 6), eyeM);
      eye.castShadow = false;
      boneAnchor(model, head, hp.clone().add(new THREE.Vector3(sx * u * 0.045, u * 0.012, u * 0.082)), iq, eye);
    }
    const crest = dressMesh(new THREE.BoxGeometry(u * 0.018, u * 0.13, u * 0.24), mat(0x3a1418, 0.9));
    boneAnchor(model, head, hp.clone().add(new THREE.Vector3(0, u * 0.155, -u * 0.03)), new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.15, 0, 0)), crest);
  }
  const spine = findBone(model, 'spine');
  if (spine) {
    const sp = boneModelPos(model, spine);
    const capeM = new THREE.MeshStandardMaterial({ color: 0x2a1418, roughness: 1, side: THREE.DoubleSide });
    const capeGeo = new THREE.PlaneGeometry(u * 0.40, u * 0.60, 4, 6);
    const pp = capeGeo.attributes.position;
    for (let vi = 0; vi < pp.count; vi++) { const y = pp.getY(vi); if (y < -u * 0.24) pp.setY(vi, y + Math.abs(Math.sin(pp.getX(vi) * 40)) * u * 0.05); }
    capeGeo.computeVertexNormals();
    const holder = new THREE.Group();
    const cape = dressMesh(capeGeo, capeM, 0, -u * 0.30, 0);
    holder.add(cape);
    boneAnchor(model, spine, sp.clone().add(new THREE.Vector3(0, u * 0.06, -u * 0.165)), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.16, 0, 0)), holder);
    dress.cape = holder;
  }
  const scorch = new THREE.Mesh(new THREE.CircleGeometry(1.15, 26), new THREE.MeshBasicMaterial({ color: 0x0a0705, transparent: true, opacity: 0.5, depthWrite: false }));
  scorch.rotation.x = -Math.PI / 2; scorch.position.y = 0.03;
  rig.wrap.add(scorch);
  const sm = new THREE.MeshBasicMaterial({ color: 0xff5a1a, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.85, 1.08, 26), sm);
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.045;
  rig.wrap.add(ring);
  dress.scorchMat = sm;
}
function dressWraith(e) {
  const rig = e.rig, model = rig.model, k = rig.k;
  const szU = measureSkinnedBox(model).getSize(new THREE.Vector3()).divideScalar(k);
  const u = szU.y;
  const dress = (rig.dress = {});
  for (const m of rig.mats) { m.transparent = true; m.opacity = 0.6; m.depthWrite = false; if (m.emissive) m.emissive.setHex(0x2c1654); }
  const iq = new THREE.Quaternion();
  const hips = findBone(model, 'hips');
  if (hips) {
    const hp = boneModelPos(model, hips);
    const cloakM = new THREE.MeshStandardMaterial({ color: 0x170d2b, emissive: 0x2a1450, emissiveIntensity: 0.7, roughness: 0.9, transparent: true, opacity: 0.78, side: THREE.DoubleSide, depthWrite: false });
    const cloak = dressMesh(new THREE.CylinderGeometry(u * 0.17, u * 0.36, u * 0.55, 14, 1, true), cloakM);
    cloak.castShadow = false;
    boneAnchor(model, hips, hp.clone().add(new THREE.Vector3(0, -u * 0.20, 0)), iq, cloak);
    dress.cloak = cloak;
  }
  const head = findBone(model, 'head');
  if (head) {
    const hp = boneModelPos(model, head);
    const eyeM = mat(0x0d0618, 0.3, 0, 0xb47aff, 3.0);
    for (const sx of [-1, 1]) {
      const eye = dressMesh(new THREE.SphereGeometry(u * 0.015, 8, 6), eyeM);
      eye.castShadow = false;
      boneAnchor(model, head, hp.clone().add(new THREE.Vector3(sx * u * 0.042, u * 0.01, u * 0.075)), iq, eye);
    }
  }
  dress.wisps = [];
  for (let i = 0; i < 4; i++) {
    const w = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0x9a6aff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
    w.scale.set(0.55, 0.55, 1);
    rig.wrap.add(w);
    dress.wisps.push(w);
  }
}
function dressMonsterRig(e) {
  const kind = e.rig.cfg.dress;
  try {
    if (kind === 'thornback') dressThornback(e);
    else if (kind === 'corruptKnight') dressCorruptKnight(e);
    else if (kind === 'wraith') dressWraith(e);
  } catch (err) { console.warn('[p9] monster dressing failed:', kind, err); }
}

const RIG_CFG = {
  mage: { url: '/models/characters/mage.glb', height: 1.64, weaponR: 'staff', atkClip: '2H_Melee_Attack_Chop' },
  knight: { url: '/models/characters/knight.glb', height: 1.68, weaponR: 'sword_1handed', weaponL: 'shield_round', atkClip: '1H_Melee_Attack_Chop' },
  rogue: { url: '/models/characters/rogue.glb', height: 1.62, weaponR: 'sword_1handed', atkClip: '1H_Melee_Attack_Chop' },
  berserker: { url: '/models/characters/barbarian.glb', height: 1.71, weaponR: 'axe_2handed', atkClip: '2H_Melee_Attack_Chop', twoHandedGrip: true },
  warrior: { url: '/models/characters/warrior.glb', height: 1.82, weaponR: 'sword_2handed', weaponL: 'shield_round', atkClip: 'swordAttackJump', castClip: 'Idle_swordRight', deathClip: 'Death', jumpClip: 'Jump', twoHandedGrip: true, locoTable: [['Idle', 0.55, 1], ['Walking', 0.55, 3.0], ['Run', 3.0, 1e9]] },
  archer: { url: '/models/characters/modular_women_adventurer.glb', height: 1.66, retarget: 'kaykit', weaponR: 'bow', atkClip: 'Spellcast_Shoot', tint: 0xb9c9a8 },
  paladin: { url: '/models/characters/modular_women_medieval.glb', height: 1.68, retarget: 'kaykit', weaponR: 'sword_1handed', weaponL: 'shield_round', atkClip: '1H_Melee_Attack_Chop', castClip: 'Spellcasting', tint: 0xf2ddae },
  necromancer: { url: '/models/characters/modular_women_witch.glb', height: 1.7, retarget: 'kaykit', weaponR: 'staff', atkClip: 'Spellcast_Shoot', castClip: 'Spellcasting', tint: 0x9a86c8, emissive: 0x2a1544, emissiveI: 0.45 },
  druid: { url: '/models/characters/modular_men_adventurer.glb', height: 1.78, retarget: 'kaykit', weaponR: 'staff', atkClip: 'Spellcast_Shoot', castClip: 'Spellcasting', tint: 0xa8c686 },
  assassin: { url: '/models/characters/rogue_hooded.glb', height: 1.66, weaponR: 'sword_1handed', weaponL: 'sword_1handed', atkClip: '1H_Melee_Attack_Chop' },
  ranger: { url: '/models/characters/modular_men_casual2.glb', height: 1.8, retarget: 'kaykit', weaponR: 'bow', weaponL: 'sword_1handed', atkClip: 'Spellcast_Shoot', tint: 0xc2a878 },
  spellblade: { url: '/models/characters/modular_women_soldier.glb', height: 1.68, retarget: 'kaykit', weaponR: 'sword_1handed', propL: 'orb', atkClip: '1H_Melee_Attack_Chop', castClip: 'Spellcast_Shoot', tint: 0xa8bce8 },
  skeleton_warrior: { url: '/models/characters/skeleton_warrior.glb', height: 1.98, weaponR: 'sword_2handed', weaponScale: 1.3, weaponL: 'shield_round', atkClip: '1H_Melee_Attack_Chop', deathClip: 'Death_A', castClip: '1H_Melee_Attack_Chop', dress: 'corruptKnight', locoTable: [['Idle', 0.5, 1], ['Walking_A', 0.5, 3.4], ['Running_A', 3.4, 1e9]] },
  skeleton_mage: { url: '/models/characters/skeleton_mage.glb', height: 1.84, atkClip: 'Spellcast_Shoot', deathClip: 'Death_A', tint: 0xaebfd4, emissive: 0x16283d, emissiveI: 0.5, dress: 'wraith', hover: 0.5, locoTable: [['Idle_Combat', 0.5, 1], ['Walking_A', 0.5, 3.4], ['Running_A', 3.4, 1e9]] },
  triceratops: { url: '/models/creatures/Triceratops.glb', height: 7.2, fit: 'length', tint: 0x9a8a72, atkClip: 'Triceratops_Attack', deathClip: 'Triceratops_Death', dress: 'thornback', locoTable: [['Triceratops_Idle', 0.5, 1], ['Triceratops_Walk', 0.5, 3.4], ['Triceratops_Run', 3.4, 1e9]] },
  fox: { url: '/models/creatures/Fox.glb', height: 0.55, labelOff: 0.5 },
  wolf: { url: '/models/creatures/Wolf.glb', height: 0.85, labelOff: 0.55 },
  hound: { url: '/models/creatures/Husky.glb', height: 0.8, tint: 0xe6d3b8, labelOff: 0.55 },
  cat: { url: '/models/creatures/Cat.glb', height: 0.48, labelOff: 0.45, atkClip: 'attack', callClip: 'call', deathClip: 'death', altIdle: 'idle_alt', locoTable: [['idle', 0, 0.4], ['walk', 0.4, 3.2], ['run', 3.2, 1e9]] },
  owl: { url: '/models/creatures/Owl.glb', height: 0.6, labelOff: 0.5, atkClip: 'attack', callClip: 'call', deathClip: 'death', altIdle: 'idle_alt', locoTable: [['idle', 0, 0.8], ['walk', 0.8, 2.4], ['fly', 2.4, 1e9]] },
  deer: { url: '/models/creatures/Deer.glb', height: 1.15, labelOff: 0.6 },
  stag: { url: '/models/creatures/Stag.glb', height: 1.35, emissive: 0x24425e, emissiveI: 0.55, labelOff: 0.65 },
};
// locomotion clip+rate by ground speed (KayKit/Quaternius clips are in-place cycles)
function rigLocoFor(cfg, speed) {
  const table = cfg.loco || [
    ['Idle', 0.6, 1], ['Walking_A', 0.6, 2.4], ['Running_A', 2.4, 7.0], ['Running_B', 7.0, 1e9],
  ];
  for (const [clip, lo, hi] of table) {
    if (speed >= lo && speed < hi) return clip;
  }
  return 'Idle';
}
function rigSetLoco(e, clip, rate, dt) {
  const rig = e.rig;
  if (!rig.actions[clip]) clip = Object.keys(rig.actions)[0];
  if (rig.loco !== clip) {
    const prev = rig.actions[rig.loco];
    if (prev) { prev.fadeOut(0.18); (rig.toStop ||= []).push({ act: prev, t: 0.22 }); }
    const next = rig.actions[clip];
    next.reset(); next.setLoop(THREE.LoopRepeat, Infinity); next.enabled = true;
    next.fadeIn(0.18); next.play();
    rig.loco = clip;
  }
  const act = rig.actions[clip];
  if (act) act.timeScale = rate || 1;
  return act;
}
function rigPlayOnce(e, clip, fade = 0.07, hold = false) {
  const rig = e.rig;
  const act = rig.actions[clip];
  if (!act) return;
  if (rig.loco && rig.actions[rig.loco]) {
    const prev = rig.actions[rig.loco];
    prev.fadeOut(0.08); (rig.toStop ||= []).push({ act: prev, t: 0.12 });
  }
  rig.loco = '';
  act.reset(); act.setLoop(THREE.LoopOnce, 1); act.clampWhenFinished = true;
  act.enabled = true; act.fadeIn(fade); act.play();
  rig.once = clip;
  rig.hold = hold;
}
function rigTickStops(e, dt) {
  const rig = e.rig;
  if (!rig.toStop) return;
  for (let i = rig.toStop.length - 1; i >= 0; i--) {
    const it = rig.toStop[i];
    it.t -= dt;
    if (it.t <= 0) { it.act.stop(); it.act.setEffectiveWeight(0); rig.toStop.splice(i, 1); }
  }
}
function rigUpdateOnce(e, dt) {
  const rig = e.rig;
  if (!rig.once) return false;
  const act = rig.actions[rig.once];
  if (!act) { rig.once = null; return false; }
  if (rig.hold) return true;
  if (act.time >= (act.getClip().duration || 0) - 0.02 || !act.isRunning()) {
    act.fadeOut(0.15);
    rig.once = null;
    rig.loco = ''; // force loco re-pick next frame
    return false;
  }
  return true;
}
function rigApplyFlash(e) {
  const rig = e.rig;
  if (!rig) return;
  const on = !!e.flashNow;
  for (const m of rig.mats) {
    if (!m.emissive) continue;
    if (on) { m.emissive.setHex(0xa02020); m.emissiveIntensity = 0.85; }
    else { m.emissive.setHex(m.userData.baseEmissive || 0); m.emissiveIntensity = m.userData.baseEI ?? 1; }
  }
}
const _headQ = new THREE.Quaternion(), _headE = new THREE.Euler();

// ── P10 ambient NPCs: role-dressed modular townsfolk (visual layer, client-side) ──
const NPC_RIGS = {
  merchant:   { url: '/models/characters/modular_men_casual2.glb', retarget: 'kaykit', height: 1.74, tint: 0xb59a6a },
  blacksmith: { url: '/models/characters/modular_men_worker.glb', retarget: 'kaykit', height: 1.8, propR: 'hammer', tint: 0x9a8266 },
  innkeeper:  { url: '/models/characters/modular_women_worker.glb', retarget: 'kaykit', height: 1.66, tint: 0xc8a0a8 },
  priest:     { url: '/models/characters/modular_women_medieval.glb', retarget: 'kaykit', height: 1.68, weaponR: 'staff', tint: 0xe2dcc8 },
  scholar:    { url: '/models/characters/modular_men_casual.glb', retarget: 'kaykit', height: 1.76, propL: 'book', tint: 0xa8b0c0 },
  farmer:     { url: '/models/characters/modular_men_farmer.glb', retarget: 'kaykit', height: 1.78, propR: 'pitchfork', tint: 0xb59a72 },
  villager:   { url: '/models/characters/modular_women_casual.glb', retarget: 'kaykit', height: 1.64, tint: 0xb8a8b0 },
  noble:      { url: '/models/characters/modular_women_formal.glb', retarget: 'kaykit', height: 1.68, tint: 0xe8d8f0 },
  king:       { url: '/models/characters/modular_men_king.glb', retarget: 'kaykit', height: 1.82, tint: 0xf2d488, emissive: 0x332200, emissiveI: 0.35 },
  hunter:     { url: '/models/characters/modular_men_adventurer.glb', retarget: 'kaykit', height: 1.78, weaponR: 'bow', tint: 0x9a8a6a },
  bandit:     { url: '/models/characters/modular_men_punk.glb', retarget: 'kaykit', height: 1.76, weaponR: 'sword_1handed', tint: 0x8a8a8a },
  royalguard: { url: '/models/characters/knight.glb', height: 1.72, weaponR: 'sword_2handed', weaponL: 'shield_round', tint: 0xe8c878, twoHandedGrip: true },
  elder:      { url: '/models/characters/modular_men_casual2.glb', retarget: 'kaykit', height: 1.72, weaponR: 'staff', tint: 0x9a958c },
};
// [rigRole, x, z, yaw, mode] — mode: 'idle' | 'wander:<radius>'
const NPC_DEFS = [
  ['merchant', 78, -10, 3.1, 'idle'],
  ['blacksmith', 57, -49.5, -2.8, 'idle'],
  ['innkeeper', 65, -17.5, 0.4, 'idle'],
  ['priest', 86, -36, 2.8, 'idle'],
  ['scholar', 74, -26, 0, 'wander:5'],
  ['noble', 93, -29, -0.8, 'idle'],
  ['king', 80, -44, 3.0, 'idle'],
  ['noble', 76, -42, 3.3, 'idle'],
  ['royalguard', 80.2, -10.5, 0, 'idle'],
  ['royalguard', 89.8, -10.5, 0, 'idle'],
  ['villager', -50, -58, 0, 'wander:7'],
  ['farmer', -42, -63, 0, 'wander:6'],
  ['farmer', 7, 77, 0, 'wander:5'],
  ['elder', -3, 79, 2.6, 'idle'],
  ['hunter', -118, 15, -1.2, 'idle'],
  ['bandit', -158, -50, 0.8, 'idle'],
  ['bandit', -164, -46, 2.2, 'idle'],
  ['villager', 76, -18, 0, 'wander:5'],
];
const ambientNPCs = [];
for (const [role, x, z, yaw, mode] of NPC_DEFS) {
  const g = new THREE.Group();
  g.position.set(x, heightAt(x, z), z);
  g.rotation.y = yaw;
  scene.add(g);
  const e = { group: g, kind: 'npc', npcRole: role, netState: 'idle', speedNow: 0, grounded: true, ty: g.position.y, yawNow: yaw, mode, homeX: x, homeZ: z, idleT: rand() * 3, tx2: x, tz2: z };
  ambientNPCs.push(e);
  attachRig(e, NPC_RIGS[role]);
}
function updateAmbientNPCs(dt, t) {
  for (const e of ambientNPCs) {
    let sp = 0;
    if (e.mode.startsWith('wander')) {
      const rad = parseFloat(e.mode.slice(7)) || 5;
      const dx = e.tx2 - e.group.position.x, dz = e.tz2 - e.group.position.z;
      if (Math.hypot(dx, dz) > 0.6) {
        let rel = Math.atan2(dx, dz) - e.yawNow;
        while (rel > Math.PI) rel -= Math.PI * 2; while (rel < -Math.PI) rel += Math.PI * 2;
        e.yawNow += rel * Math.min(1, dt * 5);
        sp = 1.15;
        e.group.position.x += Math.sin(e.yawNow) * sp * dt;
        e.group.position.z += Math.cos(e.yawNow) * sp * dt;
        e.netState = 'walk';
        e.idleT = 0;
      } else {
        e.idleT += dt;
        e.netState = 'idle';
        if (e.idleT > 2 + rand() * 3) {
          const a = rand() * 6.283, rr = rand() * rad;
          e.tx2 = e.homeX + Math.cos(a) * rr;
          e.tz2 = e.homeZ + Math.sin(a) * rr;
          e.idleT = 0;
        }
      }
    }
    e.speedNow = sp;
    e.group.rotation.y = e.yawNow;
    e.group.position.y = heightAt(e.group.position.x, e.group.position.z);
    e.ty = e.group.position.y;
    if (e.rig) animateRigHumanoid(e, dt, t);
  }
}

function animateRigHumanoid(e, dt, t) {
  const rig = e.rig, cfg = rig.cfg;
  const st = e.netState || 'idle';
  if (e.animSeed === undefined) e.animSeed = e.animT || 0;
  e.crouchBlend = dampF(e.crouchBlend || 0, (e.crouchNow || st === 'gather') ? 1 : 0, 10, dt);
  e.swimBlend = dampF(e.swimBlend || 0, e.swimming ? 1 : 0, 6, dt);
  const entered = st !== e.lastState;
  let active = rigUpdateOnce(e, dt);
  const isDown = e.downed || e.dead;
  if (isDown) {
    if (rig.loco !== '__dead') { rigPlayOnce(e, cfg.deathClip || 'Death_A', 0.12, true); rig.loco = '__dead'; active = true; }
  } else if (rig.hold) {
    rig.hold = false;
    if (rig.once && rig.actions[rig.once]) rig.actions[rig.once].fadeOut(0.15);
    rig.once = null; rig.loco = '';
  } else if (entered && st === 'attack') { rigPlayOnce(e, cfg.atkClip || '2H_Melee_Attack_Chop'); active = true; }
  else if (entered && st === 'dodge') { rigPlayOnce(e, 'Dodge_Forward'); active = true; }
  else if (st === 'cast') { rigSetLoco(e, rig.actions.Spellcasting ? 'Spellcasting' : (cfg.castClip || 'Spellcast_Shoot'), 1, dt); }
  else if (st === 'gather') { rigSetLoco(e, rig.actions.PickUp ? 'PickUp' : 'Idle', e.crouchNow ? 0.8 : 1, dt); }
  else if (!active) {
    rigSetLoco(e, rig.loco === '__dead' ? 'Idle' : rig.loco || 'Idle', 1, dt);
    if (e.swimming || e.swimBlend > 0.4) {
      rigSetLoco(e, rig.actions.Walking_A ? 'Walking_A' : 'Idle', 0.75, dt);
    } else if (!e.grounded && (e.vyNow || 0) !== 0 && (e.group.position.y > (e.ty || 0) + 0.25)) {
      rigSetLoco(e, cfg.jumpClip || (rig.actions.Jump_Full_Short ? 'Jump_Full_Short' : 'Jump_Idle'), 1, dt);
    } else {
      const sp = e.speedNow || 0;
      if (cfg.locoTable) {
        let clip = cfg.locoTable[0][0], rate = 1;
        for (const [c, lo, hi] of cfg.locoTable) { if (sp >= lo && sp < hi) { clip = c; rate = lo > 0.4 ? clamp(sp / (lo * 1.7), 0.7, 1.45) : 1; break; } }
        rigSetLoco(e, rig.actions[clip] ? clip : 'Idle', rate, dt);
      } else {
        const clip = sp < 0.5 ? 'Idle' : sp < 2.4 ? 'Walking_A' : sp < 7.0 ? 'Running_A' : 'Running_B';
        const rate = sp < 0.5 ? 1 : sp < 2.4 ? clamp(sp / 1.5, 0.65, 1.35) : sp < 7.0 ? clamp(sp / 4.4, 0.7, 1.5) : clamp(sp / 5.9, 0.8, 1.45);
        rigSetLoco(e, rig.actions[clip] ? clip : 'Idle', rate, dt);
      }
    }
  }
  // landing reaction: touchdown after >0.3s airborne plays Jump_Land
  const groundedNow = e.grounded !== false;
  if (!groundedNow) rig.airT += dt;
  else if (!rig.wasGrounded) {
    if (rig.airT > 0.3 && !isDown && !rig.once) rigPlayOnce(e, 'Jump_Land', 0.05);
    rig.airT = 0;
  }
  rig.wasGrounded = groundedNow;
  rigTickStops(e, dt);
  // hit reaction on hp drop
  if (e.hpRatio !== undefined && e.hpRatio < rig.lastHp - 0.002 && !isDown && st !== 'attack') {
    if (!rig.once) rigPlayOnce(e, 'Hit_A', 0.05);
  }
  if (e.hpRatio !== undefined) rig.lastHp = e.hpRatio;
  // crouch dip + swim lean (rig wrap, not whole entity — server transform untouched)
  rig.wrap.position.y = -0.22 * e.crouchBlend * (1 - e.swimBlend);
  rig.wrap.rotation.x = 0.5 * e.swimBlend;
  rig.mixer.update(dt);
  // head look: applied AFTER mixer (mixer resets bone each frame, so this never accumulates)
  if (rig.headBone) {
    let yawOff = Math.sin(t * 0.45 + e.animSeed * 7) * 0.22 * (e.speedNow < 0.5 && st === 'idle' ? 1 : 0.3);
    let pitchOff = -(e.targetPitch || 0) * 0.35 + (st === 'cast' ? -0.08 : 0) + e.swimBlend * -0.3;
    if (e.aiming && e.cyaw !== undefined) {
      let rel = e.cyaw - e.group.rotation.y - rig.fwd;
      while (rel > Math.PI) rel -= Math.PI * 2; while (rel < -Math.PI) rel += Math.PI * 2;
      yawOff = clamp(rel * 0.7, -0.65, 0.65);
    }
    _headE.set(pitchOff, yawOff, 0, 'YXZ');
    _headQ.setFromEuler(_headE);
    rig.headBone.quaternion.multiply(_headQ);
  }
  applyLimbIK(e, dt, t);
  rigApplyFlash(e);
  e.lastState = st;
}

// ── P10 limb IK: analytic two-bone solver over the FK pose ──────────────────
// Runs AFTER the mixer+head-look each frame (IK/FK blending: solved local quats
// are slerped in from the FK locals with a damped per-limb weight, so authored
// animation always wins at weight 0 and joints never snap).
// Feet: target = terrain height under the FK foot XZ (+ bind ankle offset),
// swing-modulated so airborne swing phases are left alone; foot pitch/roll
// aligns to the terrain normal (slope adaptation).
// Hands: two-handed grip (off-hand to weapon grip2 point), shield guard anchor,
// off-hand staff steady during casts, and gather reach (nearest node / dungeon
// gate winch). All targets are external world points — real solves, not parenting.
const _ikH = new THREE.Vector3(), _ikK = new THREE.Vector3(), _ikE = new THREE.Vector3();
const _ikDir = new THREE.Vector3(), _ikDirCur = new THREE.Vector3(), _ikDirDes = new THREE.Vector3();
const _ikPole = new THREE.Vector3(), _ikKnee = new THREE.Vector3(), _ikT = new THREE.Vector3();
const _ikN = new THREE.Vector3(), _ikUp = new THREE.Vector3();
const _ikFwd = new THREE.Vector3(), _ikRight = new THREE.Vector3(), _ikHipsW = new THREE.Vector3(), _ikChestW = new THREE.Vector3();
const _ikTorso = new THREE.Vector3(), _ikAxis = new THREE.Vector3();
const _ikX = new THREE.Vector3(1, 0, 0);
const _ikQd = new THREE.Quaternion(), _ikQw = new THREE.Quaternion(), _ikQp = new THREE.Quaternion(), _ikQl = new THREE.Quaternion();
function cacheIkBones(rig) {
  const F = n => findBone(rig.model, n);
  // chest fallback chain: KayKit 'chest', Quaternius 'Torso' (KnightCharacter has no Chest bone)
  const ik = { leg: {}, arm: {}, wLeg: 0, wHandL: 0, wHandR: 0, hips: F('hips'), chest: F('chest') || F('torso') || F('spine') || F('hips') };
  const lp = new THREE.Vector3();
  let any = false;
  for (const s of ['l', 'r']) {
    const up = F('upperleg' + s), lo = F('lowerleg' + s), ft = F('foot' + s);
    if (up && lo && ft) {
      const a = up.getWorldPosition(new THREE.Vector3()), b = lo.getWorldPosition(new THREE.Vector3()), c = ft.getWorldPosition(new THREE.Vector3());
      rig.model.worldToLocal(lp.copy(c));
      ik.leg[s] = { root: up, mid: lo, end: ft, l1: a.distanceTo(b), l2: b.distanceTo(c), off: Math.max(0.02, lp.y * rig.k) };
      any = true;
    }
    const ua = F('upperarm' + s), la = F('lowerarm' + s), hd = F('hand' + s) || F('palm' + s);
    if (ua && la && hd) {
      const a = ua.getWorldPosition(new THREE.Vector3()), b = la.getWorldPosition(new THREE.Vector3()), c = hd.getWorldPosition(new THREE.Vector3());
      ik.arm[s] = { root: ua, mid: la, end: hd, l1: a.distanceTo(b), l2: b.distanceTo(c), bindPos: ua.position.clone(), scap: 0 };
      any = true;
    }
  }
  rig.ik = any ? ik : null;
}
function _ikAimChain(chain, target, pole, w) {
  if (w <= 0.001) return;
  const { root, mid } = chain;
  const l1 = chain.l1, l2 = chain.l2;
  root.getWorldPosition(_ikH); mid.getWorldPosition(_ikK);
  _ikDir.subVectors(target, _ikH);
  let D = _ikDir.length();
  const maxD = (l1 + l2) * 0.999;
  if (D > maxD) { _ikDir.multiplyScalar(maxD / D); D = maxD; }
  if (D < 1e-5) return;
  _ikDir.divideScalar(D);
  const a = (l1 * l1 - l2 * l2 + D * D) / (2 * D);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  _ikPole.subVectors(pole, _ikH);
  _ikPole.addScaledVector(_ikDir, -_ikPole.dot(_ikDir));
  if (_ikPole.lengthSq() < 1e-8) _ikPole.set(0, 0, 1); else _ikPole.normalize();
  _ikKnee.copy(_ikH).addScaledVector(_ikDir, a).addScaledVector(_ikPole, h);
  _ikDirCur.subVectors(_ikK, _ikH).normalize();
  _ikDirDes.subVectors(_ikKnee, _ikH).normalize();
  _ikQd.setFromUnitVectors(_ikDirCur, _ikDirDes);
  root.getWorldQuaternion(_ikQw).premultiply(_ikQd);
  root.parent.getWorldQuaternion(_ikQp);
  _ikQl.copy(_ikQp).invert().multiply(_ikQw);
  root.quaternion.slerp(_ikQl, w);
  root.updateWorldMatrix(true, true);
  mid.getWorldPosition(_ikK); chain.end.getWorldPosition(_ikE);
  _ikDirCur.subVectors(_ikE, _ikK).normalize();
  _ikDirDes.subVectors(target, _ikK);
  if (_ikDirDes.lengthSq() < 1e-10) return;
  _ikDirDes.normalize();
  _ikQd.setFromUnitVectors(_ikDirCur, _ikDirDes);
  mid.getWorldQuaternion(_ikQw).premultiply(_ikQd);
  mid.parent.getWorldQuaternion(_ikQp);
  _ikQl.copy(_ikQp).invert().multiply(_ikQw);
  mid.quaternion.slerp(_ikQl, w);
}
function _ikAlignFoot(chain, x, z, w) {
  const foot = chain.end, e = 0.55;
  _ikN.set(-(heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e), 1, -(heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e)).normalize();
  foot.updateWorldMatrix(true, false);
  const m = foot.matrixWorld;
  _ikUp.set(m.elements[4], m.elements[5], m.elements[6]).normalize();
  _ikQd.setFromUnitVectors(_ikUp, _ikN);
  const ang = 2 * Math.acos(Math.max(-1, Math.min(1, _ikQd.w)));
  const f = w * 0.7 * Math.min(1, 0.7 / Math.max(ang, 0.001));
  if (f < 0.01) return;
  foot.getWorldQuaternion(_ikQw).premultiply(_ikQd);
  foot.parent.getWorldQuaternion(_ikQp);
  _ikQl.copy(_ikQp).invert().multiply(_ikQw);
  foot.quaternion.slerp(_ikQl, f);
}
// Torso lean: rotates hips (60%) + chest (55%) toward an out-of-reach hand target so
// pickup/gate reaches stay natural instead of arm-only hyperextension. Runs on the
// post-mixer FK pose each frame (no drift); leg IK replants the feet afterwards.
function _ikLean(ik, target, w, cap = 0.62, deficit = 0) {
  if (!ik.hips || w <= 0.02) return 0;
  ik.hips.getWorldPosition(_ikHipsW); ik.chest.getWorldPosition(_ikChestW);
  _ikTorso.subVectors(_ikChestW, _ikHipsW);
  if (_ikTorso.lengthSq() < 1e-8) return 0;
  _ikTorso.normalize();
  _ikDir.subVectors(target, _ikHipsW).normalize();
  const ang = Math.acos(Math.max(-1, Math.min(1, _ikTorso.dot(_ikDir))));
  // deficit-aware: even when the FK torso already points at the target (ang~0 in lunges/bends),
  // extra pitch along the same axis still travels the shoulder closer (arc chord)
  const bend = Math.min(ang * 0.9 + Math.max(0, deficit) * 1.1, cap) * w;
  if (bend < 0.004) return bend;
  _ikAxis.crossVectors(_ikTorso, _ikDir);
  if (_ikAxis.lengthSq() < 0.004) { // torso already points at target (lunge/bend poses): pitch about the lateral axis instead
    ik.hips.getWorldQuaternion(_ikQw);
    _ikFwd.set(0, 0, 1).applyQuaternion(_ikQw); _ikFwd.y = 0;
    if (_ikFwd.lengthSq() > 1e-6) { _ikFwd.normalize(); _ikAxis.crossVectors(_ikTorso, _ikFwd); }
  }
  if (_ikAxis.lengthSq() < 1e-10) return bend;
  _ikAxis.normalize();
  _ikQd.setFromAxisAngle(_ikAxis, bend * 0.6);
  ik.hips.getWorldQuaternion(_ikQw).premultiply(_ikQd);
  ik.hips.parent.getWorldQuaternion(_ikQp);
  _ikQl.copy(_ikQp).invert().multiply(_ikQw);
  ik.hips.quaternion.copy(_ikQl);
  ik.hips.updateWorldMatrix(true, true);
  if (ik.chest && ik.chest !== ik.hips) {
    _ikQd.setFromAxisAngle(_ikAxis, bend * 0.55);
    ik.chest.getWorldQuaternion(_ikQw).premultiply(_ikQd);
    ik.chest.parent.getWorldQuaternion(_ikQp);
    _ikQl.copy(_ikQp).invert().multiply(_ikQw);
    ik.chest.quaternion.copy(_ikQl);
  }
  return bend;
}
function applyLimbIK(e, dt, t) {
  if (globalThis.__ikOff) return; // debug/perf A-B switch (harness probes)
  const rig = e.rig, cfg = rig.cfg, ik = rig.ik;
  if (!ik) return;
  rig.debug = rig.debug || {};
  const st = e.netState || 'idle';
  const dead = e.downed || e.dead;
  const wLegT = (!dead && e.grounded !== false && !e.swimming && (e.swimBlend || 0) < 0.4) ? 1 : 0;
  ik.wLeg = dampF(ik.wLeg || 0, wLegT, 12, dt);
  // staff carry->cast tilt: angle the shaft across the body while casting so the off-hand can steady it
  // (measured: -1.05 rad about weapon X brings the shaft within arm reach of the casting hand)
  if (rig.weaponR && (cfg.weaponR === 'staff' || cfg.weaponR === 'wand') && rig.weaponR.userData.baseQ) {
    _ikQp.copy(rig.weaponR.userData.baseQ);
    if (st === 'cast') _ikQp.multiply(_ikQd.setFromAxisAngle(_ikX, -0.95));
    rig.weaponR.quaternion.slerp(_ikQp, Math.min(1, dt * 8));
  }
  // ── hand target selection ──
  let tL = null, wLdes = 0, tR = null, wRdes = 0, leanCapL = 0, leanCapR = 0.85; // lean only toward world targets (gather); body-relative targets are torso-invariant
  if (!dead && cfg.twoHandedGrip && rig.weaponR && WEAPON_GRIP2[cfg.weaponR]) {
    _ikT.set(...WEAPON_GRIP2[cfg.weaponR]);
    rig.weaponR.localToWorld(_ikT);
    tL = _ikT.clone(); wLdes = (st === 'attack') ? 0.6 : 0.85; // two-handed hold maintained through the swing
    rig.debug.grip2 = tL;
  }
  // facing (skeleton-derived; used by poles/anchors below)
  if (ik.hips) ik.hips.getWorldPosition(_ikHipsW);
  else _ikHipsW.copy(e.group.position);
  _ikFwd.set(0, 0, 1).applyQuaternion(e.group.quaternion); _ikFwd.y = 0;
  if (_ikFwd.lengthSq() < 1e-6) _ikFwd.set(0, 0, 1); else _ikFwd.normalize();
  _ikRight.set(_ikFwd.z, 0, -_ikFwd.x); // anatomical left when facing +Z local (poles/anchors only; symmetric use)
  if (ik.chest) ik.chest.getWorldPosition(_ikChestW); else _ikChestW.copy(_ikHipsW);
  if (!tL && cfg.weaponL === 'shield_round' && ik.arm.l && (st === 'idle' || st === 'walk' || st === 'run')) {
    const hs = (cfg.height || 1.7) / 1.7;
    ik.arm.l.root.getWorldPosition(_ikT);
    _ikUp.subVectors(_ikT, _ikChestW); _ikUp.y = 0;
    if (_ikUp.lengthSq() > 1e-6) _ikUp.normalize(); else _ikUp.copy(_ikRight).multiplyScalar(-1);
    tL = _ikChestW.clone().addScaledVector(_ikFwd, 0.36 * hs).addScaledVector(_ikUp, 0.3 * hs);
    tL.y = _ikChestW.y - 0.06 * hs;
    wLdes = 0.55;
    rig.debug.shieldGuard = tL;
  }
  if (!tL && (cfg.weaponR === 'staff' || cfg.weaponR === 'wand') && st === 'cast' && rig.weaponR) {
    _ikT.set(0, 0.3, 0); // shaft point a hand's breadth above the grip (where the tilted shaft crosses the casting hand)
    rig.weaponR.localToWorld(_ikT);
    tL = _ikT.clone(); wLdes = 0.8;
    rig.debug.staffShaft = tL;
  }
  if (!dead && st === 'gather' && ik.arm.r) {
    let best = null, bd = 3.4;
    if (latest && latest.nodes) for (const nd of latest.nodes) {
      if (!nd.available) continue;
      const d = Math.hypot(nd.x - e.group.position.x, nd.z - e.group.position.z);
      if (d < bd) { bd = d; best = nd; }
    }
    let gateV = null, gd = 3.4;
    for (const dg of DUNGEONS) {
      const gt = dg.gate, gx = gt.x + gt.w / 2 + 0.9, gz = gt.z;
      const d = Math.hypot(gx - e.group.position.x, gz - e.group.position.z);
      if (d < gd) { gd = d; gateV = [gx, heightAt(gx, gz) + 0.85, gz]; } // winch crank at waist height (reachable while bent at the gate base)
    }
    if (gateV && gd < bd) tR = new THREE.Vector3(...gateV);
    else if (best) tR = new THREE.Vector3(best.x, heightAt(best.x, best.z) + 0.35, best.z);
    else { tR = e.group.position.clone().addScaledVector(_ikFwd, 0.72); tR.y = heightAt(tR.x, tR.z) + 0.18; }
    wRdes = 0.9;
    rig.debug.handR = tR;
  }
  if (!tL) rig.debug.handL = null;
  ik.wHandL = dampF(ik.wHandL || 0, dead ? 0 : wLdes, 10, dt);
  ik.wHandR = dampF(ik.wHandR || 0, dead ? 0 : wRdes, 10, dt);
  if (ik.wLeg < 0.02 && ik.wHandL < 0.02 && ik.wHandR < 0.02) return;
  rig.model.updateWorldMatrix(true, true);
  if (ik.hips) ik.hips.getWorldPosition(_ikHipsW);
  if (ik.chest) ik.chest.getWorldPosition(_ikChestW);
  // ── torso lean toward hand targets beyond arm reach (pickup / gate) ──
  let lean = 0;
  for (const [side, target, wgt, cap] of [['l', tL, ik.wHandL, leanCapL], ['r', tR, ik.wHandR, leanCapR]]) {
    const arm = ik.arm[side];
    if (!arm || !target || wgt < 0.02) continue;
    arm.root.getWorldPosition(_ikT);
    const shDist = _ikT.distanceTo(target), reach95 = (arm.l1 + arm.l2) * 0.95;
    if (shDist > reach95) {
      lean = Math.max(lean, _ikLean(ik, target, wgt, cap, shDist - reach95));
      rig.model.updateWorldMatrix(true, true);
      if (ik.hips) ik.hips.getWorldPosition(_ikHipsW);
      if (ik.chest) ik.chest.getWorldPosition(_ikChestW);
    }
  }
  rig.debug.lean = lean;
  // ── feet ──
  if (ik.wLeg >= 0.02) {
    for (const s of ['l', 'r']) {
      const leg = ik.leg[s]; if (!leg) continue;
      leg.end.getWorldPosition(_ikT);
      const tx = _ikT.x, tz = _ikT.z;
      let ty = heightAt(tx, tz) + leg.off;
      const clear = _ikT.y - ty;
      ty = clamp(ty, _ikT.y - 0.45, _ikT.y + 0.4);
      let w = ik.wLeg;
      if (clear > 0.22) w *= clamp(1 - (clear - 0.22) / 0.4, 0, 1);
      if (w < 0.02) continue;
      _ikPole.copy(_ikHipsW).addScaledVector(_ikFwd, 1.1).addScaledVector(_ikRight, s === 'l' ? 0.3 : -0.3);
      _ikAimChain(leg, _ikT.set(tx, ty, tz), _ikPole, w);
      _ikAlignFoot(leg, tx, tz, w);
      rig.debug['foot' + s] = { clear, ty };
    }
  }
  // ── hands ──
  for (const [side, target, wgt] of [['l', tL, ik.wHandL], ['r', tR, ik.wHandR]]) {
    const arm = ik.arm[side];
    if (!arm || !target || wgt < 0.02) continue;
    // scapula protraction: roll the shoulder toward the target (<=9cm, absolute from bind pose — no drift)
    if (arm.bindPos && arm.root.parent) {
      arm.root.getWorldPosition(_ikT);
      const deficit = _ikT.distanceTo(target) - (arm.l1 + arm.l2);
      const amt = Math.max(0, Math.min(0.09, deficit * 0.6)) * wgt;
      arm.scap = dampF(arm.scap || 0, amt, 10, dt);
      if (arm.scap > 0.001) {
        _ikDir.subVectors(target, _ikT).normalize();
        arm.root.parent.getWorldQuaternion(_ikQp).invert();
        _ikDir.applyQuaternion(_ikQp);
        arm.root.position.copy(arm.bindPos).addScaledVector(_ikDir, arm.scap);
        arm.root.updateWorldMatrix(true, true);
      } else if (!arm.root.position.equals(arm.bindPos)) arm.root.position.copy(arm.bindPos);
    }
    arm.root.getWorldPosition(_ikT);
    _ikUp.subVectors(_ikT, _ikChestW); _ikUp.y = 0;
    if (_ikUp.lengthSq() > 1e-6) _ikUp.normalize(); else _ikUp.copy(_ikRight).multiplyScalar(side === 'l' ? -1 : 1);
    _ikPole.copy(_ikT).addScaledVector(_ikFwd, -0.8).addScaledVector(_ikUp, 0.5);
    _ikPole.y -= 0.9;
    _ikAimChain(arm, target, _ikPole, wgt);
    rig.debug['hand' + side.toUpperCase()] = target;
  }
}

function animateRigMonster(e, dt, t) {
  const rig = e.rig, cfg = rig.cfg;
  const st = e.rawState || e.netState || 'idle';
  if (e.animSeed === undefined) e.animSeed = e.animT || 0;
  const entered = st !== e.lastState;
  const busy = rigUpdateOnce(e, dt);
  if (e.dead) {
    if (rig.loco !== '__dead') { rigPlayOnce(e, cfg.deathClip || 'Death', 0.1, true); rig.loco = '__dead'; }
  } else if (!busy) {
    if ((entered && (st === 'attack' || st === 'windup'))) {
      rigPlayOnce(e, cfg.atkClip, 0.06);
    } else {
      const table = cfg.locoTable || [['Idle', 0.5, 1], ['Walk', 0.5, 3.2], ['Run', 3.2, 1e9]];
      const sp = e.speedNow || 0;
      let clip = 'Idle', rate = 1;
      for (const [c, lo, hi] of table) if (sp >= lo && sp < hi) { clip = c; rate = lo > 0.4 ? clamp(sp / (lo * 1.7), 0.7, 1.4) : 1; break; }
      if (!rig.actions[clip]) clip = Object.keys(rig.actions)[0];
      rigSetLoco(e, clip, rate, dt);
    }
  }
  rig.mixer.update(dt);
  rigTickStops(e, dt);
  rigApplyFlash(e);
  if (cfg.hover) {
    const hov = e.dead ? 0.1 : cfg.hover;
    rig.wrap.position.y = hov + Math.sin(t * 2.2 + (e.animSeed || 0)) * 0.07;
  }
  const dr = rig.dress;
  if (dr && !e.dead) {
    if (dr.crystalMat) dr.crystalMat.emissiveIntensity = 2.1 + Math.sin(t * 3.1 + (e.animSeed || 0)) * 0.8;
    if (dr.crackMat) dr.crackMat.emissiveIntensity = 2.2 + Math.sin(t * 5.3 + (e.animSeed || 0)) * 0.5;
    if (dr.scorchMat) dr.scorchMat.opacity = 0.26 + Math.sin(t * 4.3 + (e.animSeed || 0)) * 0.1;
    if (dr.cape) dr.cape.rotation.x = 0.16 + Math.sin(t * 2.7 + (e.animSeed || 0)) * 0.05 - Math.min(0.14, (e.speedNow || 0) * 0.03);
    if (dr.wisps) dr.wisps.forEach((w, i) => { const a = t * 1.7 + i * 1.7; w.position.set(Math.cos(a) * 0.85, 1.0 + Math.sin(t * 2.3 + i * 2.1) * 0.25, Math.sin(a) * 0.85); });
  }
  e.lastState = st;
}
function animateRigPet(e, dt, t) {
  const rig = e.rig, cfg = rig.cfg;
  if (e.downed) {
    if (rig.loco !== '__dead') { rigPlayOnce(e, cfg.deathClip || 'Death', 0.15, true); rig.loco = '__dead'; }
  } else if (rig.hold) {
    rig.hold = false;
    if (rig.once && rig.actions[rig.once]) rig.actions[rig.once].fadeOut(0.15);
    rig.once = null; rig.loco = '';
    rig.mixer.update(dt);
  } else if (!rigUpdateOnce(e, dt)) {
    const sp = e.speedNow || 0;
    if (e.wantAtk && cfg.atkClip && rig.actions[cfg.atkClip]) { e.wantAtk = false; rigPlayOnce(e, cfg.atkClip, 0.08); }
    else if (e.wantCall && cfg.callClip && rig.actions[cfg.callClip]) { e.wantCall = false; rigPlayOnce(e, cfg.callClip, 0.12); }
    else if (cfg.altIdle && sp < 0.4 && rig.actions[cfg.altIdle]) {
      rig.idleT = (rig.idleT || 0) + dt;
      if (rig.idleT > 9) { rig.idleT = 0; rigPlayOnce(e, cfg.altIdle, 0.4); }
      else rigSetLoco(e, cfg.locoTable ? cfg.locoTable[0][0] : 'Idle', 1, dt);
    } else if (cfg.locoTable) {
      rig.idleT = 0;
      let clip = cfg.locoTable[cfg.locoTable.length - 1][0], rate = 1;
      for (const [n, lo, hi] of cfg.locoTable) { if (sp >= lo && sp < hi) { clip = n; rate = sp < 0.4 ? 1 : clamp(sp / ((lo + hi) / 2 || 1), 0.8, 1.3); break; } }
      rigSetLoco(e, rig.actions[clip] ? clip : cfg.locoTable[0][0], rate, dt);
    } else {
      const clip = sp < 0.4 ? 'Idle' : sp < 3.2 ? 'Walk' : 'Gallop';
      rigSetLoco(e, rig.actions[clip] ? clip : 'Idle', sp < 0.4 ? 1 : clamp(sp / (sp < 3.2 ? 1.8 : 4.2), 0.7, 1.35), dt);
    }
  }
  rig.mixer.update(dt);
  rigTickStops(e, dt);
  rigApplyFlash(e);
}

// ───────────────────────── companion animals ─────────────────────────
function makeAnimal(kind) {
  const g = new THREE.Group();
  const bodyG = new THREE.Group(); g.add(bodyG);
  const legs = [], ears = [];
  let tail = null, wings = null, headG = null, glow = null, antlers = null;
  const cfg = {
    fox:    { len: 0.95, h: 0.62, leg: 0.42, fur: 0xd87838, belly: 0xf2e3cc, ear: 'point', tail: 'bushy', snout: 0.26 },
    wolf:   { len: 1.25, h: 0.85, leg: 0.58, fur: 0x7a7f8c, belly: 0xb8bcc4, ear: 'point', tail: 'bushy', snout: 0.34 },
    hound:  { len: 1.15, h: 0.78, leg: 0.55, fur: 0x8a6238, belly: 0xc4a878, ear: 'flop',  tail: 'thin',  snout: 0.32 },
    cat:    { len: 0.72, h: 0.48, leg: 0.34, fur: 0x3a3348, belly: 0x5d5470, ear: 'point', tail: 'thin',  snout: 0.16 },
    deer:   { len: 1.2,  h: 0.95, leg: 0.78, fur: 0xb08a5e, belly: 0xe0c8a0, ear: 'point', tail: 'stub',  snout: 0.28 },
    owl:    { len: 0.5,  h: 0.62, leg: 0.22, fur: 0x8a6a4a, belly: 0xd8c4a4, ear: 'tuft',  tail: 'stub',  snout: 0.12 },
    spirit: { len: 0.9,  h: 0.7,  leg: 0.3,  fur: 0x9ad4ff, belly: 0xd8f0ff, ear: 'point', tail: 'wisp',  snout: 0.22 },
  }[kind];
  const furM = kind === 'spirit'
    ? new THREE.MeshStandardMaterial({ color: cfg.fur, transparent: true, opacity: 0.72, roughness: 0.3, emissive: 0x6ab8ff, emissiveIntensity: 1.1 })
    : mat(cfg.fur, 0.92);
  const bellyM = kind === 'spirit' ? furM : mat(cfg.belly, 0.95);
  const darkM = mat(0x2c241c, 0.7);
  const bodyY = cfg.leg + cfg.h * 0.42;
  if (kind === 'owl') {
    // upright perched body
    const b = new THREE.Mesh(blobGeo(cfg.h * 0.52, 1, 0.1, 3.3), furM);
    b.position.y = bodyY + 0.08; b.scale.set(1, 1.25, 0.9); b.castShadow = true; bodyG.add(b);
    const ch = new THREE.Mesh(blobGeo(cfg.h * 0.4, 1, 0.1, 4.1), bellyM);
    ch.position.set(0, bodyY + 0.02, cfg.len * 0.24); ch.scale.set(0.85, 1.2, 0.6); bodyG.add(ch);
    headG = new THREE.Group(); headG.position.set(0, bodyY + cfg.h * 0.52, cfg.len * 0.12); bodyG.add(headG);
    const hd = new THREE.Mesh(blobGeo(cfg.h * 0.42, 1, 0.12, 5.2), furM); hd.castShadow = true; headG.add(hd);
    const faceM = mat(0xe8dcc0, 0.9);
    for (const sx of [-1, 1]) {
      const disc = new THREE.Mesh(new THREE.CircleGeometry(cfg.h * 0.2, 12), faceM);
      disc.position.set(sx * cfg.h * 0.17, 0.02, cfg.h * 0.36); headG.add(disc);
      const eye = sph(cfg.h * 0.1, mat(0x201408, 0.25, 0, 0xff9a2a, 0.9), sx * cfg.h * 0.17, 0.04, cfg.h * 0.4, headG, 8, 6);
      eye.castShadow = false;
    }
    cone(0.07, 0.14, mat(0xd8a83c, 0.5), 0, -cfg.h * 0.1, cfg.h * 0.4, headG, 6).rotation.x = Math.PI / 2 + 0.5;
    for (const sx of [-1, 1]) {
      const tuft = cone(0.07, 0.28, furM, sx * cfg.h * 0.3, cfg.h * 0.42, 0, headG, 5);
      tuft.rotation.z = -sx * 0.3; ears.push(tuft);
    }
    wings = [];
    for (const sx of [-1, 1]) {
      const wg = new THREE.Group(); wg.position.set(sx * cfg.h * 0.42, bodyY + cfg.h * 0.3, 0); bodyG.add(wg);
      const wm = new THREE.Mesh(blobGeo(cfg.h * 0.34, 1, 0.2, sx * 2 + 6), furM);
      wm.position.set(sx * cfg.h * 0.3, -cfg.h * 0.28, -cfg.len * 0.08); wm.scale.set(0.45, 1.25, 1.1); wm.castShadow = true; wg.add(wm);
      wings.push(wg);
    }
    for (const sx of [-1, 1]) cyl(0.03, 0.035, cfg.leg, mat(0xd8a83c, 0.6), sx * 0.09, cfg.leg / 2, 0.05, bodyG, 6);
  } else {
    // quadruped body: chest + hips + belly blend
    const bodyRad = cfg.h * 0.52;
    const chest = new THREE.Mesh(blobGeo(bodyRad, 1, 0.14, 1.3), furM);
    chest.position.set(0, bodyY, cfg.len * 0.26); chest.castShadow = true; bodyG.add(chest);
    const hips = new THREE.Mesh(blobGeo(bodyRad * 0.94, 1, 0.14, 2.6), furM);
    hips.position.set(0, bodyY + 0.02, -cfg.len * 0.3); hips.castShadow = true; bodyG.add(hips);
    const mid = cyl(bodyRad * 0.88, bodyRad * 0.9, cfg.len * 0.62, furM, 0, bodyY, -cfg.len * 0.02, bodyG, 12);
    mid.rotation.x = Math.PI / 2;
    const bel = new THREE.Mesh(blobGeo(bodyRad * 0.8, 1, 0.12, 4.4), bellyM);
    bel.position.set(0, bodyY - bodyRad * 0.3, cfg.len * 0.05); bel.scale.set(0.9, 0.75, 1.3); bodyG.add(bel);
    // neck + head
    headG = new THREE.Group();
    const neckTop = kind === 'deer' ? bodyY + cfg.h * 0.55 : bodyY + cfg.h * 0.3;
    headG.position.set(0, neckTop, cfg.len * 0.48);
    bodyG.add(headG);
    const neck = cyl(bodyRad * 0.55, bodyRad * 0.78, (neckTop - bodyY) + bodyRad * 0.7, furM, 0, -(neckTop - bodyY) / 2 - 0.05, -cfg.len * 0.1, headG, 10);
    neck.rotation.x = kind === 'deer' ? -0.5 : -0.9;
    const skullR = kind === 'cat' ? 0.21 : bodyRad * 0.62;
    const skull = new THREE.Mesh(blobGeo(skullR, 1, 0.12, kind.length * 1.7), furM);
    skull.castShadow = true; headG.add(skull);
    const snout = new THREE.Mesh(blobGeo(skullR * 0.55, 1, 0.12, kind.length + 2), bellyM);
    snout.position.set(0, -skullR * 0.18, skullR * 1.05); snout.scale.set(1, 0.8, 1.5); headG.add(snout);
    const nose = sph(skullR * 0.22, mat(0x1c1410, 0.35), 0, -skullR * 0.08, skullR * 1.72, headG, 7, 6);
    nose.scale.set(1.25, 0.8, 0.7);
    const eyeCol = kind === 'cat' ? 0x7aff9a : kind === 'spirit' ? 0xbfe8ff : 0x2a1a0e;
    for (const sx of [-1, 1]) {
      const eye = sph(skullR * 0.17, mat(eyeCol, 0.25, 0, eyeCol, kind === 'cat' || kind === 'spirit' ? 1.4 : 0.12), sx * skullR * 0.52, skullR * 0.28, skullR * 0.78, headG, 8, 6);
      eye.castShadow = false;
      if (cfg.ear === 'point') {
        const ear = cone(skullR * 0.34, skullR * 0.85, furM, sx * skullR * 0.52, skullR * 0.95, -skullR * 0.1, headG, 5);
        ear.rotation.z = -sx * 0.18; ears.push(ear);
        const inner = cone(skullR * 0.18, skullR * 0.5, bellyM, sx * skullR * 0.52, skullR * 0.9, skullR * 0.08, headG, 5);
        inner.rotation.z = -sx * 0.18; inner.castShadow = false;
      } else if (cfg.ear === 'flop') {
        const ear = new THREE.Mesh(blobGeo(skullR * 0.3, 1, 0.16, sx * 3 + 3), furM);
        ear.position.set(sx * skullR * 0.72, skullR * 0.25, 0); ear.scale.set(0.5, 1.5, 0.85); ear.castShadow = true; headG.add(ear); ears.push(ear);
      }
    }
    if (kind === 'deer') {
      antlers = new THREE.Group(); headG.add(antlers);
      const antM = mat(0xcbb894, 0.85);
      for (const sx of [-1, 1]) {
        const ag = new THREE.Group(); ag.position.set(sx * skullR * 0.45, skullR * 0.85, -skullR * 0.15); antlers.add(ag);
        tubeMesh([[0, 0, 0], [sx * 0.09, 0.26, -0.05], [sx * 0.16, 0.5, -0.12]], 0.035, 0.014, antM, ag, 6, 6);
        tubeMesh([[sx * 0.1, 0.3, -0.06], [sx * 0.26, 0.42, 0.02]], 0.022, 0.008, antM, ag, 5, 5);
        tubeMesh([[sx * 0.15, 0.46, -0.1], [sx * 0.1, 0.66, -0.04]], 0.02, 0.007, antM, ag, 5, 5);
      }
    }
    // legs with hip pivots
    const legR = kind === 'cat' ? 0.045 : kind === 'deer' ? 0.06 : 0.075;
    for (const [lx, lz] of [[-bodyRad * 0.55, cfg.len * 0.3], [bodyRad * 0.55, cfg.len * 0.3], [-bodyRad * 0.55, -cfg.len * 0.32], [bodyRad * 0.55, -cfg.len * 0.32]]) {
      const hip = new THREE.Group(); hip.position.set(lx, bodyY - bodyRad * 0.2, lz); bodyG.add(hip);
      cyl(legR * 1.25, legR * 0.8, cfg.leg * 0.62, furM, 0, -cfg.leg * 0.3, 0, hip, 7);
      cyl(legR * 0.75, legR * 0.6, cfg.leg * 0.45, bellyM, 0, -cfg.leg * 0.78, 0.012, hip, 7);
      box(legR * 1.9, legR * 1.1, legR * 2.6, darkM, 0, -cfg.leg + bodyRad * 0.2, legR * 0.7, hip);
      legs.push(hip);
    }
    // tail
    tail = new THREE.Group(); tail.position.set(0, bodyY + bodyRad * 0.25, -cfg.len * 0.52); bodyG.add(tail);
    if (cfg.tail === 'bushy') {
      const tm = new THREE.Mesh(blobGeo(0.16, 1, 0.16, kind.length * 2.3), furM);
      tm.position.set(0, 0.12, -0.24); tm.scale.set(0.9, 0.9, 2.2); tm.castShadow = true; tail.add(tm);
      const tip = new THREE.Mesh(blobGeo(0.13, 1, 0.16, 7.7), bellyM);
      tip.position.set(0, 0.16, -0.48); tip.scale.set(0.85, 0.8, 1.4); tail.add(tip);
      tail.rotation.x = 0.5;
    } else if (cfg.tail === 'thin') {
      tubeMesh([[0, 0, 0], [0, 0.22, -0.16], [0, 0.42, -0.2]], 0.035, 0.012, furM, tail, 6, 6);
      if (kind === 'cat') tubeMesh([[0, 0.42, -0.2], [0.03, 0.58, -0.14]], 0.02, 0.008, furM, tail, 5, 5);
    } else if (cfg.tail === 'wisp') {
      const flameM = new THREE.MeshStandardMaterial({ color: 0x9ad4ff, emissive: 0x6ab8ff, emissiveIntensity: 2, transparent: true, opacity: 0.85, roughness: 0.4 });
      for (let i = 0; i < 3; i++) { const f = cone(0.09 - i * 0.02, 0.4, flameM, (i - 1) * 0.09, 0.22, -0.18 - i * 0.1, tail, 7); f.castShadow = false; }
      glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0x9ad4ff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
      glow.scale.set(2.6, 2.6, 1); glow.position.y = bodyY; g.add(glow);
    }
    if (kind === 'spirit') {
      // spirit legs trail into wisps instead of feet
      const wispM2 = new THREE.MeshStandardMaterial({ color: 0x9ad4ff, emissive: 0x6ab8ff, emissiveIntensity: 1.6, transparent: true, opacity: 0.8 });
      legs.forEach(hip => { const f = cone(0.06, 0.3, wispM2, 0, -cfg.leg - 0.05, 0, hip, 6); f.rotation.x = Math.PI; f.castShadow = false; });
    }
  }
  g.traverse(o => { if (o.isMesh) o.castShadow = o.castShadow || false; });
  return { group: g, bodyG, headG, legs, ears, tail, wings, antlers, glow };
}
const petEnts2 = petEnts;
function syncPets(list) {
  const seen = new Set();
  for (const pt of list) {
    seen.add(pt.id);
    let e = petEnts.get(pt.id);
    if (!e) {
      const parts = makeAnimal(pt.kind);
      e = entBase(parts, 1.15, pt.kind === 'owl' ? 2.1 : 1.6, 0x9ad4ff);
      e.kind = pt.kind; e.tx = pt.x; e.ty = pt.y; e.tz = pt.z; e.tyaw = pt.yaw;
      e.group.position.set(pt.x, pt.y, pt.z);
      e.bar.visible = !!pt.ownerId;
      scene.add(e.group);
      petEnts.set(pt.id, e);
      if (RIG_CFG[pt.kind]) attachRig(e, RIG_CFG[pt.kind]);
    }
    e.tx = pt.x; e.ty = pt.y; e.tz = pt.z; e.tyaw = pt.yaw;
    e.ownerId = pt.ownerId; e.mode = pt.mode; e.downed = pt.downed;
    e.hpRatio = pt.hp / pt.maxHp; e.flashNow = pt.flash;
    if (e.name !== pt.name || e.mode !== pt.mode) {
      e.name = pt.name; e.mode = pt.mode;
      const old = e.group.children.find(c => c.userData.petLabel);
      if (old) e.group.remove(old);
      const labelText = pt.name ? `${pt.name} · ${pt.mode}` : `wild ${pt.kind}`;
      const lab = nameSprite(labelText, pt.ownerId ? '#bfe4ff' : '#cfd4c8');
      lab.position.y = pt.kind === 'owl' ? 2.35 : 1.95;
      lab.scale.set(2.1, 0.46, 1);
      lab.userData.petLabel = true;
      if (!pt.ownerId) lab.material.opacity = 0.8;
      e.group.add(lab);
      if (e.bar) e.bar.visible = !!pt.ownerId;
    }
    if (e.bar) e.bar.visible = !!pt.ownerId && !pt.downed;
  }
  for (const [id, e] of petEnts) if (!seen.has(id)) { unregisterCloth(e.group); scene.remove(e.group); petEnts.delete(id); }
}
function animatePet(e, dt, t) {
  if (e.rig) { animateRigPet(e, dt, t); return; }
  if (e.animSeed === undefined) e.animSeed = e.animT || 0;
  e.animT += dt * (2 + clamp(e.speedNow / 3, 0, 1.6) * 5);
  const ph = e.animT, mb = clamp(e.speedNow / 3, 0, 1);
  if (e.downed) {
    e.group.rotation.z = dampF(e.group.rotation.z, 0.5, 6, dt);
    e.bodyG.position.y = dampF(e.bodyG.position.y, -0.16, 6, dt);
    if (e.headG) e.headG.rotation.x = dampF(e.headG.rotation.x, 0.5, 6, dt);
    return;
  }
  e.group.rotation.z = dampF(e.group.rotation.z, 0, 8, dt);
  e.bodyG.position.y = Math.abs(Math.sin(ph)) * 0.055 * mb + Math.sin(t * 2 + ph * 0.2) * 0.012;
  e.bodyG.rotation.x = Math.sin(ph * 2) * 0.03 * mb;
  if (e.legs.length) {
    const phases = [0, Math.PI, Math.PI, 0];
    e.legs.forEach((hip, i) => { hip.rotation.x = Math.sin(ph + phases[i] * 1.4) * 0.55 * mb; });
  }
  if (e.tail) {
    const wag = e.kind === 'cat' ? 0.14 : 0.3;
    e.tail.rotation.y = Math.sin(t * (e.kind === 'deer' ? 3.2 : 5.2) + ph) * wag * (0.5 + mb * 0.7);
    if (e.kind === 'spirit') e.tail.rotation.x = 0.4 + Math.sin(t * 3 + ph) * 0.22;
  }
  if (e.headG) {
    e.headG.rotation.y = Math.sin(t * 0.6 + e.animSeed * 3) * 0.22 * (1 - mb);
    e.headG.rotation.x = (e.kind === 'deer' ? -0.12 : 0.06) + Math.sin(ph * 2) * 0.05 * mb + (e.downed ? 0.5 : 0);
    if (e.kind === 'owl') e.headG.rotation.y = Math.sin(t * 0.9 + e.animSeed * 5) * 0.85 * (1 - mb * 0.6);
  }
  if (e.ears) e.ears.forEach((ear, i) => { ear.rotation.z += Math.sin(t * 3.1 + i * 2.2 + e.animSeed) * 0.0012; });
  if (e.wings) {
    const flap = e.speedNow > 1.2 ? Math.sin(t * 13 + e.animSeed * 4) * 0.75 : Math.sin(t * 1.7 + e.animSeed) * 0.06;
    e.wings[0].rotation.z = flap; e.wings[1].rotation.z = -flap;
  }
  if (e.glow) { const s = 2.4 + Math.sin(t * 3.4 + e.animSeed) * 0.35; e.glow.scale.set(s, s, 1); }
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
    const wantCls = CLASSES.includes(p.cls) ? p.cls : (p.id === selfId && CLASSES.includes(selClass) ? selClass : 'mage'); // server always sends a validated cls (P9.1); local fallback follows the picker, id%4 removed (P10)
    if (e.rigKey !== wantCls) {
      e.rigToken = (e.rigToken || 0) + 1;
      if (e.rig) { e.group.remove(e.rig.wrap); e.rig = null; }
      e.rigPending = false;
      for (const ch of e.group.children) { if (ch === e.bar || ch.isSprite) continue; ch.visible = true; }
      e.rigKey = wantCls;
    }
    if (!e.rig && !e.rigPending) attachRig(e, RIG_CFG[wantCls]);
    e.tx = p.x; e.ty = p.y; e.tz = p.z; e.tyaw = p.yaw; e.targetPitch = p.pitch;
    e.netState = p.anim; e.downed = p.downed; e.crouchNow = p.crouch; e.hpRatio = p.hp / p.maxHp;
    e.cyaw = p.cyaw; e.aiming = !!p.aiming; e.grounded = p.grounded; e.swimming = !!p.swimming;
    e.name = p.name; e.color = p.color;
    if (p.id === selfId) e.isSelf = true;
  }
  for (const [id, e] of playerEnts) if (!seen.has(id)) { unregisterCloth(e.group); scene.remove(e.group); playerEnts.delete(id); }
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
      if (m.elite) { e.group.scale.multiplyScalar(1.22); e.elite = true; }
      // burning flame sprite
      const fl = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xff8a3c, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
      fl.scale.set(2.4, 2.8, 1); fl.position.y = m.kind === 'thornback' ? 3.2 : 2.2; fl.visible = false;
      e.group.add(fl); e.flame = fl;
      scene.add(e.group);
      monsterEnts.set(m.id, e);
      attachRig(e, RIG_CFG[m.kind === 'thornback' ? 'triceratops' : m.kind === 'wraith' ? 'skeleton_mage' : 'skeleton_warrior']);
    }
    e.tx = m.x; e.ty = m.y; e.tz = m.z; e.tyaw = m.yaw;
    e.netState = m.state === 'windup' && m.kind === 'knight' ? 'cast' : m.state;
    e.rawState = m.state; e.dead = m.dead; e.flashNow = m.flash; e.hpRatio = m.hp / m.maxHp;
    e.elite = !!m.elite; e.poisoned = m.poisoned; e.rooted = m.rooted;
    e.burning = m.burning;
    if (e.flame) e.flame.visible = m.burning && !m.dead;
  }
  for (const [id, e] of monsterEnts) if (!seen.has(id)) { unregisterCloth(e.group); scene.remove(e.group); monsterEnts.delete(id); }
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
      attachRig(e, RIG_CFG.knight);
    }
    e.tx = gd.x; e.ty = gd.y; e.tz = gd.z; e.tyaw = gd.yaw;
    e.netState = gd.state === 'chase' ? 'chase' : 'walk'; e.dead = gd.dead; e.flashNow = gd.flash;
    e.hpRatio = gd.hp / gd.maxHp;
  }
  for (const [id, e] of guardEnts) if (!seen.has(id)) { unregisterCloth(e.group); scene.remove(e.group); guardEnts.delete(id); }
}
function makeNodeVisual(type) {
  const g = new THREE.Group();
  if (type === 'wood') {
    const logM = stdBark(), endM = texMat(ringsTex, 0xffffff, 0.95, { noBump: true });
    for (let i = 0; i < 3; i++) {
      const l = cyl(0.15, 0.17, 1.55, logM, (i - 1) * 0.34, 0.17 + (i === 1 ? 0.27 : 0), 0, g, 9);
      l.rotation.z = Math.PI / 2;
      const cap1 = new THREE.Mesh(new THREE.CircleGeometry(0.15, 10), endM);
      cap1.position.set((i - 1) * 0.34 + 0.78, l.position.y, 0); cap1.rotation.y = Math.PI / 2; g.add(cap1);
      const cap2 = cap1.clone(); cap2.position.x = (i - 1) * 0.34 - 0.78; cap2.rotation.y = -Math.PI / 2; g.add(cap2);
    }
    // axe resting in the top log (camp storytelling)
    const axe = new THREE.Group(); axe.position.set(0.1, 0.62, 0.1); axe.rotation.set(0.4, 0.3, 0.9); g.add(axe);
    cyl(0.025, 0.032, 0.75, stdWood(0x86623c), 0, 0.2, 0, axe, 7);
    const head = box(0.26, 0.16, 0.045, mat(0x9aa2b5, 0.35, 0.85), 0.1, 0.52, 0, axe); head.rotation.z = -0.2;
  } else if (type === 'berry') {
    const leafM = mat(0x3f8a44, 1);
    for (let i = 0; i < 3; i++) {
      const b = new THREE.Mesh(blobGeo(0.48, 1, 0.16, i * 2.7), leafM);
      b.position.set((i - 1) * 0.42, 0.45 + (i === 1 ? 0.22 : 0), (rand() - .5) * 0.5);
      b.castShadow = true; g.add(b);
    }
    const berryM = mat(0xe83c5e, 0.45, 0, 0x88102c, 0.8);
    for (let i = 0; i < 9; i++) {
      const a = rand() * 6.28, r = 0.35 + rand() * 0.45;
      sph(0.085, berryM, Math.cos(a) * r, 0.5 + rand() * 0.5, Math.sin(a) * r, g, 8, 6);
    }
    cyl(0.05, 0.08, 0.3, stdBark(), 0, 0.12, 0, g, 7);
  } else if (type === 'herb') {
    const bladeM = mat(0x67e0a8, 0.55, 0, 0x1e9a5e, 1.2);
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2;
      tubeMesh([[Math.cos(a) * 0.06, 0, Math.sin(a) * 0.06], [Math.cos(a) * 0.2, 0.38, Math.sin(a) * 0.2], [Math.cos(a) * 0.34, 0.62, Math.sin(a) * 0.34]], 0.035, 0.008, bladeM, g, 6, 8);
    }
    const heart = new THREE.Mesh(new THREE.OctahedronGeometry(0.14), mat(0x9affc4, 0.3, 0.2, 0x2aff8a, 2.2));
    heart.scale.y = 1.6; heart.position.y = 0.42; g.add(heart);
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0x5effb0, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
    spr.scale.set(1.7, 1.7, 1); spr.position.y = 0.5; g.add(spr);
  } else if (type === 'crystal' || type === 'questCrystal') {
    const quest = type === 'questCrystal';
    const cm = mat(quest ? 0xffd98a : 0x7ad4ff, 0.22, 0.3, quest ? 0xffb33c : 0x2a7ab8, 2.2);
    const base = new THREE.Mesh(blobGeo(0.55, 1, 0.2, 8.8, 0.4), texMat(stoneTex, 0x8f897c, 1, { flat: true }));
    base.position.y = 0.18; base.castShadow = true; g.add(base);
    const n = quest ? 4 : 3;
    for (let i = 0; i < n; i++) {
      const c = new THREE.Mesh(new THREE.OctahedronGeometry(quest ? 0.48 : 0.38), cm);
      c.position.set((rand() - .5) * 0.7, 0.5 + i * 0.24, (rand() - .5) * 0.7);
      c.scale.y = 1.8;
      c.rotation.set((rand() - .5) * 0.7, rand() * 3, (rand() - .5) * 0.7);
      c.castShadow = true; g.add(c);
    }
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: quest ? 0xffc46a : 0x6ac8ff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
    spr.scale.set(quest ? 3.4 : 2.4, quest ? 3.4 : 2.4, 1); spr.position.y = 0.9; g.add(spr);
    g.userData.spin = true;
  } else if (type === 'metal') {
    const rm = texMat(stoneTex, 0x9aa0b0, 0.7, { flat: true, metal: 0.35 });
    for (let i = 0; i < 3; i++) {
      const r = new THREE.Mesh(blobGeo(0.42, 1, 0.22, i * 2.2, 0.3), rm);
      r.position.set((rand() - .5) * 0.8, 0.26, (rand() - .5) * 0.8);
      r.castShadow = true; g.add(r);
    }
    const goldM = mat(0xd8b47a, 0.3, 0.9, 0x664400, 0.5);
    for (let i = 0; i < 5; i++) {
      const ore = new THREE.Mesh(new THREE.OctahedronGeometry(0.11 + rand() * 0.08), goldM);
      ore.position.set((rand() - .5) * 0.9, 0.5 + rand() * 0.2, (rand() - .5) * 0.9);
      ore.scale.y = 0.6; g.add(ore);
    }
  } else if (type === 'cache') {
    box(1.05, 0.72, 1.0, stdWood(0x8a6a44), 0, 0.36, 0, g);
    const lid = cyl(0.5, 0.5, 1.05, stdWood(0x9a7a52), 0, 0.72, 0, g, 12); lid.rotation.x = Math.PI / 2;
    const ironM = mat(0x2e2c38, 0.5, 0.7);
    for (const sx of [-0.34, 0.34]) box(0.1, 0.78, 1.04, ironM, sx, 0.38, 0, g);
    box(0.22, 0.3, 0.06, mat(0xd8a83c, 0.35, 0.85), 0, 0.62, 0.53, g);
    sph(0.05, mat(0x2e2c38, 0.5, 0.7), 0, 0.55, 0.57, g, 8, 6);
  } else if (type === 'board') {
    const postM = stdWood(0x6e4f30);
    for (const sx of [-0.85, 0.85]) cyl(0.07, 0.09, 2.3, postM, sx, 1.15, 0, g, 7);
    const panel = box(2.1, 1.25, 0.09, stdWood(0x9a7a52), 0, 1.55, 0, g);
    panel.rotation.x = -0.08;
    const roofB = box(2.4, 0.1, 0.55, stdWood(0x74563a), 0, 2.32, 0.08, g); roofB.rotation.x = 0.35;
    const paperM = mat(0xf2e6c8, 0.9);
    for (let i = 0; i < 3; i++) {
      const slip = box(0.44, 0.58, 0.03, paperM, -0.55 + i * 0.55, 1.5 + (i === 1 ? 0.12 : 0), 0.09, g);
      slip.rotation.z = (rand() - .5) * 0.16; slip.rotation.x = -0.08;
      box(0.3, 0.045, 0.015, mat(0x8a6a44, 0.9), -0.55 + i * 0.55, 1.66 + (i === 1 ? 0.12 : 0), 0.11, g);
    }
    const pinM = mat(0xc02a1e, 0.4, 0.4);
    for (let i = 0; i < 3; i++) sph(0.035, pinM, -0.55 + i * 0.55, 1.76 + (i === 1 ? 0.12 : 0), 0.12, g, 6, 5);
  } else if (type === 'essence') {
    const cm = mat(0xc49aff, 0.3, 0.2, 0x9a4aff, 2.2);
    for (let i = 0; i < 3; i++) {
      const c = new THREE.Mesh(new THREE.OctahedronGeometry(0.34 - i * 0.07), cm);
      c.scale.y = 1.6; c.position.set((i - 1) * 0.24, 0.5 + (i === 1 ? 0.18 : 0), (i % 2) * 0.16 - 0.08);
      c.rotation.set(rand() * .5, rand() * 3, 0); c.castShadow = true; g.add(c);
    }
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xb47aff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
    spr.scale.set(2.4, 2.4, 1); spr.position.y = 0.7; g.add(spr);
    g.userData.spin = true;
  } else if (type === 'water') {
    // ring of shore rocks + reeds at the pond edge (water itself is the pond mesh)
    const rockM = texMat(stoneTex, 0x9a958a, 1, { flat: true });
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2;
      const r = new THREE.Mesh(blobGeo(0.3, 0, 0.25, i * 1.9), rockM);
      r.position.set(Math.cos(a) * 1.0, 0.14, Math.sin(a) * 1.0);
      r.rotation.y = i * 2.1; r.castShadow = true; g.add(r);
    }
    const reedM = mat(0x4a7a3c, 0.9);
    for (let i = 0; i < 4; i++) {
      const a = 0.6 + i * 0.5, rx = Math.cos(a) * 1.35, rz = Math.sin(a) * 1.35;
      cyl(0.018, 0.028, 1.25, reedM, rx, 0.6, rz, g, 5);
      cyl(0.045, 0.05, 0.32, mat(0x6e4a2c, 0.9), rx, 1.15, rz, g, 7);
    }
  }
  return g;
}
const NODE_LABELS = { wood: '🪵 Gather wood', berry: '🫐 Gather berries', herb: '🌿 Gather glowherb', crystal: '💎 Gather aether crystal', questCrystal: '🔔 Recover Bell Crystal', metal: '⛏️ Mine iron ore', water: '💧 Drink & fill waterskin', cache: '🧰 Search supply cache (guards may notice!)', board: '📜 Read the contract board', essence: '🔮 Gather Hollow Essence' };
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
  if (type === 'meat') {
    const haunch = new THREE.Mesh(blobGeo(0.3, 1, 0.12, 2.4), mat(0xa84a3c, 0.75));
    haunch.position.y = 0.28; haunch.scale.set(1, 0.78, 1.35); haunch.castShadow = true; g.add(haunch);
    const bone = cyl(0.045, 0.045, 0.45, mat(0xe8e2d2, 0.7), 0.22, 0.46, 0.18, g, 7);
    bone.rotation.z = 0.9; bone.rotation.x = 0.3;
    sph(0.07, mat(0xe8e2d2, 0.7), 0.38, 0.56, 0.24, g, 7, 6);
    sph(0.06, mat(0xe8e2d2, 0.7), 0.3, 0.5, 0.16, g, 7, 6);
  } else if (type === 'hide') {
    const roll = cyl(0.15, 0.15, 0.72, mat(0xb08a5e, 0.95), 0, 0.18, 0, g, 10);
    roll.rotation.z = Math.PI / 2; roll.rotation.y = 0.4;
    const flap = box(0.55, 0.05, 0.5, mat(0xc09a6e, 0.95), 0.32, 0.06, 0.22, g);
    flap.rotation.y = 0.5;
  } else if (type === 'essence') {
    const cm = mat(0xc49aff, 0.3, 0.2, 0x9a4aff, 2.4);
    for (let i = 0; i < 3; i++) {
      const c = new THREE.Mesh(new THREE.OctahedronGeometry(0.3 - i * 0.06), cm);
      c.scale.y = 1.7; c.position.set((i - 1) * 0.2, 0.42 + (i === 1 ? 0.16 : 0), (i % 2) * 0.14 - 0.07);
      c.rotation.set(rand() * 0.4, rand() * 3, rand() * 0.4); c.castShadow = true; g.add(c);
    }
    g.userData.spin = true;
  } else {
    const gm = mat(0xd8b47a, 0.3, 0.9, 0x442a00, 0.3);
    for (let i = 0; i < 3; i++) {
      const c = new THREE.Mesh(new THREE.OctahedronGeometry(0.24 - i * 0.04), gm);
      c.scale.y = 0.75; c.position.set((i - 1) * 0.22, 0.3 + (i === 1 ? 0.14 : 0), (rand() - .5) * 0.2);
      c.rotation.y = rand() * 3; c.castShadow = true; g.add(c);
    }
    g.userData.spin = true;
  }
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
      const core = sph(st.scale * 0.4, mat(st.core, 0.35, 0, st.color, 3), 0, 0, 0, g, 10, 8);
      core.castShadow = false;
      const inner = sph(st.scale * 0.2, mat(0xffffff, 0.3, 0, st.core, 3.2), 0, 0, 0, g, 8, 6);
      inner.castShadow = false;
      // comet flame cone trailing behind (-Z after lookAt orientation)
      const flameM = new THREE.MeshBasicMaterial({ color: st.color, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false });
      const flame = new THREE.Mesh(new THREE.ConeGeometry(st.scale * 0.42, st.scale * 1.7, 10), flameM);
      flame.rotation.x = -Math.PI / 2; // apex toward -Z (backward)
      flame.position.z = -st.scale * 0.95;
      g.add(flame);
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
  if (e.rig) { animateRigHumanoid(e, dt, t); return; }
  if (e.baseScaleY === undefined) e.baseScaleY = e.group.scale.y;
  if (e.torsoBaseY === undefined) e.torsoBaseY = e.torso.position.y;
  if (e.animSeed === undefined) e.animSeed = e.animT || 0;
  const st = e.netState || 'idle';
  const speedN = clamp(e.speedNow / 5.2, 0, 1.55);
  const moving = (st === 'walk' || st === 'run' || st === 'chase') || e.speedNow > 0.6;
  e.moveBlend = dampF(e.moveBlend || 0, moving ? clamp(0.35 + speedN, 0, 1.25) : 0, 9, dt);
  const air = clamp(((e.vyNow || 0) > 1.2 ? 1 : 0) + (e.group.position.y > (e.ty || 0) + 0.4 ? 1 : 0), 0, 1);
  e.airBlend = dampF(e.airBlend || 0, air, 10, dt);
  const crouchT = (e.crouchNow || st === 'gather') ? 1 : 0;
  e.crouchBlend = dampF(e.crouchBlend || 0, crouchT, 10, dt);
  e.animT += dt * (2.4 + e.moveBlend * 6.2);
  const ph = e.animT;
  const mb = e.moveBlend * (1 - e.airBlend) * (1 - e.crouchBlend * 0.65);
  const sw = Math.sin(ph);
  // legs: thigh swing, knee drives through the swing phase, ankle settles
  e.legL.rotation.x = sw * 0.72 * mb - e.airBlend * 0.5 - e.crouchBlend * 0.55;
  e.legR.rotation.x = -sw * 0.72 * mb - e.airBlend * 0.15 - e.crouchBlend * 0.55;
  if (e.kneeL) e.kneeL.rotation.x = (Math.max(0, -Math.cos(ph)) * 0.95 + 0.06) * Math.max(mb, 0.001) + e.airBlend * 0.9 + e.crouchBlend * 0.8;
  if (e.kneeR) e.kneeR.rotation.x = (Math.max(0, Math.cos(ph)) * 0.95 + 0.06) * Math.max(mb, 0.001) + e.airBlend * 0.4 + e.crouchBlend * 0.8;
  if (e.ankleL) e.ankleL.rotation.x = -(e.legL.rotation.x + (e.kneeL ? e.kneeL.rotation.x : 0)) * 0.48;
  if (e.ankleR) e.ankleR.rotation.x = -(e.legR.rotation.x + (e.kneeR ? e.kneeR.rotation.x : 0)) * 0.48;
  // torso: bob, roll, breathing
  e.torso.position.y = e.torsoBaseY + Math.abs(Math.sin(ph)) * 0.05 * mb - e.crouchBlend * 0.2;
  e.torso.rotation.z = sw * 0.045 * mb;
  e.torso.scale.y = 1 + Math.sin(t * 1.7 + e.animSeed * 5) * 0.013 * (1 - mb);
  // arms: counter-swing with elbow flex
  e.armL.rotation.x = sw * 0.6 * mb - 0.1 - e.airBlend * 0.65 + e.crouchBlend * 0.25;
  e.armR.rotation.x = -sw * 0.6 * mb - 0.1 - e.airBlend * 0.65 + e.crouchBlend * 0.25;
  e.armL.rotation.z = 0.16 + e.airBlend * 0.55 + e.crouchBlend * 0.12;
  e.armR.rotation.z = -0.16 - e.airBlend * 0.55 - e.crouchBlend * 0.12;
  if (e.elbowL) e.elbowL.rotation.x = -0.34 - Math.max(0, sw) * 0.3 * mb - e.airBlend * 0.25;
  if (e.elbowR) e.elbowR.rotation.x = -0.34 - Math.max(0, -sw) * 0.3 * mb - e.airBlend * 0.25;
  e.torso.rotation.x = 0.06 * mb + e.crouchBlend * 0.22;
  e.torso.rotation.y = dampF(e.torso.rotation.y, 0, 7, dt);
  if (st === 'attack') {
    if (e.lastState !== 'attack') e.atkPhase = 0;
    e.atkPhase = Math.min(1, e.atkPhase + dt * 3.0);
    const p = e.atkPhase;
    const wind = p < 0.32 ? p / 0.32 : 0;
    const slash = (p >= 0.32 && p < 0.58) ? (p - 0.32) / 0.26 : 0;
    e.armR.rotation.x = -0.4 - wind * 1.95 + slash * 3.0;
    if (e.elbowR) e.elbowR.rotation.x = -0.55 - wind * 0.65 + slash * 0.8;
    e.armL.rotation.x = -0.35 - slash * 0.55;
    if (e.elbowL) e.elbowL.rotation.x = -0.55;
    e.torso.rotation.y = -wind * 0.38 + slash * 0.48;
    e.torso.rotation.x = -0.09 * wind + slash * 0.24 + e.crouchBlend * 0.1;
  } else if (st === 'cast') {
    const charge = 0.5 + 0.5 * Math.sin(t * 3.1 + e.animSeed);
    e.armR.rotation.x = -2.05 + Math.sin(t * 7 + e.animSeed) * 0.07;
    e.armR.rotation.z = -0.3;
    if (e.elbowR) e.elbowR.rotation.x = -0.45 - charge * 0.2;
    e.armL.rotation.x = -1.3;
    e.armL.rotation.z = 0.3;
    if (e.elbowL) e.elbowL.rotation.x = -0.25;
    if (e.handL) e.handL.rotation.x = -0.85;
    e.torso.rotation.x = -0.1;
    e.torso.rotation.y = 0.16;
    if (e.weapon && e.weapon.userData?.glow) e.weapon.userData.glow.material.opacity = 0.82 + charge * 0.18;
    if (e.weapon && e.weapon.userData?.orb) e.weapon.userData.orb.rotation.y += dt * 3.2;
  } else if (st === 'dodge') {
    // roll: whole-body curl pitched forward through the dodge window
    e.dodgePhase = Math.min(1, (e.dodgePhase || 0) + dt * 2.7);
    const curl = Math.sin(e.dodgePhase * Math.PI);
    e.group.rotation.x = curl * 0.85;
    e.torso.rotation.x = 0.55 * curl + 0.08;
    e.legL.rotation.x = -1.15 * curl; e.legR.rotation.x = -0.7 * curl;
    if (e.kneeL) e.kneeL.rotation.x = 1.5 * curl;
    if (e.kneeR) e.kneeR.rotation.x = 1.2 * curl;
    e.armL.rotation.x = -0.9 * curl; e.armR.rotation.x = -0.5 * curl;
    e.armL.rotation.z = 0.5 * curl; e.armR.rotation.z = -0.5 * curl;
  } else if (st === 'swim') {
    // breast-stroke paddle + flutter kick, torso leaned into the water
    const paddle = Math.sin(ph * 1.5);
    e.torso.rotation.x = 0.52;
    e.armL.rotation.x = -0.7 + paddle * 1.0;
    e.armR.rotation.x = -0.7 - paddle * 1.0;
    e.armL.rotation.z = 0.55; e.armR.rotation.z = -0.55;
    if (e.elbowL) e.elbowL.rotation.x = -0.5 - Math.max(0, paddle) * 0.5;
    if (e.elbowR) e.elbowR.rotation.x = -0.5 - Math.max(0, -paddle) * 0.5;
    e.legL.rotation.x = Math.sin(ph * 2.2) * 0.3;
    e.legR.rotation.x = Math.sin(ph * 2.2 + Math.PI) * 0.3;
    if (e.kneeL) e.kneeL.rotation.x = 0.28;
    if (e.kneeR) e.kneeR.rotation.x = 0.28;
  } else if (st === 'gather') {
    const scoop = Math.sin(t * 5.2 + e.animSeed);
    e.torso.rotation.x = 0.52;
    e.torso.rotation.y = scoop * 0.18;
    e.armR.rotation.x = -0.85 + scoop * 0.4;
    e.armL.rotation.x = -0.85 - scoop * 0.4;
    if (e.elbowR) e.elbowR.rotation.x = -0.45;
    if (e.elbowL) e.elbowL.rotation.x = -0.45;
  } else {
    if (e.handL) e.handL.rotation.x = dampF(e.handL.rotation.x, 0, 8, dt);
    if (e.weapon && e.weapon.userData?.glow) {
      const cur = e.weapon.userData.glow.material.opacity;
      e.weapon.userData.glow.material.opacity = dampF(cur, 0.55, 8, dt);
    }
  }
  // crouch squash + downed collapse + landing dip
  e.group.scale.y = (e.baseScaleY || 1) * (1 - e.crouchBlend * 0.2);
  if ((e.vyNow || 0) < -5) e.landT = 1;
  e.landT = Math.max(0, (e.landT || 0) - dt * 3);
  e.torso.position.y -= e.landT * e.landT * 0.15;
  if (st !== 'dodge') e.dodgePhase = 0;
  if (e.downed) {
    e.group.rotation.x = -Math.PI / 2.15;
    e.group.position.y = e.ty + 0.35;
    e.armL.rotation.x = 0.5; e.armR.rotation.x = 0.35;
  } else if (st !== 'dodge' && e.group.rotation.x !== 0) e.group.rotation.x = 0;
  // head: aim pitch, idle wander, blink
  e.headG.rotation.x = -(e.targetPitch || 0) * 0.45 + (st === 'cast' ? -0.1 : 0) + (st === 'swim' ? -0.38 : 0) + e.crouchBlend * 0.18;
  const wander = (1 - mb) * (st === 'idle' ? 1 : 0.35);
  let headYawT = Math.sin(t * 0.45 + e.animSeed * 7) * 0.3 * wander;
  if (e.aiming && e.cyaw !== undefined) {
    // look toward the aim direction, clamped relative to the BODY — body itself stays put
    let rel = e.cyaw - e.group.rotation.y;
    while (rel > Math.PI) rel -= Math.PI * 2; while (rel < -Math.PI) rel += Math.PI * 2;
    headYawT = clamp(rel * 0.75, -0.65, 0.65);
  }
  e.headG.rotation.y = dampF(e.headG.rotation.y, headYawT, 10, dt);
  e.headG.rotation.z = Math.sin(t * 0.7 + e.animSeed * 3) * 0.04 * (1 - mb);
  const blinkPh = (t + e.animSeed * 13.7) % 3.9;
  const blink = blinkPh < 0.12 ? 0.12 : 1;
  if (e.lidL) { for (const lid of [e.lidL, e.lidR]) { lid.scale.y = blink; lid.position.y = 0.004 - (1 - blink) * 0.02; } }
  else { if (e.eyeL) e.eyeL.scale.y = blink; if (e.eyeR) e.eyeR.scale.y = blink; }
  if (e.hairBack) e.hairBack.rotation.x = Math.sin(ph * 0.9 + 1.2) * 0.09 * (0.3 + mb) + mb * 0.16;
  e.lastState = st;
}
function animateMonster(e, dt, t) {
  if (e.rig) { animateRigMonster(e, dt, t); return; }
  const st = e.netState || 'idle';
  if (e.animSeed === undefined) e.animSeed = e.animT || 0;
  e.animT += dt * (2.4 + clamp(e.speedNow / 4, 0, 1.4) * 5);
  if (e.kind === 'thornback') {
    e.moveBlend = dampF(e.moveBlend || 0, e.speedNow > 0.5 ? 1 : 0, 7, dt);
    const mb = e.moveBlend, ph = e.animT;
    const phases = [0, Math.PI, Math.PI, 0]; // diagonal gait
    e.legs.forEach((hip, i) => {
      hip.rotation.x = Math.sin(ph + phases[i]) * 0.44 * (0.12 + mb * 0.88);
      if (e.knees && e.knees[i]) e.knees[i].rotation.x = (Math.max(0, -Math.cos(ph + phases[i])) * 0.55 + 0.04) * mb;
    });
    if (e.bodyMesh) e.bodyMesh.scale.y = 0.92 * (1 + Math.sin(t * 1.15 + e.animSeed * 5) * 0.016);
    if (st === 'attack' && e.lastState !== 'attack') e.atkPhase = 0;
    if (st === 'attack') e.atkPhase = Math.min(1, (e.atkPhase || 0) + dt * 1.7);
    const lunge = st === 'attack' ? Math.sin(clamp(e.atkPhase, 0, 1) * Math.PI) : 0;
    if (e.headG) {
      e.headG.position.y = 1.85 + Math.sin(ph * 0.5) * 0.05 * mb + Math.sin(t * 0.9 + e.animSeed) * 0.02 - lunge * 0.28;
      e.headG.position.z = 2.05 + lunge * 0.55 + (st === 'chase' ? 0.15 : 0);
      e.headG.rotation.x = st === 'attack' ? 0.12 + lunge * 0.42 : st === 'chase' ? 0.2 : Math.sin(t * 0.8 + e.animSeed) * 0.06;
      e.headG.rotation.y = Math.sin(t * 0.5 + e.animSeed * 2) * 0.08 * (1 - mb);
    }
    if (e.rawState === 'windup') { // pawing the ground before slam/charge — readable danger
      e.group.rotation.x = -0.06 + Math.sin(t * 9 + e.animSeed) * 0.02;
      if (e.headG) { e.headG.position.y = 1.62; e.headG.position.z = 1.78; e.headG.rotation.x = 0.34; }
      if (e.legs[0]) e.legs[0].rotation.x = -0.5 + Math.sin(t * 8) * 0.22;
      if (e.legs[3]) e.legs[3].rotation.x = 0.45 + Math.cos(t * 8) * 0.22;
    } else if (e.rawState === 'charging') {
      e.group.rotation.x = 0.09;
      if (e.headG) { e.headG.position.y = 1.72; e.headG.position.z = 2.25; }
    }
    if (e.jawG) e.jawG.rotation.x = lunge * 0.55 + (st === 'chase' ? 0.14 : 0) + (e.rawState === 'windup' ? 0.3 : 0) + Math.max(0, Math.sin(t * 0.7 + e.animSeed)) * 0.06;
    if (e.earL) e.earL.rotation.x = Math.sin(t * 1.3 + e.animSeed) * 0.09;
    if (e.earR) e.earR.rotation.x = Math.sin(t * 1.4 + e.animSeed + 2) * 0.09;
    if (e.tailSegs) e.tailSegs.forEach((seg, i) => { seg.rotation.y = Math.sin(t * 2.1 - i * 0.9 + e.animSeed) * (0.16 + i * 0.12) * (0.5 + mb * 0.8); });
    if (e.vines) e.vines.forEach((v, i) => { v.rotation.x = Math.sin(t * 1.8 + i * 1.7 + e.animSeed) * 0.16; v.rotation.z = Math.sin(t * 1.3 + i * 2.1) * 0.1; });
    e.group.rotation.x = lunge * 0.07;
  } else if (e.kind === 'wraith') {
    const casting = st === 'cast';
    if (e.hoverG) e.hoverG.position.y = Math.sin(t * 1.9 + e.animSeed * 4) * 0.13;
    if (e.robe) e.robe.rotation.y = Math.sin(t * 0.9 + e.animSeed) * 0.12;
    if (e.arms) {
      e.arms[0].rotation.x = casting ? -2.0 : -0.4 + Math.sin(t * 2.0 + e.animSeed) * 0.2;
      e.arms[1].rotation.x = casting ? -1.85 + Math.sin(t * 5 + e.animSeed) * 0.08 : -0.45 + Math.sin(t * 1.7 + 2 + e.animSeed) * 0.2;
      e.arms[0].rotation.z = casting ? 0.55 : 0.4;
      e.arms[1].rotation.z = casting ? -0.55 : -0.4;
    }
    if (e.elbows) {
      e.elbows[0].rotation.x = casting ? -0.35 : -0.25 + Math.sin(t * 1.4 + e.animSeed) * 0.1;
      e.elbows[1].rotation.x = casting ? -0.3 : -0.25 + Math.cos(t * 1.2 + e.animSeed) * 0.1;
    }
    if (e.fingerBases) e.fingerBases.forEach((fb, i) => { fb.rotation.x = casting ? -0.85 - Math.sin(t * 6 + i) * 0.1 : -0.25 + Math.sin(t * 2 + i * 1.3) * 0.15; });
    if (e.headG) {
      e.headG.rotation.z = Math.sin(t * 1.2 + e.animSeed) * 0.13;
      e.headG.rotation.x = casting ? 0.32 : 0.06 + Math.sin(t * 0.8 + e.animSeed) * 0.04;
      e.headG.rotation.y = Math.sin(t * 0.5 + e.animSeed * 2) * (casting ? 0.06 : 0.2);
    }
    if (e.coreG) {
      e.coreG.rotation.y += dt * (casting ? 3.2 : 1.1);
      e.coreG.scale.setScalar((casting ? 1.28 : 1) + Math.sin(t * (casting ? 7 : 3) + e.animSeed) * 0.12);
    }
    if (e.coreRings) { e.coreRings[0].rotation.x += dt * 1.7; e.coreRings[1].rotation.y -= dt * 2.3; }
    if (e.strips) e.strips.forEach((s2, i) => { s2.rotation.x = 0.12 + Math.sin(t * 2.3 + i * 1.9 + e.animSeed) * 0.2; });
    if (e.wisps) e.wisps.forEach((w2, i) => { w2.rotation.x = Math.sin(t * 1.6 + i * 2.1) * 0.35; w2.rotation.z = Math.cos(t * 1.3 + i * 1.4) * 0.3; });
  } else {
    animateHumanoid(e, dt, t);
    return;
  }
  e.lastState = st;
}
const projTmp = new THREE.Vector3();
function stepEntitiesPets(dt, t) {
  const k = 1 - Math.exp(-11 * dt);
  for (const e of petEnts.values()) {
    const px = e.group.position.x, pz = e.group.position.z;
    e.group.position.x += (e.tx - e.group.position.x) * k;
    e.group.position.z += (e.tz - e.group.position.z) * k;
    e.group.position.y += (e.ty - e.group.position.y) * k;
    e.speedNow = Math.hypot(e.group.position.x - px, e.group.position.z - pz) / Math.max(dt, 0.001);
    let dy = e.tyaw - e.group.rotation.y;
    while (dy > Math.PI) dy -= Math.PI * 2; while (dy < -Math.PI) dy += Math.PI * 2;
    e.group.rotation.y += dy * (1 - Math.exp(-10 * dt));
    if (!e.downed) animatePet(e, dt, t); else animatePet(e, dt, t);
    applyFlash(e, e.flashNow && !e.downed);
    if (e.bar) { setHpBar(e.bar, e.hpRatio); e.bar.lookAt(camera.position); }
  }
}
function stepEntities(dt, t) {
  const k = 1 - Math.exp(-11 * dt);
  for (const e of playerEnts.values()) {
    const px = e.group.position.x, pz = e.group.position.z;
    e.group.position.x += (e.tx - e.group.position.x) * k;
    e.group.position.z += (e.tz - e.group.position.z) * k;
    if (!e.downed) e.group.position.y += (e.ty - e.group.position.y) * k;
    e.speedNow = Math.hypot(e.group.position.x - px, e.group.position.z - pz) / Math.max(dt, 0.001);
    const vy = dt > 0 ? (e.ty - (e.prevTy ?? e.ty)) / dt : 0;
    e.prevTy = e.ty;
    e.vyNow = dampF(e.vyNow || 0, clamp(vy, -14, 14), 12, dt);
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
    const vy = dt > 0 ? (e.ty - (e.prevTy ?? e.ty)) / dt : 0;
    e.prevTy = e.ty;
    e.vyNow = dampF(e.vyNow || 0, clamp(vy, -14, 14), 12, dt);
    let dy = e.tyaw - e.group.rotation.y;
    while (dy > Math.PI) dy -= Math.PI * 2; while (dy < -Math.PI) dy += Math.PI * 2;
    e.group.rotation.y += dy * (1 - Math.exp(-9 * dt));
    if (e.dead && e.rig) {
      e.deadT = Math.min(1, e.deadT + dt * 0.9);
      animateRigMonster(e, dt, t); // death clip pose (no group tilt)
      if (e.bar) e.bar.visible = false;
    } else if (e.dead) {
      e.deadT = Math.min(1, e.deadT + dt * 0.9);
      e.group.rotation.x = -e.deadT * 1.35;
      e.group.position.y = e.ty - e.deadT * 0.6;
      if (e.bar) e.bar.visible = false;
    } else {
      e.deadT = 0; e.group.rotation.x = 0;
      animateMonster(e, dt, t);
      if (e.bar) setHpBar(e.bar, e.hpRatio);
    }
    if (!e.rig) applyFlash(e, e.flashNow && !e.dead);
    if (e.flame && e.flame.visible) { const f = 2.2 + Math.sin(t * 17 + e.animT) * 0.5; e.flame.scale.set(f, f * 1.2, 1); }
    if (e.bar) e.bar.lookAt(camera.position);
  }
  stepEntitiesPets(dt, t);
  for (const e of guardEnts.values()) {
    const px = e.group.position.x, pz = e.group.position.z;
    e.group.position.x += (e.tx - e.group.position.x) * k;
    e.group.position.z += (e.tz - e.group.position.z) * k;
    e.group.position.y += (e.ty - e.group.position.y) * k;
    e.speedNow = Math.hypot(e.group.position.x - px, e.group.position.z - pz) / Math.max(dt, 0.001);
    let dy = e.tyaw - e.group.rotation.y;
    while (dy > Math.PI) dy -= Math.PI * 2; while (dy < -Math.PI) dy += Math.PI * 2;
    e.group.rotation.y += dy * (1 - Math.exp(-12 * dt));
    if (e.dead && e.rig) {
      e.deadT = Math.min(1, e.deadT + dt * 1.1);
      animateRigHumanoid(e, dt, t);
    } else if (e.dead) {
      e.deadT = Math.min(1, e.deadT + dt * 1.1);
      e.group.rotation.x = -e.deadT * 1.4; e.group.position.y = e.ty - e.deadT * 0.4;
    } else { e.deadT = 0; e.group.rotation.x = 0; e.netState = e.speedNow > 3.4 ? 'chase' : e.netState; animateHumanoid(e, dt, t); }
    if (!e.rig) applyFlash(e, e.flashNow && !e.dead);
    if (e.bar) { setHpBar(e.bar, e.hpRatio); e.bar.lookAt(camera.position); }
  }
  for (const e of nodeEnts.values()) {
    if (e.group.userData.spin) { e.group.rotation.y += dt * 0.8; e.group.position.y = e.y + Math.sin(t * 2 + e.x) * 0.07; }
  }
  for (const e of dropEnts.values()) {
    e.group.rotation.y += dt * 1.6;
    e.group.position.y += Math.sin(t * 3 + e.group.position.x) * 0.0006;
  }
  for (const [pi, e] of projEnts.entries()) {
    const ahead = clamp((performance.now() - e.lastT) / 1000, 0, 0.09);
    e.group.position.set(e.tx + e.vx * ahead, e.ty + e.vy * ahead, e.tz + e.vz * ahead);
    const sp = Math.hypot(e.vx, e.vy, e.vz);
    if (sp > 1.2) {
      projTmp.set(e.group.position.x + e.vx, e.group.position.y + e.vy, e.group.position.z + e.vz);
      e.group.lookAt(projTmp);
    }
    const pulse = 1 + Math.sin(t * 26 + pi * 1.7) * 0.07;
    e.group.scale.setScalar(pulse);
    e.trailT -= dt;
    if (e.trailT <= 0) {
      e.trailT = 0.045;
      const st = PROJ_STYLE[e.element] || PROJ_STYLE.fire;
      spawnBurst(e.group.position.x, e.group.position.y, e.group.position.z, st.color, 3, 0.7, 0.32, 0.13, 0.5);
    }
  }
}

// ───────────────────────── day / night & atmosphere ─────────────────────────
const DAY_STOPS = [
  { t: 0.0, top: 0x0a1230, bot: 0x1c2a4e, fog: 0x141e38, sun: 0x8aa8e8, si: 0.35, hi: 0.32, amb: 0.5, fogD: 0.011, star: 1, lamp: 2.6, exp: 1.0 },
  { t: 0.23, top: 0x2c3e70, bot: 0xe8a06a, fog: 0x9a7a72, sun: 0xffb37a, si: 0.9, hi: 0.5, amb: 0.9, fogD: 0.009, star: 0.25, lamp: 1.8, exp: 1.08 },
  { t: 0.32, top: 0x5f9fd8, bot: 0xcfe4f2, fog: 0xbcd3e8, sun: 0xffe3b0, si: 2.95, hi: 0.95, amb: 1.0, fogD: 0.0048, star: 0, lamp: 0.4, exp: 1.16 },
  { t: 0.66, top: 0x5a9ad4, bot: 0xd4e8f0, fog: 0xc2d8e6, sun: 0xffdfae, si: 2.85, hi: 0.92, amb: 1.0, fogD: 0.005, star: 0, lamp: 0.4, exp: 1.14 },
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
  // ── regional atmosphere: snow north/frostmere, rain in vale & blackroot, haunted tints ──
  const snowy = focusZ < -78 || (focusX > 110 && focusZ < -110) || heightAt(focusX, focusZ) > 13;
  const dVale = Math.hypot(focusX + 185, focusZ - 175);
  const dBlack = Math.hypot(focusX + 195, focusZ + 40);
  const dHollow = Math.hypot(focusX + 170, focusZ + 185);
  const rainy = dVale < 62 || dBlack < 56;
  const fogTarget = cTmp1.copy(P.fog);
  if (rainy) fogTarget.lerp(new THREE.Color(0x6d7f8c), 0.5);
  if (dBlack < 56) fogTarget.lerp(new THREE.Color(0x42503f), 0.45);
  if (dHollow < 58) fogTarget.lerp(new THREE.Color(0x565a72), 0.42);
  scene.fog.color.lerp(fogTarget, 1 - Math.exp(-1.4 * dt));
  scene.fog.density = P.fogD + (snowy ? 0.0035 : 0) + (rainy ? 0.0022 : 0) + (dBlack < 56 ? 0.0016 : 0);
  rainPts.material.opacity = rainy ? 0.7 : 0;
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
  skyUniforms.sunDir.value.copy(dir);
  skyUniforms.sunCol.value.copy(P.sun).lerp(cTmp1.set(0xffffff), 0.35);
  if (cloudMat) { cloudMat.color.copy(P.bot).lerp(cTmp1.set(0xffffff), 0.55); cloudMat.emissive.copy(P.top); cloudMat.opacity = 0.55 + (1 - P.star) * 0.3; }
  sky.position.set(focusX, 0, focusZ);
  if (waterUniforms) waterUniforms.uTime.value = performance.now() * 0.001;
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
  ['hide', '🐂 Beast Hide', 'crafting'], ['essence', '🔮 Hollow Essence', 'spell crafting'], ['antidote', '🌿 Antidote', 'clears poison/bleed'],
];
const RECIPES = [
  { id: 'potion', name: '🧪 Healing Potion', cost: { herb: 1, crystal: 1 }, desc: 'Restores 50 HP (key 1)' },
  { id: 'tonic', name: '✨ Mana Tonic', cost: { herb: 1, berry: 1 }, desc: 'Restores 60 mana (key 4)' },
  { id: 'meal', name: '🍲 Cooked Meal', cost: { meat: 1, herb: 1 }, desc: 'Big hunger + HP (F)' },
  { id: 'cloak', name: '🥷 Disguise Cloak', cost: { hide: 2, herb: 1 }, desc: 'Guards recognise you far slower' },
  { id: 'antidote', name: '🌿 Antidote', cost: { herb: 1, berry: 1 }, desc: 'Clears poison & bleeding' },
  { id: 'frost', name: '❄️ Learn: Frost Shard', cost: { crystal: 2, essence: 1 }, desc: 'Slows monsters; chilled take +25% damage (R)' },
  { id: 'spear', name: '🔱 Learn: Ice Spear', cost: { crystal: 2, metal: 1 }, desc: 'Heavy piercing frost bolt (2)' },
  { id: 'wave', name: '☄️ Learn: Flame Wave', cost: { crystal: 2, essence: 1 }, desc: 'Cone of fire around you (Z)' },
  { id: 'chain', name: '🌩️ Learn: Chain Lightning', cost: { crystal: 3, essence: 1 }, desc: 'Arcs between 3 foes (3)' },
  { id: 'shadow', name: '🌑 Learn: Shadow Bolt', cost: { essence: 2, herb: 1 }, desc: 'Poisons monsters over time (5)' },
  { id: 'pulse', name: '💗 Learn: Healing Pulse', cost: { herb: 3, crystal: 1 }, desc: 'Heals & cleanses nearby allies (6)' },
  { id: 'root', name: '🌿 Learn: Root Bind', cost: { herb: 2, essence: 1 }, desc: 'Nature roots monsters in place (7)' },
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
    if (['frost','spear','wave','chain','shadow','pulse','root'].includes(r.id) && self.spells.includes(r.id)) owned = ' · <b style="color:#7ad4ff">learned</b>';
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
  { text: 'Investigate Ashwick — reach the Hollow Bell tower (north-west).', target: [-45, -60] },
  { text: 'Recover the 3 Bell Crystals in the Ruins (far north-west, snowy).', target: [-68, -78] },
  { text: 'Slay the Thornback corrupting Thornwood Forest (west). Fire burns its thorns!', target: [-95, 18] },
  { text: 'Defeat the Corrupted Knight Captain in Ashwick. Lightning shatters his guard — you don\'t have it… yet. Frost slows him.', target: [-45, -58] },
  { text: 'Ring the Bell Shard at the tower base (E).', target: [-55, -70] },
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
  const W = 150, S = W / 560;
  const X = x => (x + 280) * S, Y = z => (z + 280) * S; // north (-z) at top
  mmCtx.clearRect(0, 0, W, W);
  mmCtx.fillStyle = '#274434'; mmCtx.fillRect(0, 0, W, W);
  // zones
  const zone = (x, z, r, col) => { mmCtx.fillStyle = col; mmCtx.beginPath(); mmCtx.arc(X(x), Y(z), r * S, 0, 7); mmCtx.fill(); };
  zone(-95, 25, 46, 'rgba(18,64,34,0.85)');
  zone(-122, 12, 20, 'rgba(30,90,50,0.9)');
  zone(85, -35, 40, 'rgba(122,96,64,0.85)');
  zone(-45, -60, 30, 'rgba(105,98,88,0.8)');
  zone(-68, -78, 28, 'rgba(80,110,150,0.75)');
  zone(0, -130, 80, 'rgba(220,232,245,0.28)');
  zone(48, 54, 17, 'rgba(70,130,190,0.8)');
  zone(0, 82, 18, 'rgba(190,140,70,0.7)');
  zone(185, -185, 52, 'rgba(225,238,250,0.85)');
  zone(-185, 175, 54, 'rgba(52,86,70,0.9)');
  zone(-195, -40, 54, 'rgba(28,44,30,0.92)');
  zone(185, 165, 50, 'rgba(150,124,84,0.85)');
  zone(-170, -185, 52, 'rgba(74,74,96,0.9)');
  zone(0, -218, 54, 'rgba(160,146,118,0.9)');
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
let camSens = 1, camHeightAdj = 0;
try { camSens = parseFloat(localStorage.getItem('emberfall.sens')) || 1; camHeightAdj = parseFloat(localStorage.getItem('emberfall.camH')) || 0; } catch (e) { /* settings optional */ }
let lockId = null, aimBlend = 0, trauma = 0, fovKick = 0, camTransT = 0;
let camZoomOff = 0, camPresetDist = 7.2, camPresetH = 0.5, lastCombatT = -99;
let prevCamYawP = null, prevCamPitchP = 0, swayZ = 0, swayX = 0, fpLandDip = 0, prevVyNow = 0;
const transFromPos = new THREE.Vector3(), transFromQuat = new THREE.Quaternion();
let localPos = new THREE.Vector3(0, heightAt(0, 84), 84);
let invOwnState = null;
function connect(name, room) {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}`);
  $('connStatus').textContent = 'Connecting to Velhaven server…';
  ws.onopen = () => ws.send(JSON.stringify({ type: 'join', name, room, cls: selClass }));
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
      syncPets(msg.pets || []);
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
const telegraphs = [];
const teleGeo = new THREE.RingGeometry(0.86, 1, 44);
const teleDiscGeo = new THREE.CircleGeometry(1, 44);
function spawnTelegraph(ev) {
  const col = ev.tele === 'charge' ? 0xff7a2a : ev.tele === 'slam' ? 0xff3c2a : 0xffd34d;
  const grp = new THREE.Group();
  const ring = new THREE.Mesh(teleGeo, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.06;
  const disc = new THREE.Mesh(teleDiscGeo, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }));
  disc.rotation.x = -Math.PI / 2; disc.position.y = 0.03;
  grp.add(disc); grp.add(ring);
  grp.position.set(ev.x, heightAt(ev.x, ev.z) + 0.12, ev.z);
  scene.add(grp);
  telegraphs.push({ grp, ring, disc, t: 0, dur: Math.max(0.3, ev.dur || 0.7), r: ev.r || 3 });
}
function updateTelegraphs(dt) {
  for (let i = telegraphs.length - 1; i >= 0; i--) {
    const tg = telegraphs[i]; tg.t += dt;
    const f = clamp(tg.t / tg.dur, 0, 1);
    const rr = tg.r * (1 - f * 0.72);
    tg.ring.scale.set(rr, rr, 1);
    tg.disc.scale.set(tg.r, tg.r, 1);
    tg.disc.material.opacity = 0.1 + f * 0.3;
    tg.ring.material.opacity = 0.95 - f * 0.2;
    if (f >= 1) { scene.remove(tg.grp); tg.ring.material.dispose(); tg.disc.material.dispose(); telegraphs.splice(i, 1); }
  }
}
let bossWatch = null;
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
    case 'cast': spawnBurst(ev.x, ev.y, ev.z, ELEMENT_COLORS[ev.element] || 0xffffff, ev.big ? 30 : 12, ev.big ? 4 : 2.2, ev.big ? 0.7 : 0.4, 0.13, 1); if (distTo(ev.x, ev.z) < 32) audio.cast(ev.element); if (ev.big && distTo(ev.x, ev.z) < 26) trauma = Math.min(1, trauma + 0.14); break;
    case 'healFx': spawnBurst(ev.x, ev.y, ev.z, 0x7aff9a, 18, 1.6, 0.9, 0.14, 2.2); if (ev.playerId === selfId) audio.cast('heal'); break;
    case 'monsterDown':
      addFeed(`🏆 ${ev.name} defeated${ev.by ? ` by ${ev.by}` : ''}! Loot the remains.`, 'gold');
      audio.monsterDown(); break;
    case 'monsterAttack': if (distTo(ev.x, ev.z) < 36) audio.monsterAttack(); break;
    case 'guardDown': addFeed(`⚔️ A guard is down${ev.by ? ` (${ev.by})` : ''}. The Crown will not forget this.`, 'bad'); break;
    case 'hurt': if (ev.playerId === selfId) { audio.hurt(); trauma = Math.min(1, trauma + 0.38); const v = $('vignette'); v.classList.add('hurt'); setTimeout(() => v.classList.remove('hurt'), 260); } break;
    case 'wanted': if (ev.playerId === selfId) { addFeed(ev.text, 'bad'); audio.alert(); } break;
    case 'captured': if (ev.playerId === selfId) { const lost = Object.entries(ev.lost || {}).map(([k, v]) => `${v} ${k}`).join(', '); addFeed(`⛓️ Captured by the Crown! Taken to camp${lost ? ` — lost ${lost}` : ''}.`, 'bad'); audio.captured(); showLocation('CAPTURED BY THE CROWN'); } break;
    case 'downed': addFeed(`💀 ${ev.name} is down! Hold E beside them to revive.`, 'bad'); if (ev.playerId === selfId) audio.hurt(); break;
    case 'revived': addFeed(`💚 ${ev.name} revived${ev.by ? ` by ${ev.by}` : ''}!`, 'good'); if (setHas(selfId, ev.playerId)) audio.revive(); break;
    case 'respawn': if (ev.playerId === selfId) addFeed('You wake at Emberfall Camp. The Bell is merciful — today.', 'good'); break;
    case 'swing': if (ev.playerId === selfId) audio.swing(); break;
    case 'gatherFx': spawnBurst(ev.x, ev.y, ev.z, ev.type === 'crystal' || ev.type === 'questCrystal' ? 0x7ad4ff : 0x9adf7a, 12, 2.4, 0.5, 0.13, -2); break;
    case 'telegraph': spawnTelegraph(ev); if (distTo(ev.x, ev.z) < 26) audio.monsterAttack(); break;
    case 'slam': {
      spawnBurst(ev.x, ev.y + 0.6, ev.z, 0xcbb894, 22, 4.5, 0.5, 0.16, -3.2);
      const dS = distTo(ev.x, ev.z);
      if (dS < 22) { trauma = Math.min(1, trauma + 0.32); audio.monsterAttack(); }
      break; }
    case 'shake': if (distTo(ev.x, ev.z) < 22) trauma = Math.min(1, trauma + (ev.amt || 0.3)); break;
    case 'warn': addFeed(ev.text, 'bad'); audio.alert(); trauma = Math.min(1, trauma + 0.18); break;
    case 'trap': spawnBurst(ev.x, ev.y, ev.z, 0xffd34d, 16, 3, 0.6, 0.14, -3); if (distTo(ev.x, ev.z) < 14 && ev.playerId === undefined) audio.alert(); break;
    case 'blink': spawnBurst(ev.x, ev.y, ev.z, 0xb47aff, 14, 2.2, 0.6, 0.2, 0.5); break;
    case 'statusFx': if (ev.playerId === selfId) spawnBurst(ev.x, ev.y, ev.z, ev.status === 'bleed' ? 0xff3c3c : 0xb47aff, 7, 1.6, 0.5, 0.3, 0.6); break;
    case 'discovered': if (ev.playerId === selfId) { showLocation('✦ ' + ev.name.toUpperCase()); addFeed(`✦ Discovered: ${ev.name} (+40 XP)`, 'gold'); audio.mission(); } break;
    case 'dungeonCleared': addFeed(`⚔️ ${ev.name} CLEARED${ev.by ? ` by ${ev.by}` : ''}! The way deeper is open.`, 'gold'); showLocation('⚔ ' + ev.name.toUpperCase() + ' CLEARED'); audio.mission(); setTimeout(() => audio.mission(), 450); fovKick = 1; trauma = Math.min(1, trauma + 0.22); break;
    case 'levelup': if (ev.playerId === selfId) { addFeed(`✦ LEVEL ${ev.level}! Your legend grows in Velhaven's shadow.`, 'gold'); audio.revive(); fovKick = Math.max(fovKick, 0.6); } break;
    case 'contractDone': if (ev.playerId === selfId) { addFeed(ev.text, 'gold'); audio.mission(); } break;
    case 'petBond': if (ev.playerId === selfId) { addFeed(`🐾 ${ev.name} the ${ev.kind} joins your road! ${ev.ability} (E muse)`, 'good'); audio.mission(); } break;
    case 'petMode': if (ev.playerId === selfId) addFeed(`🐾 ${ev.name} — ${ev.mode === 'follow' ? 'following you' : ev.mode === 'stay' ? 'staying put' : 'fighting beside you'} (X to change)`, ''); break;
    case 'petDown': addFeed(`🐾 ${ev.name} is down! ${ev.by ? ev.by + ', press' : 'Press'} Y near your warden to call them back.`, 'bad'); break;
    case 'petBack': if (ev.playerId === selfId) { addFeed(`🐾 ${ev.name} is at your side again.`, 'good'); audio.revive(); } const pbE = petEnts.get(ev.petId); if (pbE) pbE.wantCall = true; break;
    case 'petHit': spawnBurst(ev.x, ev.y, ev.z, 0xffe9b8, 6, 2, 0.4, 0.12, -2); { const phE = petEnts.get(ev.petId); if (phE) phE.wantAtk = true; } break;
    case 'bossWake': addFeed(`⚠ ${ev.name} wakes!`, 'bad'); audio.alert(); fovKick = 1; trauma = Math.min(1, trauma + 0.2);
      bossWatch = { name: ev.name, x: ev.x, z: ev.z, t: 10 }; break;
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
  // statuses
  $('stPoison').classList.toggle('hidden', !(s.poison > 0));
  $('stBleed').classList.toggle('hidden', !(s.bleed > 0));
  $('stExhaust').classList.toggle('hidden', !s.exhausted);
  $('stHot').classList.toggle('hidden', !s.hotZone);
  $('statusRow').classList.toggle('hidden', !(s.poison > 0 || s.bleed > 0 || s.exhausted || s.hotZone));
  if (s.poison > 0) $('stPoison').textContent = `☠ Poisoned ${Math.ceil(s.poison)}s`;
  if (s.bleed > 0) $('stBleed').textContent = `🩸 Bleeding ${Math.ceil(s.bleed)}s`;
  $('lvlTag').textContent = `Lv ${s.level} · ✦ ${s.xp}/${s.xpNeed}`;
  // contract tracker
  if (s.contract) { $('contractTag').classList.remove('hidden'); $('contractTag').textContent = `📜 ${s.contract.title} — ${s.contract.have}/${s.contract.need}`; }
  else $('contractTag').classList.add('hidden');
  // dungeon gates (barred until cleared)
  if (state.dungeons) for (const dg of DUNGEONS) {
    const ge = dungeonGates[dg.id]; if (!ge) continue;
    const cleared = !!state.dungeons.cleared[dg.id];
    ge.group.visible = !cleared;
  }
  // boss bar while an elder is engaged
  if (bossWatch) {
    bossWatch.t -= 1 / 15;
    const bm = state.monsters.find(m => !m.dead && m.name === bossWatch.name && Math.hypot(m.x - bossWatch.x, m.z - bossWatch.z) < 26);
    if (bm && bossWatch.t > 0) {
      $('bossBar').classList.remove('hidden');
      $('bossName').textContent = '⚠ ' + bm.name.toUpperCase() + (bm.weak ? `  · weak to ${bm.weak}` : '');
      $('barBoss').style.width = clamp((bm.hp / bm.maxHp) * 100, 0, 100) + '%';
    } else { $('bossBar').classList.add('hidden'); if (!bm) bossWatch = null; }
  }
  if (!lockId) $('lockTag').classList.add('hidden');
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
  $('slotWave').classList.toggle('locked', !s.spells.includes('wave'));
  $('slotSpear').classList.toggle('locked', !s.spells.includes('spear'));
  $('slotChain').classList.toggle('locked', !s.spells.includes('chain'));
  $('slotShadow').classList.toggle('locked', !s.spells.includes('shadow'));
  $('slotPulse').classList.toggle('locked', !s.spells.includes('pulse'));
  $('slotRoot').classList.toggle('locked', !s.spells.includes('root'));
  const cdMax = { slotFire: ['fire', 0.7], slotFrost: ['frost', 0.9], slotBolt: ['lightning', 2.4], slotHeal: ['heal', 4], slotWave: ['wave', 6], slotSpear: ['spear', 1.2], slotChain: ['chain', 5], slotShadow: ['shadow', 1.5], slotPulse: ['pulse', 9], slotRoot: ['root', 7] };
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
let dragLook = false, dragging = false, lastMX = 0, lastMY = 0; // drag-look fallback (no pointer lock)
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
  camYaw -= e.movementX * 0.0022 * camSens;
  camPitch = clamp(camPitch - e.movementY * 0.0022 * camSens, -0.95, 1.15);
});
canvas.addEventListener('mousedown', e => {
  if (!joined || !locked) return;
  if (e.button === 0) { sendAct('melee'); fpSwing = 1; }
  if (e.button === 2) { sendAct('fire'); fpCast = 1; mouseRight = true; fireTimer = 0.28; }
});
document.addEventListener('mouseup', e => { if (e.button === 2) mouseRight = false; });
// drag-look fallback for environments without pointer lock (preview iframes, headless)
canvas.addEventListener('mousedown', e => { if (!locked && joined && e.button === 0) { dragging = true; dragLook = true; lastMX = e.clientX; lastMY = e.clientY; } });
document.addEventListener('mousemove', e => {
  if (dragging && !locked) {
    camYaw -= (e.clientX - lastMX) * 0.005 * camSens;
    camPitch = clamp(camPitch - (e.clientY - lastMY) * 0.005 * camSens, -0.95, 1.15);
    lastMX = e.clientX; lastMY = e.clientY;
  }
});
document.addEventListener('mouseup', () => { dragging = false; });
canvas.addEventListener('contextmenu', e => e.preventDefault());
document.addEventListener('wheel', e => { if (locked && !firstPerson) camZoomOff = clamp(camZoomOff + Math.sign(e.deltaY) * (aimBlend > 0.5 ? 0.15 : 0.45), -2.6, 3.2); }, { passive: true });
function selfInv() { return invOwnState?.inv || {}; }
document.addEventListener('keydown', e => {
  if (e.code === 'Tab') e.preventDefault();
  keys.add(e.code);
  if (!joined || e.repeat) return;
  const c = e.code;
  if (c === 'KeyV') {
    transFromPos.copy(camera.position); transFromQuat.copy(camera.quaternion); camTransT = 1;
    if (!firstPerson) camSmooth.copy(camera.position); // glide out of first-person
    firstPerson = !firstPerson;
    fpRig.visible = firstPerson && !(selfId !== null && playerEnts.get(selfId)?.rig);
    const le = playerEnts.get(selfId);
    if (le) le.group.visible = !(firstPerson && !le.rig);
    if (le?.rig?.headMeshes) for (const hm of le.rig.headMeshes) hm.visible = !firstPerson;
    addFeed(firstPerson ? '👁 First-person view' : '🎬 Third-person view', '');
    audio.uiClick();
  } else if (c === 'KeyE') {
    if (!nearDownedAlly()) sendAct('interact');
  } else if (c === 'KeyQ') { sendAct('heal'); fpCast = 1; }
  else if (c === 'KeyR') { sendAct('frost'); fpCast = 1; }
  else if (c === 'KeyT') { sendAct('lightning'); fpCast = 1; }
  else if (c === 'KeyG') { toggleLock(); }
  else if (c === 'KeyX') { sendAct('petCycle'); }
  else if (c === 'KeyY') { sendAct('petCall'); }
  else if (c === 'KeyZ') { sendAct('wave'); fpCast = 1; }
  else if (c === 'Digit2') { sendAct('spear'); fpCast = 1; }
  else if (c === 'Digit3') { sendAct('chain'); fpCast = 1; }
  else if (c === 'Digit5') { sendAct('shadow'); fpCast = 1; }
  else if (c === 'Digit6') { sendAct('pulse'); fpCast = 1; }
  else if (c === 'Digit7') { sendAct('root'); fpCast = 1; }
  else if (c === 'BracketLeft') { camHeightAdj = clamp(camHeightAdj - 0.25, -1, 2.5); persistCamSettings(); }
  else if (c === 'BracketRight') { camHeightAdj = clamp(camHeightAdj + 0.25, -1, 2.5); persistCamSettings(); }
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
  if (latest.pets) for (const pt of latest.pets) {
    if (!pt.ownerId && !pt.downed && Math.hypot(localPos.x - pt.x, localPos.z - pt.z) < 4.5)
      return { k: 'E', text: `Offer food — tame the wild ${pt.kind}` };
    if (pt.ownerId === selfId && pt.downed) return { k: 'Y', text: `${pt.name || 'Companion'} is down — call them (Y)` };
  }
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
    // P7 channels: camYaw/camPitch = camera; faceYaw = lock-on target yaw (body turns to it
    // server-side); aiming = RMB held; jump = Space (dodge when combined with Shift).
    let faceYaw = null;
    if (lockId !== null && latest) {
      const lm = latest.monsters.find(m => m.id === lockId);
      if (lm) faceYaw = Math.atan2(lm.x - localPos.x, lm.z - localPos.z);
    }
    ws.send(JSON.stringify({
      type: 'input', camYaw, yaw: camYaw, pitch: camPitch, faceYaw,
      aiming: mouseRight, jump: keys.has('Space'), mx, mz,
      sprint: keys.has('ShiftLeft') || keys.has('ShiftRight'),
      crouch: keys.has('KeyC') || keys.has('ControlLeft'),
      revive: keys.has('KeyE') && nearDownedAlly(),
    }));
  }
}
const camSmooth = new THREE.Vector3(0, 4, 90);
function dampAngle(a, b, lambda, dt) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2;
  return a + d * (1 - Math.exp(-lambda * dt));
}
function camBlocked(x, y, z, cleared) {
  if (y < heightAt(x, z) + 0.55) return true;
  for (const b of BUILDINGS) {
    const cap = b.kind === 'pillar' ? 4.6 : b.kind === 'dungeonWall' ? 4.4 : 8.6;
    if (x > b.minX - 0.3 && x < b.maxX + 0.3 && z > b.minZ - 0.3 && z < b.maxZ + 0.3 && y < heightAt(b.x, b.z) + cap) return true;
  }
  for (const tr of treeColliders) {
    const dx = x - tr.x, dz = z - tr.z, rr = tr.r + 0.3;
    if (dx * dx + dz * dz < rr * rr && y < heightAt(tr.x, tr.z) + 5.2) return true;
  }
  if (cleared) for (const dg of DUNGEONS) {
    if (cleared[dg.id]) continue;
    const gt = dg.gate;
    if (x > gt.x - gt.w / 2 - 0.3 && x < gt.x + gt.w / 2 + 0.3 && z > gt.z - gt.d / 2 - 0.3 && z < gt.z + gt.d / 2 + 0.3 && y < heightAt(gt.x, gt.z) + 4.2) return true;
  }
  return false;
}
function toggleLock() {
  if (lockId !== null) { lockId = null; addFeed('◎ Lock-on released', ''); audio.uiClick(); return; }
  if (!latest) return;
  let best = null, bd = 34;
  for (const m of latest.monsters) {
    if (m.dead) continue;
    const d = Math.hypot(m.x - localPos.x, m.z - localPos.z);
    if (d < bd) { bd = d; best = m; }
  }
  if (best) {
    lockId = best.id;
    addFeed(`◎ Locked onto ${best.name}${best.elite ? ' — ELDER' : ''} (G to release)`, 'gold');
    audio.uiClick();
  } else showHint('No monster in range to lock onto.');
}
function persistCamSettings() {
  try { localStorage.setItem('emberfall.sens', String(camSens)); localStorage.setItem('emberfall.camH', String(camHeightAdj)); } catch (e) { /* optional */ }
  const sv = $('sensVal'), cv = $('camHVal');
  if (sv) sv.textContent = camSens.toFixed(1) + '×';
  if (cv) cv.textContent = camHeightAdj.toFixed(2).replace(/\.?0+$/, '') + 'm';
  const sr = $('sensRange'), cr = $('camHRange');
  if (sr) sr.value = camSens; if (cr) cr.value = camHeightAdj;
}
const lockVec = new THREE.Vector3();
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
  // ── lock-on: keep the quarry framed; break at range or death ──
  let lockEnt = null;
  if (lockId !== null) {
    const lm = latest?.monsters.find(m => m.id === lockId);
    const le = monsterEnts.get(lockId);
    if (!lm || lm.dead || !le || Math.hypot(le.tx - localPos.x, le.tz - localPos.z) > 44) lockId = null;
    else lockEnt = le;
  }
  if (lockEnt) {
    camYaw = dampAngle(camYaw, Math.atan2(lockEnt.tx - localPos.x, lockEnt.tz - localPos.z), 7, dt);
    camPitch = dampF(camPitch, -0.03, 5, dt);
  }
  const moving = keys.has('KeyW') || keys.has('KeyA') || keys.has('KeyS') || keys.has('KeyD');
  if (moving) headBob += dt * (keys.has('ShiftLeft') ? 11 : 7.5);
  const bobY = Math.sin(headBob) * 0.045 * (moving ? 1 : 0.25);
  trauma = Math.max(0, trauma - dt * 1.7);
  fovKick = dampF(fovKick, 0, 3.2, dt);
  aimBlend = dampF(aimBlend, (mouseRight && !firstPerson) ? 1 : 0, 11, dt);
  const sprinting = moving && (keys.has('ShiftLeft') || keys.has('ShiftRight'));
  if (firstPerson) {
    const targetFov = 62 + fovKick * 8;
    if (Math.abs(camera.fov - targetFov) > 0.05) { camera.fov = dampF(camera.fov, targetFov, 8, dt); camera.updateProjectionMatrix(); }
    const eye = new THREE.Vector3(localPos.x, Math.max(localPos.y + 1.62 + bobY + camHeightAdj * 0.25, heightAt(localPos.x, localPos.z) + 0.45), localPos.z);
    // weapon sway follows camera angular velocity; landing dip on touchdown
    if (prevCamYawP === null) { prevCamYawP = camYaw; prevCamPitchP = camPitch; }
    const yawDelta = ((camYaw - prevCamYawP + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    swayZ = dampF(swayZ, clamp(-yawDelta * 2.2, -0.32, 0.32), 7, dt);
    swayX = dampF(swayX, clamp((camPitch - prevCamPitchP) * 1.5, -0.22, 0.28), 7, dt);
    const vyN = selfEnt?.vyNow || 0;
    if (vyN < prevVyNow - 3.2) fpLandDip = 1;
    prevVyNow = vyN; prevCamYawP = camYaw; prevCamPitchP = camPitch;
    fpLandDip = dampF(fpLandDip, 0, 3.5, dt);
    eye.y -= fpLandDip * 0.13;
    if (selfEnt?.rig) { eye.x += Math.sin(camYaw) * 0.34; eye.z += Math.cos(camYaw) * 0.34; }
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
      armG.rotation.z = swingCurve * 0.5 + swayZ;
      armG.rotation.x += swayX;
      const useSword = fpSwing > 0.25;
      armG.userData.sword.visible = useSword;
      armG.userData.staff.visible = !useSword || fpCast > 0.2;
      const armL = fpRig.getObjectByName('fpArmL');
      if (armL) {
        const raise = clamp(fpCast * 1.6, 0, 1);
        armL.visible = raise > 0.04;
        armL.position.set(-0.42 + raise * 0.08, -0.92 + raise * 0.52 + Math.sin(headBob) * 0.012, -0.5 - raise * 0.1);
        armL.rotation.x = -raise * 0.35;
        const orb = armL.userData.orb, orbGlow = armL.userData.orbGlow;
        if (orb) orb.scale.setScalar(0.6 + raise * 0.9 + Math.sin(t * 9) * 0.08 * raise);
        if (orbGlow) { const gs = 0.4 + raise * 1.3; orbGlow.scale.set(gs, gs, 1); orbGlow.material.opacity = 0.35 + raise * 0.5; }
      }
    }
  } else {
    const cp = Math.cos(camPitch), sp = Math.sin(camPitch);
    // ── P7 camera: forward = view/aim direction; camera sits BEHIND the pivot ──
    // (P6 bug: `back` held the forward vector, parking the camera in front of the
    //  character’s face. Fixed at the math level — camera = pivot − forward·dist.)
    const fwd = new THREE.Vector3(Math.sin(camYaw) * cp, sp, Math.cos(camYaw) * cp);
    const right = new THREE.Vector3(-Math.cos(camYaw), 0, Math.sin(camYaw));
    if (prevCamYawP === null) { prevCamYawP = camYaw; prevCamPitchP = camPitch; }
    prevCamYawP = camYaw; prevCamPitchP = camPitch;
    // presets: exploration / combat / aiming, smoothly blended
    let nearMonster = false;
    if (latest) for (const m of latest.monsters) { if (!m.dead && Math.hypot(m.x - localPos.x, m.z - localPos.z) < 13) { nearMonster = true; break; } }
    if (nearMonster || lockId !== null) lastCombatT = t;
    const aimingNow = aimBlend > 0.4;
    const inCombat = (t - lastCombatT) < 5 || lockId !== null;
    const presetD = aimingNow ? 3.0 : inCombat ? 5.0 : 7.2;
    const presetH = aimingNow ? 0.05 : inCombat ? 0.18 : 0.5;
    camPresetDist = dampF(camPresetDist, presetD, 4, dt);
    camPresetH = dampF(camPresetH, presetH, 4, dt);
    const distEff = clamp(camPresetDist + camZoomOff, 2.2, 11);
    const crouchDip = keys.has('KeyC') ? 0.5 : 0;
    const pivot = new THREE.Vector3(
      localPos.x + right.x * aimBlend * 0.8,
      localPos.y + 1.58 + camHeightAdj + camPresetH - crouchDip,
      localPos.z + right.z * aimBlend * 0.8
    );
    const desired = pivot.clone().addScaledVector(fwd, -distEff);
    // analytic collision: march pivot → desired, stop before terrain/buildings/gates/trees
    const dirV = desired.clone().sub(pivot);
    const len = dirV.length();
    const steps = Math.max(1, Math.ceil(len / 0.4));
    let frac = 1;
    const cleared = latest?.dungeons?.cleared;
    for (let i = 1; i <= steps; i++) {
      const p = pivot.clone().addScaledVector(dirV, i / steps);
      if (camBlocked(p.x, p.y, p.z, cleared)) { frac = Math.max(0.14, (i - 1) / steps); break; }
    }
    desired.copy(pivot).addScaledVector(dirV, frac);
    desired.y = Math.max(desired.y, heightAt(desired.x, desired.z) + 0.55, localPos.y + 0.9 + camHeightAdj * 0.4);
    if (camSmooth.distanceTo(desired) > 34) camSmooth.copy(desired); // respawn/teleport snap
    // asymmetric smoothing: obstruction return is brisk, approach is gentle (no snapping)
    const rate = desired.distanceTo(pivot) > camSmooth.distanceTo(pivot) + 0.05 ? 9 : 15;
    camSmooth.lerp(desired, 1 - Math.exp(-rate * dt));
    camera.position.copy(camSmooth);
    const lookAhead = aimingNow ? 7 : 3.2;
    const look = pivot.clone().addScaledVector(fwd, lookAhead);
    look.y += 0.22;
    if (lockEnt) look.lerp(lockVec.set(lockEnt.tx, lockEnt.ty + 1.7, lockEnt.tz), 0.8);
    camera.lookAt(look);
    camera.rotation.z += Math.sin(headBob * 0.5) * 0.004 * (moving ? 1 : 0);
    const targetFov = (sprinting ? 68 : 62) - aimBlend * 7 + fovKick * 9;
    if (Math.abs(camera.fov - targetFov) > 0.05) { camera.fov = dampF(camera.fov, targetFov, 6, dt); camera.updateProjectionMatrix(); }
  }
  // trauma shake (decaying, quadratic falloff)
  if (trauma > 0.02) {
    const s = trauma * trauma;
    camera.position.x += (Math.random() - 0.5) * 0.55 * s;
    camera.position.y += (Math.random() - 0.5) * 0.4 * s;
    camera.rotation.z += (Math.random() - 0.5) * 0.055 * s;
  }
  // smooth first ⇄ third person transition
  if (camTransT > 0) {
    camTransT = Math.max(0, camTransT - dt / 0.38);
    const f = 1 - camTransT, e = f * f * (3 - 2 * f);
    const fp2 = camera.position.clone(), fq2 = camera.quaternion.clone();
    camera.position.lerpVectors(transFromPos, fp2, ease01(e));
    camera.quaternion.slerpQuaternions(transFromQuat, fq2, ease01(e));
  }
  // lock-on reticle follows the quarry on screen
  const lt = $('lockTag');
  if (lockEnt && lt) {
    lockVec.set(lockEnt.tx, lockEnt.ty + 2.3, lockEnt.tz).project(camera);
    if (lockVec.z > -1 && lockVec.z < 1) {
      lt.classList.remove('hidden');
      lt.style.left = ((lockVec.x * 0.5 + 0.5) * innerWidth) + 'px';
      lt.style.top = ((-lockVec.y * 0.5 + 0.5) * innerHeight) + 'px';
    } else lt.classList.add('hidden');
  } else if (lt) lt.classList.add('hidden');
  if (selfEnt) {
    selfEnt.group.visible = !(firstPerson && !selfEnt.rig);
    fpRig.visible = firstPerson && !selfEnt.rig;
    if (selfEnt.rig?.headMeshes) for (const hm of selfEnt.rig.headMeshes) hm.visible = !firstPerson;
    if (!firstPerson) selfEnt.group.rotation.y += 0; // yaw handled in stepEntities via net yaw
  }
}
function ease01(x) { return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2; }
window.__emberfall = {
  camera, playerEnts, monsterEnts, camBlocked, treeColliders,
  get state() { return { camYaw, camPitch, firstPerson, lockId, camZoomOff, camPresetDist: Math.round(camPresetDist * 100) / 100, localPos: { x: localPos.x, y: localPos.y, z: localPos.z }, aimBlend }; },
  setCamYaw(v) { camYaw = v; }, setLocked(v) { locked = v; },
  rigs() { const out = []; for (const e of [...playerEnts.values(), ...monsterEnts.values(), ...guardEnts.values(), ...petEnts.values(), ...ambientNPCs]) if (e.rig) out.push({ kind: e.kind || 'player', rig: e.rig, group: e.group }); return out; },
  staged() { return SHOWCASE.on ? SHOWCASE.staged : []; },
  classes() { return [...CLASSES]; },
  stats() { const r = renderer.info; return { calls: r.render.calls, tris: r.render.triangles, points: r.render.points, lines: r.render.lines, geometries: r.memory.geometries, textures: r.memory.textures, programs: r.programs?.length ?? 0 }; },
  get selClass() { return selClass; },
  setClass(c) { selectClass(c); },
};

// ───────────────────────── pause / quality / lobby wiring ─────────────────────────
function applyQuality(q) {
  const dpr = Math.min(devicePixelRatio || 1, 2);
  if (q === 'high') { renderer.setPixelRatio(Math.min(dpr, 2)); sun.castShadow = true; if (sun.shadow.mapSize.x !== 2048) { sun.shadow.mapSize.set(2048, 2048); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } } }
  else if (q === 'medium') { renderer.setPixelRatio(Math.min(dpr, 1.5)); sun.castShadow = true; if (sun.shadow.mapSize.x !== 1024) { sun.shadow.mapSize.set(1024, 1024); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } } }
  else { renderer.setPixelRatio(1); sun.castShadow = false; }
  onResize();
}
$('qualitySel').addEventListener('change', e => applyQuality(e.target.value));
if ($('sensRange')) {
  $('sensRange').addEventListener('input', e => { camSens = +e.target.value; persistCamSettings(); });
  $('camHRange').addEventListener('input', e => { camHeightAdj = +e.target.value; persistCamSettings(); });
  persistCamSettings();
}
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
// ───────────────────────── P9 character selection ─────────────────────────
const CLASS_DEFS = {
  mage: { name: 'Mage', role: 'Spellcaster', icon: '✨', gear: [['Weapon', 'Apprentice Staff'], ['Armour', 'Caster robes & hood'], ['Magic', 'Fire · Frost · Healing']], note: 'Fragile up close, devastating at range. Your spells strike where you look.' },
  knight: { name: 'Knight', role: 'Guardian', icon: '🛡️', gear: [['Weapon', 'Sword & round shield'], ['Armour', 'Plate & great helm'], ['Magic', 'Lightning bulwark']], note: 'Holds the line. The shield turns frontal blows; lightning cracks corrupted armour.' },
  rogue: { name: 'Rogue', role: 'Shadowblade', icon: '🗡️', gear: [['Weapon', 'Short blade — fast strikes'], ['Armour', 'Leather & hood'], ['Magic', 'Shadow · Pulse']], note: 'Strike fast and slip away. Dodge through danger and circle behind your foe.' },
  warrior: { name: 'Warrior', role: 'Bladelord', icon: '⚔️', gear: [['Weapon', 'Claymore & heater shield'], ['Armour', 'Full knight plate'], ['Magic', 'Leaping bladework']], note: 'A duelist in heavy plate. Greatsword arcs and shield bashes break enemy lines.' },
  archer: { name: 'Archer', role: 'Longbow', icon: '🏹', gear: [['Weapon', 'Wooden longbow'], ['Armour', 'Leather & field kit'], ['Magic', 'Marksmanship']], note: 'Death from the treeline. Keep your distance and let the arrows speak.' },
  paladin: { name: 'Paladin', role: 'Oathsworn', icon: '☀️', gear: [['Weapon', 'Sword & shield'], ['Armour', 'Gilded plate & mail'], ['Magic', 'Light · Smite']], note: 'A knight sworn to the dawn. Sturdy, radiant, and hard to move.' },
  necromancer: { name: 'Necromancer', role: 'Deathspeaker', icon: '💀', gear: [['Weapon', 'Ashen staff'], ["Armour", "Witch's dark weave"], ['Magic', 'Frost · Shadow · Drain']], note: 'You speak with the dark between worlds. Frail, but the cold obeys.' },
  druid: { name: 'Druid', role: 'Wildwalker', icon: '🌿', gear: [['Weapon', 'Oak staff'], ['Armour', 'Forest leathers'], ['Magic', 'Root · Healing · Growth']], note: 'The forest answers. Roots snare your foes while you mend your allies.' },
  assassin: { name: 'Assassin', role: 'Nightblade', icon: '🌙', gear: [['Weapon', 'Twin short blades'], ['Armour', 'Hooded shadow garb'], ['Magic', 'Pulse · Shadow steps']], note: 'Two blades, no warnings. Strike from the dark and vanish.' },
  ranger: { name: 'Ranger', role: 'Trailwarden', icon: '🧭', gear: [['Weapon', 'Bow & sidearm'], ['Armour', 'Trail-worn leathers'], ['Magic', 'Tracking · Frost']], note: 'Home anywhere under open sky. Versatile at range and edge alike.' },
  berserker: { name: 'Berserker', role: 'Ravager', icon: '🪓', gear: [['Weapon', 'Greataxe — sweeping chops'], ['Armour', 'Furs & hide'], ['Magic', 'Flame wave · Root']], note: 'Hits like a falling tree. Slow to start, unstoppable once moving.' },
  spellblade: { name: 'Spellblade', role: 'Runesinger', icon: '🔮', gear: [['Weapon', 'Runeblade & focus orb'], ['Armour', 'Sage-blue travelling garb'], ['Magic', 'Blade & spell woven']], note: 'Steel in one hand, sorcery in the other. Weave casts between strikes.' },
};
let selClass = 'mage';
try { const sc0 = localStorage.getItem('emberfall.class'); const sc = sc0 === 'barbarian' ? 'berserker' : sc0; if (CLASSES.includes(sc)) selClass = sc; } catch (e) { /* storage optional */ }
const preview = { ok: false, tok: 0, model: null, mixer: null, group: null };
let titleEl = null;
function previewGearHtml(cls) {
  const d = CLASS_DEFS[cls];
  return `<div class="cg-name">${d.name}</div><div class="cg-role">${d.role}</div>` +
    d.gear.map(([k, v]) => `<div class="cg-row"><span class="cg-k">${k}</span><span>${v}</span></div>`).join('') +
    `<div class="cg-note">${d.note}</div>`;
}
function showPreviewClass(cls) {
  const tok = ++preview.tok;
  try { $('charGear').innerHTML = previewGearHtml(cls); } catch (e) {}
  if (!preview.ok) return;
  loadGLB(RIG_CFG[cls].url).then(async gltf => {
    if (!gltf || preview.tok !== tok) return;
    if (preview.model) { preview.scene.remove(preview.model); preview.model.traverse(o => { /* shared geo/mat kept cached */ }); }
    const model = SkeletonUtils.clone(gltf.scene);
    model.traverse(o => { if (o.isMesh && /_LOD[1-9]$/.test(o.name)) o.visible = false; });
    const cfg = RIG_CFG[cls];
    let clipList = gltf.animations;
    if (cfg.retarget === 'kaykit') {
      sanitizeBoneNames(model);
      try { clipList = await bakeKayKitClips(model, cfg.url); } catch (e) { clipList = []; }
      if (preview.tok !== tok) return;
    }
    const mixer = new THREE.AnimationMixer(model);
    const idleClip = clipList.find(a => /(^|\|)idle$/i.test(a.name)) || clipList[0];
    if (idleClip) { mixer.clipAction(idleClip).play(); mixer.setTime(0.35); }
    model.updateWorldMatrix(true, true);
    const sz = measureSkinnedBox(model).getSize(new THREE.Vector3());
    model.scale.setScalar(1.72 / Math.max(0.05, sz.y));
    prepRigMaterials(model, cfg);
    model.traverse(o => { if (o.isMesh) { o.castShadow = false; } });
    // weapon(s) on hand bones, same attachment data as gameplay
    const addW = (boneName, wname, side) => {
      if (!wname) return;
      const bone = findBoneDeep(model, o => o.isBone && boneName.includes(normBoneName(o)));
      if (!bone) return;
      const compensate = obj => { // same inherited-scale fix as gameplay attachWeapon (x100 armatures)
        bone.updateWorldMatrix(true, false);
        const bs = bone.getWorldScale(new THREE.Vector3()).x || 1;
        obj.scale.setScalar((model.scale.x || 1) / bs);
      };
      if (['orb', 'hammer', 'book', 'pitchfork'].includes(wname)) {
        const prop = buildProp(wname);
        if (prop) { bone.add(prop); compensate(prop); }
        return;
      }
      loadGLB('/models/weapons/' + wname + '.glb').then(wg => {
        if (!wg || preview.tok !== tok) return;
        const wm = SkeletonUtils.clone(wg.scene);
        const att = WEAPON_ATTACH[wname] || WEAPON_ATTACH.sword_1handed;
        wm.position.set(...(att.pos || [0, 0, 0]));
        wm.rotation.set(...(att.rot || [0, 0, 0]));
        if (side === 'L') wm.rotation.y += Math.PI;
        bone.add(wm);
        compensate(wm);
      });
    };
    addW(['handslotr', 'handr', 'palmr'], cfg.weaponR, 'R');
    addW(['handslotl', 'handl', 'palml'], cfg.weaponL, 'L');
    if (cfg.propR) addW(['handslotr', 'handr', 'palmr'], cfg.propR, 'R');
    if (cfg.propL) addW(['handslotl', 'handl', 'palml'], cfg.propL, 'L');
    const holder = new THREE.Group();
    holder.add(model);
    preview.model = holder; preview.mixer = mixer;
    preview.scene.add(holder);
  });
}
function previewTick(dt) {
  if (!preview.model) return;
  if (!preview.dragging && performance.now() - (preview.lastTouch || 0) > 2500) preview.model.rotation.y += dt * 0.65;
  if (preview.mixer) preview.mixer.update(dt);
  preview.renderer.render(preview.scene, preview.camera);
}
function selectClass(cls) {
  if (!CLASSES.includes(cls)) return;
  selClass = cls;
  try { localStorage.setItem('emberfall.class', cls); } catch (e) {}
  try { document.querySelectorAll('.char-card').forEach(b => b.classList.toggle('sel', b.dataset.cls === cls)); } catch (e) {}
  showPreviewClass(cls);
  if (joined) sendAct('setClass', { cls });
}
try {
  titleEl = $('title');
  const pCanvas = $('charPreview');
  preview.renderer = new THREE.WebGLRenderer({ canvas: pCanvas, antialias: true, alpha: true });
  preview.renderer.setPixelRatio(Math.min(typeof devicePixelRatio !== 'undefined' ? devicePixelRatio : 1, 2));
  preview.renderer.setSize(224, 264, false);
  preview.scene = new THREE.Scene();
  preview.camera = new THREE.PerspectiveCamera(34, 224 / 264, 0.1, 50);
  preview.camera.position.set(1.05, 1.25, 3.3);
  preview.camera.lookAt(0, 0.92, 0);
  preview.scene.add(new THREE.HemisphereLight(0xfff2dd, 0x2a2038, 1.15));
  const key = new THREE.DirectionalLight(0xffe6bb, 2.2); key.position.set(2.5, 4, 3); preview.scene.add(key);
  const rim = new THREE.PointLight(0xff9a4d, 12, 12); rim.position.set(-2.4, 1.4, -2); preview.scene.add(rim);
  preview.ok = true;
  // generated class cards (12) — replaces the old 4 hardcoded buttons
  const pickEl = $('charPick');
  if (pickEl) {
    pickEl.innerHTML = '';
    for (const cls of CLASSES) {
      const d = CLASS_DEFS[cls]; if (!d) continue;
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'char-card' + (cls === selClass ? ' sel' : ''); b.dataset.cls = cls;
      b.innerHTML = `<span class="char-ico">${d.icon}</span><span class="char-name">${d.name}</span><span class="char-role">${d.role}</span>`;
      b.addEventListener('click', () => selectClass(cls));
      pickEl.appendChild(b);
    }
  }
  // drag to rotate, wheel to zoom (auto-rotate resumes after 2.5 s idle)
  const pc = $('charPreview');
  let lastPX = 0;
  pc.addEventListener('pointerdown', ev => { preview.dragging = true; lastPX = ev.clientX; preview.lastTouch = performance.now(); try { pc.setPointerCapture(ev.pointerId); } catch (e) {} });
  pc.addEventListener('pointermove', ev => {
    if (!preview.dragging) return;
    const dx = ev.clientX - lastPX; lastPX = ev.clientX;
    preview.lastTouch = performance.now();
    if (preview.model) preview.model.rotation.y += dx * 0.012;
  });
  const endDrag = () => { preview.dragging = false; preview.lastTouch = performance.now(); };
  pc.addEventListener('pointerup', endDrag);
  pc.addEventListener('pointercancel', endDrag);
  pc.addEventListener('wheel', ev => {
    ev.preventDefault();
    const lookC = new THREE.Vector3(0, 0.92, 0);
    const dir = preview.camera.position.clone().sub(lookC);
    dir.setLength(Math.min(5.2, Math.max(1.9, dir.length() + Math.sign(ev.deltaY) * 0.25)));
    preview.camera.position.copy(lookC).add(dir);
    preview.camera.lookAt(lookC);
    preview.lastTouch = performance.now();
  }, { passive: false });
} catch (e) { preview.ok = false; }
selectClass(selClass);

function startPlay(room) {
  audio.init(); audio.uiClick();
  const name = ($('nameInput').value || 'Warden').trim().slice(0, 20) || 'Warden';
  $('soloBtn').disabled = true; $('joinBtn').disabled = true;
  connect(name, room);
}
$('soloBtn').addEventListener('click', () => startPlay(''));
$('joinBtn').addEventListener('click', () => startPlay($('roomInput').value.trim().toUpperCase()));

// ───────────────────────── graphics showcase (screenshot staging) ─────────────────────────
// ?shot=player|thornback|knight|wraith|camp|forest|ashwick|velhaven|combat|firstperson (or 1-10)
// stages fixed-camera tableaux of the actual game models for visual QA / before-after evidence.
const SHOWCASE = (() => {
  const params = new URLSearchParams(location.search);
  const NAMES = { player: 1, hero: 1, thornback: 2, beast: 2, knight: 3, wraith: 4, ghost: 4, camp: 5, forest: 6, woods: 6, ashwick: 7, village: 7, velhaven: 8, town: 8, combat: 9, battle: 9, firstperson: 10, fp: 10, frostmere: 11, vale: 12, sunken: 12, crypt: 13, dungeon: 13, den: 14, pet: 15, companion: 15, fox: 15, blackroot: 16, ancient: 17, highlands: 18, night: 19, face: 20, closeup: 20, portrait: 20, slope: 21, ikslope: 21, grip: 22, cast: 23, staff: 23, pickup: 24, gate: 25, classes: 26, lineup: 26 };
  let shot = null;
  const raw = params.get('shot') || params.get('showcase');
  if (raw !== null) { const n = parseInt(raw, 10); shot = (Number.isFinite(n) && n >= 1 && n <= 26) ? n : (NAMES[String(raw).toLowerCase()] || 1); }
  if (shot === null) return { on: false };
  const style = document.createElement('style');
  style.textContent = 'body > *:not(#game) { display: none !important; }';
  document.head.appendChild(style);
  worldTime = 0.44; // golden late afternoon for every staged shot
  const staged = [];
  const ent = (parts, x, z, yaw, state, opts = {}) => {
    const e = entBase(parts, 1.5, 2.6, 0x7ae07a);
    e.tx = x; e.tz = z; e.ty = heightAt(x, z) + (opts.lift || 0); e.tyaw = yaw;
    e.group.position.set(x, e.ty, z); e.group.rotation.y = yaw;
    e.netState = state; e.speedNow = opts.speed || 0; e.targetPitch = 0;
    scene.add(e.group); staged.push(e);
    return e;
  };
  const heroAt = (x, z, yaw, state, extra = {}) => { const e = ent(makeHumanoid({ cloak: 0xe8643c, scarf: 0xf2e3c2, weapon: 'staff', hood: true, hair: 0x4a3220, hairStyle: 'long', ...extra }), x, z, yaw, state); attachRig(e, RIG_CFG.mage); return e; };
  const classAt = (cls, x, z, yaw, state) => { const e = ent(makeHumanoid({ cloak: 0xe8643c, scarf: 0xf2e3c2, weapon: 'sword', hood: true, hair: 0x4a3220, hairStyle: 'long' }), x, z, yaw, state); attachRig(e, RIG_CFG[cls]); return e; };
  const knightAt = (x, z, yaw, state) => { const e = ent(makeHumanoid({ armor: 0x3a4054, cloak: 0x3a4054, scale: 1.22, helmet: true, horns: true, glowEyes: true, weapon: 'greatsword', cape: true, shield: true, metal: true, skin: 0xb8b0a0 }), x, z, yaw, state); attachRig(e, RIG_CFG.skeleton_warrior); return e; };
  const guardAt = (x, z, yaw, state) => { const e = ent(makeHumanoid({ armor: 0x5a6478, cloak: 0x5a6478, helmet: true, plume: true, weapon: 'sword', metal: true, skin: 0xe8b88a, scarf: 0x8a2432 }), x, z, yaw, state); attachRig(e, RIG_CFG.knight); return e; };
  const thornAt = (x, z, yaw, state) => ent(makeThornback(), x, z, yaw, state);
  const wraithAt = (x, z, yaw, state, lift = 0.4) => ent(makeWraith(), x, z, yaw, state, { lift });
  const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
  const setCam = (x, y, z, lx, ly, lz) => { camPos.set(x, y, z); camLook.set(lx, ly, lz); };
  let combatFx = null;
  switch (shot) {
    case 1: { // hero close-up at camp (player + companion)
      heroAt(0, 82, 0.35, 'idle');
      { const npcE = ent(makeHumanoid({ cloak: 0x2a7a8a, scarf: 0xe8d9b8, weapon: 'sword', hair: 0x2c2016, hairStyle: 'bun', skin: 0xd89a68, eyeColor: 0x2a4a7a }), 1.55, 83.1, 0.1, 'idle'); attachRig(npcE, RIG_CFG.rogue); }
      const gy = heightAt(0, 82);
      setCam(1.5, gy + 1.75, 85.6, 0.15, gy + 1.35, 82.2);
      break; }
    case 2: { // Thornback portrait in Thornwood
      thornAt(-95, 18, 0.5, 'idle');
      const gy = heightAt(-95, 18);
      setCam(-91.4, gy + 2.1, 22.8, -95, gy + 1.9, 18.6);
      break; }
    case 3: { // Corrupted Knight in Ashwick street
      knightAt(-45, -58, 0.4, 'idle');
      const gy = heightAt(-45, -58);
      setCam(-42.2, gy + 2.0, -54.2, -45, gy + 2.0, -58);
      break; }
    case 4: { // Hollow Wraith casting at the ruins
      wraithAt(-68, -79, 0.4, 'cast', 0.55);
      const gy = heightAt(-68, -79);
      setCam(-65.2, gy + 1.7, -75.4, -68, gy + 2.3, -79);
      break; }
    case 5: { // Emberfall camp wide
      heroAt(1.8, 84.5, 2.7, 'idle');
      const gy = heightAt(0, 82);
      setCam(15, gy + 6.5, 105, -2, gy + 1.8, 79);
      break; }
    case 6: { // Thornwood forest depth
      thornAt(-96, 20, 2.6, 'idle');
      guardAt(-86, 34, -2.4, 'idle');
      const gy = heightAt(-95, 22);
      setCam(-76, gy + 3.4, 42, -96, gy + 2.2, 21);
      break; }
    case 7: { // Ashwick village + bell tower
      knightAt(-44, -57, 2.9, 'idle');
      heroAt(-49, -60, 0.8, 'cast');
      const gy = heightAt(-45, -60);
      setCam(-27, gy + 3.6, -39, -47, gy + 3.2, -64);
      break; }
    case 8: { // Velhaven gate & street
      guardAt(82, -16, 3.4, 'idle');
      guardAt(88, -30, 0.4, 'walk');
      heroAt(83, -17, 0.2, 'idle');
      const gy = heightAt(85, -18);
      setCam(85, gy + 3.4, -4, 85, gy + 3.2, -38);
      break; }
    case 9: { // magical combat tableau
      const kx = -28, kz = 16;
      const knight = knightAt(kx, kz, -0.9, 'attack'); knight.speedNow = 1.2; knight.lastState = 'attack';
      const thorn = thornAt(kx - 3.6, kz + 2.8, 2.2, 'chase'); thorn.speedNow = 2.4;
      heroAt(kx + 3.4, kz + 3.6, -2.2, 'cast');
      const gy = heightAt(kx, kz);
      const boltPts = [];
      for (let i = 0; i <= 6; i++)
        boltPts.push([kx - 0.4 + (i ? (rand() - .5) * 1.5 : 0), gy + 13 - i * (13 - 2.4) / 6, kz - 0.3 + (i ? (rand() - .5) * 1.3 : 0)]);
      const boltMesh = tubeMesh(boltPts, 0.07, 0.045, new THREE.MeshBasicMaterial({ color: 0xe6ccff, transparent: true, opacity: 0.9 }), scene, 6, 24);
      boltMesh.castShadow = false;
      const boltGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xb07aff, transparent: true, opacity: 0.65, blending: THREE.AdditiveBlending, depthWrite: false }));
      boltGlow.scale.set(4.5, 4.5, 1); boltGlow.position.set(kx, gy + 2.6, kz); scene.add(boltGlow);
      combatFx = { boltMesh, boltGlow, x: kx, y: gy + 2.4, z: kz, timer: 0 };
      setCam(kx + 6.5, gy + 2.0, kz + 9.5, kx - 0.8, gy + 1.7, kz + 0.8);
      break; }
    case 11: { // Frostmere — frozen reach cabins & pines
      heroAt(183, -179, 2.6, 'idle');
      const gy = heightAt(185, -185);
      setCam(166, gy + 3.2, -163, 187, gy + 1.8, -183);
      break; }
    case 12: { // Sunken Vale — mire-stalker thornback by the swamp pools
      thornAt(-180, 168, 0.8, 'chase');
      heroAt(-176, 172, -2.4, 'cast');
      const gy = heightAt(-185, 175);
      setCam(-166, gy + 3.1, 154, -182, gy + 1.9, 170);
      break; }
    case 13: { // Bell Crypt entrance — barred boss gate
      heroAt(1.5, -181, Math.PI, 'idle');
      knightAt(-7, -203, 0.5, 'attack');
      const gy = heightAt(0, -190);
      setCam(6.5, gy + 2.6, -177, -2, gy + 1.8, -198);
      break; }
    case 14: { // Bell Crypt interior — Elder Knight boss tableau
      knightAt(-6, -203, 2.4, 'attack');
      heroAt(5, -195, -0.7, 'cast');
      const gy = heightAt(0, -197);
      setCam(9, gy + 2.8, -187, -6, gy + 2.0, -203);
      break; }
    case 15: { // companions — tamed fox & wolf at camp
      heroAt(0, 82, 0.4, 'idle');
      const fox = ent(makeAnimal('fox'), 1.7, 83.3, -0.5, 'walk', { speed: 0.4 }); fox.isPet = true; fox.kind = 'fox';
      const wolf = ent(makeAnimal('wolf'), -2, 80.4, 0.9, 'walk', { speed: 0.8 }); wolf.isPet = true; wolf.kind = 'wolf';
      const gy = heightAt(0, 82);
      setCam(2.8, gy + 1.5, 86.6, -0.2, gy + 1.0, 82.2);
      break; }
    case 16: { // Blackroot & the Hollow Den boss
      thornAt(-200, -47, 0.9, 'attack');
      heroAt(-191, -37, -2.2, 'cast');
      const gy = heightAt(-195, -42);
      setCam(-183, gy + 2.9, -29, -199, gy + 2.0, -46);
      break; }
    case 17: { // Ancient Kingdom ruins — wraith guardian over the broken hall
      wraithAt(6, -211, -0.4, 'cast', 0.5);
      heroAt(-3, -207, 0.2, 'cast');
      const gy = heightAt(0, -218);
      setCam(11, gy + 3.0, -195, -1, gy + 2.6, -216);
      break; }
    case 18: { // Forgotten Highlands — beast country
      thornAt(178, 158, 2.2, 'chase');
      heroAt(186, 166, -2.0, 'cast');
      const gy = heightAt(185, 165);
      setCam(197, gy + 3.6, 149, 181, gy + 2.0, 161);
      break; }
    case 19: { // Velhaven street at night — torches + lamp-lit windows
      worldTime = 0.8;
      guardAt(82, -22, 3.4, 'idle');
      heroAt(84, -20, 0.2, 'cast');
      const gy = heightAt(85, -24);
      setCam(85, gy + 2.7, -10, 83.5, gy + 1.9, -26);
      break; }
    case 20: { // face close-up — eyes/lids/glint, fringe, cloth detail
      heroAt(0, 82, 0.9, 'idle');
      const gy = heightAt(0, 82);
      setCam(0.72, gy + 1.74, 82.62, 0.05, gy + 1.63, 82.12);
      break; }
    case 21: { // P10 IK foot placement on a slope (capital road bank, facing along the contour)
      const sx = 132, sz = -98;
      const gx = heightAt(sx + 3, sz) - heightAt(sx - 3, sz), gz = heightAt(sx, sz + 3) - heightAt(sx, sz - 3);
      const yaw = Math.atan2(-gz, gx); // forward perpendicular to gradient -> feet at different heights
      classAt('knight', sx, sz, yaw, 'idle');
      const gy = heightAt(sx, sz);
      setCam(sx + 5.2, gy + 1.9, sz + 6.2, sx, gy + 0.85, sz);
      break; }
    case 22: { // P10 IK two-handed grip (berserker greataxe, off-hand on the haft)
      classAt(globalThis.__gripClass || 'warrior', 0, 82, 0.5, globalThis.__gripState || 'attack'); // authored 2H sword swing: off-hand IK onto the grip (harness may override)
      const gy = heightAt(0, 82);
      setCam(2.6, gy + 1.6, 85.4, 0, gy + 1.15, 82);
      break; }
    case 23: { // P10 IK staff cast (mage off-hand steadies the staff shaft)
      classAt('mage', 0, 82, 0.5, 'cast');
      const gy = heightAt(0, 82);
      setCam(-2.5, gy + 1.55, 84.7, 0, gy + 1.25, 82);
      break; }
    case 24: { // P10 IK pickup reach (rogue gathering)
      classAt('rogue', 0, 82, 0.5, 'gather');
      const gy = heightAt(0, 82);
      setCam(2.3, gy + 1.5, 85.1, 0, gy + 0.95, 82);
      break; }
    case 25: { // P10 IK gate interaction (knight reaching for the crypt gate winch)
      classAt('knight', 2.55, -196.85, Math.PI, 'gather');
      const gy = heightAt(0, -195);
      setCam(4.8, gy + 2.0, -191.2, 2.5, gy + 1.1, -196.8);
      break; }
    case 26: { // P10 class lineup — six Phase 2 characters (mage/warrior/archer/paladin/necromancer/spellblade)
      classAt('mage', -4.5, 80.5, 0.35, 'idle');
      classAt('warrior', -2.7, 81, 0.35, 'idle');
      classAt('archer', -0.9, 81.3, 0.35, 'idle');
      classAt('paladin', 0.9, 81.3, 0.35, 'idle');
      classAt('necromancer', 2.7, 81, 0.35, 'idle');
      classAt('spellblade', 4.5, 80.5, 0.35, 'idle');
      const gy = heightAt(0, 81);
      setCam(0, gy + 2.4, 87.5, 0, gy + 1.05, 80.8);
      break; }
    case 10: { // first-person: arm + staff frame the knight down the camp road
      knightAt(-4, 68, 2.9, 'idle');
      heroAt(6.5, 76, -0.6, 'idle');
      const gy = heightAt(2, 84);
      setCam(2.2, gy + 1.62, 84.5, -5, gy + 1.45, 66);
      fpRig.visible = true;
      break; }
  }
  window.__scene = scene;
  try {
    let meshes = 0, instanced = 0, tris = 0, sprites = 0;
    scene.traverse(o => {
      if (o.isSprite) sprites++;
      if (o.isMesh || o.isPoints) {
        meshes++;
        const g = o.geometry;
        if (g) {
          const gp = g.index ? g.index.count / 3 : (g.getAttribute('position') ? g.getAttribute('position').count / 3 : 0);
          tris += gp * (o.isInstancedMesh ? o.count : 1);
          if (o.isInstancedMesh) instanced++;
        }
      }
    });
    window.__stats = { meshes, instancedMeshes: instanced, sprites, approxTriCount: Math.round(tris) };
  } catch (e) { window.__stats = { error: String(e) }; }
  window.__showcase = { on: true, shot, ready: true };
  return { on: true, shot, staged, camPos, camLook, combatFx };
})();
function stepShowcase(dt, t) {
  for (const e of SHOWCASE.staged) {
    if (!e.netState) e.netState = 'idle';
    if (e.netState === 'attack') { e.atkPhase = ((t * 0.85 + (e.animSeed || 0)) % 1); e.lastState = 'attack'; }
    if (e.isPet) animatePet(e, dt, t);
    else if (e.kind === 'thornback' || e.kind === 'wraith') animateMonster(e, dt, t);
    else animateHumanoid(e, dt, t);
    if (e.bar) e.bar.visible = false;
  }
  camera.position.set(
    SHOWCASE.camPos.x + Math.sin(t * 0.16) * 0.22,
    SHOWCASE.camPos.y + Math.sin(t * 0.11) * 0.12,
    SHOWCASE.camPos.z + Math.cos(t * 0.13) * 0.22);
  camera.lookAt(SHOWCASE.camLook);
  camera.rotation.z = 0;
  if (Math.abs(camera.fov - 58) > 0.05) { camera.fov = 58; camera.updateProjectionMatrix(); }
  const fx = SHOWCASE.combatFx;
  if (fx) {
    fx.timer -= dt;
    const flick = Math.sin(t * 23) > -0.55 ? 1 : 0.25;
    fx.boltMesh.material.opacity = 0.8 * flick;
    fx.boltGlow.material.opacity = 0.6 * flick;
    if (fx.timer <= 0) {
      fx.timer = 0.35;
      spawnBurst(fx.x, fx.y, fx.z, 0xc9a2ff, 10, 3.2, 0.6, 0.16, -1.5);
      spawnBurst(fx.x, fx.y, fx.z, 0xff7a2a, 6, 2.4, 0.5, 0.14, -2);
    }
  }
  if (SHOWCASE.shot === 10) {
    fpCast = Math.pow(Math.max(Math.sin(t * 0.8), 0), 2);
    const armG = fpRig.getObjectByName('fpArm');
    const armL = fpRig.getObjectByName('fpArmL');
    if (armG) {
      armG.rotation.x = -0.25 + Math.sin(t * 1.4) * 0.1 - fpCast * 0.5;
      armG.position.y = -0.34 + Math.sin(t * 1.1) * 0.015;
      if (armG.userData.staff) armG.userData.staff.visible = true;
      if (armG.userData.sword) armG.userData.sword.visible = false;
    }
    if (armL) {
      const raise = clamp(fpCast * 1.5, 0, 1);
      armL.visible = raise > 0.04;
      armL.position.set(-0.42 + raise * 0.1, -0.92 + raise * 0.55, -0.52 - raise * 0.12);
      armL.rotation.x = -raise * 0.3;
      const orb = armL.userData.orb, glow = armL.userData.orbGlow;
      if (orb) orb.scale.setScalar(0.6 + raise * 0.9 + Math.sin(t * 9) * 0.08 * raise);
      if (glow) { const gs = 0.4 + raise * 1.4; glow.scale.set(gs, gs, 1); glow.material.opacity = 0.35 + raise * 0.5; }
    }
  }
}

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
  if (!joined && !SHOWCASE.on) worldTime = (0.32 + elapsed / 600) % 1;
  stepInput(dt);
  if (SHOWCASE.on) stepShowcase(dt, t); else stepCamera(dt, t);
  stepEntities(dt, t);
  updateAmbientNPCs(dt, t);
  stepBursts(dt);
  stepWindAssets(dt, t);
  const fx = SHOWCASE.on ? SHOWCASE.camLook.x : (joined ? localPos.x : 0), fz = SHOWCASE.on ? SHOWCASE.camLook.z : (joined ? localPos.z : 82);
  const fy = joined ? localPos.y : heightAt(0, 82);
  stepAmbient(fireflies, dt, fx, fy + 2, fz, -0.24, 0.6);
  stepAmbient(pollen, dt, fx, fy + 2, fz, 0.14, 0.9);
  stepAmbient(snowPts, dt, fx, fy + 8, fz, 2.6, 1.6);
  stepAmbient(rainPts, dt, fx, fy + 9, fz, 15, 0.8);
  updateTelegraphs(dt);
  for (const gid in dungeonGates) {
    const ge = dungeonGates[gid]; if (!ge.group.visible) continue;
    const ss = 1 + Math.sin(t * 3.1) * 0.13;
    ge.seal.scale.set(ss, ss, 1);
    ge.seal.material.opacity = 0.62 + Math.sin(t * 2.3) * 0.28;
    ge.sealGlow.material.opacity = 0.4 + Math.sin(t * 2.3 + 1) * 0.14;
  }
  applySky(dt, fx, fz);
  // campfire flicker + flames
  campfireLight.intensity = 2.1 + Math.sin(t * 11) * 0.35 + Math.sin(t * 23.7) * 0.22;
  campfireFlames.forEach((f, i) => { const s = 1 + Math.sin(t * 9 + i * 2) * 0.12; f.scale.set(s, 1 + Math.sin(t * 13 + i) * 0.18, s); });
  stepSmoke(dt, t);
  torchFlames.forEach((fl, i) => {
    if (fl.isSprite) { const s2 = 2.2 + Math.sin(t * 11 + i * 1.7) * 0.35; fl.scale.set(s2, s2, 1); }
    else { const s2 = 1 + Math.sin(t * 13 + i * 2.3) * 0.18; fl.scale.set(s2, 1 + Math.sin(t * 17 + i) * 0.22, s2); }
  });
  if (waterfallMat?.map) waterfallMat.map.offset.y -= dt * 1.1;
  if (waterfallFoam) { const fs = 1 + Math.sin(t * 2.6) * 0.08; waterfallFoam.scale.set(fs, fs, 1); }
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
  if (preview.ok && titleEl && !titleEl.classList.contains('hidden')) previewTick(dt);
  renderer.render(scene, camera);
}
animate();
