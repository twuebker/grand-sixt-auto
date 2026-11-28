"""
Convert the Microsoft Rocketbox avatars and animations (MIT) into GLBs for the game.

Run from the repo root (Blender 4.2+):
    blender -b --factory-startup -P game/tools/convert_characters.py

Input  (not committed, see .gitignore):
    assets-src/rocketbox/<Avatar>/<Avatar>.fbx + Textures/*.tga
    assets-src/rocketbox-anims/<m|f>_<clip>.max.fbx
Output (intermediate, still unoptimised):
    assets-src/build/<id>.glb        full mesh, 1024 px textures
    assets-src/build/<id>_lod.glb    decimated mesh, 1024 px textures (resized to 512 later)
    assets-src/build/anims/<m|f>_<clip>.glb   skeleton + one clip, root motion removed
    assets-src/build/characters.json avatar list, heights, clip speeds
Then it runs `node game/tools/optimize-characters.mjs`, which writes the final files
(WebP textures, meshopt) to game/public/assets/characters/.
"""
import bpy
import json
import numpy as np
import math
import os
import subprocess
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SRC = os.path.join(ROOT, 'assets-src', 'rocketbox')
ANIM_SRC = os.path.join(ROOT, 'assets-src', 'rocketbox-anims')
OUT = os.path.join(ROOT, 'assets-src', 'build')

PLAYER = 'Male_Adult_08'
TEX_SIZE = 1024          # desktop size; the node step makes the 512 px copies
LOD_RATIO = 0.45         # share of triangles kept in the low-poly variant

# clip name in the game -> source file stem (per sex)
CLIPS = {
    'idle': 'idle_neutral_01',
    'look': 'idle_look_around_01',
    'walk': 'walk_neutral_01',
    'run': 'run_neutral_01',
    'sprint': 'run_fast_01',
}


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def import_fbx(path):
    bpy.ops.import_scene.fbx(filepath=path)


def action_fcurves(action):
    """F-curves of an action (Blender 4.4+ keeps them in layers/strips/channelbags)."""
    if hasattr(action, 'layers') and len(action.layers):
        return [fc for layer in action.layers for strip in layer.strips for bag in strip.channelbags for fc in bag.fcurves]
    return list(action.fcurves)


def count_tris(meshes):
    total = 0
    for o in meshes:
        o.data.calc_loop_triangles()
        total += len(o.data.loop_triangles)
    return total


def keep_only(types):
    for o in list(bpy.data.objects):
        if o.type not in types:
            bpy.data.objects.remove(o, do_unlink=True)


def load_image(path):
    img = bpy.data.images.load(path)
    if img.size[0] > TEX_SIZE:
        img.scale(TEX_SIZE, TEX_SIZE)
    return img


def bleed_hair_colour(img):
    """Hair textures are black where transparent: when the texture is filtered or shrunk, strand edges turn
    dark and gaps open up. Fill the transparent texels with the average hair colour (alpha unchanged)."""
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(-1, 4)
    solid = px[:, 3] > 0.5
    if solid.any():
        px[~solid, :3] = px[solid, :3].mean(axis=0)
        img.pixels.foreach_set(px.ravel())
        img.update()


def rebuild_material(mat, tex_dir):
    """Replace the 3ds Max material with a plain PBR one: colour (+alpha), normal map, no specular."""
    stem = mat.name.lower()             # e.g. m014_body, m014_opacity, m107_helmet
    color = os.path.join(tex_dir, stem + '_color.tga')
    normal = os.path.join(tex_dir, stem + '_normal.tga')
    if not os.path.exists(color):
        raise RuntimeError(f'missing texture {color} for material {mat.name}')
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    bsdf.inputs['Metallic'].default_value = 0.0
    bsdf.inputs['Roughness'].default_value = 0.8
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = load_image(color)
    nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
    if stem.endswith('_opacity'):
        # hair cards: alpha from the colour texture (alpha mode is set to MASK in the node step)
        nt.links.new(tex.outputs['Alpha'], bsdf.inputs['Alpha'])
        bleed_hair_colour(tex.image)
    if os.path.exists(normal):
        ntex = nt.nodes.new('ShaderNodeTexImage')
        ntex.image = load_image(normal)
        ntex.image.colorspace_settings.name = 'Non-Color'
        nmap = nt.nodes.new('ShaderNodeNormalMap')
        nt.links.new(ntex.outputs['Color'], nmap.inputs['Color'])
        nt.links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])


def export_glb(path, animations):
    bpy.ops.export_scene.gltf(
        filepath=path, export_format='GLB', export_yup=True,
        export_animations=animations, export_animation_mode='ACTIONS',
        export_morph=False, export_image_format='AUTO', export_tangents=False,
        export_force_sampling=True, export_optimize_animation_size=True,
    )


