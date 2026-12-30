# EMBERFALL Visual Overhaul — Showcase & Visual Evidence

## Why this exists (honesty note)
The overhaul brief requires before/after screenshots of 10 subjects and forbids claiming
completion without visual evidence. **This sandbox has no browser**: headless Chromium (npm
`@sparticuz/chromium`) needs system NSS libraries (`libnss3/libnspr4`) that cannot be installed
here (Debian repos are egress-blocked; only an allowlist proxy reaches github/npm/PyPI), and no
other browser binary exists on the system. Attempts and evidence are logged in `00-before-audit.md`.

So: no screenshots were fabricated, and none are presented as game captures. Instead the game now
ships a **showcase mode** that stages every required subject with fixed cameras, so the evidence
can be captured in any real browser (including the Arena live preview) in one click per shot —
plus a headless runtime harness (below) that executed the full client for all shots in-sandbox.

## Showcase shots (append to the game URL)
Base: `http://<host>:3000/` then `?shot=<name>`:

| # | `?shot=` | Subject | Staging |
|---|---|---|---|
| 1 | `player` | Player character | Hero + companion close-up at campfire (faces, hood, staff, layered outfit) |
| 2 | `thornback` | Thornback | Portrait in Thornwood (plates, horns, hinged jaw, vines) |
| 3 | `knight` | Corrupted Knight | Ashwick street (horned helm, glowing slit eyes, cape, shield, greatsword) |
| 4 | `wraith` | Hollow Wraith | Ruins, mid-cast (mask, spectral core, skeletal fingers) |
| 5 | `camp` | Emberfall camp | Wide: tents, firepit, banner, drying rack |
| 6 | `forest` | Thornwood forest | Depth shot through sculpted trees to the beast |
| 7 | `ashwick` | Ashwick settlement | Village street, bell tower, timber houses |
| 8 | `velhaven` | Velhaven city | Gate/portcullis/banners, stone street, guards |
| 9 | `combat` | Magical combat | Knight lunging, Thornback charging, mage casting, lightning strike |
| 10 | `firstperson` | First-person gameplay | Detailed FP arms + staff, raised casting hand with charge orb (cycles) |

Golden-hour lighting (day-time frozen at 0.44) and a gentle camera drift make every frame alive.
`window.__showcase = {shot, ready}` and `window.__stats` (mesh/instance/triangle counts) are
exposed for capture tooling.

## Capturing the evidence (real browser)
```js
// e.g. Puppeteer-core with a system Chrome/Chromium (dev machine):
const shots = ['player','thornback','knight','wraith','camp','forest','ashwick','velhaven','combat','firstperson'];
for (const s of shots) {
  await page.goto(`http://localhost:3000/?shot=${s}`, { waitUntil: 'networkidle2' });
  await page.waitForFunction(() => window.__showcase?.ready);
  await new Promise(r => setTimeout(r, 2500)); // let the first frames settle
  await page.screenshot({ path: `shot-${s}.png` });
}
```
"Before" captures: check out commit `63cdd7d` (pre-overhaul), serve it, and use `00-before-audit.md`'s
factory evidence (no staging mode existed then — the attract orbit over camp is the comparable shot).

## Verification performed in this sandbox (instead of screenshots)
Headless Node harness executing the **real** client module with DOM/canvas/renderer stubs:
- all 10 showcase shots + plain game: full scene construction (textures, environment, factories,
  showcase staging) **180 animation frames each — 0 errors**;
- caught and fixed a latent crash: undeclared `dragLook` (now a working drag-look fallback);
- scene stats at showcase build: ~1.73k–1.93k meshes, 15 instanced meshes, ~21 sprites,
  ~332k–351k triangles total (frustum-culled at runtime; instanced vegetation/grass/rocks/merlons);
- regression: production build ✓, unit tests ✓, smoke test (5 join / 6th rejected) ✓, Blood check ✓.

## What to look for in the captures
Faces with eyes/brows/nose/mouth and blink; elbow/knee articulation and breathing; layered cloth,
belts, pouches, waterskins; gnarled staff with claw-held crystal; Thornback bark plates + curved
thorns + jaw; Knight cracks/plume-shield/cape cloth; Wraith lathe robe, mask, finger curl, core
rings; textured timber/stone houses with shingled roofs; crenellated walls + portcullis; wind-blown
grass/banners; animated pond; golden-hour ACES grade with soft shadows.
