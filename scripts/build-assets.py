#!/usr/bin/env python3
"""
EMBERFALL P8 asset pipeline.

Takes raw CC0 packs (cloned separately, NOT committed) and produces the
runtime GLBs committed under public/models/:
  - prunes character GLBs to the animation subset the game uses
    (74-95 embedded clips -> ~10-18), optionally downscales atlas textures
  - converts KayKit weapon .gltf+.bin+.png triples to single-file .glb
  - copies Quaternius/KayKit environment GLBs as-is (already compact)

Usage: python3 scripts/build-assets.py [raw-root]   (default /tmp/assets-raw)
Sources & licences: docs/assets/ASSET-REGISTER.md
"""
import json, struct, sys, os, glob, io, shutil

RAW = sys.argv[1] if len(sys.argv) > 1 else '/tmp/assets-raw'
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'models')
OUT = os.path.normpath(OUT)

def parse_glb(data):
    assert data[:4] == b'glTF', 'not a GLB'
    _ver, _len = struct.unpack_from('<II', data, 4)
    jlen, jtype = struct.unpack_from('<I4s', data, 12)
    js = json.loads(data[20:20+jlen])
    off = 20 + jlen
    bin_data = b''
    if off < len(data):
        blen, btype = struct.unpack_from('<I4s', data, off)
        assert btype == b'BIN\x00'
        bin_data = data[off+8:off+8+blen]
    return js, bin_data

def write_glb(js, bin_data):
    jb = json.dumps(js, separators=(',', ':')).encode()
    jb += b' ' * ((4 - len(jb) % 4) % 4)
    bin_data = bin_data + b'\x00' * ((4 - len(bin_data) % 4) % 4)
    total = 12 + 8 + len(jb) + (8 + len(bin_data) if bin_data else 0)
    out = struct.pack('<4sII', b'glTF', 2, total)
    out += struct.pack('<I4s', len(jb), b'JSON') + jb
    if bin_data:
        out += struct.pack('<I4s', len(bin_data), b'BIN\x00') + bin_data
    return out

def downscale_png(data, maxdim):
    from PIL import Image
    im = Image.open(io.BytesIO(data))
    if max(im.size) <= maxdim:
        return data
    im.thumbnail((maxdim, maxdim), Image.LANCZOS)
    buf = io.BytesIO(); im.save(buf, 'PNG', optimize=True)
    return buf.getvalue()

def prune(js, bin_data, keep_anims=None, tex_max=None):
    """Rebuild GLB keeping only referenced accessors/bufferViews.

    keep_anims: set of animation names to keep (None = keep all).
    tex_max: downscale embedded PNG images to maxdim.
    Returns (json, bin). Fails loudly on sparse accessors (fallback: caller keeps original).
    """
    accessors = js.get('accessors', [])
    bvs = js.get('bufferViews', [])
    for a in accessors:
        if 'sparse' in a:
            raise ValueError('sparse accessors unsupported')
    # optionally shrink embedded images; map old bv index -> new byte content for image views
    image_bytes = {}
    if tex_max and js.get('images'):
        for img in js['images']:
            if 'bufferView' in img:
                bv = bvs[img['bufferView']]
                raw = bin_data[bv.get('byteOffset', 0): bv.get('byteOffset', 0) + bv['byteLength']]
                if img.get('mimeType') == 'image/png':
                    image_bytes[img['bufferView']] = downscale_png(raw, tex_max)
                else:
                    image_bytes[img['bufferView']] = raw

    used_acc = set()
    def use_acc(i):
        if i is not None: used_acc.add(i)
    for m in js.get('meshes', []):
        for p in m['primitives']:
            for v in p['attributes'].values(): use_acc(v)
            if 'indices' in p: use_acc(p['indices'])
            for t in p.get('targets', []):
                for v in t.values(): use_acc(v)
    for s in js.get('skins', []):
        use_acc(s.get('inverseBindMatrices'))
    kept_anims = []
    for a in js.get('animations', []):
        if keep_anims is not None and a.get('name') not in keep_anims:
            continue
        kept_anims.append(a)
        for s in a['samplers']:
            use_acc(s['input']); use_acc(s['output'])

    used_bv = set()
    for i in used_acc:
        if 'bufferView' in accessors[i]: used_bv.add(accessors[i]['bufferView'])
    for img in js.get('images', []):
        if 'bufferView' in img: used_bv.add(img['bufferView'])

    # rebuild binary
    new_bin = bytearray(); bv_remap = {}
    for bi in sorted(used_bv):
        bv = bvs[bi]
        if bi in image_bytes:
            content = image_bytes[bi]
            new_bin += b'\x00' * ((4 - len(new_bin) % 4) % 4)
            bv_remap[bi] = {'new_off': len(new_bin), 'new_len': len(content)}
            new_bin += content
        else:
            start = bv.get('byteOffset', 0); ln = bv['byteLength']
            new_bin += b'\x00' * ((4 - len(new_bin) % 4) % 4)
            bv_remap[bi] = {'new_off': len(new_bin), 'new_len': ln}
            new_bin += bin_data[start:start+ln]
    new_bvs = []
    for bi in sorted(used_bv):
        bv = dict(bvs[bi])
        bv['buffer'] = 0
        bv['byteOffset'] = bv_remap[bi]['new_off']
        bv['byteLength'] = bv_remap[bi]['new_len']
        new_bvs.append(bv)
    bv_idx = {old: i for i, old in enumerate(sorted(used_bv))}

    # remap accessors
    acc_sorted = sorted(used_acc)
    acc_remap = {old: i for i, old in enumerate(acc_sorted)}
    new_accs = []
    for ai in acc_sorted:
        a = dict(accessors[ai])
        if 'bufferView' in a: a['bufferView'] = bv_idx[a['bufferView']]
        new_accs.append(a)
    for m in js.get('meshes', []):
        for p in m['primitives']:
            p['attributes'] = {k: acc_remap[v] for k, v in p['attributes'].items()}
            if 'indices' in p: p['indices'] = acc_remap[p['indices']]
            for t in p.get('targets', []):
                for k in t: t[k] = acc_remap[t[k]]
    for s in js.get('skins', []):
        if 'inverseBindMatrices' in s: s['inverseBindMatrices'] = acc_remap[s['inverseBindMatrices']]
    for img in js.get('images', []):
        if 'bufferView' in img: img['bufferView'] = bv_idx[img['bufferView']]
    for a in kept_anims:
        for s in a['samplers']:
            s['input'] = acc_remap[s['input']]; s['output'] = acc_remap[s['output']]

    js['accessors'] = new_accs
    js['bufferViews'] = new_bvs
    js['animations'] = kept_anims
    js['buffers'] = [{'byteLength': len(new_bin)}]
    return js, bytes(new_bin)

