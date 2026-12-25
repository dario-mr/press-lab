"""Blender study based on the shipped Shiba Inu Dog by Ida Faber, CC BY 4.0.
https://sketchfab.com/3d-models/shiba-inu-dog-80419f7e64e24afe97e0931b6aeee612
Reshaped proportions, subdivided surfaces, new finish and whisker marks. Pass -- --export for the game.
Run shiba_flat.mjs before rendering the flat view.
"""
import json
import os
import sys
from pathlib import Path

import bpy
import bmesh
import numpy as np
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).parent))
os.environ['MODEL'] = 'shiba/fresh'
from studio import aim, material, out, scene, shot

views = os.getenv('VIEWS', 'portrait front profile detail').split()
fixed = set(scene.objects)
source = Path(__file__).with_name('shiba-source.glb')
scene.unit_settings.scale_length = 1
bpy.ops.import_scene.gltf(filepath=str(source))
scene.unit_settings.scale_length = 0.01
parts = sorted((o for o in set(scene.objects) - fixed if o.type == 'MESH'), key=lambda o: o.name)
ink, _ = material('Liquorice', (0.014, 0.008, 0.006), 0.32)
nose, _ = material('Polished nose', (0.021, 0.013, 0.012), 0.29)
rose, _ = material('Watermelon', (0.79, 0.102, 0.14), 0.42)


def finish():
    # Keep the game's UV artwork as a mask. Separate ink and cream from the orange.
    m, bsdf = material('Toasted sesame', (1, 1, 1), 0.52)
    nodes, link = m.node_tree.nodes, m.node_tree.links.new
    art = nodes.new('ShaderNodeTexImage')
    art.image = bpy.data.images[0]
    # Cover the source's orange chin patch, split over two UV islands, before the palette deepens it.
    width, height = art.image.size
    paint = np.array(art.image.pixels[:]).reshape(height, width, 4)
    v, u = np.mgrid[:height, :width] / np.array([height, width]).reshape(2, 1, 1)
    green = paint[..., 1]
    for at in (0.405, 0.548), (0.345, 0.365):
        cover = np.clip(2 - np.hypot(u - at[0], v - at[1]) / 0.04, 0, 1) * (green > 0.4)
        green += (0.78 - green) * cover
    art.image.pixels = paint.ravel()
    art.image.pack()
    split = nodes.new('ShaderNodeSeparateColor')
    link(art.outputs[0], split.inputs[0])
    palette = nodes.new('ShaderNodeValToRGB')
    stops = palette.color_ramp.elements
    stops.remove(stops[1])
    for i, (p, colour) in enumerate([
        (0.11, (0.019, 0.006, 0.005)), (0.22, (0.35, 0.058, 0.008)),
        (0.34, (0.68, 0.159, 0.018)), (0.43, (0.91, 0.34, 0.053)),
        (0.505, (1, 0.79, 0.48)), (0.55, (1, 0.91, 0.73)),
    ]):
        item = stops.new(p) if i else stops[0]
        item.position, item.color = p, (*colour, 1)
    link(split.outputs[1], palette.inputs[0])
    link(palette.outputs[0], bsdf.inputs[0])
    grain = nodes.new('ShaderNodeTexNoise')
    grain.inputs['Detail'].default_value = 2
    coord = nodes.new('ShaderNodeTexCoord')
    link(coord.outputs['UV'], grain.inputs[0])
    grain.inputs['Scale'].default_value = 1050
    bump = nodes.new('ShaderNodeBump')
    bump.inputs['Distance'].default_value = 0.014
    bump.inputs['Strength'].default_value = 0.45
    link(grain.outputs[0], bump.inputs['Height'])
    link(bump.outputs[0], bsdf.inputs['Normal'])
    return m


