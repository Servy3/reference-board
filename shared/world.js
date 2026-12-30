// Shared deterministic world definition — used by BOTH the authoritative server
// and the Three.js client, so terrain height / layout can never drift apart.

export const WORLD_SIZE = 240; // x,z in [-120,120]
export const MAX_PLAYERS = 5;  // hard design limit per map instance

function hash(ix, iz) {
  let h = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453;
  return h - Math.floor(h);
}
function smooth(t) { return t * t * (3 - 2 * t); }
function valueNoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const a = hash(ix, iz), b = hash(ix + 1, iz), c = hash(ix, iz + 1), d = hash(ix + 1, iz + 1);
  const ux = smooth(fx), uz = smooth(fz);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz; // 0..1
}

// Flat pads: survivor camp, abandoned village, walled town, ruins, pond
const PADS = [
  { x: 0,   z: 82,  r: 20, h: 0.8 },
  { x: -12, z: -38, r: 34, h: 1.4 },
  { x: 66,  z: -52, r: 36, h: 1.8 },
  { x: -68, z: -78, r: 24, h: 6.0 },
  { x: 48,  z: 54,  r: 19, h: -0.6 },
  { x: -58, z: 8,   r: 26, h: 1.2 },
];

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
  // Flatten pads (smooth blend)
  for (const p of PADS) {
    const d = Math.hypot(x - p.x, z - p.z);
    if (d < p.r) {
      const t = smooth(Math.max(0, Math.min(1, 1 - d / p.r)));
      h = h * (1 - t) + p.h * t;
    }
  }
  return h;
}

export const LOCATIONS = {
  camp:    { x: 0,   z: 82,  name: 'Emberfall Survivor Camp' },
  village: { x: -12, z: -38, name: 'Ashwick — Abandoned Village' },
  town:    { x: 66,  z: -52, name: 'Velhaven — Royal City Gate' },
  ruins:   { x: -68, z: -78, name: 'Ruins of the Hollow Bell' },
  forest:  { x: -58, z: 8,   name: 'Thornwood Forest' },
  pond:    { x: 48,  z: 54,  name: 'Mirrorwater Pond' },
};

// Building colliders as AABBs {minX,maxX,minZ,maxZ,kind,rot} — rot is visual only in prototype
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

export function inTown(x, z) { return Math.hypot(x - 66, z + 52) < 34; }
export function inSnow(x, z) { return z < -82; }
export function nearCampfire(x, z) { return Math.hypot(x, z - 82) < 9 || Math.hypot(x + 12, z + 38) < 8; }

// Resource node spawns: [type, x, z] — types: wood, berry, herb, crystal, questCrystal, metal, waterSource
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
  ];
  for (const [type, x, z] of spots) NODE_SPawns.push({ type, x, z });
}

// Town guard patrol waypoints (loop)
export const TOWN_PATROL = [
  [52,-52],[80,-52],[80,-66],[66,-70],[52,-66],[52,-52],
  [66,-40],[80,-40],[80,-52],
];

// Monster territories (home point, kind)
export const MONSTER_HOME = [
  { kind:'thornback', x:-58, z:10 },  // forest guardian (also mission target, respawns)
  { kind:'knight',    x:-14, z:-36 }, // corrupted knight in village
  { kind:'wraith',    x:-68, z:-80 }, // ruins flier
  { kind:'wraith',    x:-58, z:-72 },
  { kind:'thornback', x:36,  z:-70 }, // second beast near town road
  { kind:'knight',    x:40,  z:20 },  // corrupted patrol south-east road
  { kind:'wraith',    x:20,  z:-30 },
];