def validate(js, bin_data, label):
    accs = js.get('accessors', []); bvs = js['bufferViews']
    for a in accs:
        assert a.get('bufferView', 0) < len(bvs), label + ': bad bufferView ref'
    for bv in bvs:
        assert bv.get('byteOffset', 0) + bv['byteLength'] <= js['buffers'][0]['byteLength'], label + ': bv out of range'
    for m in js.get('meshes', []):
        for p in m['primitives']:
            for v in list(p['attributes'].values()) + ([p['indices']] if 'indices' in p else []):
                assert 0 <= v < len(accs), label + ': bad accessor ref'
    for a in js.get('animations', []):
        for s in a['samplers']:
            assert 0 <= s['input'] < len(accs) and 0 <= s['output'] < len(accs), label + ': bad anim accessor'
    for s in js.get('skins', []):
        assert 0 <= s['inverseBindMatrices'] < len(accs), label + ': bad ibm ref'

def build_pruned(src_glb, dst, keep_anims, tex_max=512):
    data = open(src_glb, 'rb').read()
    js, bin_data = parse_glb(data)
    names = {a.get('name') for a in js.get('animations', [])}
    missing = keep_anims - names
    if missing:
        print(f'  WARN {os.path.basename(src_glb)}: requested anims missing: {sorted(missing)}')
    try:
        js2, bin2 = prune(js, bin_data, keep_anims, tex_max)
    except Exception as e:
        print(f'  FALLBACK (unpruned copy): {os.path.basename(src_glb)}: {e}')
        shutil.copyfile(src_glb, dst); return
    validate(js2, bin2, dst)
    open(dst, 'wb').write(write_glb(js2, bin2))
    print(f'  {os.path.basename(dst):28s} {len(data)//1024}KB -> {os.path.getsize(dst)//1024}KB  anims {len(js.get("animations",[]))}->{len(js2["animations"])}')

