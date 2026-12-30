# EMBERFALL P7 — Camera, Character Control & Graphics Rebuild: Report

Date: 2026-12-30 · Base: P6 (`0ee7411`) · Audit: `docs/p7/00-audit.md`

## Root causes found (audit-confirmed)

Three compounding defects made the character stare at the camera and the
camera feel broken:

1. **Body yaw ≡ camera yaw.** The client sent `yaw: camYaw` and the server
   stored it straight into the body-yaw field (`player.yaw = +msg.yaw`). There
   was no independent body-yaw state at all — orbiting the mouse orbited the
   character, strafing walked sideways while facing where the camera faced,
   and releasing the mouse left the character facing the camera. Any mouse
   flick could whip the body 180°.
2. **Third-person sign bug.** `stepCamera` computed
   `back = (sin(camYaw)·cosP, −sinP, cos(camYaw)·cosP)` — that vector is the
   *forward* (view) direction, but the code used it as the camera *offset*,
   parking the camera in front of the character looking back at their face.
   First-person used the opposite convention (`camYaw + π`), so TP and FP
   were mirror images of each other and W walked toward the viewer.
3. **Head tracked the camera.** Snapshot `pitch` (camera pitch) fed the head
   rig ~1:2, so the head/eyes followed every camera movement — the literal
   "staring at you" effect. There was no body→head relative clamp.

Secondary: instant velocity (no acceleration), `y = heightAt` teleported up
cliffs (no jump/fall/swim), only idle/walk/run/attack/cast animation states,
whole-eye squash blink, roads were vertex tint only, no waterfall/smoke/
torches/deadwood for the corrupted regions.

## Fix architecture — five separated orientation channels

No hardcoded offsets anywhere. The five quantities the task requires are now
distinct state, updated by distinct rules:

| Channel | Owner | Drives |
|---|---|---|
| Camera yaw/pitch (`camYaw/camPitch`) | Client mouse | Camera placement, spell/melee aim direction |
| Body yaw (`yaw`) | **Server-derived** | Character facing |
| Head orientation | Client rig | Clamped relative to body (≤±0.65 rad when aiming) |
| Aim/target (`faceYaw`, lock-on) | Client → server | Body turn-to-target while aiming/locked |
| Movement direction | Client keys, rotated by `camYaw` | Velocity; body yaw follows it smoothly |

Server body-yaw rules (single `turnToward` with per-state rates — no flips):
moving → face velocity; aiming/locked or just cast/melee/interacted →
face target/camera briefly (`aimT` decay); idle → **retain last facing**.
Camera rotation never writes body rotation; the wire handler stores the
channels separately, with `yaw` accepted as a legacy alias for `camYaw`
(old probes/clients keep working).

Client camera is one consolidated controller (TP + FP branches of
`stepCamera`, sign fixed at the math level: `camera = pivot − forward·dist`):

- **Presets** blended smoothly: Exploration 7.2 m / +0.5 m, Combat 5.0 m,
  Aiming 3.0 m over-shoulder; engagement decays after 5 s without a monster.
  Mouse wheel = user zoom offset on top of the preset (scaled in aim).
- **Collision**: analytic march pivot→desired every frame against terrain,
  all 53 buildings, dungeon gates (until cleared) and instanced tree trunks;
  camera stops short and pulls in, with asymmetric smoothing (brisk return,
  gentle approach) — no snapping or shaking in normal movement.
- Pitch clamped to [−0.95, 1.15] (no under-world, no top-down).
- **First person**: eye at body+1.62 m, weapon sway from camera angular
  velocity, landing dip, visible arms/hands/weapons. V toggles FP/TP keeping
  position; turning back restores the preset distance.
- **Movement feel (server)**: velocity smoothing (accel blend), slope limit,
  Space jump + fall damage, Shift+Space dodge roll with i-frames, swimming
  where water is deep (pond + Sunken Vale pools; Frostmere ice excluded),
  deeper pond/swamp basins so swimming actually engages.

## Character/animation polish (procedural rig — see limitations)

Eyelid caps that close for blinks (instead of squashing the whole eye),
specular glint in each eye, hair fringe strands, swaying tunic skirt
registered with the cloth system. New poses: dodge roll (body curl through
the roll window), swim breast-stroke + flutter kick with head-up, landing
dip. Head yaw = clamped `(camYaw − bodyYaw)` only while aiming; otherwise
idle wander — the head no longer tracks the camera.

