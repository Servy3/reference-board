// Shared deterministic world definition — used by BOTH the authoritative server
// and the Three.js client, so terrain height / layout can never drift apart.
//
// P10 RECONSTRUCTION (see docs/p10/WORLD-DESIGN.md): the kingdom was re-laid from
// scratch around a capital-centric geography — Velhaven Crown City on a river
// terrace, Ashwick + Thornwood west, Frostmere NE, Sunken Vale SW, Blackroot NW,
// Forgotten Highlands SE, Hollow Lands + Ancient Kingdom north. Camp, Mirrorwater
// Pond, Bell Crypt and Hollow Den layouts were deliberately preserved (proven
// gameplay geometry); everything else was re-placed.

export const WORLD_SIZE = 560;  // total span; x,z in [-280,280]
export const WORLD_BOUND = 272; // movement clamp
export const MAX_PLAYERS = 5;  // hard design limit per map instance
export const CLASSES = ['mage', 'knight', 'rogue', 'warrior', 'archer', 'paladin', 'necromancer', 'druid', 'assassin', 'ranger', 'berserker', 'spellblade'];  // 12 playable heroes (P10 Phase 2)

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

// River polyline: Highlands lake -> falls -> valley -> Mirrorwater Pond (hydrology spine)
const RIVER = [[168, 150], [150, 118], [128, 84], [104, 62], [72, 54], [48, 54]];
function riverDist(x, z) {
  let best = 1e9;
  for (let i = 0; i < RIVER.length - 1; i++) {
    const [ax, az] = RIVER[i], [bx, bz] = RIVER[i + 1];
    const abx = bx - ax, abz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * abx + (z - az) * abz) / (abx * abx + abz * abz)));
    const dx = x - (ax + abx * t), dz = z - (az + abz * t);
    const d = dx * dx + dz * dz;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

// Settlement / basin pads: smoothstep plateaus guaranteeing buildable ground.
const PADS = [
  { x: 0,    z: 82,   r: 20, h: 0.8 },   // Emberfall Survivor Camp (start, preserved)
  { x: 48,   z: 54,   r: 19, h: -1.15 }, // Mirrorwater Pond basin (preserved)
  { x: 85,   z: -35,  r: 44, h: 2.0 },   // Velhaven Crown City terrace
  { x: -45,  z: -60,  r: 30, h: 1.5 },   // Ashwick
  { x: -68,  z: -78,  r: 24, h: 5.5 },   // Ruins of the Hollow Bell (quest crystals)
  { x: -95,  z: 25,   r: 48, h: 1.0 },   // Thornwood forest floor
  { x: -122, z: 12,   r: 17, h: 1.8 },   // Shrine of the First Tree clearing
  { x: -122, z: -8,   r: 20, h: 1.8 },   // Gloomfen Grotto interior
  { x: 185,  z: -185, r: 52, h: 11 },    // Frostmere
  { x: 222,  z: -158, r: 26, h: 2.6 },   // frozen lake basin
  { x: 168,  z: 140,  r: 15, h: 3.2 },   // Highlands lake basin (river source)
  { x: -185, z: 175,  r: 56, h: -0.4 },  // Sunken Vale
  { x: -205, z: 160,  r: 20, h: -1.7 },  // swamp pool A
  { x: -162, z: 196,  r: 19, h: -1.7 },  // swamp pool B
  { x: -188, z: 148,  r: 16, h: -1.7 },  // swamp pool C
  { x: -195, z: -40,  r: 58, h: 2.2 },   // Blackroot
  { x: 185,  z: 165,  r: 54, h: 9.5 },   // Forgotten Highlands
  { x: -170, z: -185, r: 54, h: 8 },     // Hollow Lands
  { x: 0,    z: -218, r: 58, h: 7 },     // Ancient Kingdom plateau
];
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
  // River valley carve (Highlands -> pond): the kingdom's hydrological spine.
  const rd = riverDist(x, z);
  h -= 2.6 * Math.exp(-(rd * rd) / 64);
  // Rim ring: distant peaks closing the horizon beyond the settled kingdom.
  const R = Math.max(Math.abs(x), Math.abs(z));
  const rimT = smooth(clamp01((R - 185) / 75));
  h += rimT * rimT * (14 + valueNoise(x * 0.015 + 9, z * 0.015 + 9) * 16);
  // NE snow reach + SE highland massif (pads flatten the villages on top of these).
  const ne = smooth(clamp01((x - 120) / 120)) * smooth(clamp01((-z - 100) / 120));
  h += ne * 10;
  const dxs = x - 215, dzs = z - 195;
  h += 16 * Math.exp(-(dxs * dxs + dzs * dzs) / 9800);
  // Gentle southern meadow around the camp.
  const south = Math.max(0, Math.min(1, (z - 60) / 50));
  h = h * (1 - south * 0.35) + 0.8 * south * 0.35;
  h = applyPads(h, x, z, PADS);
  return h;
}

