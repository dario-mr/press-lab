"""Workshop broom. Run Blender -b --factory-startup -P scripts/preview/broom.py
for a studio proof, or append -- --export for the in-game GLB.
"""
import os
import sys
from math import cos, sin, tau
from pathlib import Path
from random import Random

import bpy
import numpy as np
from mathutils import Matrix, Vector

os.environ["MODEL"] = "broom"
sys.path.insert(0, str(Path(__file__).parent))
from studio import material, mesh, scene, shot, turn

before = set(scene.objects)
rng = Random(23)
z = Vector((0, 0, 1))
socket = Vector((0, 0, .292))
axis = Vector((.66, -.49, 1)).normalized()
tilt = z.rotation_difference(axis).to_matrix().to_4x4()
yaw = Matrix.Rotation(.66, 4, 'Z')


def finish(name, rgb, rough, metallic=0):
    m, shader = material(name, rgb, rough)
    shader.inputs['Metallic'].default_value = metallic
    return m


steel = finish('Zinc plated fasteners', (.55, .54, .50), .34, .87)
iron = finish('Blackened steel', (.087, .079, .068), .46, .74)
enamel = finish('Petrol blue enamel', (.018, .095, .104), .35, .35)
rubber = finish('Graphite rubber', (.018, .021, .023), .68)
ochre = finish('Safety yellow', (.89, .41, .029), .43)


def ash():
    """Quarter-sawn grain, with wandering growth rings and narrow open pores."""
    v, u = np.mgrid[0:256, 0:1024]
    rand = np.random.default_rng(42)
    noise = rand.standard_normal(u.shape)
    grain = v + 3*np.sin(.013*u + .025*v) + 1.8*np.sin(.022*u - .04*v)
    grain += .42*np.sin(.071*u + .44*v) + .32*noise
    pores = sum(np.roll(noise, k, axis=1) for k in range(10)) / 3.2
    rings = (.5 + .5*np.cos(grain * .52))**6
    value = 1 - .16*rings + .052*noise - .135*np.maximum(pores - .4, 0) + .09*np.sin(grain*.13)
    rgb = np.clip(value[..., None] * [.73, .49, .288], 0, 1)
    image = bpy.data.images.new('Oiled ash', 1024, 256)
    image.pixels.foreach_set(np.dstack((rgb, np.ones_like(u))).astype('f').ravel())
    image.pack()
    m, shader = material('Oiled ash', (1, 1, 1), .51)
    tex = m.node_tree.nodes.new('ShaderNodeTexImage')
    tex.image = image
    m.node_tree.links.new(tex.outputs['Color'], shader.inputs['Base Color'])
    return m


wood = ash()


def grain_uv(ob, pole=False):
    uv = ob.data.uv_layers.new()
    for loop in ob.data.loops:
        x, y, h = ob.data.vertices[loop.vertex_index].co
        uv.data[loop.index].uv = (h*.72, .5 + 6*x + 4*y) if pole else (.5+x, .5 + 2.4*(y-h))


def block(name, pos, size, bevel, mat):
    bpy.ops.mesh.primitive_cube_add(size=1)
    ob = bpy.context.object
    ob.name = name
    ob.data.transform(Matrix.Diagonal((*size, 1)))
    ob.data.materials.append(mat)
    ob.data.uv_layers.remove(ob.data.uv_layers.active)
    edge = ob.modifiers.new('Rolled edges', 'BEVEL')
    edge.width, edge.segments = bevel, 4
    bpy.ops.object.modifier_apply(modifier=edge.name)
    if mat == wood:
        grain_uv(ob)
    ob.data.transform(yaw @ Matrix.Translation(pos))
    return ob


def lathe(name, profile, mat, at=socket, rotation=tilt, sides=32):
    ob = turn(name, lambda a: profile, mat, sides)
    if mat == wood:
        grain_uv(ob, True)
    ob.data.transform(Matrix.Translation(at) @ rotation)
    if sides == 6:
        for face in ob.data.polygons:
            face.use_smooth = False
    return ob


def ring(name, r, h, width, mat, **kw):
    d = min(.0015, width/4)
    return lathe(name, [(0, h), (r-d, h), (r, h+d), (r, h+width-d), (r-d, h+width), (0, h+width)], mat, **kw)


block('Brush stock', (0, 0, .23), (.91, .21, .095), .023, wood)
block('Socket gasket', (0, 0, .279), (.334, .171, .008), .003, rubber)
block('Cast saddle', (0, 0, .291), (.327, .165, .023), .009, enamel)
for side in [-1, 1]:
    for row in [-1, 1]:
        base = yaw @ Vector((.123*side, .046*row, .302))
        ring('Washer', .023, 0, .004, iron, at=base, rotation=Matrix.Identity(4))
        ring('Hex cap', .017, .004, .013, steel, at=base, rotation=Matrix.Identity(4), sides=6)

