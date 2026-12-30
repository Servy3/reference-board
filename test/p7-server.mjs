// P7 server-side orientation/movement probes against the real Room simulation.
process.env.PORT = '0';
const { Room } = await import('../server/index.js');
const { heightAt } = await import('../shared/world.js');
const assert = (cond, msg) => { if (!cond) throw new Error('ASSERT: ' + msg); console.log('  ✓', msg); };
const wrap = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const room = new Room('P7TEST');
const ws = { readyState: 1, send() {} };
const p = room.addPlayer(ws, 'Orient');
function reset(x, z, camYaw) {
  p.x = x; p.z = z; p.y = heightAt(x, z); p.vx = 0; p.vz = 0; p.vy = 0; p.grounded = true; p.swimming = false;
  p.yaw = 0; p.camYaw = camYaw; p.camPitch = 0; p.faceYaw = null; p.aiming = false;
  p.hp = 100; p.stamina = 100; p.hunger = 100; p.thirst = 100; p.dodgeT = 0; p.dodgeCd = 0; p.aimT = 0;
  p.input = { mx: 0, mz: 0, sprint: false, jump: false };
}
function stepN(n, dt = 0.05) { for (let i = 0; i < n; i++) room.step(dt); }

// 1. camera-relative forward: camYaw=0 (forward +z), hold W -> moves +z, body faces +z (yaw 0)
reset(0, 82, 0); p.input = { mx: 0, mz: 1, sprint: false, jump: false };
const z0 = p.z; stepN(40);
assert(p.z > z0 + 4, `W with camYaw=0 moves forward (+z): ${z0.toFixed(1)} -> ${p.z.toFixed(1)}`);
assert(Math.abs(wrap(p.yaw - 0)) < 0.15, `body faces movement direction (yaw=${p.yaw.toFixed(2)})`);

// 2. stationary camera orbit: body must NOT rotate
reset(0, 82, 0); p.yaw = 0.7;
for (let i = 0; i < 40; i++) { p.camYaw = (i / 40) * Math.PI * 2; stepN(1); }
assert(Math.abs(wrap(p.yaw - 0.7)) < 0.05, `stationary 360° camera orbit leaves body yaw untouched (yaw=${p.yaw.toFixed(2)})`);

// 3. camera turned around (camYaw=π): W moves -z and body turns to π (movement direction)
reset(0, 82, Math.PI); p.input = { mx: 0, mz: 1, sprint: false, jump: false };
const z3 = p.z; stepN(40);
assert(p.z < z3 - 4, `W with camYaw=π moves -z: ${z3.toFixed(1)} -> ${p.z.toFixed(1)}`);
assert(Math.abs(wrap(p.yaw - Math.PI)) < 0.2, `body turned to movement dir π (yaw=${p.yaw.toFixed(2)})`);

// 4. strafe right (D) with camYaw=0 -> -x (right vector (-cos,0,sin)); body faces movement (-x => yaw -π/2)
reset(0, 82, 0); p.input = { mx: 1, mz: 0, sprint: false, jump: false };
const x4 = p.x; stepN(40);
assert(p.x < x4 - 3, `D strafes right (-x at camYaw 0): ${x4.toFixed(1)} -> ${p.x.toFixed(1)}`);
assert(Math.abs(wrap(p.yaw + Math.PI / 2)) < 0.25, `body faces strafe direction (yaw=${p.yaw.toFixed(2)})`);

// 5. diagonal normalized: same top speed as straight
reset(0, 82, 0); p.input = { mx: 1, mz: 1, sprint: false, jump: false }; stepN(50);
const diagSpeed = Math.hypot(p.vx, p.vz);
reset(0, 82, 0); p.input = { mx: 0, mz: 1, sprint: false, jump: false }; stepN(50);
const straightSpeed = Math.hypot(p.vx, p.vz);
assert(Math.abs(diagSpeed - straightSpeed) < 0.35 && straightSpeed > 5.2, `diagonal normalized (${diagSpeed.toFixed(2)} vs ${straightSpeed.toFixed(2)})`);

// 6. stop: body retains facing
const yawBefore = p.yaw;
p.input = { mx: 0, mz: 0, sprint: false, jump: false }; stepN(30);
assert(Math.abs(wrap(p.yaw - yawBefore)) < 0.06, `stopping retains facing (yaw=${p.yaw.toFixed(2)})`);

// 7. jump: leaves ground, arcs, lands
reset(0, 82, 0);
const gy = p.y;
p.input = { mx: 0, mz: 0, sprint: false, jump: true };
let maxY = -1e9, sawAir = false;
for (let i = 0; i < 8; i++) { room.step(0.05); maxY = Math.max(maxY, p.y); if (!p.grounded) sawAir = true; }
assert(sawAir && maxY > gy + 0.5, `jump leaves ground (peak +${(maxY - gy).toFixed(2)}m)`);
p.input.jump = false;
for (let i = 0; i < 60 && !p.grounded; i++) room.step(0.05);
assert(p.grounded && Math.abs(p.y - gy) < 0.6, 'jump lands back on terrain');

// 8. fall damage
reset(0, 82, 0);
const hp8 = p.hp;
p.y += 30; p.grounded = false; p.vy = -6;
for (let i = 0; i < 80 && !p.grounded; i++) room.step(0.05);
assert(p.grounded && p.hp < hp8, `hard fall damages (hp ${hp8} -> ${Math.round(p.hp)})`);

// 9. dodge: Shift+Space -> burst speed + i-frames
reset(0, 82, 0); p.input = { mx: 0, mz: 1, sprint: true, jump: true };
room.step(0.05);
assert(p.dodgeT > 0 && p.speedNow > 8, `dodge bursts (speedNow=${p.speedNow.toFixed(1)}, dodgeT=${p.dodgeT.toFixed(2)})`);
const hp9 = p.hp;
room.hurtPlayer(p, 50, 'thornback');
assert(p.hp === hp9, 'dodge i-frames negate damage');
p.input.jump = false;

// 10. cast aims along CAMERA even when body faces elsewhere; body then turns to cast dir
reset(0, 82, 0); p.yaw = Math.PI; // body facing -z, camera looking +z
const manaBefore = p.mana;
room.castSpell(p, 'fire');
const proj = room.projectiles[room.projectiles.length - 1];
assert(proj && proj.vz > 10 && Math.abs(proj.vx) < 4, `spell travels toward camera aim (+z): vz=${proj?.vz?.toFixed(1)}`);
stepN(16); // aimT turns the body toward the cast direction
assert(Math.abs(wrap(p.yaw - 0)) < 0.5, `body turns toward cast direction after casting (yaw=${p.yaw.toFixed(2)})`);
assert(p.mana < manaBefore, 'cast consumed mana');

// 11. faceYaw: aiming at a target turns the body; releasing aim retains facing
reset(0, 82, 0); p.yaw = 0; p.aiming = true; p.faceYaw = 1.2;
stepN(20);
assert(Math.abs(wrap(p.yaw - 1.2)) < 0.2, `aiming turns body to faceYaw (yaw=${p.yaw.toFixed(2)})`);
p.aiming = false; p.faceYaw = null; const y11 = p.yaw; stepN(20);
assert(Math.abs(wrap(p.yaw - y11)) < 0.05, 'releasing aim retains facing');

// 12. swim: pond water engages buoyancy
reset(48, 54, 0);
p.y = -2; p.grounded = false;
stepN(10);
assert(p.swimming === true, `pond engages swimming (y=${p.y.toFixed(2)})`);

console.log('P7 SERVER PROBES PASSED ✅');
process.exit(0);
