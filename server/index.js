// EMBERFALL — authoritative co-op game server.
// Clients send intent only. The server owns movement, AI, combat, loot, crafting,
// wanted state and mission progress. MAX 5 PLAYERS per room/instance — enforced here.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import {
  heightAt, collideBuildings, inTown, inSnow, nearCampfire,
  NODE_SPawns, MONSTER_HOME, TOWN_PATROL, MAX_PLAYERS, BUILDINGS,
} from '../shared/world.js';
import { initBloodShadow, shadowMonsterDamage, bloodShadowEnabled, shadowStats } from './bloodBridge.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(__dirname, '..', 'dist');
const PORT = process.env.PORT || 3000;
const TICK_MS = 50;          // 20 Hz simulation
const SNAP_MS = 66;          // ~15 Hz snapshots
const PLAYER_COLORS = [0xe8643c, 0x3c9be8, 0x53c46a, 0xf2b23e, 0xb47ae0];
const SPAWN_SLOTS = [[-4,84],[4,86],[-7,78],[7,80],[0,90]];

const dist2d = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
let uid = 1;
const TOKENS = ['ember','bell','thorn','wraith','haven','ash','moon','fern'];
function roomCode() { return (TOKENS[Math.floor(Math.random()*TOKENS.length)] + Math.floor(10+Math.random()*89)).toUpperCase(); }

// ---------------------------------------------------------------- monsters
const MONSTER_DEFS = {
  thornback: { hp: 460, dmg: 34, speed: 3.4, range: 4.2, aggro: 20, weak: 'fire',  scale: 1.5, name: 'Thornback' },
  knight:    { hp: 340, dmg: 26, speed: 3.8, range: 3.0, aggro: 21, weak: 'lightning', scale: 1.15, name: 'Corrupted Knight' },
  wraith:    { hp: 175, dmg: 18, speed: 5.2, range: 24,  aggro: 26, weak: 'lightning', scale: 1.0, name: 'Hollow Wraith' },
};
function makeMonster(def, i) {
  const d = MONSTER_DEFS[def.kind];
  const quest = (def.kind === 'thornback' && def.x === -58) ? 'bossBeast'
             : (def.kind === 'knight' && def.x === -14) ? 'captain' : null;
  return {
    id: uid++, kind: def.kind, quest, name: d.name, weak: d.weak, scale: d.scale,
    x: def.x, z: def.z, y: heightAt(def.x, def.z), yaw: Math.random() * 6.28,
    home: { x: def.x, z: def.z }, hp: d.hp, maxHp: d.hp, dmg: d.dmg, speed: d.speed,
    range: d.range, aggro: d.aggro, state: 'idle', stateT: 0, atkCd: 0, burn: 0, slow: 0,
    targetId: null, dead: false, respawnT: 0, flash: 0, wanderT: Math.random() * 3,
    tx: def.x, tz: def.z,
  };
}
function makeGuard(i) {
  const wp = TOWN_PATROL[i % TOWN_PATROL.length];
  return {
    id: uid++, x: wp[0], z: wp[1], y: heightAt(wp[0], wp[1]), yaw: 0,
    hp: 160, maxHp: 160, state: 'patrol', wp: i % TOWN_PATROL.length, atkCd: 0,
    targetId: null, flash: 0, dead: false, respawnT: 0, scale: 1,
  };
}

// ---------------------------------------------------------------- room
class Room {
  constructor(code) {
    this.code = code;
    this.players = new Map();
    this.monsters = MONSTER_HOME.map((d, i) => makeMonster(d, i));
    this.guards = Array.from({ length: 6 }, (_, i) => makeGuard(i));
    this.projectiles = [];
    this.drops = [];
    this.events = [];
    this.time = 0.32; // 0..1 day fraction, starts morning
    this.mission = { stage: 0, crystals: 0, done: false };
    this.nodes = NODE_SPawns.map(n => ({ id: uid++, ...n, y: heightAt(n.x, n.z), available: true, respawnT: 0 }));
    // Town supply caches (stealing raises suspicion)
    for (const [x, z] of [[60,-36],[72,-64],[52,-58]]) {
      this.nodes.push({ id: uid++, type: 'cache', x, z, y: heightAt(x, z), available: true, respawnT: 0 });
    }
    this.notes = [
      { id: uid++, x: -7, z: -33, title: 'Ashwick Notice', text: '“By order of the Crown: the Bell Wardens are fugitives. Any Hollowtouched seen helping the sick will be taken. — Captain Rourke”' },
      { id: uid++, x: 3, z: 80, title: 'Warden Mira', text: '“The campfire ward holds while we burn Bell-ash. Eat, drink, keep warm — then go learn what broke the Bell. Start with Ashwick, north-west.”' },
      { id: uid++, x: 62, z: -44, title: 'Market Gossip', text: '“They say the Knight Captain still patrols Ashwick. And the Thornwood beast… it’s got half a crown of antlers, poor thing.”' },
    ];
  }
  emit(kind, data = {}) { this.events.push({ kind, ...data }); }
  alivePlayers() { return [...this.players.values()].filter(p => !p.downed && p.hp > 0); }

