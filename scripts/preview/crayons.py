"""Crayon bundle studio studies. One Blender unit is 1 cm.
Size reference https://www.dickblick.com/products/crayola-large-size-crayons/
Append -- --export to write the intact sticks, colours and contact hulls.
Original wax, paper and print. Set SAMPLES and SCALE for quick proofs.
"""
import json
import os
import sys
from math import cos, sin, pi, sqrt
from pathlib import Path
from random import Random

import bmesh
import bpy
from mathutils import Matrix, Vector
from mathutils.geometry import delaunay_2d_cdt

output = Path(__file__).resolve().parents[2] / '.previews/crayons'
output.mkdir(exist_ok=True, parents=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = int(os.getenv('SAMPLES', '16'))
scene.cycles.use_denoising = True
scene.render.resolution_percentage = int(os.getenv('SCALE', '100'))
scene.world = bpy.data.worlds.new('Studio')
scene.world.color = (.18, .21, .29)
scene.view_settings.look = 'AgX - Medium High Contrast'
rng = Random(23)


def finish(name, rgb, roughness, grain=0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    link = mat.node_tree.links.new
    shader = nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = (*rgb, 1)
    shader.inputs['Roughness'].default_value = roughness
    if grain:
        noise = nodes.new('ShaderNodeTexNoise')
        noise.inputs['Scale'].default_value = grain
        link(nodes.new('ShaderNodeTexCoord').outputs['Object'], noise.inputs[0])
        bump = nodes.new('ShaderNodeBump')
        bump.inputs['Strength'].default_value = .33
        bump.inputs['Distance'].default_value = .014
        link(noise.outputs['Fac'], bump.inputs['Height'])
        link(bump.outputs[0], shader.inputs['Normal'])
    return mat


ink = finish('Midnight ink', (.009, .008, .023), .62)
floor = finish('Slate', (.08, .11, .15), .64)
palette = [
    ('Cherry', (.82, .016, .035)), ('Mango', (1, .17, .006)),
    ('Lemon', (1, .67, .005)), ('Lime', (.34, .7, .015)),
    ('Fern', (.01, .38, .11)), ('Lagoon', (.003, .53, .49)),
    ('Sky', (.016, .4, .94)), ('Cobalt', (.025, .065, .74)),
    ('Iris', (.23, .05, .65)), ('Orchid', (.53, .027, .61)),
    ('Berry', (.86, .016, .29)), ('Peach', (1, .28, .17)),
]
colors = []
for name, rgb in palette:
    paper = tuple(.62 * c + .26 * sqrt(c) + .09 for c in rgb)
    colors.append((finish(name, rgb, .34, 24), finish(name + ' paper', paper, .72, 65)))

exporting = '--export' in sys.argv
steps = 20 if exporting else 64
angles = [2 * pi * i / steps for i in range(steps)]


def lathe(name, profile, mat, parent, cut=None):
    """Sweep from left to right. A cut replaces the x coordinate of a ring."""
    verts, faces = [], []
    for j, (x, r) in enumerate(profile):
        for i, a in enumerate(angles):
            verts.append((cut[i] if x is None else x, -r*cos(a), r*sin(a)))
            if j:
                k = j * steps + i
                n = j * steps + (i + 1) % steps
                faces.append((k-steps, k, n, n-steps))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.materials.append(mat)
    for face in mesh.polygons:
        j = face.index // steps
        face.use_smooth = profile[j][1] == profile[j+1][1] or name == 'Wax'
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    obj.parent = parent


font = bpy.data.fonts.load('/System/Library/Fonts/Supplemental/Arial Black.ttf')


def print_label(parent, text, x, size):
    bpy.ops.object.text_add()
    obj = bpy.context.object
    obj.data.body = text
    obj.data.font = font
    obj.data.align_x = obj.data.align_y = 'CENTER'
    obj.data.size = size
    obj.data.resolution_u = 2 if exporting else 5
    bpy.ops.object.convert(target='MESH')
    obj.parent = parent
    obj.data.materials.append(ink)
    # Split long strokes before wrapping so their chords stay above the sleeve.
    if not exporting:
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        bmesh.ops.subdivide_edges(bm, edges=list(bm.edges), cuts=3, use_grid_fill=True)
        bm.to_mesh(obj.data)
        bm.free()
    radius = .567 if exporting else .554
    for v in obj.data.vertices:
        a = v.co.y / .554
        v.co = (v.co.x + x, -radius*cos(a), radius*sin(a))


def crayon(index, pos, roll, side=0, cut=None):
    name = palette[index][0]
    wax, paper = colors[index]
    parent = bpy.data.objects.new(name, None)
    scene.collection.objects.link(parent)
    parent.location = pos
    parent.rotation_euler.x = -roll
    tail = [(-5, 0), (-5, .47), (-4.99, .51), (-4.96, .53)]
    tip = [(3.68, .53), (3.74, .52), (3.8, .493), (4.94, .18),
           (4.986, .152), (5, .11), (5, 0)]
    left = [(-4.52, .529), (-4.52, .55)]
    right = [(3.45, .55), (3.45, .529)]
    if side:
        broken = [(None, .53), (None, .526)]
        edge = [(None, .55), (None, .529)]
        if side < 0:
            tip, right = broken, edge
        else:
            tail, left = broken[::-1], edge[::-1]
        fracture(parent, wax, cut, side)
    lathe('Wax', tail + tip, wax, parent, cut)
    torn = [x + side * (.095 + .075*sin(3*angles[i]) + rng.uniform(-.014, .014)) for i, x in enumerate(cut)] if side else None
    lathe('Sleeve', left + right, paper, parent, torn)
    for end, direction in [(-4.52, 1), (3.45, -1)]:
        if side * end < 0:
            continue
        for start, stop in [(.16, .23), (.31, .56), (.64, .69)]:
            a, b = sorted([end + direction * d for d in (start, stop)])
            lathe('Pinstripe', [(a, .551), (b, .551)], ink, parent)
    if side <= 0:
        print_label(parent, 'PRESS LAB', -2.60 if exporting else -2.05, .41)
    if side >= 0:
        print_label(parent, name.upper(), 2.03 if exporting else 1.53, .29)
    return parent


def fracture(parent, wax, cut, side):
    # Triangulate scattered samples so there is no radial pattern at the core.
    points = [Vector((-.526*cos(a), .526*sin(a))) for a in angles]
    while len(points) < steps + 160:
        p = Vector((rng.uniform(-.48, .48), rng.uniform(-.48, .48)))
        if p.length < .48:
            points.append(p)
    faces = delaunay_2d_cdt(points, [], [], 0, .00001)[2]
    verts = [(cut[i] if i < steps else break_x(y, z) + rng.uniform(-.004, .004), y, z)
             for i, (y, z) in enumerate(points)]
    mesh = bpy.data.meshes.new('Snap')
    mesh.from_pydata(verts, [], [f[::-side] for f in faces])
    for face in mesh.polygons:
        face.use_smooth = True
    mesh.materials.append(wax)
    obj = bpy.data.objects.new('Snap', mesh)
    scene.collection.objects.link(obj)
    obj.parent = parent


bpy.ops.mesh.primitive_plane_add(size=200)
bpy.context.object.data.materials.append(floor)


def aim(obj, target):
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat('-Z', 'Y').to_euler()


for pos, size, power in [((-4, -6, 10), 7, 1350), ((3, 5, 7), 5, 1100), ((8, -3, 4), 4, 480)]:
    bpy.ops.object.light_add(type='AREA', location=pos)
    lamp = bpy.context.object
    lamp.data.energy = power
    lamp.data.shape = 'DISK'
    lamp.data.size = size
    aim(lamp, (0, 0, 1))
bpy.ops.object.camera_add()
cam = scene.camera = bpy.context.object
cam.data.type = 'ORTHO'


def shot(name, direction, width, target=(0, 0, 1.25), height=850):
    if os.getenv('VIEW') and name not in os.environ['VIEW'].split():
        return
    cam.location = Vector(target) + Vector(direction).normalized() * 30
    cam.data.ortho_scale = width
    aim(cam, target)
    scene.render.resolution_x = 1400
    scene.render.resolution_y = height
    scene.render.filepath = str(output / (name + '.png'))
    bpy.ops.render.render(write_still=True)


def clear_study():
    for obj in list(scene.objects):
        if obj.type == 'MESH' and obj.data.materials[0] != floor:
            bpy.data.objects.remove(obj, do_unlink=True)


def break_x(y, z):
    # A shallow shear lip along one edge of an otherwise continuous wax face.
    return .28 - .27*y + .13*z + .022*sin(7*y + 3*z) - .55*max(0, z - .29)


def flake(index, x, y, z, length, width, thickness, angle):
    """Thin compacted wax with a broken rim and a broad plate imprint."""
    n = 48 if length > .5 else 12
    verts, faces = [], []
    phase = rng.random()*2*pi
    for i in range(n):
        a = i*2*pi/n
        radius = 1 + .11*sin(5*a + phase) + rng.uniform(-.11, .11)
        u, v = length*cos(a)*radius, width*sin(a)*radius
        lip = rng.uniform(.5, 1.15)
        for r, h in [(.94, 0), (1, .48*lip), (.95, .88*lip), (.73, 1), (.31, 1)]:
            verts.append((r*u, r*v + .14*width*sin(4*r*u/length + phase), thickness*h))
        j, k = i*5, (i+1)%n*5
        for t in range(4):
            faces.append((j+t, k+t, k+t+1, j+t+1))
    faces.extend([tuple(range(4, n*5, 5)), tuple(reversed(range(0, n*5, 5)))])
    mesh = bpy.data.meshes.new('Pressed wax')
    mesh.from_pydata(verts, [], faces)
    mesh.materials.append(colors[index][0])
    obj = bpy.data.objects.new('Pressed wax', mesh)
    scene.collection.objects.link(obj)
    obj.location = (x, y, z)
    obj.rotation_euler.z = angle


def crumbs(index, x, y, spread, count):
    for _ in range(count):
        size = .009 + .105*rng.random()**3
        flake(index, rng.gauss(x, spread), rng.gauss(y, spread*.72), 0,
              size, size*rng.uniform(.28, .85), size*rng.uniform(.15, .67), rng.random()*pi)

def layout():
    for row, indices in enumerate([[0, 1, 2, 3, 4], [6, 5, 7, 8], [10, 9, 11]]):
        for col, index in enumerate(indices):
            pos = (rng.uniform(-.33, .33), (col - 2 + row/2)*1.1, .55 + row*.55*sqrt(3))
            yield index, pos, rng.uniform(.12, .53) + (.65 if row == 2 else 0)


def export_game():
    # Export whole sticks only. The game cuts the print and wax at the live contact.
    folder = Path(__file__).resolve().parents[2] / 'src/assets/models'
    clear_study()
    cells = []
    scale = .142
    sticks = list(layout())
    half_height = .55*(1 + sqrt(3))
    mid = (min(p[0] for _, p, _ in sticks) + max(p[0] for _, p, _ in sticks))/2
    material = finish('Crayons', (1, 1, 1), .54)

    def store(objects, center, rings, index):
        bpy.ops.object.select_all(action='DESELECT')
        for obj in objects:
            obj.select_set(True)
            mesh = obj.data
            color = mesh.materials[0].node_tree.nodes.get('Principled BSDF').inputs['Base Color'].default_value
            attr = mesh.color_attributes.new(name='Color', type='BYTE_COLOR', domain='POINT')
            for entry in attr.data:
                entry.color = color
            mesh.materials[0] = material
        bpy.context.view_layer.objects.active = objects[0]
        bpy.ops.object.join()
        piece = bpy.context.object
        piece['piece'] = len(cells)
        piece.name = f'Crayon {len(cells)}'
        bpy.context.view_layer.update()
        piece.data.transform(Matrix.Scale(scale, 4) @ piece.matrix_world)
        piece.parent = None
        piece.matrix_world = Matrix.Identity(4)
        piece.select_set(False)
        vertices = []
        for x, ry, rz in rings:
            for i in range(10):
                a = 2*pi*i/10
                vertices.extend([x, ry*sin(a), rz*cos(a)])
        def scaled(values):
            return [round(v*scale, 6) for v in values]
        cells.append(dict(center=scaled(center), vertices=scaled(vertices), wax=palette[index][1]))

    for index, (px, py, pz), roll in sticks:
        x, y, z = px-mid, pz-half_height, -py
        pos = (x, -z, y)
        stick = crayon(index, pos, roll)
        store(list(stick.children), (x, y, z), [(-5, .55, .55), (3.68, .55, .55), (5, .16, .16)], index)

    width = 10 + 2*max(p[0]-mid for _, p, _ in sticks)
    data = dict(size=[round(d*scale, 6) for d in (width, 2*half_height, 5.5)], cells=cells)
    (folder/'crayons.json').write_text(json.dumps(data, separators=(',', ':')) + '\n')
    for obj in list(scene.objects):
        if 'piece' not in obj:
            bpy.data.objects.remove(obj, do_unlink=True)
    bpy.ops.export_scene.gltf(filepath=str(folder/'crayons.glb'), export_extras=True,
                              export_vertex_color='ACTIVE', export_texcoords=False, export_format='GLB')


if exporting:
    export_game()
    raise SystemExit(0)

for index, pos, roll in layout():
    crayon(index, pos, roll)
shot('bundle', (8, -14, 7), 13.4)
shot('profile', (1.5, -4.9, .63), 13.4)
shot('tips', (10, -5, 4), 6.9, (3.95, 0, 1.31), 1050)



clear_study()
cut = [break_x(-.526*cos(a), .526*sin(a)) + rng.uniform(-.009, .009) for a in angles]
crayon(0, (-.55, 0, .55), .45, -1, cut)
crayon(0, (.44, .25, .55), .35, 1, cut).rotation_euler.z = .38
crumbs(0, .27, -.23, .25, 21)
shot('snap', (10, -11, 6), 4.7, (.15, 0, .5))

# Staged partial stroke, inspired by the loose pieces and compressed residue at
# https://www.youtube.com/watch?v=TP8CwzERRJk&t=61s . No simulation in this study.
clear_study()
for index, side, x, y, yaw, height in [
    (0, -1, -1.42, -1.98, -.12, .94), (0, 1, 1.14, -2.02, -.24, .72),
    (6, -1, -1.86, -.54, .08, .68), (2, 1, 1.96, -.42, .07, .91),
    (5, -1, -1.94, 1.26, -.19, .43), (9, 1, 1.82, 1.25, .31, .56),
]:
    part = crayon(index, (x, y, height*.55), .75, side, cut)
    part.rotation_euler.z = yaw
    part.scale = (1, 1.18 - .18*height, height)
    for child in part.children:
        child.rotation_euler.x = part.rotation_euler.x
    part.rotation_euler.x = 0
    crumbs(index, x + .27, y - .42, .53, 38)

for i, index in enumerate([0, 6, 1, 5, 8, 10, 2, 9, 3, 11, 7, 4]):
    y = -1.48 + i*.285
    flake(index, rng.uniform(-.48, .48), y, 0, rng.uniform(1.25, 2.25),
          rng.uniform(.42, .83), .105 + .008*i, rng.uniform(-.37, .37))
    crumbs(index, rng.uniform(-1.6, 1.6), y, 1.14, 26)

# Short, overlapping tongues of squeezed wax and loose spalls around the edge.
for i in range(54):
    index = rng.randrange(12)
    x, y = rng.uniform(-1.55, 1.55), rng.uniform(-1.64, 1.66)
    flake(index, x, y, .085, rng.uniform(.16, .91), rng.uniform(.07, .35),
          rng.uniform(.07, .16), rng.uniform(-1, 1))
for i in range(45):
    index = rng.randrange(12)
    x, y = rng.uniform(-1.8, 1.8), rng.choice([-1, 1])*rng.uniform(1.65, 2.65)
    flake(index, x, y, 0, rng.uniform(.12, .49), rng.uniform(.07, .22),
          rng.uniform(.035, .14), rng.uniform(0, pi))
    crumbs(index, x, y, .32, 8)
shot('pressed', (4, -10, 10), 10.2, (0, 0, .23))