export const LOCATIONS = {
  camp:    { x: 0,    z: 82,   name: 'Emberfall Survivor Camp' },
  pond:    { x: 48,   z: 54,   name: 'Mirrorwater Pond' },
  town:    { x: 85,   z: -35,  name: 'Velhaven — The Crown City' },
  village: { x: -45,  z: -60,  name: 'Ashwick — Abandoned Bell Village' },
  ruins:   { x: -68,  z: -78,  name: 'Ruins of the Hollow Bell' },
  forest:  { x: -95,  z: 25,   name: 'Thornwood — The Ancient Forest' },
  shrine:  { x: -122, z: 12,   name: 'Shrine of the First Tree' },
  frostmere: { x: 185, z: -185, name: 'Frostmere — The Frozen Reach' },
  vale:    { x: -185, z: 175,  name: 'Sunken Vale — Flooded Ruins' },
  blackroot: { x: -195, z: -40, name: 'Blackroot — Corrupted Forest' },
  highlands: { x: 185, z: 165, name: 'The Forgotten Highlands' },
  hollow:  { x: -170, z: -185, name: 'The Hollow Lands' },
  ancient: { x: 0,    z: -218, name: 'Ancient Kingdom Ruins' },
};

// Discovery regions (server XP + client banners)
export const WORLD_REGIONS = [
  { id: 'camp', x: 0, z: 82, r: 30 }, { id: 'pond', x: 48, z: 54, r: 24 },
  { id: 'town', x: 85, z: -35, r: 46 }, { id: 'village', x: -45, z: -60, r: 34 },
  { id: 'ruins', x: -68, z: -78, r: 28 }, { id: 'forest', x: -95, z: 25, r: 44 },
  { id: 'shrine', x: -122, z: 12, r: 32 },
  { id: 'frostmere', x: 185, z: -185, r: 55 }, { id: 'vale', x: -185, z: 175, r: 58 },
  { id: 'blackroot', x: -195, z: -40, r: 58 }, { id: 'highlands', x: 185, z: 165, r: 56 },
  { id: 'hollow', x: -170, z: -185, r: 56 }, { id: 'ancient', x: 0, z: -218, r: 60 },
];

// Capital wall circuit (rect x[49,121] z[-62,-8], gate gap on the south face x[81,89]).
export const CAPITAL = { x: 85, z: -35, x0: 49, x1: 121, z0: -62, z1: -8, gateX0: 81, gateX1: 89 };

const capitalWalls = [];
for (let x = 53; x <= 117; x += 8) {
  capitalWalls.push({ x, z: CAPITAL.z0, w: 8, d: 1.6, kind: 'wall' });
  if (x + 4 <= CAPITAL.gateX0 || x - 4 >= CAPITAL.gateX1)
    capitalWalls.push({ x, z: CAPITAL.z1, w: 8, d: 1.6, kind: 'wall' });
}
for (let z = -58; z <= -14; z += 8) {
  capitalWalls.push({ x: CAPITAL.x0, z, w: 1.6, d: 8, kind: 'wall' });
  capitalWalls.push({ x: CAPITAL.x1, z, w: 1.6, d: 8, kind: 'wall' });
}

