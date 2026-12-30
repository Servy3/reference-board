// Logic tests against the real Room simulation (no sockets needed).
process.env.PORT = '0';
const { Room } = await import('../server/index.js');
const assert = (cond, msg) => { if (!cond) throw new Error('ASSERT: ' + msg); console.log('  ✓', msg); };

const room = new Room('TEST1');
const p = room.addPlayer(null, 'Tester');
const p2 = room.addPlayer(null, 'Buddy');

// gather berries at node (10,70)
p.x = 10; p.z = 70;
const berriesBefore = p.inv.berry;
room.interact(p);
assert(p.inv.berry === berriesBefore + 2, 'gathering berries updates server inventory');

// cast fireball at a wraith 6m ahead and step the simulation
const wraith = room.monsters.find(m => m.kind === 'wraith');
room.step(0.05); // wraith settles into hover height, as in live play
const { heightAt } = await import('../shared/world.js');
p.x = wraith.x + 6; p.z = wraith.z; p.y = heightAt(p.x, p.z);
p.yaw = Math.atan2(wraith.x - p.x, wraith.z - p.z);
p.pitch = Math.atan2((wraith.y + 1.4) - (p.y + 1.6), Math.hypot(wraith.x - p.x, wraith.z - p.z)); // aim up at the flier
p.camYaw = p.yaw; p.camPitch = p.pitch; // P7: spells aim along the camera channel
const wraithHp = wraith.hp;
room.castSpell(p, 'fire');
for (let i = 0; i < 40; i++) room.step(0.05);
assert(wraith.hp < wraithHp, `fireball damages wraith (${wraithHp} -> ${Math.round(wraith.hp)} hp)`);

// elemental weakness: fire vs thornback
const beast = room.monsters.find(m => m.kind === 'thornback' && m.quest === 'bossBeast');
const beastHp = beast.hp;
room.damageMonster(beast, 20, 'fire', p);
assert(beast.hp === beastHp - 30, 'fire weakness multiplies thornback damage ×1.5');

// crafting: potion from herb + crystal
p.inv.herb = 2; p.inv.crystal = 2;
const potions = p.inv.potion;
room.craft(p, 'potion');
assert(p.inv.potion === potions + 1 && p.inv.herb === 1 && p.inv.crystal === 1, 'crafting potion consumes ingredients');

// mission stage 0 -> 1 by reaching the Bell Tower
p.x = -12; p.z = -40;
room.step(0.05);
assert(room.mission.stage === 1, 'mission advances at the Bell Tower');

// wanted: standing in town near guards builds suspicion
p.x = 66; p.z = -50; p.hp = 100; p.wanted = 0; p.suspicion = 0; p.crouch = false; p.disguise = false;
let sawSuspicion = false;
for (let i = 0; i < 100; i++) { room.step(0.05); if (p.suspicion > 20 || p.wanted >= 1) sawSuspicion = true; }
assert(sawSuspicion, `town guard suspicion rises (suspicion=${Math.round(p.suspicion)}, wanted=${p.wanted})`);

// downed + revive by teammate holding revive beside them
p2.hp = 5; p2.downed = false;
room.hurtPlayer(p2, 999, 'thornback');
assert(p2.downed === true, 'lethal monster damage downs (not kills) in co-op');
p.x = p2.x + 1; p.z = p2.z; p.reviveHold = true; p.input = { mx: 0, mz: 0, sprint: false };
for (let i = 0; i < 340 && p2.downed; i++) room.step(0.05);
assert(p2.downed === false && p2.hp >= 45, 'teammate revive succeeds (revived at 45 HP, campfire rest may tick it up)');

console.log('UNIT TESTS PASSED ✅');
process.exit(0);