## Graphics actually implemented this pass

- **Road ribbons**: real cobble-textured geometry strips over the road
  network (polygon-offset, follows terrain).
- **Frostmere waterfall**: animated streak-textured sheet down a surveyed
  13.4 m drop at (228, −164) into the frozen lake, foam ring + mist sprite.
- **Street torches** in Velhaven + camp (flickering flame cones + additive
  glow sprites), **chimney smoke** particle sprites at six hearths.
- **Blackroot/Hollow Lands deadwood**: 74 leafless instanced trees +
  150 dark undergrowth blobs for the corrupted-forest read.
- Outer-region flowers now scatter around Frostmere/Vale/Sunken/Blackroot
  too, not just the camp meadow.
- Showcase shots 19 (Velhaven night street) and 20 (face close-up) added.

## Blood mirror resync (found by the P7 test run)

Running the full battery exposed a pre-existing drift: P6 added elemental
resists (×0.6) and the rooted bonus (×1.15) to JS `damageMonster`, but the
Blood shadow mirror `monster_damage` was never updated — so
`test/blood-integration.mjs` (opt-in shadow mode) had been failing since P6:
`blood=32.0 js=19.2` on wraith+fire. Fixed the migration-correct way: the
Blood module now mirrors current JS (`resist_element` + `rooted` param),
the bridge passes the rooted flag, and Blood unit/differential expectations
were updated (knight physical: 8.4 → 5.04 = 24×0.6×0.35). JS remains
authoritative in shadow mode; gameplay damage values are unchanged.

## Verification (all run this pass)

| Suite | Result |
|---|---|
| `test/p7-server.mjs` (new, 20 probes) | **20/20 PASS** — W/strafe/diagonal-normalized/stop-retain/360° orbit no body rotation/jump arc/fall damage/dodge i-frames/cast-along-camera/faceYaw/swim |
| Client camera harness (fake socket + real client) | **15/15 PASS** — camera behind body (dot −7.1), 360° orbit leaves body yaw 0.90, pull-in vs market hall (7.2→5.5 m), wheel zoom, combat preset 5.04 m, FP eye height exact, TP restore |
| Render harness (fake GL, 180 frames × 21 configs) | **21/21 configs, 0 errors** — ~601–622k tris, 17 instanced meshes |
| `test/p7socket` (real server + WebSockets) | **10/10 PASS** — 5-player cap over wire (6th rejected), new channels in snapshots, orbit-independence, legacy-alias movement, jump, peer body-yaw sync |
| `test/unit.mjs` / `test/smoke.mjs` | PASS / PASS |
| Blood check / test / differential / integration | PASS / 35-35 / PASS / PASS (0 mismatches) |
| Production build | `index-HGE_kJqq.js` 670.06 kB (gzip 188.01 kB) |

Live server restarted on :3000 serving the P7 build (healthz OK).

## New controls

Mouse orbit · wheel zoom · **V** first/third person · **Space** jump ·
**Shift+Space** dodge roll · **Shift** sprint · **RMB** aim (body turns to
aim, head follows within clamp) · **Tab** lock-on · C crouch · E interact/revive.

## Remaining limitations (honest)

- **No real-browser screenshots.** The sandbox has no usable browser/GPU
  (chromium lacks `libnss3`; apt egress blocked — conclusive since P6).
  Evidence is harness numerics + probes + `?shot=` scenes for the user to
  view in their own browser. Nothing here was staged or fabricated.
- **Characters are still procedural rigs.** No properly-licensed GLB is
  reachable from the sandbox; the sculpted rig was pushed further (lids,
  glints, fringe, skirt, new poses) but true skeletal GLB characters,
  finger articulation, and cloth simulation remain future work.
- Swim is supported only in the pond and Sunken Vale pools; no climbing.
- Camera preset blend uses engagement timers rather than full IK; extreme
  pitch + tree canopy can still briefly occlude in dense forest.
- Triangle count rose ~20% (roads/torches/deadwood/undergrowth); still
  instanced and within the previous frame budget envelope in harness tests.