export const BUILDINGS = [
  // ── Velhaven, the Crown City (inside the wall circuit) ──
  { x:100,z:-50,w:16,d:12,kind:'hall' },        // royal castle hall
  { x:84, z:-52,w:11,d:9, kind:'towerHouse' },  // west castle tower
  { x:112,z:-38,w:10,d:8, kind:'towerHouse' },  // east tower house
  { x:88, z:-42,w:10,d:9, kind:'towerHouse' },  // Bellspire cathedral tower
  { x:64, z:-24,w:12,d:9, kind:'hall' },        // inn / guildhall
  { x:85, z:-16,w:11,d:8, kind:'market' },      // market hall by the south gate
  { x:58, z:-44,w:10,d:8, kind:'house' }, { x:58, z:-30,w:9,d:8,kind:'house' },
  { x:112,z:-24,w:9, d:8, kind:'house' }, { x:100,z:-18,w:9,d:7,kind:'house' },
  { x:70, z:-54,w:10,d:8, kind:'house' }, { x:108,z:-56,w:9,d:8,kind:'house' },
  ...capitalWalls,
  // ── Ashwick — abandoned bell village ──
  { x:-58,z:-66,w:9,d:8,kind:'house' }, { x:-34,z:-70,w:10,d:8,kind:'house' },
  { x:-48,z:-52,w:9,d:7,kind:'house' }, { x:-30,z:-54,w:8,d:7,kind:'house' },
  { x:-55,z:-74,w:6.5,d:6.5,kind:'bellTower' }, // Hollow Bell tower (mission landmark)
  // ── Ruins of the Hollow Bell ──
  { x:-74,z:-84,w:3,d:3,kind:'pillar' }, { x:-62,z:-72,w:3,d:3,kind:'pillar' },
  { x:-68,z:-88,w:3,d:3,kind:'pillar' }, { x:-58,z:-84,w:3,d:3,kind:'pillar' },
  // ── Shrine of the First Tree — hidden forest village ──
  { x:-133,z:12,w:9,d:8,kind:'house' }, { x:-112,z:13,w:9,d:7,kind:'house' }, { x:-124,z:20,w:8,d:7,kind:'house' },
  { x:-130,z:6,w:3,d:3,kind:'pillar' }, { x:-114,z:6,w:3,d:3,kind:'pillar' },
  { x:-130,z:18,w:3,d:3,kind:'pillar' }, { x:-114,z:18,w:3,d:3,kind:'pillar' },
  // Frostmere cabins
  { x:172,z:-172,w:9,d:8,kind:'house' }, { x:198,z:-196,w:10,d:8,kind:'house' }, { x:186,z:-204,w:9,d:8,kind:'towerHouse' },
  // Sunken Vale stilt houses (foundations rise from the floodwater)
  { x:-198,z:190,w:9,d:8,kind:'house' }, { x:-172,z:162,w:9,d:7,kind:'house' }, { x:-185,z:205,w:10,d:8,kind:'house' },
  // Highlands mountain village
  { x:172,z:150,w:9,d:8,kind:'house' }, { x:196,z:178,w:10,d:8,kind:'house' }, { x:184,z:160,w:10,d:8,kind:'towerHouse' },
  // Ancient Kingdom: ruined hall + pillar ring + broken tower house
  { x:0,z:-224,w:13,d:10,kind:'hall' }, { x:-26,z:-216,w:11,d:8,kind:'towerHouse' },
  { x:-14,z:-205,w:3,d:3,kind:'pillar' }, { x:14,z:-205,w:3,d:3,kind:'pillar' },
  { x:-14,z:-230,w:3,d:3,kind:'pillar' }, { x:14,z:-230,w:3,d:3,kind:'pillar' }, { x:0,z:-238,w:3,d:3,kind:'pillar' },
  // Hollow Lands & Blackroot ruins
  { x:-182,z:-172,w:3,d:3,kind:'pillar' }, { x:-158,z:-198,w:3,d:3,kind:'pillar' }, { x:-208,z:-52,w:3,d:3,kind:'pillar' },
  // ── Dungeon: Bell Crypt (Ancient Kingdom, outer x[-15,15] z[-208,-186]) — layout preserved ──
  { x:-8.75,z:-186,w:12.5,d:1.4,kind:'dungeonWall' }, { x:8.75,z:-186,w:12.5,d:1.4,kind:'dungeonWall' },
  { x:0,z:-208,w:31.4,d:1.4,kind:'dungeonWall' },
  { x:-15.7,z:-197,w:1.4,d:23.4,kind:'dungeonWall' }, { x:15.7,z:-197,w:1.4,d:23.4,kind:'dungeonWall' },
  { x:-8.3,z:-197,w:13.4,d:1.2,kind:'dungeonWall' }, { x:6.3,z:-197,w:9.4,d:1.2,kind:'dungeonWall' }, { x:14.25,z:-197,w:3,d:1.2,kind:'dungeonWall' },
  { x:6,z:-205.5,w:1.2,d:5,kind:'dungeonWall' }, { x:6,z:-198.5,w:1.2,d:3,kind:'dungeonWall' },
  // ── Dungeon: Hollow Den (Blackroot, outer x[-207,-183] z[-51,-33]) — layout preserved ──
  { x:-202,z:-33,w:10,d:1.4,kind:'dungeonWall' }, { x:-188,z:-33,w:10,d:1.4,kind:'dungeonWall' },
  { x:-195,z:-51,w:25.4,d:1.4,kind:'dungeonWall' },
  { x:-207.7,z:-42,w:1.4,d:19.4,kind:'dungeonWall' }, { x:-182.3,z:-42,w:1.4,d:19.4,kind:'dungeonWall' },
  { x:-205.5,z:-42,w:3,d:1.2,kind:'dungeonWall' }, { x:-199.25,z:-42,w:5.5,d:1.2,kind:'dungeonWall' }, { x:-188.25,z:-42,w:10.5,d:1.2,kind:'dungeonWall' },
  // ── Dungeon: Gloomfen Grotto (Thornwood shrine roots, outer x[-135,-109] z[-18,2]) ──
  { x:-128.5,z:2,w:11,d:1.4,kind:'dungeonWall' }, { x:-115.5,z:2,w:11,d:1.4,kind:'dungeonWall' },
  { x:-122,z:-18,w:27.4,d:1.4,kind:'dungeonWall' },
  { x:-135.7,z:-8,w:1.4,d:21.4,kind:'dungeonWall' }, { x:-108.3,z:-8,w:1.4,d:21.4,kind:'dungeonWall' },
  { x:-128.8,z:-8,w:11.4,d:1.2,kind:'dungeonWall' }, { x:-115.2,z:-8,w:11.4,d:1.2,kind:'dungeonWall' },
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
  {
    id: 'grotto', name: 'Gloomfen Grotto', x: -122, z: -8, w: 26, d: 20,
    entrance: { x: -122, z: 4 }, bossHome: { x: -122, z: -14 }, bossKind: 'thornback', elite: true,
    gate: { x: -122, z: -8, w: 3.2, d: 1.8 }, light: 0x7aff9a,
    traps: [{ x: -122, z: -2, r: 1.7, dmg: 14 }, { x: -126, z: -11, r: 1.7, dmg: 16 }],
    treasure: [{ x: -118, z: -16 }],
  },
];