  addPlayer(ws, name) {
    const slot = this.players.size;
    const [sx, sz] = SPAWN_SLOTS[slot % SPAWN_SLOTS.length];
    const p = {
      id: uid++, ws, name: name || 'Survivor', color: PLAYER_COLORS[slot % PLAYER_COLORS.length],
      x: sx + (Math.random() - .5) * 2, z: sz + (Math.random() - .5) * 2, y: 0,
      yaw: Math.PI, pitch: 0, vx: 0, vz: 0, speedNow: 0, moving: false, sprinting: false,
      crouch: false, reviveHold: false,
      hp: 100, maxHp: 100, stamina: 100, hunger: 85, thirst: 85, warmth: 100, mana: 100,
      durability: 100, downed: false, downedT: 0, dead: false, capturedBy: null,
      suspicion: 0, wanted: 0, hideT: 0, disguise: false,
      inv: { wood: 2, berry: 2, herb: 1, crystal: 0, metal: 0, meat: 0, hide: 0, essence: 0, potion: 1, tonic: 1, meal: 0, waterskin: 1 },
      spells: ['fire', 'heal'], cds: { fire: 0, frost: 0, lightning: 0, heal: 0 },
      lastAtkBy: null, anim: 'idle', atkT: 0, castT: 0, hurtT: 0,
    };
    p.y = heightAt(p.x, p.z);
    this.players.set(p.id, p);
    this.emit('join', { name: p.name, color: p.color });
    return p;
  }
  removePlayer(p) { this.players.delete(p.id); this.emit('leave', { name: p.name }); }

  addDrop(type, x, z) { this.drops.push({ id: uid++, type, x, z, y: heightAt(x, z), t: 0 }); }

  damageMonster(m, dmg, element, attacker) {
    if (m.dead) return;
    let d = dmg;
    if (element === MONSTER_DEFS[m.kind].weak) d *= 1.5;
    if (m.slow > 0) d *= 1.25;
    let frontalBlocked = false;
    if (m.kind === 'knight' && element !== 'lightning' && attacker) {
      const facingDot = Math.cos(Math.atan2(attacker.x - m.x, attacker.z - m.z) - m.yaw);
      if (facingDot > 0.4) { d *= 0.35; frontalBlocked = true; } // shield block from the front
    }
    // Blood migration shadow mode (docs/migration): Blood recomputes the same
    // damage for verification only; the JS value above stays authoritative.
    if (bloodShadowEnabled() && attacker) {
      shadowMonsterDamage(dmg, m.kind, element, m.slow > 0, frontalBlocked, d);
    }
    m.hp -= d; m.flash = 0.15;
    if (attacker) m.targetId = attacker.id;
    if (element === 'fire') m.burn = 4;
    if (element === 'frost') m.slow = 3.5;
    this.emit('hitMonster', { x: m.x, y: (m.y + 2), z: m.z, element, dmg: Math.round(d), kind: m.kind });
    if (m.hp <= 0) {
      m.dead = true; m.state = 'dead'; m.respawnT = m.quest ? 300 : 75;
      this.addDrop('meat', m.x + 1, m.z); this.addDrop('hide', m.x - 1, m.z + 1);
      if (m.kind === 'wraith') this.addDrop('essence', m.x, m.z);
      if (m.kind === 'knight') this.addDrop('metal', m.x, m.z);
      this.emit('monsterDown', { name: m.name, kind: m.kind, quest: m.quest, by: attacker?.name });
      if (attacker) { attacker.inv.crystal += m.kind === 'wraith' ? 1 : 0; }
      // Mission progression (shared)
      if (this.mission.stage === 2 && m.quest === 'bossBeast') { this.mission.stage = 3; this.emit('mission', { text: 'The Thornwood beast sleeps. Now face the Corrupted Knight Captain in Ashwick.' }); }
      else if (this.mission.stage === 3 && m.quest === 'captain') { this.mission.stage = 4; this.emit('mission', { text: 'The Captain falls. Ring the Bell Shard in Ashwick tower (E).' }); }
    }
  }
  damageGuard(g, dmg, attacker) {
    if (g.dead) return;
    g.hp -= dmg; g.flash = 0.15;
    if (attacker) { g.targetId = attacker.id; g.state = 'chase'; attacker.wanted = Math.max(attacker.wanted, 2); attacker.suspicion = 100; }
    if (g.hp <= 0) {
      g.dead = true; g.respawnT = 90;
      this.emit('guardDown', { by: attacker?.name });
      if (attacker) attacker.wanted = Math.min(5, attacker.wanted + 1);
    }
  }
  hurtPlayer(p, dmg, source, byGuard = false) {
    if (p.dead || p.downed) return;
    p.hp -= dmg; p.hurtT = 0.3; p.lastAtkBy = source;
    this.emit('hurt', { playerId: p.id, dmg: Math.round(dmg) });
    if (p.hp <= 0) {
      p.hp = 0;
      if (byGuard) {
        // Captured by the Crown: wake at camp, lose 20% of loose resources, wanted drops a star.
        const lost = {};
        for (const k of ['wood','berry','herb','crystal','metal','meat','hide']) { const l = Math.floor(p.inv[k] * 0.2); p.inv[k] -= l; if (l) lost[k] = l; }
        p.x = 0; p.z = 86; p.y = heightAt(0, 86); p.hp = 70; p.wanted = Math.max(0, p.wanted - 1); p.suspicion = 0;
        this.emit('captured', { playerId: p.id, name: p.name, lost });
      } else {
        p.downed = this.players.size > 1; p.downedT = 45;
        if (!p.downed) this.respawn(p);
        else this.emit('downed', { playerId: p.id, name: p.name });
      }
    }
  }
  respawn(p) {
    p.hp = 80; p.hunger = Math.max(p.hunger, 40); p.thirst = Math.max(p.thirst, 40); p.warmth = 80;
    p.x = (Math.random() - .5) * 8; p.z = 86 + (Math.random() - .5) * 6; p.y = heightAt(p.x, p.z);
    p.downed = false; p.dead = false; p.downedT = 0;
    this.emit('respawn', { playerId: p.id, name: p.name });
  }