def convert_avatar(name):
    reset()
    folder = os.path.join(SRC, name)
    import_fbx(os.path.join(folder, name + '.fbx'))
    keep_only({'ARMATURE', 'MESH'})
    for a in list(bpy.data.actions):
        bpy.data.actions.remove(a)
    meshes = [o for o in bpy.data.objects if o.type == 'MESH']
    for m in bpy.data.materials:
        rebuild_material(m, os.path.join(folder, 'Textures'))
    # height in metres from the world-space bounding box (T-pose, so height = top of the head)
    zs = [(o.matrix_world @ v.co).z for o in meshes for v in o.data.vertices]
    height = max(zs) - min(zs)
    tris = count_tris(meshes)

    cid = name.lower()
    export_glb(os.path.join(OUT, cid + '.glb'), animations=False)

    for o in meshes:
        bpy.context.view_layer.objects.active = o
        mod = o.modifiers.new('lod', 'DECIMATE')
        mod.ratio = LOD_RATIO
        bpy.ops.object.modifier_apply(modifier=mod.name)
    lod_tris = count_tris(meshes)
    export_glb(os.path.join(OUT, cid + '_lod.glb'), animations=False)

    sex = 'f' if name.lower().startswith('female') or '_female_' in name.lower() else 'm'
    print(f'AVATAR {cid}: sex={sex} height={height:.2f} m tris={tris} lod={lod_tris}')
    return {'id': cid, 'sex': sex, 'height': round(height, 3), 'tris': tris, 'lodTris': lod_tris,
            'player': name == PLAYER}


def remove_root_motion(arm):
    """Strip the linear forward drift of the root (the armature object), keep bob and sway.
    Returns the travelled speed in m/s (0 for in-place clips)."""
    action = arm.animation_data.action
    fps = bpy.context.scene.render.fps
    loc = {fc.array_index: fc for fc in action_fcurves(action) if fc.data_path == 'location'}
    rot = {fc.array_index: fc for fc in action_fcurves(action) if fc.data_path == 'rotation_euler'}
    start, end = action.frame_range
    duration = (end - start) / fps
    drift = {}
    for i in (0, 1):                          # world X/Y (Blender is Z-up)
        fc = loc.get(i)
        if not fc:
            continue
        k = fc.keyframe_points
        drift[i] = k[-1].co[1] - k[0].co[1]
    if 2 in rot:                              # yaw: also remove net drift so the loop closes
        k = rot[2].keyframe_points
        drift['yaw'] = k[-1].co[1] - k[0].co[1]
    for key, d in drift.items():
        fc = rot[2] if key == 'yaw' else loc[key]
        for kp in fc.keyframe_points:
            t = (kp.co[0] - start) / (end - start)
            shift = d * t
            kp.co[1] -= shift
            kp.handle_left[1] -= shift
            kp.handle_right[1] -= shift
    dist = math.hypot(drift.get(0, 0.0), drift.get(1, 0.0))
    return dist / duration, duration


def convert_clip(sex, clip, stem):
    reset()
    import_fbx(os.path.join(ANIM_SRC, f'{sex}_{stem}.max.fbx'))
    keep_only({'ARMATURE'})
    arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
    action = arm.animation_data.action
    for a in list(bpy.data.actions):
        if a != action:
            bpy.data.actions.remove(a)
    action.name = clip
    speed, duration = remove_root_motion(arm)
    start, end = action.frame_range
    bpy.context.scene.frame_start, bpy.context.scene.frame_end = int(start), int(end)
    os.makedirs(os.path.join(OUT, 'anims'), exist_ok=True)
    export_glb(os.path.join(OUT, 'anims', f'{sex}_{clip}.glb'), animations=True)
    print(f'CLIP {sex}_{clip}: {duration:.2f} s, root speed {speed:.2f} m/s')
    return round(speed, 3), round(duration, 3)


def main():
    os.makedirs(OUT, exist_ok=True)
    only = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    names = sorted(d for d in os.listdir(SRC) if os.path.isdir(os.path.join(SRC, d)))
    if only:
        names = [n for n in names if n in only]
    avatars = [convert_avatar(n) for n in names]
    clips = {}
    for sex in ('m', 'f'):
        for clip, stem in CLIPS.items():
            speed, duration = convert_clip(sex, clip, stem)
            clips[f'{sex}_{clip}'] = {'speed': speed, 'duration': duration}
    with open(os.path.join(OUT, 'characters.json'), 'w') as f:
        json.dump({'avatars': avatars, 'clips': clips}, f, indent=2)
    subprocess.run(['node', os.path.join(ROOT, 'game', 'tools', 'optimize-characters.mjs')], check=True, cwd=os.path.join(ROOT, 'game'))


main()