// ── Companion animal homes (tame by offering food; server-owned) ──
export const PET_HOMES = [
  { kind: 'fox', x: -95, z: 30, names: ['Ember', 'Vix', 'Rustle'] },
  { kind: 'wolf', x: -112, z: 8, names: ['Grey', 'Fenris', 'Thorn'] },
  { kind: 'cat', x: -190, z: -34, names: ['Murk', 'Umbra', 'Pounce'] },
  { kind: 'owl', x: -52, z: -66, names: ['Moon', 'Hoot', 'Sable'] },
  { kind: 'hound', x: -38, z: -50, names: ['Bramble', 'Tank', 'Borin'] },
  { kind: 'deer', x: 30, z: 95, names: ['Fern', 'Willow', 'Hart'] },
  { kind: 'spirit', x: 4, z: -208, names: ['Lumen', 'Echo', 'Wisp'] },
];

// Swimmable water (pond + Sunken Vale pools + Highlands lake). Frozen lake is ice — walkable, excluded.
export const WATER_BODIES = [
  { x: 48, z: 54, r: 13.5, level: -0.18 },
  { x: -205, z: 160, r: 11, level: null }, // level = heightAt(center)+0.3 (set lazily)
  { x: -162, z: 196, r: 10, level: null },
  { x: -188, z: 148, r: 8.5, level: null },
  { x: 168, z: 140, r: 10, level: null },
];
export function waterLevelAt(x, z) {
  for (const wb of WATER_BODIES) {
    if (Math.hypot(x - wb.x, z - wb.z) < wb.r) return wb.level ?? (heightAt(wb.x, wb.z) + 0.3);
  }
  return null;
}

export function inTown(x, z) { return x >= CAPITAL.x0 && x <= CAPITAL.x1 && z >= CAPITAL.z0 && z <= CAPITAL.z1; }
export function inSnow(x, z) { return z < -82 || (x > 110 && z < -110) || heightAt(x, z) > 13; }
export function nearCampfire(x, z) {
  return Math.hypot(x, z - 82) < 9 || Math.hypot(x + 45, z + 60) < 8
    || Math.hypot(x - 0, z + 190) < 9 || Math.hypot(x + 195, z + 36) < 9
    || Math.hypot(x + 185, z - 190) < 9 || Math.hypot(x - 185, z - 165) < 9;
}

export const TOWN_PATROL = [
  [55,-14],[115,-14],[115,-56],[55,-56],[85,-18],[85,-54],[58,-35],[112,-35],[85,-35],
];