  castSpell(p, spell) {
    const defs = {
      fire:      { cost: 15, cd: 0.7, dmg: 32, speed: 30, element: 'fire' },
      frost:     { cost: 15, cd: 0.9, dmg: 20, speed: 34, element: 'frost' },
      lightning: { cost: 30, cd: 2.4, dmg: 75, speed: 70, element: 'lightning' },
    };
    if (!p.spells.includes(spell)) return;
    if (spell === 'heal') {
      if (p.mana < 25 || p.cds.heal > 0) return;
      p.mana -= 25; p.cds.heal = 4; p.castT = 0.5; p.anim = 'cast';
      for (const q of this.players.values()) {
        if (dist2d(p, q) < 9 && !q.downed) { q.hp = Math.min(q.maxHp, q.hp + (q.id === p.id ? 55 : 40)); this.emit('healFx', { x: q.x, y: q.y + 1.4, z: q.z, playerId: q.id }); }
      }
      this.emit('cast', { element: 'heal', x: p.x, y: p.y + 1.6, z: p.z });
      return;
    }
    const def = defs[spell];
    if (!def || p.mana < def.cost || (p.cds[spell] || 0) > 0 || p.downed) return;
    p.mana -= def.cost; p.cds[spell] = def.cd; p.castT = 0.45; p.anim = 'cast';
    const cp = Math.cos(p.pitch), sp = Math.sin(p.pitch);
    const dir = { x: Math.sin(p.yaw) * cp, y: sp, z: Math.cos(p.yaw) * cp };
    this.projectiles.push({
      id: uid++, kind: spell, element: def.element, dmg: def.dmg, ownerId: p.id,
      x: p.x + dir.x * 1.2, y: p.y + 1.6 + dir.y, z: p.z + dir.z * 1.2,
      vx: dir.x * def.speed, vy: dir.y * def.speed + 1.2, vz: dir.z * def.speed, life: 2.2,
    });
    this.emit('cast', { element: def.element, x: p.x, y: p.y + 1.6, z: p.z });
  }

  melee(p) {
    if (p.downed || p.atkT > 0 || p.stamina < 12) return;
    p.stamina -= 12; p.atkT = 0.38; p.anim = 'attack';
    const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
    let hitSomething = false;
    for (const m of this.monsters) {
      if (m.dead) continue;
      const d = dist2d(p, m);
      const range = m.kind === 'thornback' ? 5.2 : 3.4;
      if (d < range) {
        const dot = ((m.x - p.x) * fx + (m.z - p.z) * fz) / (d || 1);
        if (dot > 0.15 || d < 1.6) { this.damageMonster(m, 24, 'physical', p); hitSomething = true; }
      }
    }
    for (const g of this.guards) {
      if (g.dead) continue;
      const d = dist2d(p, g);
      if (d < 3.1) {
        const dot = ((g.x - p.x) * fx + (g.z - p.z) * fz) / (d || 1);
        if (dot > 0.15 || d < 1.4) { this.damageGuard(g, 24, p); hitSomething = true; }
      }
    }
    if (hitSomething) p.durability = Math.max(5, p.durability - 2);
    this.emit('swing', { playerId: p.id });
  }

  interact(p) {
    if (p.downed) return;
    // Bell shard — mission finale
    const bellDist = Math.hypot(p.x + 12, p.z + 40);
    if (bellDist < 7 && this.mission.stage === 4) {
      this.mission.stage = 5; this.mission.done = true;
      for (const q of this.players.values()) if (!q.spells.includes('lightning')) q.spells.push('lightning');
      this.emit('missionComplete', { text: 'The Bell Shard rings again! Lightning magic is yours. The kingdom stirs…' });
      this.emit('cast', { element: 'lightning', x: -12, y: heightAt(-12,-40) + 9, z: -40 });
      return;
    }
    // Lore / NPC notes
    for (const n of this.notes) {
      if (Math.hypot(p.x - n.x, p.z - n.z) < 4.5) { this.emit('note', { playerId: p.id, title: n.title, text: n.text }); return; }
    }
    // Nearest available resource node
    let best = null, bestD = 4.2;
    for (const n of this.nodes) {
      if (!n.available) continue;
      const d = Math.hypot(p.x - n.x, p.z - n.z);
      if (d < bestD) { best = n; bestD = d; }
    }
    if (best) { this.gatherNode(p, best); return; }
    // Fallback hint
    this.emit('hint', { playerId: p.id, text: 'Nothing to gather here. Look for glowing herbs, berry bushes, trees, crystals — or press E at the pond to drink.' });
  }

