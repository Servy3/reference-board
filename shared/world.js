// Shared deterministic world definition — used by BOTH the authoritative server
// and the Three.js client, so terrain height / layout can never drift apart.
// P6: expanded from 240 m to a 560 m kingdom. Core-region heights (R<=125) are
// computed exactly as before; outer regions blend into macro terrain shaping.

export const WORLD_SIZE = 560;  // total span; x,z in [-280,280]
export const WORLD_BOUND = 272; // movement clamp
export const MAX_PLAYERS = 5;  // hard design limit per map instance
export const CLASSES = ['mage', 'knight', 'rogue', 'barbarian'];  // selectable heroes (P9.1)

function hash(ix, iz) {
  let h = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453;
  return h - Math.floor(h);
}
function smooth(t) { return t * t * (3 - 2 * t); }
function clamp01(v) { return Math.max(0, Math.min(1, v)); }
function valueNoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const a = hash(ix, iz), b = hash(ix + 1, iz), c = hash(ix, iz + 1), d = hash(ix, iz + 1);
  const ux = smooth(fx), uz = smooth(fz);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz; // 0..1
}

// Core pads (original kingdom heartland)
const PADS = [
  { x: 0,   z: 82,  r: 20, h: 0.8 },
  { x: -12, z: -38, r: 34, h: 1.4 },
  { x: 66,  z: -52, r: 36, h: 1.8 },
  { x: -68, z: -78, r: 24, h: 6.0 },
  { x: 48,  z: 54,  r: 19, h: -1.15 }, // pond basin (deep enough to swim)
  { x: -58, z: 8,   r: 26, h: 1.2 },
];
// Outer-region pads (applied after macro blending): region hearts + swamp/lake basins
const NEW_PADS = [
  { x: 185,  z: -185, r: 52, h: 11 },   // Frostmere
  { x: 222,  z: -158, r: 26, h: 3.0 },  // frozen lake basin
  { x: -185, z: 175,  r: 56, h: -0.4 }, // Sunken Vale
  { x: -205, z: 160,  r: 20, h: -1.7 }, // swamp pool A
  { x: -162, z: 196,  r: 19, h: -1.7 }, // swamp pool B
  { x: -188, z: 148,  r: 16, h: -1.7 }, // swamp pool C
  { x: -195, z: -40,  r: 58, h: 2.2 },  // Blackroot
  { x: 185,  z: 165,  r: 54, h: 9.5 },  // Forgotten Highlands
  { x: -170, z: -185, r: 54, h: 8 },    // Hollow Lands
  { x: 0,    z: -215, r: 58, h: 7 },    // Ancient Kingdom
];
function macroH(x, z) {
  const n = clamp01((-z - 40) / 150), s = clamp01((z - 40) / 150);
  const w = clamp01((-x - 40) / 150), e = clamp01((x - 40) / 150);
  let m = 0;
  m += n * e * 17;             // Frostmere NE — high snowy reach
  m += n * w * 10;             // Hollow Lands NW — haunted heights
  m += s * e * 12;             // Highlands SE — mountain wilderness
  m -= s * w * 4.2;            // Sunken Vale SW — flooded basin
  m += n * (1 - e) * (1 - w) * 5; // Ancient plateau N-center
  m += valueNoise(x * 0.02 + 77, z * 0.02 + 77) * 9 - 2 + valueNoise(x * 0.008 + 3, z * 0.008 + 3) * 10;
  return m;
}
function applyPads(h, x, z, pads) {
  for (const p of pads) {
    const d = Math.hypot(x - p.x, z - p.z);
    if (d < p.r) {
      const t = smooth(clamp01(1 - d / p.r));
      h = h * (1 - t) + p.h * t;
    }
  }
  return h;
}