def gltf_to_glb(gltf_path, dst):
    """Inline external .bin + .png images into a single GLB."""
    base = os.path.dirname(gltf_path)
    js = json.load(open(gltf_path))
    bin_data = bytearray()
    # buffer 0 from file
    b0 = js['buffers'][0]
    raw = open(os.path.join(base, b0['uri']), 'rb').read()
    bin_data += raw
    b0.pop('uri', None); b0['byteLength'] = len(raw)
    # append image bytes as new bufferViews at the end
    for img in js.get('images', []):
        if 'uri' in img and not img['uri'].startswith('data:'):
            png = open(os.path.join(base, img['uri']), 'rb').read()
            off = (len(bin_data) + 3) & ~3
            bin_data += b'\x00' * (off - len(bin_data)) + png
            js['bufferViews'].append({'buffer': 0, 'byteOffset': off, 'byteLength': len(png)})
            img['bufferView'] = len(js['bufferViews']) - 1
            img.pop('uri', None)
            img.setdefault('mimeType', 'image/png')
    js['buffers'][0]['byteLength'] = len(bin_data)
    js2, bin2 = prune(js, bytes(bin_data), None, 512)
    validate(js2, bin2, dst)
    open(dst, 'wb').write(write_glb(js2, bin2))
    print(f'  {os.path.basename(dst):28s} -> {os.path.getsize(dst)//1024}KB (gltf converted, tex<=512)')

PLAYER_ANIMS = {'Idle','Unarmed_Idle','Walking_A','Walking_B','Walking_C','Running_A','Running_B',
  'Jump_Idle','Jump_Full_Short','Jump_Land','Dodge_Forward','Dodge_Backward','Hit_A',
  '2H_Melee_Attack_Chop','1H_Melee_Attack_Chop','Spellcasting','Spellcast_Shoot','PickUp','Death_A'}
WARRIOR_ANIMS = {'Idle','Idle_B','Idle_Combat','Walking_A','Walking_D_Skeletons','Running_A','Running_C',
  '1H_Melee_Attack_Chop','2H_Melee_Attack_Chop','Blocking','Hit_A','Death_A'}
MAGE_ANIMS = {'Idle','Idle_B','Idle_Combat','Walking_A','Walking_D_Skeletons','Running_A',
  'Spellcasting','Spellcast_Shoot','Spellcast_Summon','Hit_A','Death_A'}

def copy_sel(srcs, dstdir):
    os.makedirs(dstdir, exist_ok=True)
    for s in srcs:
        if not os.path.exists(s):
            print(f'  MISSING: {s}'); continue
        dst = os.path.basename(s).replace('.gltf.glb', '.glb')
        shutil.copyfile(s, os.path.join(dstdir, dst))
        print(f'  {os.path.basename(s):28s} {os.path.getsize(s)//1024}KB (copied)')

ADV = glob.glob(os.path.join(RAW, 'adv/addons/*/Characters/gltf'))[0]
SKEL = glob.glob(os.path.join(RAW, 'skel/addons/*/Characters/gltf'))[0]
ADV_ASSETS = glob.glob(os.path.join(RAW, 'adv/addons/*/Assets/gltf'))[0]
DUN = glob.glob(os.path.join(RAW, 'KayKit-Dungeon-Remastered-1.0/addons/*/Assets/gltf'))[0]
QUAT = os.path.join(RAW, 'quat-show/public/glb')

print('── characters (pruned) ──')
os.makedirs(os.path.join(OUT, 'characters'), exist_ok=True)
for name in ['Mage', 'Knight', 'Rogue', 'Barbarian', 'Rogue_Hooded']:
    build_pruned(os.path.join(ADV, f'{name}.glb'), os.path.join(OUT, 'characters', f'{name.lower()}.glb'), PLAYER_ANIMS)
build_pruned(os.path.join(SKEL, 'Skeleton_Warrior.glb'), os.path.join(OUT, 'characters', 'skeleton_warrior.glb'), WARRIOR_ANIMS)
build_pruned(os.path.join(SKEL, 'Skeleton_Mage.glb'), os.path.join(OUT, 'characters', 'skeleton_mage.glb'), MAGE_ANIMS)

print('── weapons (converted) ──')
os.makedirs(os.path.join(OUT, 'weapons'), exist_ok=True)
for name in ['staff', 'sword_1handed', 'sword_2handed', 'axe_2handed', 'shield_round', 'wand']:
    gltf_to_glb(os.path.join(ADV_ASSETS, f'{name}.gltf'), os.path.join(OUT, 'weapons', f'{name}.glb'))

print('── creatures ──')
copy_sel([os.path.join(QUAT, 'dinosaurs_pack', n) for n in ['Triceratops.glb', 'Stegosaurus.glb']],
         os.path.join(OUT, 'creatures'))
copy_sel([os.path.join(QUAT, 'animals_pack', n) for n in ['Fox.glb', 'Wolf.glb', 'Deer.glb', 'Stag.glb']],
         os.path.join(OUT, 'creatures'))