  gatherNode(p, n) {
    n.available = false; n.respawnT = n.type === 'questCrystal' ? 180 : 50;
    const give = (item, count = 1) => { p.inv[item] = (p.inv[item] || 0) + count; };
    let label = '';
    switch (n.type) {
      case 'wood': give('wood', 2); label = '+2 Wood'; break;
      case 'berry': give('berry', 2); label = '+2 Berries (press F to eat)'; break;
      case 'herb': give('herb', 1); label = '+1 Glowherb'; break;
      case 'crystal': give('crystal', 1); label = '+1 Aether Crystal'; break;
      case 'metal': give('metal', 1); label = '+1 Iron Ore'; break;
      case 'questCrystal':
        give('crystal', 1); label = 'Bell Crystal recovered!';
        if (this.mission.stage === 1) {
          this.mission.crystals++;
          if (this.mission.crystals >= 3) { this.mission.stage = 2; this.emit('mission', { text: 'Crystals hum. Hunt the Thornback in Thornwood (west) — fire magic burns its thorns.' }); }
          else this.emit('mission', { text: `Bell Crystals ${this.mission.crystals}/3` });
        }
        break;
      case 'water': give('waterskin', 1); p.thirst = Math.min(100, p.thirst + 45); label = 'You drink deep. +1 Waterskin (B to drink)'; break;
      case 'cache':
        give('metal', 1); give('meal', 1); label = 'Supply cache! +1 Iron, +1 Meal… but eyes are watching.';
        p.suspicion = Math.min(100, p.suspicion + 55); if (p.suspicion >= 100) p.wanted = Math.max(p.wanted, 1);
        break;
    }
    this.emit('loot', { playerId: p.id, text: label, x: n.x, y: n.y + 1.5, z: n.z });
    this.emit('gatherFx', { type: n.type, x: n.x, y: n.y + 1, z: n.z });
  }

  useItem(p, item) {
    if (p.downed) return;
    if (item === 'potion' && p.inv.potion > 0) { p.inv.potion--; p.hp = Math.min(p.maxHp, p.hp + 50); this.emit('healFx', { x: p.x, y: p.y + 1.4, z: p.z, playerId: p.id }); }
    else if (item === 'tonic' && p.inv.tonic > 0) { p.inv.tonic--; p.mana = Math.min(100, p.mana + 60); this.emit('healFx', { x: p.x, y: p.y + 1.4, z: p.z, playerId: p.id }); }
    else if (item === 'berry' && p.inv.berry > 0) { p.inv.berry--; p.hunger = Math.min(100, p.hunger + 22); }
    else if (item === 'meal' && p.inv.meal > 0) { p.inv.meal--; p.hunger = Math.min(100, p.hunger + 55); p.hp = Math.min(p.maxHp, p.hp + 15); }
    else if (item === 'waterskin' && p.inv.waterskin > 0) { p.inv.waterskin--; p.thirst = Math.min(100, p.thirst + 55); }
    else if (item === 'meat' && p.inv.meat > 0) { p.inv.meat--; p.hunger = Math.min(100, p.hunger + 12); }
  }

  craft(p, recipe) {
    const R = {
      potion:  { herb: 1, crystal: 1 },
      tonic:   { herb: 1, berry: 1 },
      meal:    { meat: 1, herb: 1 },
      cloak:   { hide: 2, herb: 1 },
      repair:  { metal: 1, wood: 1 },
      frost:   { crystal: 2, essence: 1 },
    }[recipe];
    if (!R || p.downed) return;
    for (const [k, v] of Object.entries(R)) if ((p.inv[k] || 0) < v) { this.emit('hint', { playerId: p.id, text: 'Not enough materials.' }); return; }
    if (recipe === 'frost' && p.spells.includes('frost')) { this.emit('hint', { playerId: p.id, text: 'You already know Frost.' }); return; }
    if (recipe === 'cloak' && p.disguise) { this.emit('hint', { playerId: p.id, text: 'Your disguise cloak already hides you.' }); return; }
    for (const [k, v] of Object.entries(R)) p.inv[k] -= v;
    const nearFire = nearCampfire(p.x, p.z);
    if (recipe === 'repair' && !nearFire) { for (const [k, v] of Object.entries(R)) p.inv[k] += v; this.emit('hint', { playerId: p.id, text: 'Blade repair needs a campfire (Emberfall Camp).' }); return; }
    let label = '';
    if (recipe === 'potion') { p.inv.potion++; label = 'Crafted Healing Potion (1)'; }
    if (recipe === 'tonic') { p.inv.tonic++; label = 'Crafted Mana Tonic (2)'; }
    if (recipe === 'meal') { p.inv.meal++; label = 'Cooked a hearty Meal (F)'; }
    if (recipe === 'cloak') { p.disguise = true; label = 'Disguise Cloak woven — guards will recognise you far slower.'; }
    if (recipe === 'repair') { p.durability = 100; label = 'Blade repaired & sharpened.'; }
    if (recipe === 'frost') { p.spells.push('frost'); label = 'You learned FROST SHARD (key 4). Frost slows monsters for +damage — combos! '; }
    this.emit('loot', { playerId: p.id, text: label });
  }

