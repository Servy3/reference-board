# EMBERFALL Visual Overhaul — P0 Audit (before state)

Baseline audited: `src/main.js` @ commit `63cdd7d` (1607 lines). Gameplay, server, Blood
migration and tests are untouched by the overhaul; all changes are client-side (`src/main.js`,
vignette CSS) and additive (showcase mode).

## Why the game looked poor — evidence from the code
| Area | Code evidence | Visual result |
|---|---|---|
| Characters | `makeHumanoid`: cylinder limbs, sphere head, two dot-sphere eyes, cone hair/hood, box feet, single-piece arms (no elbow/knee), staff = stick + octahedron | mannequin/prototype look; no face, hands, layered clothing |
| Animation | `animateHumanoid`: legs/arms swing on one sine; no knees/elbows, no blend, feet slide, no breathing/blink | stiff marionette motion |
| Knight | cylinder helm + black box visor, box shield, bigger box sword | toy soldier |
| Thornback | scaled sphere body, spheres for moss, cones for thorns, box snout/jaw, cylinder legs | ball with spikes |
| Wraith | cylinder robe, cone tatters, sphere head | bedsheet ghost |
| Trees | instanced `CylinderGeometry` trunk + 2 spheres (leafy) / 2 cones (pine) | lollipop trees, obvious repetition |
| Grass/flowers/rocks | cones, small spheres, dodecahedrons | confetti ground cover |
| Buildings | `box` + custom prism roof, flat `mat()` colors, 3 emissive window boxes | cardboard houses; no wall/roof texture, no frames |
| Materials | `MeshStandardMaterial` flat colors only: no maps, bump, roughness variation, env lighting, AO | plastic/crayon look |
| Lighting | hemi+sun+ambient; 2048px shadow over 190 m ortho box (blurry); one gradient sky dome; Lambert cloud spheres | flat, washed, no depth |
| Water | transparent `MeshStandardMaterial` disc | static plastic sheet |
| Camera/FP | lerp follow is fine; FP arm = two cylinders + sphere hand | weak first-person presence |
| Post | ACES tone mapping only; no vignette emphasis, no wind motion in foliage | static, lifeless |

Performance was the one strength: trees/rocks/grass are instanced; keep that strategy.

## Screenshot tooling — honest status
Capture was attempted in the sandbox (headless Chromium via npm `@sparticuz/chromium`):
the binary launches (SwiftShader WebGL) but needs system libs `libnss3/libnspr4/libnssutil3`,
which cannot be installed here — Debian package repos are egress-blocked (allowlist proxy) and
no other browser binary exists on the system. **No in-sandbox screenshots were possible.**
Instead, the overhaul ships a `?shot=<name>` showcase mode (see `04-showcase-and-evidence.md`)
that stages every required subject with fixed cameras in any real browser, so before/after
evidence can be captured on a normal machine / via the live preview. The "before" evidence here
is the code audit above; nothing is presented as rendered evidence that was not rendered.

## Overhaul plan (all implemented, gameplay preserved)
- **P1 Characters/monsters**: articulated rigs (knee/elbow/ankle pivots, fingers, layered
  lathe-built clothing, sculpted faces with eyes/brows/nose/mouth, styled hair/hoods/helms,
  detailed sword/staff/shield), blended procedural animation (walk/run/cast/attack/breath/blink,
  cape & cloth vertex wave, jaw/tail/finger animation on monsters).
- **P2 Environment**: merged-geometry tree skeletons + blob canopies (instanced), tiered pines,
  wind-swayed instanced grass/ferns, textured timber-framed houses with shingled roofs/gables/
  porches/shutters, stone town walls with crenellations/portcullis/banners/braziers, detailed
  bell tower, market stalls, camp with canvas tents, ruined pillars, props (well, cart, barrels).
- **P3 Materials/lighting**: procedural canvas PBR-style maps (bark, stone, plaster, shingles,
  wood, cobble) with bump, PMREM environment lighting, tighter soft shadows, richer sky/sun/fog
  day cycle, custom animated pond shader.
- **P4 FX**: layered projectiles with orientated flame cones + trails, cloth/banner wind system,
  upgraded nodes/drops.
- **P5**: showcase mode + regression tests (build, unit, smoke, Blood diff) after every block.