coat = finish()
for i, obj in enumerate(parts):
    obj.parent = None
    obj.matrix_basis = np.eye(4)
    obj.data.materials.clear()
    obj.data.materials.append([coat, nose, rose, ink, coat, coat, ink][i])
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=0.0001)
    for vertex in bm.verts:
        x, y, z = vertex.co
        if i == 5:
            # Broaden the paws and narrow ankles about each leg's centre.
            foot = max(0, min(1, (-z - 2.45) / 1.1))
            cx = 0.65 if x > 0 else -0.65
            cy = 0.25 if y < 1.5 else 2.9
            x += (x - cx) * foot * 0.52
            y += (y - cy) * foot * 0.32
        if i in (0, 1, 2, 3, 6):
            x *= 1.10
            y = y * 1.035 - 0.035
            z *= 1.045
        if i == 1:
            x *= 1.09
            z = 0.16 + (z - 0.16) * 1.07
        vertex.co = (x, y, z)
    bm.to_mesh(obj.data)
    bm.free()
    for face in obj.data.polygons:
        face.use_smooth = True
    sub = obj.modifiers.new('Round tooling', 'SUBSURF')
    sub.levels = 2
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=sub.name)
    if i == 5:
        # Round the four soles and press two toe grooves into each leading edge.
        for v in obj.data.vertices:
            x, y, z = v.co
            if z > -3.55:
                continue
            lead = 2.345 if y > 1.5 else -0.092
            centre = 0.74 if y > 1.5 else 0.78
            depth = max(0, 1 - (y-lead)/0.42)
            groove = np.exp(-((abs(abs(x)-centre)-0.125)/0.048)**2)
            v.co.y += (0.092 * groove - 0.07) * depth
            v.co.z += (0.09 - 0.064 * groove) * depth * max(0, 1 - ((z+3.89)/0.19)**2)
            if y > 1.5:
                v.co.z -= 0.03 * min(1, (-3.55-z)/0.25)
        obj.data.update()


def oval(label, at, size, mat):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=36, ring_count=20, location=at)
    ob = bpy.context.object
    ob.name = label
    ob.scale = size
    ob.data.materials.append(mat)
    for f in ob.data.polygons:
        f.use_smooth = True
    return ob


for sign in (-1, 1):
    for x, z in [(0.335, -0.035), (0.445, -0.055), (0.377, -0.133)]:
        hit, pt, normal, _ = parts[0].ray_cast(Vector((sign*x, -2, z)), Vector((0,1,0)))
        if hit:
            oval('Whisker mark', pt, (0.021, 0.021, 0.021), ink)

toy = [o for o in scene.objects if o not in fixed and o.type == 'MESH']
bpy.context.view_layer.update()
for obj in toy:
    obj.data.transform(obj.matrix_world)
    obj.matrix_world = np.eye(4)
    obj.rotation_mode = "XYZ"


def export():
    """Bake the approved finish and reduce the per-frame skinning work."""
    bpy.ops.object.select_all(action='DESELECT')
    for obj in toy:
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        # Preserve the small facial parts. Spend most of the triangles on the silhouette.
        budget = [3600, 420, 400, 240, 1100, 5100, 240][parts.index(obj)] if obj in parts else 64
        decimate = obj.modifiers.new('Game mesh', 'DECIMATE')
        obj.data.calc_loop_triangles()
        decimate.ratio = min(1, budget / len(obj.data.loop_triangles))
        bpy.ops.object.modifier_apply(modifier=decimate.name)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    dog = bpy.context.object
    dog.name = 'Rubber Shiba'
    dog['credit'] = 'Shiba Inu Dog by Ida Faber, CC BY 4.0, reshaped and repainted for Press Lab'
    dog['source'] = 'https://sketchfab.com/3d-models/shiba-inu-dog-80419f7e64e24afe97e0931b6aeee612'
    dog['license'] = 'https://creativecommons.org/licenses/by/4.0/'

    # Both shaders use only UV coordinates. Bake the whole atlas on a plane
    # to retain padding around the mirrored and overlapping islands.
    bpy.ops.mesh.primitive_plane_add()
    atlas = bpy.context.object
    atlas.data.materials.append(coat)
    baked, shader = material('Ginger rubber', (1, 1, 1), 0.52)
    nodes, link = baked.node_tree.nodes, baked.node_tree.links.new
    scene.cycles.samples = 2
    target = coat.node_tree.nodes.new('ShaderNodeTexImage')
    coat.node_tree.nodes.active = target
    for kind in ('DIFFUSE', 'NORMAL'):
        image = bpy.data.images.new(kind.title(), 1024, 1024, is_data=kind == 'NORMAL')
        target.image = image
        bpy.ops.object.bake(type=kind, pass_filter={'COLOR'} if kind == 'DIFFUSE' else set(),
                            margin=6, margin_type='EXTEND')
        image.pack()
        tex = nodes.new('ShaderNodeTexImage')
        tex.image = image
        if kind == 'DIFFUSE':
            # Allow for the workshop's stronger fill lights.
            tint = nodes.new('ShaderNodeMix')
            tint.data_type, tint.blend_type = 'RGBA', 'MULTIPLY'
            tint.inputs[0].default_value = 1
            tint.inputs[7].default_value = (0.72, 0.65, 0.6, 1)
            link(tex.outputs[0], tint.inputs[6])
            link(tint.outputs[2], shader.inputs['Base Color'])
        else:
            normal = nodes.new('ShaderNodeNormalMap')
            normal.inputs['Strength'].default_value = 0.14
            link(tex.outputs[0], normal.inputs['Color'])
            link(normal.outputs[0], shader.inputs['Normal'])
    bpy.data.objects.remove(atlas, do_unlink=True)
    dog.select_set(True)
    bpy.context.view_layer.objects.active = dog
    dog.data.materials[0] = baked
    for surface in dog.data.materials:
        surface.use_backface_culling = True
    path = Path(__file__).resolve().parents[2] / 'src/assets/models/shiba.glb'
    bpy.ops.export_scene.gltf(filepath=str(path), use_selection=True, export_extras=True,
                              export_image_format='WEBP', export_image_quality=90)
    print('Exported', path.stat().st_size, 'bytes')


