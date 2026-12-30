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
  NODE_SPawns, MONSTER_HOME, TOWN_PATROL, MAX_PLAYERS, BUILDINGS, CLASSES,
  WORLD_BOUND, DUNGEONS, PET_HOMES, WORLD_REGIONS, LOCATIONS, waterLevelAt,
} from '../shared/world.js';
import { initBloodShadow, shadowMonsterDamage, bloodShadowEnabled, shadowStats } from './bloodBridge.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(__dirname, '..', 'dist');
const PORT = process.env.PORT || 3000;
const TICK_MS = 50;          // 20 Hz simulation
const SNAP_MS = 66;          // ~15 Hz snapshots
const PLAYER_COLORS = [0xe8643c, 0x3c9be8, 0x53c46a, 0xf2b23e, 0xb47ae0];
const SPAWN_SLOTS = [[-4,84],[4,86],[-7,78],[7,80],[0,90]];
const CLS_ALIAS = { barbarian: 'berserker' }; // legacy P9 class id -> P10 id (old saves/clients)

const dist2d = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
let uid = 1;
const TOKENS = ['ember','bell','thorn','wraith','haven','ash','moon','fern'];
function roomCode() { return (TOKENS[Math.floor(Math.random()*TOKENS.length)] + Math.floor(10+Math.random()*89)).toUpperCase(); }

