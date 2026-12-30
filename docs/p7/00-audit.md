# EMBERFALL P7 — Root-Cause Audit (camera / orientation / controls / graphics)

Method: traced the live input → server → snapshot → client render path by code inspection.

## Why the character faces (and stares at) the camera — three compounding causes

1. **Body yaw IS camera yaw (server).** The client sends a single `yaw: camYaw`
   (`src/main.js` stepInput) and the server assigns it straight to the player body:
   `player.yaw = +msg.yaw` (`server/index.js:1075`). There is no independent body-yaw
   state at all. Movement is rotated by `p.yaw` (server:610), so "camera-relative
   movement" worked only by conflating the two. The snapshot then sends `yaw: p.yaw`
   back and `stepEntities` rotates the model to it — the body is glued to the camera.
   Orbiting the camera around a stationary player rotates the body with it (the
   reported 180° flips), and strafing (A/D) walks the character sideways *while it
   keeps facing the camera forward direction*.

2. **Third-person camera placed IN FRONT of the character (client).** In
   `stepCamera`, `back = (sin(camYaw)·cp, −sp, cos(camYaw)·cp)` — that vector is the
   camera *forward* direction, not the backward offset. `desired = pivot + back·dist`
   puts the camera on the far side of the player, and the look target
   (`player + forward·2.2`) makes it look back at the player's face. First person
   (`rotation.y = camYaw + π`) uses the opposite, correct convention — so TP and FP
   were mirror images of each other. Combined with (1): the model faces `camYaw`
   (toward the camera), pressing W walks it *toward* the viewer. This is the exact
   "looks directly at the camera" symptom. P6 kept the formula from the original
   prototype and layered smoothing/presets on top of the sign error.

3. **Head pitch is camera pitch; no head/body separation.** Snapshot `pitch` is the
   camera pitch, and `animateHumanoid` sets `headG.rotation.x = −targetPitch·0.5` —
   the head pitches with the camera 1:1-ish, reinforcing the "staring at you" read
   whenever the camera is high/low. There is no body→head relative-yaw clamp for aiming.

## Why the camera still feels poor
- No presets: one fixed distance (wheel only) for exploration, combat and aiming
  (aiming only shrank distance via `aimBlend`); enemies frequently off-frame in fights.
- Pitch clamp ±1.35 rad allows near-underground / top-down extremes.
- Collision march is one-sided smoothing (`k` fixed): obstruction clears slowly
  (camera lags behind when it should return), and trees are not colliders at all.
- No separation between "camera yaw" and "where the body aims": spell direction is
  computed from `p.yaw` (== camYaw by conflation), so any fix must move aim to an
  explicit camera-aim channel or spells will break.

## Movement / control deficits (server)
- Instant velocity (no acceleration/deceleration): starts/stops are binary; the
  client's `moveBlend` hides some of it but foot-slide is constant.
- No jump, dodge or swim: `p.y = heightAt(x,z)` every tick — slopes teleport the
  player up/down cliffs; ponds are walked through at terrain height.
- Diagonal speed is correct only because input is normalized server-side; body
  orientation during strafing is wrong (cause 1).

## Animation / character deficits
- States are idle/walk/run/attack/cast only. No jump/fall/land, dodge, swim or
  gather poses; `vyNow` is computed client-side but unused for posing.
- Blink scales the whole eye group (squash), no eyelid; no eye glint; hair is a cap +
  back mass (no fringe strands for the hero styles); torso has scarf/cape but no belt,
  pouch or tunic skirt, so clothing reads flat from behind — the view the camera
  should mostly show once cause (2) is fixed.
- Head yaw is idle wander only; when a player aims, remote clients never see the head
  turn toward the target because body==camera.

## Graphics deficits (visible once the camera is behind the player)
- Roads are vertex-colour tint only — no geometry, no cobble texture, they shimmer
  at glancing angles.
- No waterfall despite Frostmere lake + highland cliffs; Blackroot reads as normal
  forest recoloured (no dead trees/undergrowth); village chimneys have no smoke;
  Velhaven street lamps exist only as window emissive (no torch posts at night).
- Terrain SEG 234 over 560 m = 2.4 m facets; acceptable with texture, but road
  ribbons + ground detail carry the close-up.

## Fix architecture (implemented in P7, see 04-acceptance.md)
- **Separate channels end-to-end**: client sends `camYaw/camPitch` (camera),
  `faceYaw` (lock-on/aim target yaw, nullable) and `aiming`; server stores
  `camYaw/camPitch` for aim/spells and computes **body yaw** itself from velocity
  (face movement; face `faceYaw` while aiming/casting/melee `aimT`; retain when idle).
  Snapshot carries `yaw` (body), `cyaw` (camera), `pitch` (camera), `grounded`,
  `swimming`, `aiming`. Head yaw = clamped relative (cyaw − bodyYaw) when aiming.
- **Camera**: offset = −forward·dist (sign fixed at the math level, no fudge factor),
  presets Exploration/Combat/Aiming smoothly blended, pitch clamped [−0.95, 1.15],
  collision march incl. tree colliders and gates, asymmetric smoothing (fast return,
  gentle approach), user zoom offset preserved across presets.
- **Movement**: velocity smoothing (accel/decel), slope limit, Space jump with fall
  damage, Shift+Space dodge roll with i-frames, swimming in pond/swamp pools.
- **Animation**: jump/fall/land, dodge roll, swim paddle/stroke poses; eyelids +
  glints + fringe hair + belt/pouch/tunic skirt on the humanoid rig.
- **Graphics**: geometry road ribbons with cobble texture, Frostmere waterfall,
  chimney smoke, street torches, Blackroot dead trees + forest undergrowth,
  outer-region flowers.
- Only `src/main.js`, `server/index.js`, `shared/world.js`, `index.html`,
  `src/style.css`, tests and docs change. Blood sources/tests untouched; the
  authoritative server and 5-player cap are unchanged in structure.