lathe('Tapered socket', [(.087, -.042), (.087, .015), (.084, .027), (.057, .101),
      (.051, .114), (.051, .207), (.053, .21), (.053, .223), (.05, .226), (.031, .226)], enamel)
ring('Retaining band', .054, .187, .019, steel)
ring('Ferrule lip', .054, .217, .006, steel)
cross = Vector((0, -1, 0))
ring('Pin', .013, .047, .009, steel, at=socket + axis*.15, rotation=tilt @ z.rotation_difference(cross).to_matrix().to_4x4())
lathe('Shaft', [(.034, .21), (.034, .245), (.031, .29), (.031, 1.48)], wood)
lathe('Moulded grip', [(.03, 1.395), (.041, 1.4), (.043, 1.41), (.039, 1.46),
      (.039, 1.77), (.044, 1.8), (.044, 1.815), (.039, 1.83), (.027, 1.84), (0, 1.84)], rubber)
for i in range(16):
    ring('Grip rib', .041, 1.47 + i*.019, .008, rubber)
ring('Grip trim', .043, 1.41, .018, ochre)
ring('Grip trim', .0445, 1.795, .009, ochre)


def bristles():
    """Drilled tufts with a stiff bassine core, fine outer fibres and worn tips."""
    verts, faces, colors = [], [], []
    for row in range(6):
        for col in range(25):
            x = (col - 12) * .034 + (row % 2 - .5)*.009
            y = (row - 2.5)*.031
            base = yaw @ Vector((x, y, .19))
            fan = yaw @ Vector((x*.135, y*.49, 0))
            tone = rng.uniform(.72, 1.17)
            for i in range(10):
                a = tau * i / 10 + rng.random()*.4
                root = base + Vector((cos(a), sin(a), 0)) * rng.uniform(.004, .013)
                flare = Vector((cos(a), sin(a), 0)) * rng.uniform(.006, .024)
                r = rng.uniform(.0023, .0053)
                length = rng.uniform(.173, .194)
                bend = rng.uniform(.048, .096)
                knee = rng.uniform(.40, .65)
                shade = tone*rng.uniform(.44, 1.4)
                coir = row in (1, 4) or rng.random() < .08
                rgb = Vector((.36, .18, .066) if coir else (.066, .038, .022))
                start = len(verts)
                for j, t in enumerate([0, knee, .82, 1]):
                    mid = root + (fan + flare)*t - Vector((bend*t**2.5, 0, length*t))
                    for k in range(3):
                        turn = a + k*tau/3
                        verts.append(mid + Vector((cos(turn), sin(turn), 0))*r*(1-.38*t))
                        colors.append((*(rgb * (shade*(.23 + t**1.5))), 1))
                        if j:
                            p, q = start+3*j+k, start+3*j+(k+1)%3
                            faces.append((p-3, p, q, q-3))
    mat, shader = material('Bassine and coir', (1, 1, 1), .87)
    node = mat.node_tree.nodes.new('ShaderNodeVertexColor')
    node.layer_name = 'Fibre'
    mat.node_tree.links.new(node.outputs['Color'], shader.inputs['Base Color'])
    ob = mesh('Tufts', verts, faces, mat)
    color = ob.data.color_attributes.new(name='Fibre', type='BYTE_COLOR', domain='POINT')
    color.data.foreach_set('color', np.array(colors, dtype='f').ravel())


bristles()
# One mesh per material. Joined into one, every part would store the wood's UVs and the fibres' colours.
groups = {}
for ob in scene.objects:
    if ob not in before:
        groups.setdefault(ob.data.materials[0].name, []).append(ob)
brush = [same[0] for same in groups.values()]
for name, same in groups.items():
    bpy.ops.object.select_all(action='DESELECT')
    for ob in same:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = same[0]
    bpy.ops.object.join()
    same[0].name = name
bpy.ops.object.select_all(action='DESELECT')
for ob in brush:
    ob.select_set(True)
if '--export' in sys.argv:
    path = Path(__file__).resolve().parents[2] / 'src/assets/models/broom.glb'
    bpy.ops.export_scene.gltf(filepath=str(path), use_selection=True, export_image_format='WEBP', export_image_quality=90)
    print('Exported', path.stat().st_size, 'bytes')
else:
    for ob in brush:
        ob.scale = (8,)*3
    shot('head', 1100, 720, (-.35, 0, 2.1), 10.1, .32)
    shot('full', 660, 1050, (2.4, 0, 7.4), 19, .15)