// Resource node spawns: [type, x, z] — types: wood, berry, herb, crystal, questCrystal, metal, waterSource, board, cache
export const NODE_SPawns = [];
{
  const spots = [
    // wood — Thornwood + shrine + scattered heartland
    ['wood',-98,30],['wood',-110,12],['wood',-84,44],['wood',-118,-2],['wood',-88,52],
    ['wood',24,42],['wood',32,18],['wood',-20,58],['wood',14,-6],['wood',-132,30],
    ['wood',38,-24],['wood',-8,-72],
    // berries — meadow & forest edge
    ['berry',10,70],['berry',-14,64],['berry',22,58],['berry',-40,34],['berry',-76,10],
    ['berry',28,-18],['berry',-24,-16],['berry',52,30],
    // herbs — glowing night herbs near Ashwick / ruins / shrine
    ['herb',-42,-52],['herb',4,-58],['herb',-76,-70],['herb',-50,44],['herb',18,30],['herb',-116,16],
    // crystals — ruins + mountain
    ['crystal',-68,-80],['crystal',-76,-74],['crystal',-60,-88],['crystal',-84,-92],['crystal',30,-76],
    // quest crystals — inside ruins, mission stage 2
    ['questCrystal',-70,-82],['questCrystal',-64,-76],['questCrystal',-74,-70],['questCrystal',-62,-88],
    // metal ore — west quarry / north hills / highlands approach
    ['metal',-88,-60],['metal',-90,-84],['metal',-40,-90],['metal',44,-88],['metal',-96,-30],
    // water source (pond + highlands lake)
    ['water',48,54],['water',168,140],
    // ── outer regions ──
    ['crystal',178,-178],['crystal',196,-202],['crystal',214,-166],['metal',168,-196],['metal',204,-180],['wood',176,-164],['wood',192,-214],
    ['herb',-196,168],['herb',-176,186],['herb',-212,178],['berry',-182,158],['berry',-168,204],['water',-205,160],['water',-162,196],['cache',-192,192],
    ['wood',-206,-48],['wood',-186,-28],['wood',-214,-34],['herb',-198,-58],['herb',-184,-22],['crystal',-208,-62],
    ['metal',176,158],['metal',194,172],['metal',166,182],['crystal',188,150],['crystal',200,196],['wood',172,176],
    ['crystal',-178,-192],['crystal',-162,-176],['cache',-166,-196],['herb',-176,-172],
    ['crystal',-8,-218],['crystal',12,-228],['metal',20,-210],['cache',-18,-224],
    // dungeon treasures (rare loot behind the bosses)
    ['cache',12,-206],['crystal',9,-207],['herb',13,-204],
    ['cache',-186,-48],['metal',-188,-46],['essence',-184,-50],
    ['cache',-118,-16],['crystal',-121,-15],
    // notice boards (monster contracts) — interact, not gathered
    ['board',-6,76],['board',-42,-54],['board',85,-12],['board',180,-178],['board',-180,182],
  ];
  for (const [type, x, z] of spots) NODE_SPawns.push({ type, x, z });
}

// Monster territories (home point, kind) — elite bosses guard the dungeons
export const MONSTER_HOME = [
  { kind:'thornback', x:-95, z:18, quest:'bossBeast' },   // Thornwood guardian (mission target, respawns)
  { kind:'knight',    x:-45, z:-58, quest:'captain' },  // corrupted knight captain in Ashwick (mission)
  { kind:'wraith',    x:-68, z:-80 },  // ruins flier
  { kind:'wraith',    x:-58, z:-72 },
  { kind:'thornback', x:40,  z:-14 },  // second beast on the capital road
  { kind:'knight',    x:52,  z:30 },   // corrupted patrol south-east road
  { kind:'wraith',    x:18,  z:-38 },
  // ── outer regions ──
  { kind:'thornback', x:-195, z:-28 },                    // Blackroot approach beast
  { kind:'thornback', x:-200, z:-47, elite:true, dungeon:'den' },   // Hollow Den boss
  { kind:'knight',    x:-6,   z:-202, elite:true, dungeon:'crypt' }, // Bell Crypt boss
  { kind:'thornback', x:-122, z:-14, elite:true, dungeon:'grotto' },// Gloomfen Grotto boss
  { kind:'knight',    x:190,  z:-190, elite:true },        // Frostmere warlord
  { kind:'wraith',    x:-170, z:-185, elite:true },        // Hollow Lands terror
  { kind:'wraith',    x:-158, z:-172 },
  { kind:'thornback', x:178,  z:158 },                     // Highlands beast
  { kind:'wraith',    x:8,    z:-214 },                    // Ancient guardian
  { kind:'thornback', x:-180, z:168 },                     // Vale mire-stalker
];