export function heightAt(x, z) {
  let h = valueNoise(x * 0.035 + 10, z * 0.035 + 10) * 3.2
        + valueNoise(x * 0.12 + 40, z * 0.12 + 40) * 0.9 - 1.6;
  // Northern mountain / snow ridge and western highlands
  const north = Math.max(0, Math.min(1, (-72 - z) / 42));
  h += north * north * 15 + valueNoise(x * 0.06, z * 0.06) * north * 6;
  const west = Math.max(0, Math.min(1, (-95 - x) / 25));
  h += west * west * 8;
  // Gentle southern meadow
  const south = Math.max(0, Math.min(1, (z - 60) / 50));
  h = h * (1 - south * 0.55) + 0.8 * south * 0.55;
  // Flatten core pads (smooth blend)
  h = applyPads(h, x, z, PADS);
  // Outer kingdom: blend into regional macro terrain beyond the old borders
  const R = Math.max(Math.abs(x), Math.abs(z));
  if (R > 125) {
    const t = smooth(clamp01((R - 125) / 80));
    h = h * (1 - t) + macroH(x, z) * t;
  }
  h = applyPads(h, x, z, NEW_PADS);
  return h;
}

export const LOCATIONS = {
  camp:    { x: 0,   z: 82,  name: 'Emberfall Survivor Camp' },
  village: { x: -12, z: -38, name: 'Ashwick — Abandoned Village' },
  town:    { x: 66,  z: -52, name: 'Velhaven — Royal City Gate' },
  ruins:   { x: -68, z: -78, name: 'Ruins of the Hollow Bell' },
  forest:  { x: -58, z: 8,   name: 'Thornwood Forest' },
  pond:    { x: 48,  z: 54,  name: 'Mirrorwater Pond' },
  frostmere: { x: 185, z: -185, name: 'Frostmere — The Frozen Reach' },
  vale:    { x: -185, z: 175, name: 'Sunken Vale — Flooded Ruins' },
  blackroot: { x: -195, z: -40, name: 'Blackroot — Corrupted Forest' },
  highlands: { x: 185, z: 165, name: 'The Forgotten Highlands' },
  hollow:  { x: -170, z: -185, name: 'The Hollow Lands' },
  ancient: { x: 0,   z: -215, name: 'Ancient Kingdom Ruins' },
};

// Discovery regions (server XP + client banners use LOCATIONS; this list drives server checks)
export const WORLD_REGIONS = [
  { id: 'camp', x: 0, z: 82, r: 30 }, { id: 'forest', x: -58, z: 8, r: 34 },
  { id: 'village', x: -12, z: -38, r: 34 }, { id: 'town', x: 66, z: -52, r: 40 },
  { id: 'ruins', x: -68, z: -78, r: 28 }, { id: 'pond', x: 48, z: 54, r: 24 },
  { id: 'frostmere', x: 185, z: -185, r: 55 }, { id: 'vale', x: -185, z: 175, r: 58 },
  { id: 'blackroot', x: -195, z: -40, r: 58 }, { id: 'highlands', x: 185, z: 165, r: 56 },
  { id: 'hollow', x: -170, z: -185, r: 56 }, { id: 'ancient', x: 0, z: -215, r: 60 },
];

