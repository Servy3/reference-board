# Visual Direction & Graphics Pipeline

## Reference & originality
Broad direction inspired by the stylised animated-film look of *Spellbound* (Netflix, 2024):
appealing stylised 3D characters with expressive faces, rich colour, painterly medieval-fantasy
environments, fluid animation, cinematic lighting and magical effects. **All characters,
creatures, architecture and assets in this project are original** — the film is a quality and
art-direction reference only, never a source of copied designs. The look stays *animated-film*,
not photoreal: saturated-but-harmonised palettes, soft rounded forms, appealing silhouettes.

## Art pillars
- **Silhouette first**: every monster reads at 50 m by shape alone (Thornback = horns + thorn
  back; Knight = horned helm + greatsword; Wraith = tattered hovering shroud).
- **Colour scripts per region**: golden meadow/camp (home), deep teal-green Thornwood, grey-lavender
  Ashwick (loss), warm royal Velhaven (danger/glamour), cyan-violet Ruins (magic), white-blue snow.
- **Characters**: stylised proportions, cloak + scarf silhouettes in player colours, readable
  carry-pose for weapon/staff; faces kept simple-stylised in prototype, expressive rigged faces
  (blendshape pipeline) in the asset phase.
- **Magic**: strong, elegant shapes — fireball with ember trail, frost shards, lightning arcs,
  healing motes — each with light, particles and synth sound.

## Rendering techniques — where each is used (not applied indiscriminately)
| Technique | Prototype | Production plan |
|---|---|---|
| Procedural terrain/textures | Vertex-colour biome terrain + noise heightfield | Tiled procedural PBR sets (grass/rock/snow/mud/stone) w/ triplanar blend |
| Normal / roughness maps | Material roughness variation only | Full map sets per material (wet stone < mud < ice sheen) |
| Ambient occlusion | Contact via lighting/shadow | Baked AO on buildings + SSAO optional higher settings |
| HDRI environmental lighting | Hemisphere+dir. sky approximation | Sky/HDRI probes per region for reflections |
| Soft shadows | PCFSoft, scalable | CSM cascade, contact shadows |
| Reflections (water/ice/metal) | Animated translucent water, metalness props | Planar reflections for pond/ice at High |
| Subsurface scattering | Wrap-light approximation on skin tones | SSS materials for skin & crystals at High |
| Particles | Fireflies, embers, snow, spell trails, dust | Full Niagara-class systems (UE) / GPU particles |
| Volumetric lighting/fog | Fog + fake light shafts (forest, ruins) | True volumetrics, god rays, cave shafts |
| Motion blur | Off (perf + clarity) | Selective cinematic moments only |
| Colour grading | ACES + exposure, per-region fog/sun grade | LUT-based film grade, day/weather variants |

## Animation
Prototype: procedural walk/run/swing/cast/idle-bob rigs on articulated primitive-built characters
and monsters (leg/arm/head/bob cycles, attack lunges, hit-flash, death fall). Production: keyframed
+ motion-captured-quality clips, facial blendshapes, cinematic cameras for boss intros/dialogue.

## Weather & time
Day/night cycle (sun orbit, dusk/dawn grades, night lanterns/fireflies), fog, rain (particle
system, expansion), snow in the north (implemented particles + temperature gameplay), storm events
(world events, expansion).

## Audio direction (synth prototype → recorded production)
Adaptive score: calm exploration pads/plucks → tension layer in monster territory → combat drums
when engaged; fully synthesised WebAudio in the prototype (wind, birds, fire crackle, spell/combat
SFX, monster growls) so no audio assets are required. Production: recorded orchestra + foley.