  // -------------------------------------------------------------- simulation
  step(dt) {
    this.time = (this.time + dt / 600) % 1; // 10-minute day
    // players
    for (const p of this.players.values()) {
      for (const k in p.cds) p.cds[k] = Math.max(0, p.cds[k] - dt);
      p.atkT = Math.max(0, p.atkT - dt); p.castT = Math.max(0, p.castT - dt); p.hurtT = Math.max(0, p.hurtT - dt);
      if (!p.downed && p.hp > 0) {
        // survival drains
        p.hunger = Math.max(0, p.hunger - dt * 0.32);
        p.thirst = Math.max(0, p.thirst - dt * 0.45);
        p.mana = Math.min(100, p.mana + dt * 4);
        if (inSnow(p.x, p.z) && !nearCampfire(p.x, p.z)) p.warmth = Math.max(0, p.warmth - dt * 2.2);
        else if (nearCampfire(p.x, p.z)) p.warmth = Math.min(100, p.warmth + dt * 14);
        else p.warmth = Math.min(100, p.warmth + dt * 1.2);
        if (p.hunger <= 0 || p.thirst <= 0 || p.warmth <= 0) p.hp = Math.max(1, p.hp - dt * 1.4);
        // stamina
        const wantSprint = p.input?.sprint && p.moving && p.stamina > 2;
        p.stamina = clamp(p.stamina + (wantSprint ? -dt * 14 : dt * 16), 0, 100);
        // movement (server-authoritative, input vector rotated by yaw)
        const inp = p.input || { mx: 0, mz: 0 };
        const len = Math.hypot(inp.mx, inp.mz);
        p.moving = len > 0.1 && !p.crouch ? true : len > 0.1;
        if (len > 0.1) {
          let mx = inp.mx / Math.max(1, len), mz = inp.mz / Math.max(1, len);
          const sin = Math.sin(p.yaw), cos = Math.cos(p.yaw);
          const wx = mz * sin - mx * cos, wz = mz * cos + mx * sin; // camera-relative: mz=forward, mx=right (right = (-cos, sin) for yaw convention)
          let speed = p.crouch ? 2.2 : (wantSprint ? 9.5 : 5.6);
          if (p.hunger < 15) speed *= 0.75;
          p.x += wx * speed * dt; p.z += wz * speed * dt;
          p.speedNow = speed;
        } else p.speedNow = 0;
        p.x = clamp(p.x, -118, 118); p.z = clamp(p.z, -118, 118);
        const c = collideBuildings(p.x, p.z, 0.8); p.x = c.x; p.z = c.z;
        p.y = heightAt(p.x, p.z);
        p.anim = p.castT > 0 ? 'cast' : p.atkT > 0 ? 'attack' : p.moving ? (p.speedNow > 7 ? 'run' : 'walk') : 'idle';
        // revive channel
        if (p.reviveHold) {
          const target = [...this.players.values()].find(q => q.downed && dist2d(p, q) < 3.2);
          if (target) {
            target.downedT -= dt * 3.2;
            if (target.downedT <= 0) { target.downed = false; target.hp = 45; this.emit('revived', { playerId: target.id, name: target.name, by: p.name }); }
          }
        }
        // wanted / suspicion
        this.stepWanted(p, dt);
        // mission stage 0: reach the Bell Tower
        if (this.mission.stage === 0 && Math.hypot(p.x + 12, p.z + 40) < 13) {
          this.mission.stage = 1;
          this.emit('mission', { text: 'Beneath the cracked Bell Shard, three crystals pulse in the Ruins (north-west). Recover them (E).' });
          this.emit('note', { playerId: p.id, title: 'The Hollow Bell', text: '“When the Bell cracked, the curse took the Crown first. Kings became knights. Knights became… that.” — Ashwick journal' });
        }
      } else if (p.downed) {
        p.downedT -= dt;
        if (p.downedT <= 0) { this.respawn(p); }
      }
      // drop auto-pickup
      for (let i = this.drops.length - 1; i >= 0; i--) {
        const dr = this.drops[i];
        if (Math.hypot(p.x - dr.x, p.z - dr.z) < 2.0 && !p.downed) {
          p.inv[dr.type] = (p.inv[dr.type] || 0) + 1;
          this.emit('loot', { playerId: p.id, text: `+1 ${dr.type === 'essence' ? 'Wraith Essence' : dr.type}` });
          this.drops.splice(i, 1);
        }
      }
    }
    // monsters
    for (const m of this.monsters) {
      m.flash = Math.max(0, m.flash - dt); m.atkCd -= dt;
      if (m.burn > 0) { m.burn -= dt; m.hp -= dt * 5; if (m.hp <= 0 && !m.dead) { m.hp = 0; this.damageMonster(m, 1, 'fire', null); } }
      m.slow = Math.max(0, m.slow - dt);
      if (m.dead) { m.respawnT -= dt; if (m.respawnT <= 0) { const d = MONSTER_DEFS[m.kind]; m.hp = d.hp; m.maxHp = d.hp; m.dead = false; m.state = 'idle'; m.x = m.home.x; m.z = m.home.z; } continue; }
      // pick target
      let target = this.players.get(m.targetId);
      if (!target || target.downed || target.hp <= 0 || dist2d(m, target) > m.aggro * 1.7) {
        let best = null, bd = m.aggro;
        for (const p of this.alivePlayers()) { const d = dist2d(m, p); if (d < bd) { bd = d; best = p; } }
        target = best; m.targetId = best?.id || null;
      }
      const homeD = Math.hypot(m.x - m.home.x, m.z - m.home.z);
      if (target && homeD < 55) {
        const d = dist2d(m, target);
        const dirYaw = Math.atan2(target.x - m.x, target.z - m.z);
        m.yaw = turnToward(m.yaw, dirYaw, dt * 3);
        if (m.kind === 'wraith') {
          // keeps distance, shoots bolts
          if (d > 9) moveEntity(m, target.x, target.z, m.speed * (m.slow > 0 ? 0.55 : 1), dt);
          if (d < 26 && m.atkCd <= 0) {
            m.state = 'cast'; m.atkCd = 2.3;
            const ty = target.y + 1.2;
            const dx = target.x - m.x, dy = ty - (m.y + 2.4), dz = target.z - m.z;
            const L = Math.hypot(dx, dy, dz) || 1;
            this.projectiles.push({ id: uid++, kind: 'shadow', element: 'shadow', dmg: m.dmg, ownerId: -m.id, x: m.x, y: m.y + 2.4, z: m.z, vx: dx / L * 17, vy: dy / L * 17, vz: dz / L * 17, life: 3 });
          } else if (m.state !== 'cast' || m.atkCd < 1.9) m.state = 'chase';
        } else {
          if (d > m.range * 0.9) { moveEntity(m, target.x, target.z, m.speed * (m.slow > 0 ? 0.55 : 1), dt); m.state = 'chase'; }
          else if (m.atkCd <= 0) {
            m.state = 'attack'; m.atkCd = m.kind === 'thornback' ? 2.6 : 1.5;
            const hitR = m.kind === 'thornback' ? 5.6 : 3.6;
            for (const p of this.alivePlayers()) if (dist2d(m, p) < hitR) this.hurtPlayer(p, m.dmg, m.kind);
            this.emit('monsterAttack', { kind: m.kind, x: m.x, y: m.y + 1, z: m.z });
          } else m.state = 'attack';
        }
      } else {
        m.targetId = null; m.state = 'idle';
        m.wanderT -= dt;
        if (m.wanderT <= 0) { m.wanderT = 3 + Math.random() * 3; m.tx = m.home.x + (Math.random() - .5) * 16; m.tz = m.home.z + (Math.random() - .5) * 16; }
        moveEntity(m, m.tx, m.tz, m.speed * 0.32, dt);
      }
      m.y = heightAt(m.x, m.z) + (m.kind === 'wraith' ? 3.2 + Math.sin(this.time * 40 + m.id) * 0.35 : 0);
    }
    // guards
    for (const g of this.guards) {
      g.flash = Math.max(0, g.flash - dt); g.atkCd -= dt;
      if (g.dead) { g.respawnT -= dt; if (g.respawnT <= 0) { g.dead = false; g.hp = g.maxHp; const wp = TOWN_PATROL[g.wp % TOWN_PATROL.length]; g.x = wp[0]; g.z = wp[1]; g.state = 'patrol'; } continue; }
      let target = this.players.get(g.targetId);
      if (!target || target.downed || (target.wanted < 1 && target.suspicion < 55)) {
        let best = null, bd = 1e9;
        for (const p of this.players.values()) {
          if (p.downed) continue;
          const d = dist2d(g, p);
          const seen = d < (p.crouch ? 11 : 20) && (p.wanted >= 1 || inTown(p.x, p.z));
          if (seen && d < bd) { bd = d; best = p; }
        }
        target = best; g.targetId = best?.id || null;
      }
      if (target && (target.wanted >= 1 || target.suspicion >= 55)) {
        g.state = 'chase';
        const d = dist2d(g, target);
        g.yaw = turnToward(g.yaw, Math.atan2(target.x - g.x, target.z - g.z), dt * 4);
        if (d > 2.3) moveEntity(g, target.x, target.z, 5.6, dt);
        else if (g.atkCd <= 0) { g.atkCd = 1.25; this.hurtPlayer(target, 13, 'guard', true); }
      } else {
        g.state = 'patrol'; g.targetId = null;
        const wp = TOWN_PATROL[g.wp % TOWN_PATROL.length];
        if (Math.hypot(g.x - wp[0], g.z - wp[1]) < 1.6) { g.wp = (g.wp + 1) % TOWN_PATROL.length; }
        else moveEntity(g, wp[0], wp[1], 2.1, dt);
      }
      g.y = heightAt(g.x, g.z);
    }
    // projectiles
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.x += pr.vx * dt; pr.y += pr.vy * dt; pr.z += pr.vz * dt; pr.life -= dt;
      let consumed = pr.life <= 0 || Math.abs(pr.x) > 125;
      const groundY = heightAt(pr.x, pr.z);
      if (pr.y < groundY - 0.5) consumed = true;
      if (!consumed && pr.ownerId > 0) {
        const owner = this.players.get(pr.ownerId);
        for (const m of this.monsters) {
          if (m.dead) continue;
          const cy = m.y + (m.kind === 'thornback' ? 1.8 : 1.4);
          if (Math.hypot(pr.x - m.x, pr.y - cy, pr.z - m.z) < (m.kind === 'thornback' ? 3.4 : 2.1)) { this.damageMonster(m, pr.dmg, pr.element, owner || null); consumed = true; break; }
        }
        if (!consumed) for (const g of this.guards) {
          if (g.dead) continue;
          if (Math.hypot(pr.x - g.x, pr.y - (g.y + 1.3), pr.z - g.z) < 1.5) { this.damageGuard(g, pr.dmg, owner || null); consumed = true; break; }
        }
      }
      if (!consumed && pr.ownerId < 0) {
        for (const p of this.alivePlayers()) {
          if (Math.hypot(pr.x - p.x, pr.y - (p.y + 1.3), pr.z - p.z) < 1.5) { this.hurtPlayer(p, pr.dmg, 'wraith'); consumed = true; break; }
        }
      }
      if (consumed) {
        this.emit('projHit', { x: pr.x, y: pr.y, z: pr.z, element: pr.element });
        this.projectiles.splice(i, 1);
      }
    }
    // nodes respawn
    for (const n of this.nodes) if (!n.available) { n.respawnT -= dt; if (n.respawnT <= 0) n.available = true; }
    for (const d of this.drops) d.t += dt;
  }

  stepWanted(p, dt) {
    const town = inTown(p.x, p.z);
    // nearest guard line-of-sight (distance-based in prototype)
    let nd = 1e9, nearest = null;
    for (const g of this.guards) { if (g.dead) continue; const d = dist2d(g, p); if (d < nd) { nd = d; nearest = g; } }
    if (town) {
      const eyesight = p.crouch ? 12 : 24;
      if (nd < eyesight && p.wanted >= 0) {
        let rate = 26;
        if (nd < 9) rate = 60;
        if (p.crouch) rate *= 0.4;
        if (p.disguise) rate *= 0.35;
        p.suspicion = clamp(p.suspicion + rate * dt, 0, 100);
      } else p.suspicion = clamp(p.suspicion - dt * 10, 0, 100);
      if (p.suspicion >= 100 && p.wanted === 0) { p.wanted = 1; p.suspicion = 60; this.emit('wanted', { playerId: p.id, wanted: 1, text: 'A guard recognises you! ★ Wanted — break line of sight or flee Velhaven!' }); }
    } else {
      p.suspicion = clamp(p.suspicion - dt * 14, 0, 100);
      if (p.wanted > 0 && nd > 30) {
        p.hideT += dt;
        if (p.hideT > 16) { p.hideT = 0; p.wanted--; if (p.wanted > 0) this.emit('wanted', { playerId: p.id, wanted: p.wanted, text: `You slipped away. Wanted drops to ★${p.wanted}.` }); else this.emit('wanted', { playerId: p.id, wanted: 0, text: 'You lost the Crown\'s pursuit. ★ clear.' }); }
      } else p.hideT = 0;
    }
    // Bounty interest grows with stars: at ★3+ guards chase from further (handled by wanted>=1)
    if (p.wanted >= 3 && nearest && nd < 34) nearest.targetId = p.id;
  }

  snapshotFor(self) {
    const pub = p => ({
      id: p.id, name: p.name, color: p.color, x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch,
      hp: Math.round(p.hp), maxHp: p.maxHp, downed: p.downed, downedT: Math.ceil(p.downedT),
      crouch: p.crouch, moving: p.moving, anim: p.anim, disguise: p.disguise, wanted: p.wanted,
    });
    return {
      type: 'state', code: this.code, time: this.time, mission: { ...this.mission },
      counts: { players: this.players.size, max: MAX_PLAYERS },
      players: [...this.players.values()].map(pub),
      self: self ? {
        id: self.id, hp: Math.round(self.hp), stamina: Math.round(self.stamina), hunger: Math.round(self.hunger),
        thirst: Math.round(self.thirst), warmth: Math.round(self.warmth), mana: Math.round(self.mana),
        durability: Math.round(self.durability), suspicion: Math.round(self.suspicion), wanted: self.wanted,
        disguise: self.disguise, downed: self.downed, downedT: Math.ceil(self.downedT),
        inv: { ...self.inv }, spells: [...self.spells],
        cds: Object.fromEntries(Object.entries(self.cds).map(([k, v]) => [k, +v.toFixed(2)])),
      } : null,
      monsters: this.monsters.map(m => ({
        id: m.id, kind: m.kind, name: m.name, weak: m.weak, quest: m.quest, x: m.x, y: m.y, z: m.z, yaw: m.yaw,
        hp: Math.max(0, Math.round(m.hp)), maxHp: m.maxHp, state: m.state, dead: m.dead, flash: m.flash > 0,
        burning: m.burn > 0, slowed: m.slow > 0, scale: m.scale,
      })),
      guards: this.guards.map(g => ({ id: g.id, x: g.x, y: g.y, z: g.z, yaw: g.yaw, hp: Math.max(0, Math.round(g.hp)), maxHp: g.maxHp, state: g.state, dead: g.dead, flash: g.flash > 0 })),
      projectiles: this.projectiles.map(p => ({ id: p.id, kind: p.kind, element: p.element, x: p.x, y: p.y, z: p.z })),
      nodes: this.nodes.map(n => ({ id: n.id, type: n.type, x: n.x, y: n.y, z: n.z, available: n.available })),
      notes: this.notes.map(n => ({ id: n.id, x: n.x, z: n.z })),
      drops: this.drops.map(d => ({ id: d.id, type: d.type, x: d.x, y: d.y, z: d.z })),
      buildings: BUILDINGS.map(b => ({ x: b.x, z: b.z, w: b.w, d: b.d, kind: b.kind })),
      events: this.events,
    };
  }
}