export const BUILDINGS = [
  // Village houses
  { x:-30,z:-48,w:9,d:8,kind:'house' }, { x:-2,z:-52,w:10,d:8,kind:'house' },
  { x:12,z:-44,w:9,d:8,kind:'house' },  { x:-34,z:-24,w:8,d:7,kind:'house' },
  { x:8,z:-26,w:9,d:7,kind:'house' },   { x:-16,z:-64,w:11,d:8,kind:'towerHouse' },
  // Bell tower (mission landmark)
  { x:-12,z:-40,w:6,d:6,kind:'bellTower' },
  // Town buildings (inside walls around 66,-52)
  { x:48,z:-66,w:10,d:8,kind:'house' }, { x:84,z:-66,w:10,d:8,kind:'house' },
  { x:48,z:-38,w:9,d:8,kind:'house' },  { x:84,z:-38,w:9,d:8,kind:'house' },
  { x:66,z:-70,w:12,d:9,kind:'hall' },  { x:66,z:-34,w:11,d:8,kind:'market' },
  // Camp tents are soft colliders handled as circles client-side; ruins pillars
  { x:-74,z:-84,w:3,d:3,kind:'pillar' }, { x:-62,z:-72,w:3,d:3,kind:'pillar' },
  { x:-68,z:-88,w:3,d:3,kind:'pillar' }, { x:-58,z:-84,w:3,d:3,kind:'pillar' },
  // Frostmere cabins
  { x:172,z:-172,w:9,d:8,kind:'house' }, { x:198,z:-196,w:10,d:8,kind:'house' }, { x:186,z:-204,w:9,d:8,kind:'towerHouse' },
  // Sunken Vale stilt houses (foundations rise from the floodwater)
  { x:-198,z:190,w:9,d:8,kind:'house' }, { x:-172,z:162,w:9,d:7,kind:'house' }, { x:-185,z:205,w:10,d:8,kind:'house' },
  // Highlands cabins
  { x:172,z:150,w:9,d:8,kind:'house' }, { x:196,z:178,w:10,d:8,kind:'house' },
  // Ancient Kingdom: ruined hall + pillar ring + broken tower house
  { x:0,z:-224,w:13,d:10,kind:'hall' }, { x:-26,z:-216,w:11,d:8,kind:'towerHouse' },
  { x:-14,z:-205,w:3,d:3,kind:'pillar' }, { x:14,z:-205,w:3,d:3,kind:'pillar' },
  { x:-14,z:-230,w:3,d:3,kind:'pillar' }, { x:14,z:-230,w:3,d:3,kind:'pillar' }, { x:0,z:-238,w:3,d:3,kind:'pillar' },
  // Hollow Lands & Blackroot ruins
  { x:-182,z:-172,w:3,d:3,kind:'pillar' }, { x:-158,z:-198,w:3,d:3,kind:'pillar' }, { x:-208,z:-52,w:3,d:3,kind:'pillar' },
  // ── Dungeon: Bell Crypt (Ancient Kingdom, outer x[-15,15] z[-208,-186]) ──
  { x:-8.75,z:-186,w:12.5,d:1.4,kind:'dungeonWall' }, { x:8.75,z:-186,w:12.5,d:1.4,kind:'dungeonWall' },
  { x:0,z:-208,w:31.4,d:1.4,kind:'dungeonWall' },
  { x:-15.7,z:-197,w:1.4,d:23.4,kind:'dungeonWall' }, { x:15.7,z:-197,w:1.4,d:23.4,kind:'dungeonWall' },
  { x:-8.3,z:-197,w:13.4,d:1.2,kind:'dungeonWall' }, { x:6.3,z:-197,w:9.4,d:1.2,kind:'dungeonWall' }, { x:14.25,z:-197,w:3,d:1.2,kind:'dungeonWall' },
  { x:6,z:-205.5,w:1.2,d:5,kind:'dungeonWall' }, { x:6,z:-198.5,w:1.2,d:3,kind:'dungeonWall' },
  // ── Dungeon: Hollow Den (Blackroot, outer x[-207,-183] z[-51,-33]) ──
  { x:-202,z:-33,w:10,d:1.4,kind:'dungeonWall' }, { x:-188,z:-33,w:10,d:1.4,kind:'dungeonWall' },
  { x:-195,z:-51,w:25.4,d:1.4,kind:'dungeonWall' },
  { x:-207.7,z:-42,w:1.4,d:19.4,kind:'dungeonWall' }, { x:-182.3,z:-42,w:1.4,d:19.4,kind:'dungeonWall' },
  { x:-205.5,z:-42,w:3,d:1.2,kind:'dungeonWall' }, { x:-199.25,z:-42,w:5.5,d:1.2,kind:'dungeonWall' }, { x:-188.25,z:-42,w:10.5,d:1.2,kind:'dungeonWall' },
].map(b => ({ ...b, minX: b.x - b.w/2, maxX: b.x + b.w/2, minZ: b.z - b.d/2, maxZ: b.z + b.d/2 }));

export function collideBuildings(x, z, radius = 0.7) {
  for (const b of BUILDINGS) {
    if (x > b.minX - radius && x < b.maxX + radius && z > b.minZ - radius && z < b.maxZ + radius) {
      const dxl = x - (b.minX - radius), dxr = (b.maxX + radius) - x;
      const dzl = z - (b.minZ - radius), dzr = (b.maxZ + radius) - z;
      const m = Math.min(dxl, dxr, dzl, dzr);
      if (m === dxl) x = b.minX - radius; else if (m === dxr) x = b.maxX + radius;
      else if (m === dzl) z = b.minZ - radius; else z = b.maxZ + radius;
    }
  }
  return { x, z };
}