print('── cat & owl (Vuena free sample, CC0) ──')
VUENA = os.path.join(RAW, 'p9/vuena/GLB')
CAT_ANIMS = {'idle','idle_alt','walk','run','jump','eat','sit','sleep','attack','call','hit','death'}
OWL_ANIMS = {'idle','idle_alt','walk','fly','jump','eat','sit','sleep','attack','call','hit','death'}
build_pruned(os.path.join(VUENA, 'animal_cat.glb'), os.path.join(OUT, 'creatures', 'Cat.glb'), CAT_ANIMS)
build_pruned(os.path.join(VUENA, 'animal_owl.glb'), os.path.join(OUT, 'creatures', 'Owl.glb'), OWL_ANIMS)
copy_sel([os.path.join(QUAT, 'animals_pack', 'Husky.glb')], os.path.join(OUT, 'creatures'))

print('── nature ──')
copy_sel(sorted(glob.glob(os.path.join(QUAT, 'nature_pack/*.glb'))), os.path.join(OUT, 'nature'))

print('── village ──')
copy_sel(sorted(glob.glob(os.path.join(QUAT, 'medieval_village_pack/*.glb'))), os.path.join(OUT, 'village'))

print('── dungeon (selected) ──')
DUN_SEL = ['pillar', 'pillar_decorated', 'column', 'torch', 'table_long', 'chair', 'barrel_small', 'barrel_large',
           'crates_stacked', 'candle_lit', 'rubble_large', 'rubble_half', 'banner_red', 'banner_patternA_red',
           'floor_tile_big_spikes', 'wall', 'coin_stack_small', 'bed_floor', 'shelf_small_candles', 'chest', 'chest_gold']
dsrc = []
for n in DUN_SEL:
    hits = glob.glob(os.path.join(DUN, n + '*.glb'))
    if hits: dsrc.append(hits[0])
    else: print(f'  MISSING dungeon piece: {n}')
copy_sel(dsrc, os.path.join(OUT, 'dungeon'))
print('── P10 characters: Quaternius animated knight + modular people ──')
# Warrior: Quaternius Animated Knight Pack (CC0) — ships with its own 12 clips, copied whole.
shutil.copyfile(os.path.join(QUAT, 'single_knight_pack/KnightCharacter.glb'),
                os.path.join(OUT, 'characters', 'warrior.glb'))
print(f'  {"warrior.glb":28s} {os.path.getsize(os.path.join(OUT, "characters", "warrior.glb"))//1024}KB (copied, native clips)')
# Modular people (CC0): rigged with 0 clips — runtime retargets KayKit clips onto them (P10 Phase 2).
MODULAR = [
  ('modular_men/Adventurer.glb', 'modular_men_adventurer.glb'),
  ('modular_women/Adventurer.glb', 'modular_women_adventurer.glb'),
  ('modular_women/Medieval.glb', 'modular_women_medieval.glb'),
  ('modular_women/Witch.glb', 'modular_women_witch.glb'),
  ('modular_men/King.glb', 'modular_men_king.glb'),
  ('modular_men/Farmer.glb', 'modular_men_farmer.glb'),
  ('modular_men/Worker.glb', 'modular_men_worker.glb'),
  ('modular_men/Casual.glb', 'modular_men_casual.glb'),
  ('modular_men/Casual2.glb', 'modular_men_casual2.glb'),
  ('modular_men/Punk.glb', 'modular_men_punk.glb'),
  ('modular_women/Casual.glb', 'modular_women_casual.glb'),
  ('modular_women/Formal.glb', 'modular_women_formal.glb'),
  ('modular_women/Worker.glb', 'modular_women_worker.glb'),
  ('modular_women/Soldier.glb', 'modular_women_soldier.glb'), # spellblade base (distinct from archer's Adventurer)
]
for msrc, mdst in MODULAR:
    build_pruned(os.path.join(QUAT, msrc), os.path.join(OUT, 'characters', mdst), set(), 1024)
# Bow for archer/ranger (Quaternius Modular Weapons Pack, CC0).
# Source GLB authors the mesh at 1/100 scale under a x100 node (renders 5.4m!) — normalize to ~1.35m.
try:
    from pygltflib import GLTF2 as _G2
    _bow = _G2().load_binary(os.path.join(QUAT, 'medieval_weapons_pack/Bow_Wooden.glb'))
    for _n in _bow.nodes:
        if _n.name == 'Bow_Wooden':
            _n.scale = [24.8, 24.8, 24.8]  # 5.44m -> 1.35m bow
    _bow.save_binary(os.path.join(OUT, 'weapons', 'bow.glb'))
    print(f'  {"bow.glb":28s} {os.path.getsize(os.path.join(OUT, "weapons", "bow.glb"))//1024}KB (scale-normalized)')
except Exception as _e:
    print(f'  BOW NORMALIZE FAILED: {_e}')

print('DONE ->', OUT)