function turnToward(cur, target, maxStep) {
  let d = target - cur;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return cur + clamp(d, -maxStep, maxStep);
}
function moveEntity(e, tx, tz, speed, dt) {
  const dx = tx - e.x, dz = tz - e.z, d = Math.hypot(dx, dz);
  if (d < 0.05) return;
  e.x += (dx / d) * speed * dt; e.z += (dz / d) * speed * dt;
  const c = collideBuildings(e.x, e.z, 0.9); e.x = c.x; e.z = c.z;
  e.yaw = Math.atan2(dx, dz);
}

// ---------------------------------------------------------------- rooms & server
const rooms = new Map(); // code -> Room
function getRoom(code) {
  code = (code || '').trim().toUpperCase();
  if (!code) { do { code = roomCode(); } while (rooms.has(code)); }
  if (!rooms.has(code)) rooms.set(code, new Room(code));
  return rooms.get(code);
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/healthz') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ ok: true, rooms: rooms.size, players: [...rooms.values()].reduce((s, r) => s + r.players.size, 0), bloodShadow: shadowStats })); }
  const file = url === '/' ? '/index.html' : url;
  const full = path.join(DIST, file);
  if (!full.startsWith(DIST) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    // SPA fallback to index
    const idx = path.join(DIST, 'index.html');
    if (fs.existsSync(idx)) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(fs.readFileSync(idx)); }
    res.writeHead(404); return res.end('Build the client first: npm run build');
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(full)] || 'application/octet-stream' });
  res.end(fs.readFileSync(full));
});