// ── Dungeons (shared layout: server owns traps/gates/bosses; client renders from rects) ──
export const DUNGEONS = [
  {
    id: 'crypt', name: 'The Bell Crypt', x: 0, z: -197, w: 32, d: 24,
    entrance: { x: 0, z: -183 }, bossHome: { x: -6, z: -202 }, bossKind: 'knight', elite: true,
    gate: { x: 0, z: -197, w: 3.4, d: 1.8 }, light: 0xffb060,
    traps: [{ x: 0, z: -190, r: 1.8, dmg: 16 }, { x: -4, z: -199, r: 1.7, dmg: 18 }, { x: 8, z: -204, r: 1.7, dmg: 18 }],
    treasure: [{ x: 12, z: -206 }],
  },
  {
    id: 'den', name: 'The Hollow Den', x: -195, z: -42, w: 26, d: 20,
    entrance: { x: -195, z: -30 }, bossHome: { x: -200, z: -47 }, bossKind: 'thornback', elite: true,
    gate: { x: -195, z: -42, w: 3.2, d: 1.8 }, light: 0x9a6aff,
    traps: [{ x: -195, z: -36, r: 1.7, dmg: 14 }, { x: -203, z: -44, r: 1.7, dmg: 18 }],
    treasure: [{ x: -186, z: -48 }],
  },
];

// ── Companion animal homes (tame by offering food; server-owned) ──
export const PET_HOMES = [
  { kind: 'fox', x: -28, z: 44, names: ['Ember', 'Vix', 'Rustle'] },
  { kind: 'wolf', x: -58, z: 16, names: ['Grey', 'Fenris', 'Thorn'] },
  { kind: 'cat', x: -190, z: -34, names: ['Murk', 'Umbra', 'Pounce'] },
  { kind: 'owl', x: -64, z: -72, names: ['Moon', 'Hoot', 'Sable'] },
  { kind: 'hound', x: -19, z: -29, names: ['Bramble', 'Tank', 'Borin'] },
  { kind: 'deer', x: 96, z: 108, names: ['Fern', 'Willow', 'Hart'] },
  { kind: 'spirit', x: 4, z: -208, names: ['Lumen', 'Echo', 'Wisp'] },
];

// Swimmable water (pond + Sunken Vale pools). Frozen lake is ice — walkable, excluded.
export const WATER_BODIES = [
  { x: 48, z: 54, r: 13.5, level: -0.18 },
  { x: -205, z: 160, r: 11, level: null }, // level = heightAt(center)+0.3 (set lazily)
  { x: -162, z: 196, r: 10, level: null },
  { x: -188, z: 148, r: 8.5, level: null },
];
export function waterLevelAt(x, z) {
  for (const wb of WATER_BODIES) {
    if (Math.hypot(x - wb.x, z - wb.z) < wb.r) return wb.level ?? (heightAt(wb.x, wb.z) + 0.3);
  }
  return null;
}

export function inTown(x, z) { return Math.hypot(x - 66, z + 52) < 34; }
export function inSnow(x, z) { return z < -82 || (x > 110 && z < -110) || heightAt(x, z) > 13; }
export function nearCampfire(x, z) {
  return Math.hypot(x, z - 82) < 9 || Math.hypot(x + 12, z + 38) < 8
    || Math.hypot(x - 0, z + 190) < 9 || Math.hypot(x + 195, z + 36) < 9
    || Math.hypot(x + 185, z - 190) < 9 || Math.hypot(x - 185, z - 165) < 9;
}

export const TOWN_PATROL = [
  [52,-52],[80,-52],[80,-66],[66,-70],[52,-66],[52,-52],
  [66,-40],[80,-40],[80,-52],
];