if '--export' in sys.argv:
    export()
    sys.exit()

verts = [v for obj in toy for v in obj.data.vertices]
coords = np.array([v.co for v in verts])
coords -= (coords.min(0) + coords.max(0)) / 2
coords *= 13 / np.ptp(coords[:,2])
coords[:,2] -= coords[:,2].min()
for v, p in zip(verts, coords):
    v.co = p
for name, yaw, elevation, centre, span in [
    ('portrait', -54, 0.29, (0,0,6.6), 16.8),
    ('front', 0, 0.2, (0,0,6.6), 16.6),
    ('profile', -90, 0.15, (0,0,6.6), 17),
    ('detail', -22, 0.13, (0,-3.3,9.3), 9.5),
]:
    if name in views:
        for obj in toy:
            obj.rotation_euler.z = np.deg2rad(yaw)
        shot(name, 1000, 1000, centre, span, elevation)


def stroke():
    """Match bindRubberToy using the game's own rest positions and flat stroke."""
    data = json.loads((out / 'stroke.json').read_text())
    def xyz(values):
        return np.array(values).reshape(-1, 3)[:, [0, 2, 1]] * (1, -1, 1)

    base = xyz(data['reference'])
    scale = 13 / np.ptp(base[:, 2])
    local = (coords - (coords.min(0) + coords.max(0)) / 2) * np.ptp(base, 0) / np.ptp(coords, 0)
    names = [name for name in ('mid', 'flat') if name in views]
    frames = np.concatenate([xyz(data[name]['vertices']) for name in names], axis=1)
    result = np.empty((len(local), frames.shape[1]))
    for start in range(0, len(local), 1024):
        chunk = local[start:start + 1024]
        delta = (base[None] - chunk[:,None]) / (0.19 * np.ptp(base[:,2]))
        weights = np.exp(-np.sum(delta**2, axis=2))
        weights[weights < 1e-6] = 0
        basis = np.concatenate([delta, np.ones_like(weights[...,None])], axis=2)
        weighted = basis.transpose(0,2,1) * weights[:,None]
        fit = np.linalg.solve(weighted @ basis, weighted @ frames)
        result[start:start+len(chunk)] = fit[:,3]
    for obj in toy:
        obj.rotation_euler.z = 0
    steel, shader = material('Platen', (0.31,0.34,0.36), 0.39)
    shader.inputs['Metallic'].default_value = 0.82
    bpy.ops.mesh.primitive_cube_add(size=1)
    plate = bpy.context.object
    plate.scale = (2 * scale, 2 * scale, 0.2 * scale)
    plate.data.materials.append(steel)
    bpy.ops.object.light_add(type='AREA', location=(0,-16,3))
    lamp = bpy.context.object
    lamp.data.size, lamp.data.energy = 9, 840
    aim(lamp, (0,0,2))
    for name, points in zip(names, np.split(result, len(names), axis=1)):
        gap = data[name]['gap'] * scale
        for v, point in zip(verts, points * scale):
            v.co = point
        for obj in toy:
            obj.data.update()
        plate.location.z = gap + 0.1 * scale
        shot(name, 1000, 660, (0,0,gap/2), 20, 0.102)


if {'mid','flat'}.intersection(views):
    stroke()