const wss = new WebSocketServer({ server });
wss.on('connection', ws => {
  let room = null, player = null;
  ws.on('message', raw => {
    try {
      const msg = JSON.parse(raw);
      if (msg.type === 'join') {
        room = getRoom(msg.room);
        if (room.players.size >= MAX_PLAYERS) {
          ws.send(JSON.stringify({ type: 'roomFull', max: MAX_PLAYERS }));
          return;
        }
        player = room.addPlayer(ws, String(msg.name || 'Survivor').slice(0, 20));
        ws.send(JSON.stringify({ type: 'joined', code: room.code, playerId: player.id, max: MAX_PLAYERS }));
        room.emit('hint', { playerId: player.id, text: `Welcome to Emberfall, ${player.name}. Warden Mira is by the campfire — press E to listen.` });
        return;
      }
      if (!room || !player) return;
      if (msg.type === 'input') {
        player.yaw = +msg.yaw || 0; player.pitch = clamp(+msg.pitch || 0, -1.4, 1.4);
        player.crouch = !!msg.crouch; player.reviveHold = !!msg.revive;
        player.input = { mx: clamp(+msg.mx || 0, -1, 1), mz: clamp(+msg.mz || 0, -1, 1), sprint: !!msg.sprint };
      } else if (msg.type === 'act') {
        if (msg.a === 'melee') room.melee(player);
        else if (msg.a === 'interact') room.interact(player);
        else if (msg.a === 'use') room.useItem(player, msg.item);
        else if (msg.a === 'craft') room.craft(player, msg.recipe);
        else if (['fire','frost','lightning','heal'].includes(msg.a)) room.castSpell(player, msg.a);
      }
    } catch (e) { /* malformed messages are ignored, never fatal */ }
  });
  ws.on('close', () => { if (room && player) { room.removePlayer(player); if (room.players.size === 0) rooms.delete(room.code); } });
});

// simulation loops
setInterval(() => { for (const r of rooms.values()) r.step(TICK_MS / 1000); }, TICK_MS);
setInterval(() => {
  for (const r of rooms.values()) {
    for (const p of r.players.values()) {
      if (p.ws.readyState === 1) p.ws.send(JSON.stringify(r.snapshotFor(p)));
    }
    r.events.length = 0;
  }
}, SNAP_MS);

server.listen(PORT, '0.0.0.0', () => console.log(`EMBERFALL server on :${PORT} (max ${MAX_PLAYERS} players/instance)`));
// Blood shadow mode is opt-in (EMBERFALL_BLOOD_SHADOW=1) and never blocks startup.
if (bloodShadowEnabled()) initBloodShadow();
export { Room, rooms, getRoom, MAX_PLAYERS };