// Resource node spawns: [type, x, z] — types: wood, berry, herb, crystal, questCrystal, metal, waterSource, board, cache
export const NODE_SPawns = [];
{
  const spots = [
    // wood — forest + scattered
    ['wood',-52,16],['wood',-64,2],['wood',-46,-4],['wood',-70,18],['wood',-38,26],
    ['wood',24,42],['wood',32,18],['wood',-20,58],['wood',14,-6],['wood',-84,-20],
    ['wood',38,-24],['wood',-8,-72],
    // berries — meadow & forest edge
    ['berry',10,70],['berry',-14,64],['berry',22,58],['berry',-40,34],['berry',-66,-8],
    ['berry',28,-18],['berry',-24,-16],['berry',52,30],
    // herbs — glowing night herbs near village / ruins
    ['herb',-24,-30],['herb',4,-58],['herb',-76,-70],['herb',-50,44],['herb',18,30],['herb',58,-30],
    // crystals — ruins + mountain
    ['crystal',-68,-80],['crystal',-76,-74],['crystal',-60,-88],['crystal',-84,-92],['crystal',30,-76],
    // quest crystals — inside ruins, mission stage 2
    ['questCrystal',-70,-82],['questCrystal',-64,-76],['questCrystal',-74,-70],['questCrystal',-62,-88],
    // metal ore — mountain / quarry
    ['metal',-88,-60],['metal',-90,-84],['metal',-40,-90],['metal',44,-88],['metal',-96,-30],
    // water source (pond)
    ['water',48,54],
    // ── P6 outer regions ──
    ['crystal',178,-178],['crystal',196,-202],['crystal',214,-166],['metal',168,-196],['metal',204,-180],['wood',176,-164],['wood',192,-214],
    ['herb',-196,168],['herb',-176,186],['herb',-212,178],['berry',-182,158],['berry',-168,204],['water',-205,160],['water',-162,196],['cache',-192,192],
    ['wood',-206,-48],['wood',-186,-28],['wood',-214,-34],['herb',-198,-58],['herb',-184,-22],['crystal',-208,-62],
    ['metal',176,158],['metal',194,172],['metal',166,182],['crystal',188,150],['crystal',200,196],['wood',172,176],
    ['crystal',-178,-192],['crystal',-162,-176],['cache',-166,-196],['herb',-176,-172],
    ['crystal',-8,-218],['crystal',12,-228],['metal',20,-210],['cache',-18,-224],
    // dungeon treasures (rare loot behind the bosses)
    ['cache',12,-206],['crystal',9,-207],['herb',13,-204],
    ['cache',-186,-48],['metal',-188,-46],['essence',-184,-50],
    // notice boards (monster contracts) — interact, not gathered
    ['board',-7,74],['board',-18,-32],['board',63,-31],['board',180,-178],['board',-180,182],
  ];
  for (const [type, x, z] of spots) NODE_SPawns.push({ type, x, z });
}

// Monster territories (home point, kind) — elite bosses guard the dungeons
export const MONSTER_HOME = [
  { kind:'thornback', x:-58, z:10 },  // forest guardian (also mission target, respawns)
  { kind:'knight',    x:-14, z:-36 }, // corrupted knight in village
  { kind:'wraith',    x:-68, z:-80 }, // ruins flier
  { kind:'wraith',    x:-58, z:-72 },
  { kind:'thornback', x:36,  z:-70 }, // second beast near town road
  { kind:'knight',    x:40,  z:20 },  // corrupted patrol south-east road
  { kind:'wraith',    x:20,  z:-30 },
  // ── P6 outer regions ──
  { kind:'thornback', x:-195, z:-28 },                    // Blackroot approach beast
  { kind:'thornback', x:-200, z:-47, elite:true, dungeon:'den' },   // Hollow Den boss
  { kind:'knight',    x:-6,   z:-202, elite:true, dungeon:'crypt' }, // Bell Crypt boss
  { kind:'knight',    x:190,  z:-190, elite:true },        // Frostmere warlord
  { kind:'wraith',    x:-170, z:-185, elite:true },        // Hollow Lands terror
  { kind:'wraith',    x:-158, z:-172 },
  { kind:'thornback', x:178,  z:158 },                     // Highlands beast
  { kind:'wraith',    x:6,    z:-211 },                    // Ancient guardian
  { kind:'thornback', x:-180, z:168 },                     // Vale mire-stalker
];