// ---------------------------------------------------------------- monsters
const MONSTER_DEFS = {
  thornback: { hp: 460, dmg: 34, speed: 3.4, range: 4.2, aggro: 20, weak: 'fire',  scale: 1.5, name: 'Thornback', resist: 'frost' },
  knight:    { hp: 340, dmg: 26, speed: 3.8, range: 3.0, aggro: 21, weak: 'lightning', scale: 1.15, name: 'Corrupted Knight', resist: 'physical' },
  wraith:    { hp: 175, dmg: 18, speed: 5.2, range: 24,  aggro: 26, weak: 'lightning', scale: 1.0, name: 'Hollow Wraith', resist: 'fire' },
};
function makeMonster(def, i) {
  const d = MONSTER_DEFS[def.kind];
  const quest = def.quest || null; // mission tags live on MONSTER_HOME entries in shared/world.js
  const elite = !!def.elite;
  const hp = Math.round(d.hp * (elite ? 1.9 : 1));
  return {
    id: uid++, kind: def.kind, quest, name: (elite ? 'Elder ' : '') + d.name, weak: d.weak, resist: d.resist,
    scale: d.scale * (elite ? 1.18 : 1), elite, dungeon: def.dungeon || null,
    x: def.x, z: def.z, y: heightAt(def.x, def.z), yaw: Math.random() * 6.28,
    home: { x: def.x, z: def.z }, hp, maxHp: hp, dmg: Math.round(d.dmg * (elite ? 1.3 : 1)), speed: d.speed,
    range: d.range, aggro: d.aggro, state: 'idle', stateT: 0, atkCd: 1, burn: 0, slow: 0, poison: 0, root: 0,
    targetId: null, dead: false, respawnT: 0, flash: 0, wanderT: Math.random() * 3,
    tx: def.x, tz: def.z, memT: 0, lastX: def.x, lastZ: def.z, chargeCd: 3, phase2: false,
    blinkCd: 5, windupT: 0, chargeT: 0, chargeDx: 0, chargeDz: 0, eliteName: elite ? d.name + ' (Elder)' : null,
  };
}
const PET_KINDS = {
  fox:   { dmg: 7,  speed: 6.4, food: 'berry',  ability: 'Keen nose — finds berries' },
  wolf:  { dmg: 13, speed: 6.8, food: 'meat',   ability: 'Pack bite' },
  cat:   { dmg: 8,  speed: 6.6, food: 'herb',   ability: 'Venom scratch' },
  owl:   { dmg: 5,  speed: 7.2, food: 'herb',   ability: 'Watchful — monsters notice you slower' },
  hound: { dmg: 11, speed: 6.9, food: 'meat',   ability: 'Tracker bite' },
  deer:  { dmg: 3,  speed: 6.2, food: 'berry',  ability: 'Beast of burden — stamina regen +30%' },
  spirit:{ dmg: 6,  speed: 7.0, food: 'crystal',ability: 'Lumen wisp — slowly mends wounds' },
};
function makePet(def, i) {
  return {
    id: uid++, kind: def.kind, name: null, ownerId: null, mode: 'follow',
    x: def.x, z: def.z, y: heightAt(def.x, def.z), yaw: Math.random() * 6.28,
    home: { x: def.x, z: def.z }, hp: 90, maxHp: 90, downed: false, respawnT: 0,
    atkCd: 0, wanderT: Math.random() * 3, tx: def.x, tz: def.z, flash: 0,
    tameName: def.names[i % def.names.length], names: def.names,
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
    this.pets = PET_HOMES.map((d, i) => makePet(d, i));
    this.dungeonCleared = {};
    this.contractSeq = 0;
    this.notes = [
      { id: uid++, x: -45, z: -56, title: 'Ashwick Notice', text: '“By order of the Crown: the Bell Wardens are fugitives. Any Hollowtouched seen helping the sick will be taken. — Captain Rourke”' },
      { id: uid++, x: 3, z: 80, title: 'Warden Mira', text: '“The campfire ward holds while we burn Bell-ash. Eat, drink, keep warm — then go learn what broke the Bell. Start with Ashwick, north-west.”' },
      { id: uid++, x: 80, z: -20, title: 'Market Gossip', text: '“They say the Knight Captain still patrols Ashwick. And the Thornwood beast… it’s got half a crown of antlers, poor thing.”' },
    ];
  }
  emit(kind, data = {}) { this.events.push({ kind, ...data }); }
  alivePlayers() { return [...this.players.values()].filter(p => !p.downed && p.hp > 0); }

  addPlayer(ws, name, cls) {
    const slot = this.players.size;
    const [sx, sz] = SPAWN_SLOTS[slot % SPAWN_SLOTS.length];
    const p = {
      id: uid++, ws, name: name || 'Survivor', cls: CLASSES.includes(CLS_ALIAS[cls] || cls) ? (CLS_ALIAS[cls] || cls) : CLASSES[slot % CLASSES.length], color: PLAYER_COLORS[slot % PLAYER_COLORS.length],
      x: sx + (Math.random() - .5) * 2, z: sz + (Math.random() - .5) * 2, y: 0,
      yaw: Math.PI, pitch: 0, camYaw: Math.PI, camPitch: 0, faceYaw: null, aiming: false,
      vx: 0, vz: 0, vy: 0, grounded: true, swimming: false, dodgeT: 0, dodgeCd: 0, jumpCd: 0, aimT: 0, dodgeDx: 0, dodgeDz: 1,
      speedNow: 0, moving: false, sprinting: false,
      crouch: false, reviveHold: false,
      hp: 100, maxHp: 100, stamina: 100, hunger: 85, thirst: 85, warmth: 100, mana: 100,
      durability: 100, downed: false, downedT: 0, dead: false, capturedBy: null,
      suspicion: 0, wanted: 0, hideT: 0, disguise: false,
      poison: 0, bleed: 0, exhausted: false, trapCd: 0, hotZone: false,
      xp: 0, level: 1, discovered: {}, contract: null, petId: null,
      inv: { wood: 2, berry: 2, herb: 1, crystal: 0, metal: 0, meat: 0, hide: 0, essence: 0, potion: 1, tonic: 1, meal: 0, waterskin: 1, antidote: 0 },
      spells: ['fire', 'heal'], cds: { fire: 0, frost: 0, lightning: 0, heal: 0, wave: 0, spear: 0, chain: 0, shadow: 0, pulse: 0, root: 0 },
      lastAtkBy: null, anim: 'idle', atkT: 0, castT: 0, hurtT: 0,
    };
    p.y = heightAt(p.x, p.z);
    this.players.set(p.id, p);
    this.emit('join', { name: p.name, color: p.color });
    return p;
  }
  removePlayer(p) { this.players.delete(p.id); this.emit('leave', { name: p.name }); }

  addDrop(type, x, z) { this.drops.push({ id: uid++, type, x, z, y: heightAt(x, z), t: 0 }); }

  gainXp(p, n) {
    if (!p) return;
    p.xp += n;
    let need = p.level * 120;
    while (p.xp >= need) {
      p.xp -= need; p.level++;
      p.maxHp += 8; p.hp = Math.min(p.maxHp, p.hp + 40); p.mana = 100;
      this.emit('levelup', { playerId: p.id, level: p.level });
      this.emit('loot', { playerId: p.id, text: `✦ LEVEL ${p.level}! Power grows — new spells can now be learned at the Satchel (I).` });
    }
  }
  creditKill(p, m) {
    if (!p) return;
    this.gainXp(p, m.elite ? 90 : (m.kind === 'wraith' ? 30 : 45));
    if (p.contract && p.contract.kind === 'kill') {
      const match = p.contract.target === 'any' || p.contract.target === m.kind || (p.contract.target === 'elite' && m.elite);
      if (match) {
        p.contract.have++;
        if (p.contract.have >= p.contract.need) {
          const c = p.contract; p.contract = null;
          for (const [k, v] of Object.entries(c.reward)) p.inv[k] = (p.inv[k] || 0) + v;
          this.gainXp(p, 60);
          this.emit('contractDone', { playerId: p.id, text: `Contract complete: ${c.title}! Reward claimed (+60 XP).` });
          this.emit('loot', { playerId: p.id, text: 'Reward: ' + Object.entries(c.reward).map(([k, v]) => `+${v} ${k}`).join(', ') });
        } else {
          this.emit('loot', { playerId: p.id, text: `Contract: ${p.contract.title} — ${p.contract.have}/${p.contract.need}` });
        }
      }
    }
  }

  damageMonster(m, dmg, element, attacker) {
    if (m.dead) return;
    let d = dmg;
    if (element === MONSTER_DEFS[m.kind].weak) d *= 1.5;
    if (element === MONSTER_DEFS[m.kind].resist) d *= 0.6;
    if (m.slow > 0) d *= 1.25;
    if (m.root > 0) d *= 1.15;
    let frontalBlocked = false;
    if (m.kind === 'knight' && element !== 'lightning' && attacker) {
      const facingDot = Math.cos(Math.atan2(attacker.x - m.x, attacker.z - m.z) - m.yaw);
      if (facingDot > 0.4) { d *= 0.35; frontalBlocked = true; } // shield block from the front
    }
    // Blood migration shadow mode (docs/migration): Blood recomputes the same
    // damage for verification only; the JS value above stays authoritative.
    if (bloodShadowEnabled() && attacker) {
      shadowMonsterDamage(dmg, m.kind, element, m.slow > 0, m.root > 0, frontalBlocked, d);
    }
    m.hp -= d; m.flash = 0.15;
    if (attacker) { m.targetId = attacker.id; m.memT = 8; m.lastX = attacker.x; m.lastZ = attacker.z; }
    if (element === 'fire') m.burn = 4;
    if (element === 'frost') m.slow = 3.5;
    if (element === 'shadow') m.poison = 6;
    if (element === 'nature') m.root = 3;
    this.emit('hitMonster', { x: m.x, y: (m.y + 2), z: m.z, element, dmg: Math.round(d), kind: m.kind });
    if (m.hp <= 0) {
      m.dead = true; m.state = 'dead'; m.respawnT = m.quest ? 300 : (m.elite ? 240 : 75);
      this.addDrop('meat', m.x + 1, m.z); this.addDrop('hide', m.x - 1, m.z + 1);
      if (m.kind === 'wraith') this.addDrop('essence', m.x, m.z);
      if (m.kind === 'knight') this.addDrop('metal', m.x, m.z);
      if (m.elite) { this.addDrop('crystal', m.x + 0.6, m.z + 0.6); this.addDrop('essence', m.x - 0.6, m.z - 0.6); this.addDrop('metal', m.x, m.z + 1.2); }
      if (m.dungeon) {
        this.dungeonCleared[m.dungeon] = true;
        const dg = DUNGEONS.find(x => x.id === m.dungeon);
        this.emit('dungeonCleared', { name: dg ? dg.name : 'Dungeon', by: attacker?.name });
      }
      this.emit('monsterDown', { name: m.name, kind: m.kind, quest: m.quest, by: attacker?.name, elite: m.elite });
      if (attacker) { attacker.inv.crystal += m.kind === 'wraith' ? 1 : 0; this.creditKill(attacker, m); }
      for (const pt of this.pets) if (pt.ownerId && Math.hypot(pt.x - m.x, pt.z - m.z) < 14) {
        const ow = this.players.get(pt.ownerId); if (ow) this.creditKill(ow, m);
      }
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
    if ((p.dodgeT || 0) > 0) return; // dodge roll i-frames
    p.hp -= dmg; p.hurtT = 0.3; p.lastAtkBy = source;
    if ((source === 'thornback' || source === 'knight') && Math.random() < 0.28) {
      p.bleed = 18; this.emit('statusFx', { playerId: p.id, status: 'bleed', x: p.x, y: p.y + 1.4, z: p.z });
    }
    if (source === 'wraith' && Math.random() < 0.22) {
      p.poison = 8; this.emit('statusFx', { playerId: p.id, status: 'poison', x: p.x, y: p.y + 1.4, z: p.z });
    }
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
    p.poison = 0; p.bleed = 0; p.exhausted = false; p.vy = 0; p.grounded = true; p.dodgeT = 0; p.vx = 0; p.vz = 0;
    p.x = (Math.random() - .5) * 8; p.z = 86 + (Math.random() - .5) * 6; p.y = heightAt(p.x, p.z);
    p.downed = false; p.dead = false; p.downedT = 0;
    this.emit('respawn', { playerId: p.id, name: p.name });
  }

  castSpell(p, spell) {
    const lvlMul = 1 + (p.level - 1) * 0.07;
    const defs = {
      fire:      { cost: 15, cd: 0.7, dmg: 32, speed: 30, element: 'fire' },
      frost:     { cost: 15, cd: 0.9, dmg: 20, speed: 34, element: 'frost' },
      lightning: { cost: 30, cd: 2.4, dmg: 75, speed: 70, element: 'lightning' },
      spear:     { cost: 20, cd: 1.2, dmg: 44, speed: 46, element: 'frost' },
      shadow:    { cost: 20, cd: 1.5, dmg: 26, speed: 36, element: 'shadow' },
    };
    if (!p.spells.includes(spell) || p.downed) return;
    p.aimT = Math.max(p.aimT || 0, 0.7); // body turns to the cast direction while casting
    if (spell === 'heal') {
      if (p.mana < 25 || p.cds.heal > 0) return;
      p.mana -= 25; p.cds.heal = 4; p.castT = 0.5; p.anim = 'cast';
      for (const q of this.players.values()) {
        if (dist2d(p, q) < 9 && !q.downed) { q.hp = Math.min(q.maxHp, q.hp + (q.id === p.id ? 55 : 40)); this.emit('healFx', { x: q.x, y: q.y + 1.4, z: q.z, playerId: q.id }); }
      }
      this.emit('cast', { element: 'heal', x: p.x, y: p.y + 1.6, z: p.z });
      return;
    }
    if (spell === 'pulse') {
      if (p.mana < 32 || (p.cds.pulse || 0) > 0) return;
      p.mana -= 32; p.cds.pulse = 9; p.castT = 0.55; p.anim = 'cast';
      for (const q of this.players.values()) {
        if (dist2d(p, q) < 14) {
          if (!q.downed) q.hp = Math.min(q.maxHp, q.hp + 48);
          else { q.hp = Math.max(q.hp, 25); }
          q.poison = 0; q.bleed = 0;
          this.emit('healFx', { x: q.x, y: q.y + 1.4, z: q.z, playerId: q.id });
        }
      }
      for (const pt of this.pets) if (pt.ownerId === p.id && !pt.downed) pt.hp = Math.min(pt.maxHp, pt.hp + 40);
      this.emit('cast', { element: 'heal', x: p.x, y: p.y + 1.6, z: p.z, big: true });
      return;
    }
    if (spell === 'wave') {
      if (p.mana < 35 || (p.cds.wave || 0) > 0) return;
      p.mana -= 35; p.cds.wave = 6; p.castT = 0.5; p.anim = 'cast';
      const fx = Math.sin(p.camYaw), fz = Math.cos(p.camYaw);
      for (const m of this.monsters) {
        if (m.dead) continue;
        const d = dist2d(p, m);
        if (d < 11) {
          const dot = ((m.x - p.x) * fx + (m.z - p.z) * fz) / (d || 1);
          if (dot > 0.25 || d < 2.4) this.damageMonster(m, 48 * lvlMul, 'fire', p);
        }
      }
      for (const g of this.guards) {
        if (g.dead) continue;
        const d = dist2d(p, g);
        if (d < 11) { const dot = ((g.x - p.x) * fx + (g.z - p.z) * fz) / (d || 1); if (dot > 0.25 || d < 2.4) this.damageGuard(g, 40 * lvlMul, p); }
      }
      this.emit('cast', { element: 'fire', x: p.x + fx * 4, y: p.y + 1.5, z: p.z + fz * 4, big: true });
      this.emit('shake', { x: p.x, z: p.z, amt: 0.25 });
      return;
    }
    if (spell === 'chain') {
      if (p.mana < 35 || (p.cds.chain || 0) > 0) return;
      p.mana -= 35; p.cds.chain = 5; p.castT = 0.5; p.anim = 'cast';
      const fx = Math.sin(p.camYaw), fz = Math.cos(p.camYaw);
      let first = null, bd = 1e9;
      for (const m of this.monsters) {
        if (m.dead) continue;
        const d = dist2d(p, m);
        const dot = ((m.x - p.x) * fx + (m.z - p.z) * fz) / (d || 1);
        if (d < 30 && dot > 0.35 && d < bd) { bd = d; first = m; }
      }
      if (first) {
        let cur = first, from = p, dmg = 55 * lvlMul;
        const hitSet = new Set();
        for (let i = 0; i < 3 && cur; i++) {
          hitSet.add(cur.id);
          this.damageMonster(cur, dmg, 'lightning', p);
          this.emit('cast', { element: 'lightning', x: cur.x, y: cur.y + 1.8, z: cur.z });
          let next = null, nd2 = 13;
          for (const m of this.monsters) {
            if (m.dead || hitSet.has(m.id)) continue;
            const d = Math.hypot(m.x - cur.x, m.z - cur.z);
            if (d < nd2) { nd2 = d; next = m; }
          }
          from = cur; cur = next; dmg *= 0.7;
        }
      }
      this.emit('cast', { element: 'lightning', x: p.x, y: p.y + 1.6, z: p.z });
      return;
    }
    if (spell === 'root') {
      if (p.mana < 25 || (p.cds.root || 0) > 0) return;
      p.mana -= 25; p.cds.root = 7; p.castT = 0.5; p.anim = 'cast';
      const fx = Math.sin(p.camYaw), fz = Math.cos(p.camYaw);
      for (const m of this.monsters) {
        if (m.dead) continue;
        const d = dist2d(p, m);
        if (d < 16) {
          const dot = ((m.x - p.x) * fx + (m.z - p.z) * fz) / (d || 1);
          if (dot > 0.3 || d < 2.2) { m.root = 3.2; m.targetId = p.id; m.memT = 8; this.damageMonster(m, 10 * lvlMul, 'nature', p); this.emit('cast', { element: 'nature', x: m.x, y: m.y + 1, z: m.z }); }
        }
      }
      return;
    }
    const def = defs[spell];
    if (!def || p.mana < def.cost || (p.cds[spell] || 0) > 0) return;
    p.mana -= def.cost; p.cds[spell] = def.cd; p.castT = 0.45; p.anim = 'cast';
    const cp = Math.cos(p.camPitch), sp = Math.sin(p.camPitch);
    const dir = { x: Math.sin(p.camYaw) * cp, y: sp, z: Math.cos(p.camYaw) * cp };
    this.projectiles.push({
      id: uid++, kind: spell, element: def.element, dmg: def.dmg * lvlMul, ownerId: p.id,
      x: p.x + dir.x * 1.2, y: p.y + 1.6 + dir.y, z: p.z + dir.z * 1.2,
      vx: dir.x * def.speed, vy: dir.y * def.speed + 1.2, vz: dir.z * def.speed, life: 2.4,
    });
    this.emit('cast', { element: def.element, x: p.x, y: p.y + 1.6, z: p.z });
    // casting makes noise — nearby monsters investigate
    for (const m of this.monsters) if (!m.dead && m.state !== 'chase' && dist2d(m, p) < 22) { m.state = 'investigate'; m.lastX = p.x; m.lastZ = p.z; m.memT = 5; }
  }

  melee(p) {
    if (p.downed || p.atkT > 0 || p.stamina < 12) return;
    p.stamina -= 12; p.atkT = 0.38; p.anim = 'attack';
    p.aimT = Math.max(p.aimT || 0, 0.55);
    const fx = Math.sin(p.camYaw), fz = Math.cos(p.camYaw);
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
    const bellDist = Math.hypot(p.x + 55, p.z + 70);
    if (bellDist < 7 && this.mission.stage === 4) {
      this.mission.stage = 5; this.mission.done = true;
      for (const q of this.players.values()) if (!q.spells.includes('lightning')) q.spells.push('lightning');
      this.emit('missionComplete', { text: 'The Bell Shard rings again! Lightning magic is yours. The kingdom stirs…' });
      this.emit('cast', { element: 'lightning', x: -55, y: heightAt(-55,-70) + 9, z: -70 });
      return;
    }
    // Lore / NPC notes
    for (const n of this.notes) {
      if (Math.hypot(p.x - n.x, p.z - n.z) < 4.5) { this.emit('note', { playerId: p.id, title: n.title, text: n.text }); return; }
    }
    // Companion animals — tame by offering their favourite food (E)
    for (const pt of this.pets) {
      if (pt.ownerId || pt.downed) continue;
      if (Math.hypot(p.x - pt.x, p.z - pt.z) < 4.5) {
        const kind = PET_KINDS[pt.kind];
        if (p.petId) { this.emit('hint', { playerId: p.id, text: `${pt.tameName ? 'A wild ' : 'A '}${pt.kind} — you already travel with ${this.pets.find(q => q.id === p.petId)?.name || 'a companion'}. (X switches their mode, Y calls them.)` }); return; }
        const food = kind.food;
        if ((p.inv[food] || 0) > 0) {
          p.inv[food]--;
          pt.ownerId = p.id; pt.name = pt.tameName; pt.mode = 'follow'; p.petId = pt.id;
          pt.hp = pt.maxHp; pt.downed = false;
          this.gainXp(p, 30);
          this.emit('petBond', { playerId: p.id, petId: pt.id, kind: pt.kind, name: pt.name, ability: kind.ability });
          this.emit('loot', { playerId: p.id, text: `${pt.name} the ${pt.kind} joins you! ${kind.ability}. X = mode · Y = call/heal.` });
          return;
        }
        this.emit('hint', { playerId: p.id, text: `A shy ${pt.kind} watches you. It loves ${food}${food === 'meat' ? ' 🍖' : food === 'berry' ? ' 🫐' : food === 'herb' ? ' 🌿' : ' 🔮'} — bring some and press E again.` });
        return;
      }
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
      case 'water': {
        const swamp = p.x < -140 && p.z > 130;
        give('waterskin', 1);
        if (swamp) {
          p.thirst = Math.min(100, p.thirst + 28); p.poison = Math.max(p.poison, 6);
          label = 'Murky swamp water… +1 Waterskin, but your gut twists. (Purify: rest at a campfire, or Antidote)';
        } else { p.thirst = Math.min(100, p.thirst + 45); label = 'You drink deep. +1 Waterskin (B to drink)'; }
        break;
      }
      case 'essence': give('essence', 1); label = '+1 Hollow Essence'; break;
      case 'board': {
        n.available = true; n.respawnT = 0;
        if (!p.contract) {
          const near = this.monsters.filter(m => !m.dead).sort((a, b) => dist2d(p, a) - dist2d(p, b))[0];
          const templates = [
            { kind: 'kill', target: 'thornback', need: 1, title: 'Contract: Fell a Thornback', reward: { meat: 2, hide: 1 } },
            { kind: 'kill', target: 'wraith', need: 3, title: 'Contract: Silence 3 Wraiths', reward: { essence: 2, crystal: 1 } },
            { kind: 'kill', target: 'knight', need: 2, title: 'Contract: Break 2 Corrupted Knights', reward: { metal: 2, crystal: 1 } },
            { kind: 'kill', target: 'elite', need: 1, title: 'Contract: Slay an Elder (Elder beast)', reward: { crystal: 2, essence: 1 } },
            { kind: 'kill', target: near ? near.kind : 'wraith', need: 2, title: `Contract: Cleanse nearby ${near ? near.kind : 'wraiths'}`, reward: { herb: 2, meal: 1 } },
          ];
          p.contract = { have: 0, ...templates[Math.floor(Math.random() * templates.length)] };
          label = `📜 ${p.contract.title} — reward on completion.`;
          this.gainXp(p, 10);
        } else {
          label = `📜 Active: ${p.contract.title} (${p.contract.have}/${p.contract.need})`;
        }
        break;
      }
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
    else if (item === 'antidote' && p.inv.antidote > 0) { p.inv.antidote--; p.poison = 0; p.bleed = 0; this.emit('healFx', { x: p.x, y: p.y + 1.4, z: p.z, playerId: p.id }); this.emit('loot', { playerId: p.id, text: 'Antidote taken — poison & bleeding cleared.' }); }
  }

  craft(p, recipe) {
    const R = {
      potion:  { herb: 1, crystal: 1 },
      tonic:   { herb: 1, berry: 1 },
      meal:    { meat: 1, herb: 1 },
      cloak:   { hide: 2, herb: 1 },
      repair:  { metal: 1, wood: 1 },
      frost:   { crystal: 2, essence: 1 },
      spear:   { crystal: 2, metal: 1 },
      wave:    { crystal: 2, essence: 1 },
      chain:   { crystal: 3, essence: 1 },
      shadow:  { essence: 2, herb: 1 },
      pulse:   { herb: 3, crystal: 1 },
      root:    { herb: 2, essence: 1 },
      antidote:{ herb: 1, berry: 1 },
    }[recipe];
    if (!R || p.downed) return;
    for (const [k, v] of Object.entries(R)) if ((p.inv[k] || 0) < v) { this.emit('hint', { playerId: p.id, text: 'Not enough materials.' }); return; }
    const spellRecipes = { frost: 'frost', spear: 'spear', wave: 'wave', chain: 'chain', shadow: 'shadow', pulse: 'pulse', root: 'root' };
    if (spellRecipes[recipe] && p.spells.includes(spellRecipes[recipe])) { this.emit('hint', { playerId: p.id, text: 'You already know that spell.' }); return; }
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
    if (recipe === 'frost') { p.spells.push('frost'); label = 'You learned FROST SHARD (R). Frost slows monsters for +damage — combos!'; }
    if (recipe === 'spear') { p.spells.push('spear'); label = 'You learned ICE SPEAR (2) — heavy frost bolt.'; }
    if (recipe === 'wave') { p.spells.push('wave'); label = 'You learned FLAME WAVE (Z) — cone of fire around you.'; }
    if (recipe === 'chain') { p.spells.push('chain'); label = 'You learned CHAIN LIGHTNING (3) — arcs between 3 foes.'; }
    if (recipe === 'shadow') { p.spells.push('shadow'); label = 'You learned SHADOW BOLT (5) — poisons monsters.'; }
    if (recipe === 'pulse') { p.spells.push('pulse'); label = 'You learned HEALING PULSE (6) — heals & cleanses allies.'; }
    if (recipe === 'root') { p.spells.push('root'); label = 'You learned ROOT BIND (7) — nature roots monsters in place.'; }
    if (recipe === 'antidote') { p.inv.antidote = (p.inv.antidote || 0) + 1; label = 'Crafted Antidote — clears poison & bleeding (use from Satchel).'; }
    this.emit('loot', { playerId: p.id, text: label });
  }

  hurtPet(pt, dmg) {
    if (pt.downed) return;
    pt.hp -= dmg; pt.flash = 0.2;
    if (pt.hp <= 0) {
      pt.hp = 0; pt.downed = true; pt.respawnT = 25;
      const ow = pt.ownerId ? this.players.get(pt.ownerId) : null;
      this.emit('petDown', { petId: pt.id, name: pt.name || 'Companion', by: ow?.name });
      if (ow && ow.petId === pt.id) { /* keep bond; Y revives */ }
    }
  }

  // -------------------------------------------------------------- simulation
  step(dt) {
    this.time = (this.time + dt / 600) % 1; // 10-minute day
    // players
    for (const p of this.players.values()) {
      for (const k in p.cds) p.cds[k] = Math.max(0, p.cds[k] - dt);
      p.atkT = Math.max(0, p.atkT - dt); p.castT = Math.max(0, p.castT - dt); p.hurtT = Math.max(0, p.hurtT - dt);
      if (!p.downed && p.hp > 0) {
        // survival drains — temperature is regional now
        const petOf = p.petId ? this.pets.find(pt => pt.id === p.petId) : null;
        const burdened = petOf && !petOf.downed && petOf.kind === 'deer';
        p.hotZone = p.x < -130 && p.z > 120; // Sunken Vale heat & humidity
        p.hunger = Math.max(0, p.hunger - dt * 0.32);
        p.thirst = Math.max(0, p.thirst - dt * (p.hotZone ? 0.62 : 0.45));
        const atFire = nearCampfire(p.x, p.z);
        const resting = atFire && !(p.input && (p.input.mx || p.input.mz));
        p.mana = Math.min(100, p.mana + dt * (resting ? 12 : 4));
        if (inSnow(p.x, p.z) && !atFire) p.warmth = Math.max(0, p.warmth - dt * 2.6);
        else if (atFire) p.warmth = Math.min(100, p.warmth + dt * 16);
        else if (p.hotZone) p.warmth = Math.min(100, p.warmth + dt * 3);
        else p.warmth = Math.min(100, p.warmth + dt * 1.2);
        if (resting && p.hunger > 25) p.hp = Math.min(p.maxHp, p.hp + dt * 1.1);
        if (p.hunger <= 0 || p.thirst <= 0 || p.warmth <= 0) p.hp = Math.max(1, p.hp - dt * 1.4);
        // statuses: poison & bleeding tick down (antidote / pulse clears them)
        if (p.poison > 0) { p.poison -= dt; p.hp = Math.max(1, p.hp - dt * 1.3); if (Math.random() < dt * 0.5) this.emit('statusFx', { playerId: p.id, status: 'poison', x: p.x, y: p.y + 1.2, z: p.z }); }
        if (p.bleed > 0) { p.bleed -= dt; p.hp = Math.max(1, p.hp - dt * 1.8); if (Math.random() < dt * 0.8) this.emit('statusFx', { playerId: p.id, status: 'bleed', x: p.x, y: p.y + 1.2, z: p.z }); }
        if (p.hp <= 1 && (p.poison > 0 || p.bleed > 0) && p.hunger <= 0) p.hp = 1;
        // spirit companion slowly mends its warden
        if (petOf && !petOf.downed && petOf.kind === 'spirit' && Math.random() < dt * 0.2) p.hp = Math.min(p.maxHp, p.hp + 1);
        // stamina + exhaustion
        if (p.stamina <= 0) p.exhausted = true;
        if (p.exhausted && p.stamina > 28) p.exhausted = false;
        const wantSprint = p.input?.sprint && p.moving && p.stamina > 2 && !p.exhausted;
        const stRegen = (p.hotZone ? 11 : 16) * (burdened ? 1.3 : 1);
        p.stamina = clamp(p.stamina + (wantSprint ? -dt * 14 : dt * stRegen), 0, 100);
        // region discovery (XP + banner)
        for (const r of WORLD_REGIONS) {
          if (!p.discovered[r.id] && Math.hypot(p.x - r.x, p.z - r.z) < r.r) {
            p.discovered[r.id] = true;
            const nm = LOCATIONS[r.id]?.name || r.id;
            this.gainXp(p, 40);
            this.emit('discovered', { playerId: p.id, name: nm });
          }
        }
        // ── P7 movement: velocity-smoothed, camera-relative; BODY yaw is independent ──
        // camYaw (camera) rotates the input; body yaw (p.yaw) is derived from velocity
        // or aim state server-side — the camera can orbit freely without turning the body.
        const inp = p.input || { mx: 0, mz: 0 };
        const inLen = Math.hypot(inp.mx, inp.mz);
        p.moving = inLen > 0.1;
        const cy = (p.camYaw !== undefined && p.camYaw !== null) ? p.camYaw : p.yaw;
        let wx = 0, wz = 0;
        if (p.moving) {
          const mag = Math.min(1, inLen);
          const nx = inp.mx / (inLen || 1), nz = inp.mz / (inLen || 1);
          const sin = Math.sin(cy), cos = Math.cos(cy);
          wx = (nz * sin - nx * cos) * mag;
          wz = (nz * cos + nx * sin) * mag;
        }
        p.dodgeT = Math.max(0, (p.dodgeT || 0) - dt); p.dodgeCd = Math.max(0, (p.dodgeCd || 0) - dt);
        p.jumpCd = Math.max(0, (p.jumpCd || 0) - dt); p.aimT = Math.max(0, (p.aimT || 0) - dt);
        // dodge roll (Shift+Space): burst velocity + i-frames, costs stamina
        if (inp.jump && p.dodgeCd <= 0 && inp.sprint && p.stamina >= 18 && !p.swimming) {
          let dx = wx, dz = wz;
          if (Math.hypot(dx, dz) < 0.1) { dx = Math.sin(p.yaw); dz = Math.cos(p.yaw); }
          const dl = Math.hypot(dx, dz) || 1;
          p.dodgeT = 0.38; p.dodgeCd = 0.95; p.stamina -= 18;
          p.dodgeDx = dx / dl; p.dodgeDz = dz / dl;
          p.vx = p.dodgeDx * 13; p.vz = p.dodgeDz * 13;
          if (!p.grounded) p.vy = Math.max(p.vy, 0.5); // air-dodge keeps you aloft briefly
        } else if (inp.jump && p.grounded && p.jumpCd <= 0 && p.stamina >= 6 && !p.swimming) {
          p.vy = 5.4; p.grounded = false; p.jumpCd = 0.35; p.stamina -= 6;
        }
        let speed = p.crouch ? 2.2 : (wantSprint ? 9.5 : 5.6);
        if (p.hunger < 15) speed *= 0.75;
        if (p.exhausted) speed *= 0.62;
        if (burdened) speed *= 1.04;
        if (p.swimming) speed *= 0.55;
        const tvx = p.dodgeT > 0 ? p.dodgeDx * 13 : wx * speed;
        const tvz = p.dodgeT > 0 ? p.dodgeDz * 13 : wz * speed;
        const responsiveness = p.dodgeT > 0 ? 3.2 : (p.grounded || p.swimming ? 11 : 3);
        const vblend = 1 - Math.exp(-responsiveness * dt);
        p.vx += (tvx - p.vx) * vblend; p.vz += (tvz - p.vz) * vblend;
        // integrate with a slope limit: cliffs block (slide along), no teleport-climbing
        const slopeOK = (nx2, nz2) => p.swimming || !p.grounded || (heightAt(nx2, nz2) - p.y) < 1.35;
        let nxp = p.x + p.vx * dt, nzp = p.z + p.vz * dt;
        if (!slopeOK(nxp, nzp)) {
          if (slopeOK(nxp, p.z)) nzp = p.z;
          else if (slopeOK(p.x, nzp)) nxp = p.x;
          else { nxp = p.x; nzp = p.z; p.vx *= 0.4; p.vz *= 0.4; }
        }
        p.x = clamp(nxp, -WORLD_BOUND, WORLD_BOUND); p.z = clamp(nzp, -WORLD_BOUND, WORLD_BOUND);
        const c = collideBuildings(p.x, p.z, 0.8); p.x = c.x; p.z = c.z;
        // dungeon boss gates: barred until the guardian falls
        for (const dg of DUNGEONS) {
          if (this.dungeonCleared[dg.id]) continue;
          const gt = dg.gate, pad = 0.9;
          if (p.x > gt.x - gt.w/2 - pad && p.x < gt.x + gt.w/2 + pad && p.z > gt.z - gt.d/2 - pad && p.z < gt.z + gt.d/2 + pad) {
            const dxl = p.x - (gt.x - gt.w/2 - pad), dxr = (gt.x + gt.w/2 + pad) - p.x;
            const dzl = p.z - (gt.z - gt.d/2 - pad), dzr = (gt.z + gt.d/2 + pad) - p.z;
            const m = Math.min(dxl, dxr, dzl, dzr);
            if (m === dxl) p.x = gt.x - gt.w/2 - pad; else if (m === dxr) p.x = gt.x + gt.w/2 + pad;
            else if (m === dzl) p.z = gt.z - gt.d/2 - pad; else p.z = gt.z + gt.d/2 + pad;
          }
        }
        // dungeon traps (trigger 2.5s cooldown per player)
        p.trapCd = Math.max(0, (p.trapCd || 0) - dt);
        if (p.trapCd <= 0) for (const dg of DUNGEONS) {
          for (const tr of dg.traps) {
            if (Math.hypot(p.x - tr.x, p.z - tr.z) < tr.r) {
              p.trapCd = 2.5;
              this.emit('trap', { x: tr.x, y: heightAt(tr.x, tr.z) + 1, z: tr.z });
              this.hurtPlayer(p, tr.dmg, 'trap');
              break;
            }
          }
          if (p.trapCd > 0) break;
        }
        // vertical: swim buoyancy, jump/fall with landing damage
        const groundY = heightAt(p.x, p.z);
        const wl = waterLevelAt(p.x, p.z);
        const depth = wl !== null ? wl - groundY : -1;
        // hysteresis: enter swim in deep water, stay until it shallows (no oscillation)
        if (wl !== null && depth > (p.swimming ? 0.3 : 0.5)) {
          p.swimming = true; p.vy = 0; p.grounded = true;
          p.y = Math.max(groundY + 0.25, wl - 1.05); // waterline mid-chest
        } else {
          p.swimming = false;
          if (!p.grounded) {
            p.vy -= 15 * dt; p.y += p.vy * dt;
            if (p.y <= groundY) {
              if (p.vy < -11.5) { this.hurtPlayer(p, Math.round((-p.vy - 11.5) * 3), 'fall'); this.emit('landHard', { playerId: p.id, x: p.x, y: groundY, z: p.z }); }
              else this.emit('land', { playerId: p.id, x: p.x, y: groundY, z: p.z });
              p.y = groundY; p.vy = 0; p.grounded = true;
            }
          } else { p.y = groundY; p.vy = 0; }
        }
        p.speedNow = Math.hypot(p.vx, p.vz);
        // BODY YAW: face velocity while moving; face aim target while aiming/casting;
        // retain last facing when idle. Camera yaw alone NEVER rotates the body.
        let bodyTarget = null, turnRate = 11;
        if (p.dodgeT > 0) { bodyTarget = Math.atan2(p.dodgeDx, p.dodgeDz); turnRate = 18; }
        else if (p.speedNow > 0.9) bodyTarget = Math.atan2(p.vx, p.vz);
        else if (p.faceYaw !== null && p.faceYaw !== undefined && (p.aiming || p.aimT > 0)) { bodyTarget = p.faceYaw; turnRate = 9; }
        else if (p.aimT > 0) { bodyTarget = p.camYaw; turnRate = 9; }
        if (bodyTarget !== null) p.yaw = turnToward(p.yaw, bodyTarget, turnRate * dt);
        p.anim = p.dodgeT > 0 ? 'dodge' : p.castT > 0 ? 'cast' : p.atkT > 0 ? 'attack'
               : p.swimming ? 'swim' : !p.grounded ? 'jump'
               : p.speedNow > 0.5 ? (p.speedNow > 7 ? 'run' : 'walk') : 'idle';
        // revive channel
        if (p.reviveHold) {
          const target = [...this.players.values()].find(q => q.downed && dist2d(p, q) < 3.2);
          if (target) {
            target.downedT -= dt * 3.2;
            if (target.downedT <= 0) { target.downed = false; target.hp = 45; target.bleed = 0; target.poison = 0; this.emit('revived', { playerId: target.id, name: target.name, by: p.name }); }
          }
        }
        // wanted / suspicion
        this.stepWanted(p, dt);
        // mission stage 0: reach the Bell Tower
        if (this.mission.stage === 0 && Math.hypot(p.x + 45, p.z + 60) < 13) {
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
    // monsters — perception, memory, telegraphs, charges, phases, leash
    for (const m of this.monsters) {
      m.flash = Math.max(0, m.flash - dt); m.atkCd -= dt; m.chargeCd -= dt; m.blinkCd -= dt;
      if (m.burn > 0) { m.burn -= dt; m.hp -= dt * 5; if (m.hp <= 0 && !m.dead) { m.hp = 0; this.damageMonster(m, 1, 'fire', null); } }
      if (m.poison > 0) { m.poison -= dt; m.hp -= dt * 3.2; if (m.hp <= 0 && !m.dead) { m.hp = 0; this.damageMonster(m, 1, 'shadow', null); } }
      m.slow = Math.max(0, m.slow - dt); m.root = Math.max(0, m.root - dt); m.memT = Math.max(0, m.memT - dt);
      if (m.dead) {
        m.respawnT -= dt;
        if (m.respawnT <= 0) {
          m.hp = m.maxHp; m.dead = false; m.state = 'idle'; m.x = m.home.x; m.z = m.home.z;
          m.phase2 = false; m.poison = 0; m.root = 0; m.burn = 0; m.memT = 0; m.targetId = null; m.chargeCd = 4;
          if (m.dungeon) delete this.dungeonCleared[m.dungeon]; // the guardian's seal returns
        }
        m.y = heightAt(m.x, m.z) + (m.kind === 'wraith' ? 3.2 : 0);
        continue;
      }
      const rooted = m.root > 0;
      const slowMul = (m.slow > 0 ? 0.55 : 1);
      // ── perception: sight (crouch hides, owl-camouflaged owner harder to spot) + hearing (sprint) ──
      let seenP = null, seenD = 1e9;
      for (const p of this.alivePlayers()) {
        const d = dist2d(m, p);
        const owlPet = p.petId ? this.pets.find(pt => pt.id === p.petId) : null;
        const sightMul = (p.crouch ? 0.55 : 1) * (owlPet && !owlPet.downed && owlPet.kind === 'owl' ? 0.75 : 1);
        const sees = d < m.aggro * sightMul;
        const hears = p.input?.sprint && p.moving && d < 15;
        if ((sees || hears) && d < seenD) { seenD = d; seenP = p; }
        if (p.cds && (p.cds.fire > 0.5 || p.cds.wave > 5) && d < 22 && !sees) { m.lastX = p.x; m.lastZ = p.z; m.memT = Math.max(m.memT, 5); if (m.state === 'idle') m.state = 'investigate'; }
      }
      const prevTargetId = m.targetId;
      if (seenP) {
        if (m.targetId !== seenP.id) {
          // pack alert: same-kind kin within 18 m join the hunt
          for (const o of this.monsters) if (o !== m && !o.dead && o.kind === m.kind && Math.hypot(o.x - m.x, o.z - m.z) < 18) { o.targetId = seenP.id; o.memT = 8; o.lastX = seenP.x; o.lastZ = seenP.z; }
        }
        m.targetId = seenP.id; m.memT = 8; m.lastX = seenP.x; m.lastZ = seenP.z;
      }
      let target = this.players.get(m.targetId);
      if (target && (target.downed || target.hp <= 0)) { target = null; m.targetId = null; }
      const visible = !!(target && seenP === target);
      const homeD = Math.hypot(m.x - m.home.x, m.z - m.home.z);
      const leashed = homeD >= 58 && !visible;

      // ── windup execution (telegraphed heavy attacks) ──
      if (m.state === 'windup') {
        m.windupT -= dt;
        if (target) m.yaw = turnToward(m.yaw, Math.atan2(target.x - m.x, target.z - m.z), dt * 2.2);
        if (m.windupT <= 0) {
          if (m.nextHeavy === 'charge' && m.kind === 'thornback') {
            const ty = target ? Math.atan2(target.x - m.x, target.z - m.z) : m.yaw;
            m.chargeDx = Math.sin(ty); m.chargeDz = Math.cos(ty);
            m.chargeT = 0.85; m.chargeHit = false; m.state = 'charging'; m.chargeCd = 7;
          } else {
            m.state = 'attack'; m.atkCd = m.kind === 'thornback' ? 2.4 : 1.6;
            const hitR = m.kind === 'thornback' ? 5.2 : 3.8;
            const dmg = m.dmg * (m.kind === 'thornback' ? 1.15 : 1.2);
            for (const p of this.alivePlayers()) if (dist2d(m, p) < hitR) this.hurtPlayer(p, dmg, m.kind);
            for (const pt of this.pets) if (Math.hypot(pt.x - m.x, pt.z - m.z) < hitR) this.hurtPet(pt, 22);
            this.emit('monsterAttack', { kind: m.kind, x: m.x, y: m.y + 1, z: m.z, heavy: true });
            this.emit('slam', { x: m.x, y: m.y, z: m.z, r: hitR });
          }
        }
      } else if (m.state === 'charging') {
        if (!rooted) {
          m.x += m.chargeDx * 12 * dt; m.z += m.chargeDz * 12 * dt;
          const cc = collideBuildings(m.x, m.z, 1.1); m.x = cc.x; m.z = cc.z;
          m.yaw = Math.atan2(m.chargeDx, m.chargeDz);
          if (!m.chargeHit) for (const p of this.alivePlayers()) {
            if (Math.hypot(p.x - m.x, p.z - m.z) < 3.4) { this.hurtPlayer(p, m.dmg * 0.95, 'thornback'); m.chargeHit = true; this.emit('shake', { x: m.x, z: m.z, amt: 0.4 }); break; }
          }
        }
        m.chargeT -= dt;
        if (m.chargeT <= 0) { m.state = 'chase'; m.atkCd = Math.max(m.atkCd, 0.9); }
      } else if (visible && target && !leashed) {
        const d = dist2d(m, target);
        const dirYaw = Math.atan2(target.x - m.x, target.z - m.z);
        m.yaw = turnToward(m.yaw, dirYaw, dt * 3.2);
        if (m.kind === 'wraith') {
          // blink away from claws, keep casting range, elite fires a spread
          if (d < 5 && m.blinkCd <= 0 && !rooted) {
            m.blinkCd = 6;
            const bb = collideBuildings(m.x - Math.sin(dirYaw) * 7, m.z - Math.cos(dirYaw) * 7, 0.9);
            this.emit('blink', { x: m.x, y: m.y + 1.5, z: m.z });
            m.x = bb.x; m.z = bb.z;
            this.emit('blink', { x: m.x, y: m.y + 1.5, z: m.z });
          }
          if (!rooted) {
            if (d > 12) moveEntity(m, target.x, target.z, m.speed * slowMul, dt);
            else if (d < 7) moveEntity(m, m.x - Math.sin(dirYaw) * 4, m.z - Math.cos(dirYaw) * 4, m.speed * 0.7 * slowMul, dt);
          }
          if (d < 27 && m.atkCd <= 0) {
            m.state = 'cast'; m.atkCd = 2.3;
            const ty = target.y + 1.2;
            const dx = target.x - m.x, dy = ty - (m.y + 2.4), dz = target.z - m.z;
            const L = Math.hypot(dx, dy, dz) || 1;
            const mkBolt = (yawOff, dmgMul) => {
              const vx = dx / L, vz = dz / L;
              const cs = Math.cos(yawOff), sn = Math.sin(yawOff);
              this.projectiles.push({ id: uid++, kind: 'shadow', element: 'shadow', dmg: m.dmg * dmgMul, ownerId: -m.id, x: m.x, y: m.y + 2.4, z: m.z, vx: (vx * cs - vz * sn) * 17, vy: dy / L * 17, vz: (vx * sn + vz * cs) * 17, life: 3 });
            };
            mkBolt(0, 1);
            if (m.elite && m.hp < m.maxHp * 0.65) { mkBolt(0.14, 0.75); mkBolt(-0.14, 0.75); }
          } else if (m.state === 'cast') m.state = 'chase';
        } else {
          // melee kinds
          if (d > m.range * 0.9) {
            if (m.kind === 'thornback' && d > 8 && d < 23 && m.chargeCd <= 0 && m.atkCd <= 0 && !rooted) {
              m.state = 'windup'; m.windupT = 0.75; m.nextHeavy = 'charge';
              this.emit('telegraph', { tele: 'charge', kind: m.kind, x: m.x, y: m.y, z: m.z, r: 3.2, dur: 0.75, yaw: dirYaw });
            } else {
              if (!rooted) moveEntity(m, target.x, target.z, m.speed * slowMul, dt);
              m.state = 'chase';
            }
          } else if (m.atkCd <= 0 && !rooted) {
            m.state = 'windup'; m.nextHeavy = m.kind === 'thornback' ? 'slam' : 'heavy';
            m.windupT = m.kind === 'thornback' ? 0.65 : 0.55;
            this.emit('telegraph', { tele: m.nextHeavy, kind: m.kind, x: m.x, y: m.y, z: m.z, r: m.kind === 'thornback' ? 5.2 : 3.8, dur: m.windupT, yaw: dirYaw });
            m.atkCd = 0.4; // brief reset; real cooldown set at execution
          } else m.state = rooted ? 'chase' : 'attack';
          // Knight phase 2: at half health it calls its hollow kin
          if (m.kind === 'knight' && m.elite && !m.phase2 && m.hp < m.maxHp * 0.5) {
            m.phase2 = true;
            m.hp = Math.min(m.maxHp, m.hp + 60);
            this.emit('slam', { x: m.x, y: m.y, z: m.z, r: 4 });
            this.emit('monsterAttack', { kind: 'knight', x: m.x, y: m.y + 1, z: m.z, heavy: true });
            if (this.monsters.length < 42) for (const off of [[3.4, 2], [-3.4, 2]]) {
              const mm2 = makeMonster({ kind: 'wraith', x: m.x + off[0], z: m.z + off[1] }, 0);
              this.monsters.push(mm2);
            }
            this.emit('warn', { text: '⚠ The Elder Knight calls its hollow kin!' });
          }
        }
      } else if (target && m.memT > 0) {
        // lost sight — investigate the last known position
        m.state = 'investigate';
        const dd = Math.hypot(m.lastX - m.x, m.lastZ - m.z);
        if (dd > 1.6 && !rooted) moveEntity(m, m.lastX, m.lastZ, m.speed * 0.72 * slowMul, dt);
        else { m.memT = Math.min(m.memT, 1.2); m.yaw += dt * 0.9 * Math.sin(this.time * 30 + m.id); }
        if (!visible) m.targetId = m.targetId; // keep until memory fades
        if (m.memT <= 0) m.targetId = null;
      } else {
        // no quarry: return home & heal, or wander the territory
        m.targetId = null;
        if (homeD > 9) {
          m.state = 'return';
          if (!rooted) moveEntity(m, m.home.x, m.home.z, m.speed * 0.78 * slowMul, dt);
        } else {
          m.state = 'idle';
          if (m.hp < m.maxHp) m.hp = Math.min(m.maxHp, m.hp + m.maxHp * 0.02 * dt);
          m.wanderT -= dt;
          if (m.wanderT <= 0) { m.wanderT = 3 + Math.random() * 3; m.tx = m.home.x + (Math.random() - .5) * 16; m.tz = m.home.z + (Math.random() - .5) * 16; }
          if (!rooted) moveEntity(m, m.tx, m.tz, m.speed * 0.32 * slowMul, dt);
        }
      }
      if (prevTargetId !== m.targetId && m.targetId && m.elite) this.emit('bossWake', { name: m.name, x: m.x, y: m.y + 2, z: m.z });
      m.y = heightAt(m.x, m.z) + (m.kind === 'wraith' ? 3.2 + Math.sin(this.time * 40 + m.id) * 0.35 : 0);
    }
    // ── companion animals ──
    for (const pt of this.pets) {
      pt.flash = Math.max(0, pt.flash - dt); pt.atkCd -= dt;
      const def = PET_KINDS[pt.kind];
      if (pt.downed) {
        pt.respawnT -= dt;
        if (pt.respawnT <= 0 && pt.ownerId) {
          const ow = this.players.get(pt.ownerId);
          if (ow) { pt.downed = false; pt.hp = pt.maxHp * 0.6; pt.x = ow.x + 1.5; pt.z = ow.z + 1; pt.y = heightAt(pt.x, pt.z); this.emit('petBack', { playerId: ow.id, petId: pt.id, name: pt.name }); }
        }
        continue;
      }
      const owner = pt.ownerId ? this.players.get(pt.ownerId) : null;
      if (owner) {
        const od = Math.hypot(owner.x - pt.x, owner.z - pt.z);
        if (od > 28) { pt.x = owner.x + (Math.random() - .5) * 3; pt.z = owner.z + 1.5; pt.y = heightAt(pt.x, pt.z); }
        // choose anchor & prey by mode
        let tx = pt.x, tz = pt.z;
        if (pt.mode === 'stay') { tx = pt.stayX ?? pt.x; tz = pt.stayZ ?? pt.z; }
        else { tx = owner.x + Math.sin(owner.yaw + 2.4) * 1.8; tz = owner.z + Math.cos(owner.yaw + 2.4) * 1.8; }
        let prey = null, preyD = 1e9;
        if (pt.mode === 'assist') {
          for (const m of this.monsters) { if (m.dead) continue; const d = Math.hypot(m.x - owner.x, m.z - owner.z); if (d < 14 && d < preyD) { preyD = d; prey = m; } }
        } else if (pt.mode === 'follow') {
          for (const m of this.monsters) { if (m.dead) continue; const d = Math.hypot(m.x - pt.x, m.z - pt.z); if (d < 4 && m.targetId === owner.id) { prey = m; preyD = d; break; } }
        }
        if (prey) {
          const d = Math.hypot(prey.x - pt.x, prey.z - pt.z);
          if (d > 2.4) moveEntity(pt, prey.x, prey.z, def.speed, dt);
          else if (pt.atkCd <= 0) {
            pt.atkCd = pt.kind === 'owl' ? 1.6 : 1.1;
            const el = pt.kind === 'cat' ? 'shadow' : pt.kind === 'spirit' ? 'lightning' : 'physical';
            this.damageMonster(prey, def.dmg, el, owner);
            this.emit('petHit', { x: prey.x, y: prey.y + 1.2, z: prey.z, petId: pt.id });
          }
        } else {
          const d = Math.hypot(tx - pt.x, tz - pt.z);
          if (d > 1.4) moveEntity(pt, tx, tz, d > 8 ? def.speed : def.speed * 0.55, dt);
          else pt.yaw += dt * 0.4 * Math.sin(this.time * 20 + pt.id);
        }
      } else {
        // wild & wary: roam its home ground
        pt.wanderT -= dt;
        if (pt.wanderT <= 0) { pt.wanderT = 3 + Math.random() * 4; pt.tx = pt.home.x + (Math.random() - .5) * 14; pt.tz = pt.home.z + (Math.random() - .5) * 14; }
        moveEntity(pt, pt.tx, pt.tz, 1.6, dt);
      }
      pt.y = heightAt(pt.x, pt.z) + ((pt.kind === 'owl' || pt.kind === 'spirit') ? 0.9 + Math.sin(this.time * 36 + pt.id) * 0.18 : 0);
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
      let consumed = pr.life <= 0 || Math.abs(pr.x) > 285 || Math.abs(pr.z) > 285;
      const groundY = heightAt(pr.x, pr.z);
      if (pr.y < groundY - 0.5) consumed = true;
      if (!consumed && pr.ownerId > 0) { // player spell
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
      id: p.id, name: p.name, cls: p.cls, color: p.color, x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch,
      cyaw: p.camYaw, grounded: p.grounded !== false, swimming: !!p.swimming, aiming: !!p.aiming,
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
        poison: Math.max(0, +self.poison.toFixed(1)), bleed: Math.max(0, +self.bleed.toFixed(1)),
        exhausted: self.exhausted, xp: self.xp, level: self.level, xpNeed: self.level * 120,
        contract: self.contract ? { title: self.contract.title, have: self.contract.have, need: self.contract.need, target: self.contract.target } : null,
        petId: self.petId, hotZone: self.hotZone,
        cds: Object.fromEntries(Object.entries(self.cds).map(([k, v]) => [k, +v.toFixed(2)])),
      } : null,
      monsters: this.monsters.map(m => ({
        id: m.id, kind: m.kind, name: m.name, weak: m.weak, quest: m.quest, x: m.x, y: m.y, z: m.z, yaw: m.yaw,
        hp: Math.max(0, Math.round(m.hp)), maxHp: m.maxHp, state: m.state, dead: m.dead, flash: m.flash > 0,
        burning: m.burn > 0, slowed: m.slow > 0, poisoned: m.poison > 0, rooted: m.root > 0,
        elite: !!m.elite, windup: m.state === 'windup', scale: m.scale,
      })),
      guards: this.guards.map(g => ({ id: g.id, x: g.x, y: g.y, z: g.z, yaw: g.yaw, hp: Math.max(0, Math.round(g.hp)), maxHp: g.maxHp, state: g.state, dead: g.dead, flash: g.flash > 0 })),
      projectiles: this.projectiles.map(p => ({ id: p.id, kind: p.kind, element: p.element, x: p.x, y: p.y, z: p.z })),
      nodes: this.nodes.map(n => ({ id: n.id, type: n.type, x: n.x, y: n.y, z: n.z, available: n.available })),
      notes: this.notes.map(n => ({ id: n.id, x: n.x, z: n.z })),
      drops: this.drops.map(d => ({ id: d.id, type: d.type, x: d.x, y: d.y, z: d.z })),
      pets: this.pets.map(pt => ({
        id: pt.id, kind: pt.kind, name: pt.name, ownerId: pt.ownerId, mode: pt.ownerId ? pt.mode : 'wild',
        x: pt.x, y: pt.y, z: pt.z, yaw: pt.yaw, hp: Math.max(0, Math.round(pt.hp)), maxHp: pt.maxHp,
        downed: pt.downed, flash: pt.flash > 0,
      })),
      dungeons: { cleared: { ...this.dungeonCleared } },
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
        player = room.addPlayer(ws, String(msg.name || 'Survivor').slice(0, 20), msg.cls);
        ws.send(JSON.stringify({ type: 'joined', code: room.code, playerId: player.id, max: MAX_PLAYERS }));
        room.emit('hint', { playerId: player.id, text: `Welcome to Emberfall, ${player.name}. Warden Mira is by the campfire — press E to listen.` });
        return;
      }
      if (!room || !player) return;
      if (msg.type === 'input') {
        // P7: camera yaw/pitch are SEPARATE from body yaw. faceYaw = lock-on target yaw (or null).
        player.camYaw = Number.isFinite(+msg.camYaw) ? +msg.camYaw : (+msg.yaw || 0);
        player.camPitch = clamp(Number.isFinite(+msg.pitch) ? +msg.pitch : 0, -1.5, 1.5);
        player.pitch = player.camPitch;
        player.faceYaw = (msg.faceYaw !== undefined && msg.faceYaw !== null && Number.isFinite(+msg.faceYaw)) ? +msg.faceYaw : null;
        player.aiming = !!msg.aiming;
        player.crouch = !!msg.crouch; player.reviveHold = !!msg.revive;
        player.input = { mx: clamp(+msg.mx || 0, -1, 1), mz: clamp(+msg.mz || 0, -1, 1), sprint: !!msg.sprint, jump: !!msg.jump };
      } else if (msg.type === 'act') {
        if (msg.a === 'melee') room.melee(player);
        else if (msg.a === 'interact') room.interact(player);
        else if (msg.a === 'use') room.useItem(player, msg.item);
        else if (msg.a === 'craft') room.craft(player, msg.recipe);
        else if (['fire','frost','lightning','heal','wave','spear','chain','shadow','pulse','root'].includes(msg.a)) room.castSpell(player, msg.a);
        else if (msg.a === 'setClass') {
          const nc = CLS_ALIAS[msg.cls] || msg.cls;
          if (CLASSES.includes(nc)) player.cls = nc;
        } else if (msg.a === 'petCycle') {
          const pt = player.petId ? room.pets.find(q => q.id === player.petId) : null;
          if (pt && !pt.downed) {
            pt.mode = pt.mode === 'follow' ? 'stay' : pt.mode === 'stay' ? 'assist' : 'follow';
            if (pt.mode === 'stay') { pt.stayX = pt.x; pt.stayZ = pt.z; }
            room.emit('petMode', { playerId: player.id, petId: pt.id, name: pt.name, mode: pt.mode });
          }
        } else if (msg.a === 'petCall') {
          const pt = player.petId ? room.pets.find(q => q.id === player.petId) : null;
          if (pt) {
            if (pt.downed) { pt.downed = false; pt.hp = pt.maxHp * 0.5; pt.respawnT = 0; }
            pt.x = player.x + 1.5; pt.z = player.z + 1; pt.y = heightAt(pt.x, pt.z);
            room.emit('petBack', { playerId: player.id, petId: pt.id, name: pt.name });
          } else {
            room.emit('hint', { playerId: player.id, text: 'No companion yet — wild animals roam Emberfall, Thornwood, Ashwick, the Ruins & the far regions. Offer their favourite food (E) to tame one.' });
          }
        }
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
