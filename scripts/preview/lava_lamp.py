"""Lava lamp studio studies. One Blender unit is 1 cm, and the lamp stands 36.8 cm (14.5 in) tall.

An original lamp in the classic rocket shape, without brand marks. Its proportions were measured on these photographs:
https://commons.wikimedia.org/wiki/File:1990s_Mathmos_Astro.jpg
https://commons.wikimedia.org/wiki/File:Lava_lamp_on_windowsill.jpg
and the wax, its glow and the neck under the cap were studied on:
https://commons.wikimedia.org/wiki/File:Lava_lamp_operating.jpg
https://commons.wikimedia.org/wiki/File:Blue_lava_lamp.jpg
https://commons.wikimedia.org/wiki/File:Astro_Lamp.jpg
No photograph, model or texture from them is used here.

It renders to .previews/lavalamp/. STATE=crushed shows a finished crush. Set SAMPLES and SCALE for quick proofs,
and VIEW to a few of the names at the bottom. Append `-- --export` to rebuild lava-lamp.glb and lava-lamp.json for the game.
"""
import json
import os
import sys
from math import acos, atan2, ceil, cos, pi, sin, sqrt, tan, tau
from pathlib import Path
from random import Random

import bmesh
import bpy
import numpy as np
import openvdb
from mathutils import Matrix, Vector
from mathutils.geometry import points_in_planes

output = Path(__file__).resolve().parents[2] / '.previews/lavalamp'
output.mkdir(exist_ok=True, parents=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
rng = Random(1963)
wrecked = os.getenv('STATE') == 'crushed'
views = os.getenv('VIEW', '').split()

# ---- Materials -------------------------------------------------------------------------------------------------------


def finish(name, rgb, rough, metal=0.0, **inputs):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes['Principled BSDF']
    for key, value in {'Base Color': (*rgb, 1), 'Roughness': rough, 'Metallic': metal, **inputs}.items():
        shader.inputs[key].default_value = value
    return mat


def add(mat, kind, inputs=None, **props):
    node = mat.node_tree.nodes.new('ShaderNode' + kind)
    for key, value in props.items():
        setattr(node, key, value)
    for key, value in (inputs or {}).items():
        if isinstance(value, bpy.types.NodeSocket):
            mat.node_tree.links.new(value, node.inputs[key])
        else:
            node.inputs[key].default_value = value
    return node


def plug(mat, key, value):
    mat.node_tree.links.new(value, mat.node_tree.nodes['Principled BSDF'].inputs[key])


METAL, METAL_ROUGH = (.45, .46, .48), .46


def spun(name, rgb, rough):
    """Metal turned on a lathe: fine rings that stretch the highlights up and down."""
    mat = finish(name, rgb, rough, 1, Anisotropic=.65)
    # The rings stay with the metal when it folds.
    at = add(mat, 'Attribute', attribute_name='rest').outputs['Vector']
    rings = add(mat, 'VectorMath', {0: at, 1: (.12, .12, 26)}, operation='MULTIPLY').outputs[0]
    noise = add(mat, 'TexNoise', {'Vector': rings, 'Scale': 1, 'Detail': 5, 'Roughness': .7}).outputs[0]
    plug(mat, 'Tangent', add(mat, 'Tangent', direction_type='RADIAL', axis='Z').outputs[0])
    plug(mat, 'Roughness', add(mat, 'MapRange', {'Value': noise, 'From Min': .3, 'From Max': .7, 'To Min': rough - .06, 'To Max': rough + .08}).outputs[0])
    plug(mat, 'Normal', add(mat, 'Bump', {'Height': noise, 'Distance': .004, 'Strength': .5}).outputs[0])
    return mat


def molten(name, lit):
    """Wax. Lit from below, it goes from yellow at the bulb to deep red under the cap."""
    mat = finish(name, (.93, .085, .012), .3, **{'Subsurface Weight': .35, 'Subsurface Radius': (1, .25, .08), 'Subsurface Scale': .5, 'Coat Weight': .25})
    if lit:
        height = add(mat, 'SeparateXYZ', {0: add(mat, 'TexCoord').outputs['Object']}).outputs['Z']
        ramp = add(mat, 'ValToRGB', {0: add(mat, 'MapRange', {'Value': height, 'From Min': 11, 'From Max': 31}).outputs[0]})
        stops = ramp.color_ramp.elements
        for stop, (place, rgb) in zip([stops[0], stops.new(.18), stops.new(.33), stops[-1]],
                                      [(0, (1, .56, .012)), (.17, (1, .4, .008)), (.34, (1, .085, .004)), (1, (.72, .02, .006))]):
            stop.position, stop.color = place, (*rgb, 1)
        plug(mat, 'Emission Color', ramp.outputs[0])
        plug(mat, 'Emission Strength', add(mat, 'MapRange', {'Value': height, 'From Min': 11, 'From Max': 25, 'To Min': 1.7, 'To Max': .5}).outputs[0])
    else:
        # Cold and pressed, it is uneven, and the cooler parts are paler.
        noise = add(mat, 'TexNoise', {'Vector': add(mat, 'TexCoord').outputs['Object'], 'Scale': .55, 'Detail': 3}).outputs[0]
        plug(mat, 'Normal', add(mat, 'Bump', {'Height': noise, 'Distance': .22, 'Strength': .7}).outputs[0])
        ramp = add(mat, 'ValToRGB', {0: noise})
        for stop, (place, rgb) in zip(ramp.color_ramp.elements, [(.3, (.84, .045, .008)), (.75, (1, .13, .016))]):
            stop.position, stop.color = place, (*rgb, 1)
        plug(mat, 'Base Color', ramp.outputs[0])
    return mat


def fluid(name, density, glow):
    """Violet water. It lets the red of the wax through."""
    mat = finish(name, (1, 1, 1), 0, **{'Transmission Weight': 1, 'IOR': 1.34})
    volume = add(mat, 'VolumeAbsorption', {'Color': (.45, .05, .93, 1), 'Density': density}).outputs[0]
    if glow:
        volume = add(mat, 'AddShader', {0: volume, 1: add(mat, 'Emission', {'Color': (.3, .06, 1, 1), 'Strength': glow}).outputs[0]}).outputs[0]
    out = mat.node_tree.nodes['Material Output']
    mat.node_tree.links.new(volume, out.inputs['Volume'])
    if not glow:
        # Light gets through a thin film to the floor under it.
        film = add(mat, 'MixShader', {0: add(mat, 'LightPath').outputs['Is Shadow Ray'], 1: mat.node_tree.nodes['Principled BSDF'].outputs[0],
                                      2: add(mat, 'BsdfTransparent', {'Color': (.8, .72, .95, 1)}).outputs[0]})
        mat.node_tree.links.new(film.outputs[0], out.inputs['Surface'])
    return mat


aluminium = spun('Spun aluminium', METAL, METAL_ROUGH)
steel = finish('Bracket', (.42, .43, .45), .4, 1)
glass = finish('Glass', (.97, .99, .985), .015, **{'Transmission Weight': 1, 'IOR': 1.5})
cut_glass = finish('Broken glass', (.8, .95, .91), .09, **{'Transmission Weight': .9, 'IOR': 1.5})
liquid = fluid('Liquid', .28, .008)
spill = fluid('Spilled liquid', 3.6, 0)
wax = molten('Molten wax', not wrecked)
porcelain = finish('Socket', (.83, .8, .74), .35)
black = finish('Black plastic', (.018, .019, .021), .45)
bulb_glass = finish('Bulb', (1, .8, .5), .3, **{'Emission Color': (1, .62, .24, 1), 'Emission Strength': 0 if wrecked else 7})
crown = finish('Crown cap', (.72, .6, .3), .3, 1)

# ---- Shapes ----------------------------------------------------------------------------------------------------------


def outline(corners, step=9.0):
    """A line of (radius, height) corners. A third number rounds a corner off."""
    line = [Vector(corners[0][:2])]
    for before, corner, after in zip(corners, corners[1:], corners[2:]):
        at = Vector(corner[:2])
        a, b = (Vector(before[:2]) - at).normalized(), (Vector(after[:2]) - at).normalized()
        if len(corner) < 3:
            line.append(at)
            continue
        half = acos(max(-1, min(1, a.dot(b)))) / 2
        middle = at + (a + b).normalized() * corner[2] / sin(half)
        start, end = at + a * corner[2] / tan(half) - middle, at + b * corner[2] / tan(half) - middle
        steps = max(2, ceil((pi - 2 * half) / .04))
        line += [middle + start.lerp(end, k / steps).normalized() * corner[2] for k in range(steps + 1)]
    line.append(Vector(corners[-1][:2]))
    fine = []
    for p, q in zip(line, line[1:]):
        steps = max(1, ceil((q - p).length / step))
        fine += [p.lerp(q, k / steps) for k in range(steps)]
    return [tuple(p) for p in fine + [line[-1]]]


def sheet(path, thickness):
    """Closes a line into a thin wall, on its left side."""
    inner = []
    for i, p in enumerate(path):
        along = (Vector(path[min(i + 1, len(path) - 1)]) - Vector(path[max(i - 1, 0)])).normalized()
        inner.append((p[0] - along.y * thickness, p[1] + along.x * thickness))
    return path + inner[::-1]


def new_object(name, verts, faces, *materials):
    data = bpy.data.meshes.new(name)
    data.from_pydata([tuple(v) for v in verts], [], faces)
    for mat in materials:
        data.materials.append(mat)
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    return obj


def soften(obj, angle=.6):
    """Smooth shading, with the corners kept."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=1e-4)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    for face in bm.faces:
        face.smooth = True
    for edge in bm.edges:
        edge.smooth = edge.calc_face_angle(0) < angle
    bm.to_mesh(obj.data)
    bm.free()
    return obj


def lathe(name, loop, mat, half=False, n=192):
    """Turns a closed loop around the axis. The front half can be left out."""
    n, k = n // 2 if half else n, len(loop)
    verts = [(r * cos(a), r * sin(a), z) for i in range(n + half) for a in [(pi if half else tau) * i / n] for r, z in loop]
    faces = []
    for i in range(n):
        j = i + 1 if half else (i + 1) % n
        for p in range(k):
            q = (p + 1) % k
            if loop[p][0] or loop[q][0]:
                faces.append((i * k + p, j * k + p, j * k + q, i * k + q))
    if half:
        faces += [tuple(range(k)), tuple(range(n * k, n * k + k))[::-1]]
    obj = soften(new_object(name, verts, faces, mat))
    rest = obj.data.attributes.new('rest', 'FLOAT_VECTOR', 'POINT')
    rest.data.foreach_set('vector', [c for v in obj.data.vertices for c in v.co])
    return obj


# The bottle is a double cone. Its lower one sits in the cup of the base.
bottle = [(0, 10.35), (1.6, 10.05, .5), (2.86, 10.05, .3), (5.12, 17.9, 8), (2.72, 32, 3), (2.4, 33.6, .7), (1.32, 34.3, .4),
          (1.32, 35.05, .1), (1.47, 35.1, .1), (1.47, 35.5, .1), (.95, 35.5, .1)]
cavity = [(0, 10.65), (1.6, 10.35, .5), (2.68, 10.35, .5), (4.86, 17.9, 7.8), (2.48, 31.95, 2.8), (2.14, 33.5, .5), (.95, 34.15, .4)]
wall = outline(bottle, .5) + outline(cavity, .5)[::-1]
fill_line = 32.9
inside = [p for p in outline(cavity, .3) if p[1] < fill_line]
# It reaches a little into the glass, or a film of air would show between them.
water = [(r + .02 if r else 0, z - .02) for r, z in inside] + [(inside[-1][0] + .02, fill_line), (0, fill_line)]
base = outline([(5.35, 0), (2.9, 9.55, 1.6), (4.07, 13.8)], .16)
lid = outline([(2.87, 31.9), (2.3, 36.8, .28), (0, 36.8)], .16)


def wax_field(p):
    """Distance to the wax, as one smooth union of the pool at the bottom, its columns and the loose blobs."""
    def ball(at, r, stretch=1.0):
        d = p - np.array(at)
        d[:, 2] /= stretch
        return np.linalg.norm(d, axis=1) - r

    def stem(points):
        best = np.full(len(p), 1e9)
        for (*a, ra), (*b, rb) in zip(points, points[1:]):
            a, b = np.array(a), np.array(b)
            t = np.clip((p - a) @ (b - a) / ((b - a) @ (b - a)), 0, 1)
            best = blend(best, np.linalg.norm(p - a - t[:, None] * (b - a), axis=1) - (ra + (rb - ra) * t), .25)
        return best

    def blend(a, b, k):
        h = np.maximum(k - np.abs(a - b), 0) / k
        return np.minimum(a, b) - h * h * k / 4

    x, y, z = p.T
    r = np.hypot(x, y)
    pool = z - (14.75 + .18 * np.sin(1.1 * x + .6) + .14 * np.cos(1.3 * y))
    pool = blend(pool, stem([(-1.5, .5, 13.6, 2.1), (-1.2, .3, 16, 1.25), (-.55, .1, 18.1, .92), (-.15, 0, 19.7, 1.32)]), 1.6)
    pool = blend(pool, stem([(2.1, -.8, 14, 1.0), (2.25, -.8, 15.9, .82)]), .9)
    walls = np.interp(z, *np.array([(z, r) for r, z in outline(cavity, .3)]).T[::1])
    pool = np.maximum(pool, np.maximum(r - walls + .03, 10.4 - z))
    drop = stem([(-.35, -.75, 25.3, 1.78), (-.3, -.7, 23.4, 1.12), (-.2, -.6, 21.9, .52)])
    return [pool, drop, ball((.72, 1.0, 28.6), 1.62, 1.12), ball((1.75, .4, 22.6), .62), ball((-1.9, .7, 23.3), .3), ball((-.9, .5, 31.1), .85, .8)]


def wax_meshes(cell=.09):
    lo, hi = np.array([-5.2, -5.2, 10.1]), np.array([5.2, 5.2, 32.8])
    axes = [np.arange(a, b, cell) for a, b in zip(lo, hi)]
    points = np.stack(np.meshgrid(*axes, indexing='ij'), -1).reshape(-1, 3)
    made = []
    for i, field in enumerate(wax_field(points)):
        grid = openvdb.FloatGrid(1.0)
        grid.copyFromArray(field.reshape([len(a) for a in axes]).astype(np.float32))
        corners, triangles, quads = grid.convertToPolygons(0.0)
        faces = [tuple(int(v) for v in f) for f in (*quads, *triangles)]
        blob = new_object(f'Wax {i}', corners * cell + lo, faces, wax)
        bm = bmesh.new()
        bm.from_mesh(blob.data)
        for _ in range(12):
            bmesh.ops.smooth_vert(bm, verts=bm.verts[:], factor=.5, use_axis_x=True, use_axis_y=True, use_axis_z=True)
        bm.to_mesh(blob.data)
        bm.free()
        made.append(soften(blob, 3))
    return made


def open_lathe(name, line, mat, n):
    """Turns an open line, so that only one side of it shows."""
    obj = lathe(name, line, mat, n=n)
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    # Without the faces that close the loop from its last point back to its first.
    ends = (Vector((line[0][0], line[0][1])), Vector((line[-1][0], line[-1][1])))
    closing = lambda f: len({round(v.co.z, 3) for v in f.verts} & {round(e.y, 3) for e in ends}) == 2 or len(line) == 2 and f.index % 2
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if closing(f)], context='FACES')
    bm.to_mesh(obj.data)
    bm.free()
    return obj


def disc(name, z, thickness, radius, mat, half=False, bevel=.05):
    loop = outline([(0, z), (radius, z, bevel), (radius, z + thickness, bevel), (0, z + thickness)])
    return lathe(name, loop, mat, half)


def lamp(half=False, n=192):
    parts = dict(
        base=lathe('Base', sheet(base, .1), aluminium, half),
        rim=lathe('Rolled rim', [(4.03 + .09 * cos(a), 13.78 + .09 * sin(a)) for a in np.linspace(0, tau, 14, False)], aluminium, half),
        hem=lathe('Hem', [(5.32 + .09 * cos(a), .09 + .09 * sin(a)) for a in np.linspace(0, tau, 14, False)], aluminium, half),
        cap=lathe('Cap', sheet(lid, .09), aluminium, half),
        bottle=lathe('Bottle', wall, glass, half, n),
        crown=lathe('Crown cap', sheet(outline([(1.62, 34.98), (1.56, 35.62, .15), (0, 35.62)]), .06), crown, half),
        liquid=lathe('Liquid', water, liquid, half),
    )
    disc('Bottom plate', .12, .18, 5.12, black, half)
    disc('Bracket', 3.4, .12, 4.36, steel, half)
    lathe('Socket', outline([(0, 3.52), (1.15, 3.52, .08), (1.15, 5.9, .12), (.8, 5.9), (0, 5.9)]), porcelain)
    lathe('Bulb', outline([(0, 5.8), (.72, 5.8), (.78, 6.5, .5), (1.42, 7.9, 1.0), (1.3, 9.4, 1.0), (0, 9.5)]), bulb_glass)
    return parts


# ---- The crushed lamp ------------------------------------------------------------------------------------------------


# Where rows of corners on the base end up: how far up the sheet they were, then their radius and height.
rows = [(0, 5.6, 0), (.1, 5.5, 1.4), (.23, 4.15, 1.75), (.37, 5.2, 2.9), (.51, 3.5, 3.05), (.67, 2.95, 3.75), (.83, 3.75, 4.5), (1, 4.6, 6.1)]
corners_around = 7


def fold_nodes():
    """The corners of each row, as (radius, height)."""
    dice = Random(8)
    loose = [0, .15, .55, .6, .6, .4, .5, .6]
    return [[(r + dice.uniform(-k, k), z + dice.uniform(-k, k) * .8) for _ in range(corners_around)] for (_, r, z), k in zip(rows, loose)]


def fold(points):
    """Lays the base down in creases. Thin sheet buckles into diamonds, with each row of corners between those of the next."""
    nodes = fold_nodes()
    source, shares = np.array(base), [row[0] for row in rows]
    for v in points:
        turn, r = atan2(v.y, v.x), sqrt(v.x ** 2 + v.y ** 2)
        share = min(1, max(0, v.z / 13.8))
        off = r - np.interp(v.z, source[:, 1], source[:, 0])
        k = max(0, min(len(rows) - 2, int(np.searchsorted(shares, share)) - 1))
        t = (share - shares[k]) / (shares[k + 1] - shares[k])
        lean = .5 if k % 2 == 0 else -.5
        u = turn * corners_around / tau - (k % 2) / 2 - lean * t
        i = int(np.floor(u))
        f = u - i
        low, high = (lambda j: nodes[k][j % corners_around]), (lambda j: nodes[k + 1][j % corners_around])
        if lean > 0:
            mix = [(1 - f - t, low(i)), (f, low(i + 1)), (t, high(i))] if f + t <= 1 else [(f + t - 1, high(i + 1)), (1 - t, low(i + 1)), (1 - f, high(i))]
        else:
            mix = [(1 - f, low(i)), (f - t, low(i + 1)), (t, high(i + 1))] if f >= t else [(1 - t, low(i)), (f, high(i + 1)), (t - f, high(i))]
        radius, z = (sum(w * node[axis] for w, node in mix) for axis in (0, 1))
        # Between corners the sheet runs straight, which flattens it into facets. The foot and the rim stay rounder.
        step = tau / corners_around
        within = (turn / step - (k % 2) / 2 * (1 - t) - ((k + 1) % 2) / 2 * t) % 1 - .5
        chord = cos(step / 2) / cos(within * step)
        facets = min(1, share / .2) * (1 if share < .85 else 1 - 4 * (share - .85))
        radius = (radius + .25 * facets) * (1 + (chord - 1) * facets) + off
        lean = share ** 1.5
        v.xyz = radius * cos(turn) + .55 * lean, radius * sin(turn) - .35 * lean, max(z + .2 * lean * radius * cos(turn + .7), 0)


def shards(bottle_object, count=34):
    """Cuts the bottle into long splinters, each a cell around its own point."""
    sites = []
    for i in range(count):
        z = 11 + 23.6 * ((i + .5) / count)
        r = np.interp(z, *np.array([(z, r) for r, z in outline(bottle, .3)][:-30]).T)
        a = i * 2.4 + rng.uniform(-.3, .3)
        sites.append(Vector((r * cos(a), r * sin(a), z + rng.uniform(-.8, .8))))
    # Heights count for less, so the pieces come out longer than wide.
    squash = Matrix.Diagonal((1, 1, .55, 1))
    pieces = []
    for site in sites:
        planes = [Vector((*axis, -60)) for axis in [(1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)]]
        for other in sites:
            if other is not site:
                a, b = squash @ site, squash @ other
                direction = (b - a).normalized()
                planes.append(Vector((*direction, -direction.dot((a + b) / 2))))
        corners, _ = points_in_planes(planes, 1e-6, 1e-7)
        bm = bmesh.new()
        for corner in corners:
            bm.verts.new(squash.inverted() @ corner)
        bmesh.ops.convex_hull(bm, input=bm.verts[:])
        data = bpy.data.meshes.new('Cell')
        bm.to_mesh(data)
        bm.free()
        data.materials.append(cut_glass)
        cell = bpy.data.objects.new('Cell', data)
        scene.collection.objects.link(cell)
        piece = bottle_object.copy()
        piece.data = bottle_object.data.copy()
        scene.collection.objects.link(piece)
        cut = piece.modifiers.new('Break', 'BOOLEAN')
        cut.operation, cut.object, cut.solver, cut.material_mode = 'INTERSECT', cell, 'EXACT', 'TRANSFER'
        apply(piece)
        bpy.data.objects.remove(cell, do_unlink=True)
        if len(piece.data.polygons) < 6:
            bpy.data.objects.remove(piece, do_unlink=True)
            continue
        piece.name = 'Shard'
        pieces.append(center(piece))
    bpy.data.objects.remove(bottle_object, do_unlink=True)
    return pieces


def apply(obj):
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    for mod in obj.modifiers[:]:
        bpy.ops.object.modifier_apply(modifier=mod.name)


def center(obj):
    middle = sum((v.co for v in obj.data.vertices), Vector()) / len(obj.data.vertices)
    obj.data.transform(Matrix.Translation(-middle))
    obj.location = middle
    return obj


def flatten(blob, thickness, at, turn):
    """Presses a blob between the plate and the bed. It keeps its volume, and its rim stays round."""
    size = [max(v.co[k] for v in blob.data.vertices) - min(v.co[k] for v in blob.data.vertices) for k in range(3)]
    center(blob)
    if size[2] > 1.4 * size[0]:
        blob.data.transform(Matrix.Rotation(pi / 2, 4, 'Y'))
        size = [size[2], size[1], size[0]]
    bm = bmesh.new()
    bm.from_mesh(blob.data)
    volume = bm.calc_volume()
    bm.free()
    # A round pat of the same volume, stretched the way the blob was.
    across, deep = (sqrt(1.12 * volume / (pi * thickness)) * sqrt(k) for k in (size[0] / size[1], size[1] / size[0]))
    for v in blob.data.vertices:
        x, y, z = v.co
        a = atan2(y, x)
        lobes = 1 + .05 * sin(3 * a + turn) + .035 * sin(5 * a - turn) + .02 * sin(9 * a)
        # The middle meets the plate first, so more of the height ends up in it.
        flat = np.tanh(2.6 * z / size[2]) / np.tanh(1.3)
        v.co = x * 2 * across / size[0] * lobes, y * 2 * deep / size[1] * lobes, flat * thickness / 2
    low = min(v.co.z for v in blob.data.vertices)
    blob.location, blob.rotation_euler = (*at, -low), (0, 0, turn)
    return soften(blob, 3)


def puddle():
    """A thin sheet of violet water with a rounded edge, and the drops that flew off it. It starts under the floor, to leave no air between them."""
    wavy = lambda waves, a: 1 + sum(k * sin(m * a + q) for m, k, q in waves)

    def sheet_of(name, at, radius, height, waves):
        n, rim = 260, min(13 * height, 2 * radius)
        rows = [(0, 1), (.5, 1), (.8, 1), (.93, .97), (.96, .86), (.98, .6), (.993, .28), (1, 0)]
        verts, faces = [], []
        for i in range(n):
            a = tau * i / n
            edge = radius * wavy(waves, a)
            verts += [(at[0] + (edge - (1 - s) * (radius if s < .9 else rim)) * cos(a) if s else at[0],
                       at[1] + (edge - (1 - s) * (radius if s < .9 else rim)) * sin(a) if s else at[1], height * h - .01) for s, h in rows]
            k, j = len(rows), (i + 1) % n
            faces += [(i * k + p, j * k + p, j * k + p + 1, i * k + p + 1) for p in range(k - 1)]
        faces.append(tuple(i * len(rows) + len(rows) - 1 for i in range(n))[::-1])
        return soften(new_object(name, verts, faces, spill), 1.2)

    shore = [(2, .1, .4), (3, .085, 2.2), (5, .05, 1), (7, .032, 4), (11, .018, 2), (17, .008, 1)]
    sheet_of('Puddle', (.6, -.4), 14.2, .2, shore)
    drops = []
    while len(drops) < 40:
        a = rng.uniform(0, tau)
        far = 14.2 * wavy(shore, a) + rng.uniform(1.6, 8)
        size = rng.uniform(.12, .75) * (1.5 - far / 30)
        at = Vector((far * cos(a), far * sin(a)))
        if any((at - other).length < 1.3 * (size + wide) for other, wide in drops):
            continue
        drops.append((at, size))
        sheet_of('Drop', at, size, .05 + .07 * size, [(2, .1, a), (3, .06, 2 * a)])


def settle(loose, still):
    """Drops the loose parts around the base and lets them come to rest. A few corners of each stand in for its mesh."""
    directions = [Vector((x, y, z)) for x in (-1, 0, 1) for y in (-1, 0, 1) for z in (-1, 0, 1) if x or y or z]
    bpy.context.view_layer.update()
    bpy.ops.rigidbody.world_add()
    scene.gravity = (0, 0, -300)
    world = scene.rigidbody_world
    world.substeps_per_frame, world.solver_iterations = 10, 20
    world.collection = bpy.data.collections.new('Bodies')
    proxies = []
    for obj in [*loose, *still]:
        points = np.array([v.co for v in obj.data.vertices])
        corners = [points[i] for i in dict.fromkeys(int(np.argmax(points @ np.array(d))) for d in directions)]
        proxy = new_object('Proxy', corners, [(0, i, i + 1) for i in range(1, len(corners) - 1)])
        proxy.matrix_world = obj.matrix_world
        world.collection.objects.link(proxy)
        body = proxy.rigid_body
        body.type = 'ACTIVE' if obj in loose else 'PASSIVE'
        body.collision_shape = 'CONVEX_HULL'
        body.friction, body.restitution = .7, .05
        body.use_margin, body.collision_margin = True, .01
        body.linear_damping, body.angular_damping = .2, .4
        proxies.append(proxy)
    scene.frame_end = world.point_cache.frame_end = 120
    for frame in range(1, 121):
        scene.frame_set(frame)
    graph = bpy.context.evaluated_depsgraph_get()
    for obj, proxy in zip(loose, proxies):
        obj.matrix_world = proxy.evaluated_get(graph).matrix_world.copy()
    bpy.ops.rigidbody.world_remove()
    for proxy in proxies:
        bpy.data.objects.remove(proxy, do_unlink=True)


def wreck(parts):
    for name in ('Bracket', 'Socket', 'Bulb', 'Liquid'):
        bpy.data.objects.remove(bpy.data.objects[name], do_unlink=True)
    for name in ('base', 'rim', 'hem'):
        fold([v.co for v in parts[name].data.vertices])
        bm = bmesh.new()
        bm.from_mesh(parts[name].data)
        # A crease in sheet metal has a small radius.
        for _ in range(3):
            bmesh.ops.smooth_vert(bm, verts=bm.verts[:], factor=.5, use_axis_x=True, use_axis_y=True, use_axis_z=True)
        bm.to_mesh(parts[name].data)
        bm.free()
        soften(parts[name], .7)
    cap = parts['cap']
    for v in cap.data.vertices:
        # One side is pushed in, and the open end is squeezed to an oval.
        into = max(0, v.co.x - .9) * sin(pi * min(1, max(0, (v.co.z - 31.2) / 5.6))) ** 2
        v.co.x -= 1.1 * into
        v.co.x *= .88 + .02 * (v.co.z - 31.9)
        v.co.y *= 1.1 - .02 * (v.co.z - 31.9)
    soften(center(cap), .7)
    ground = new_object('Ground', [(x, y, z) for z in (-4, 0) for x in (-60, 60) for y in (-60, 60)], [(0, 1, 3, 2), (4, 5, 7, 6)])
    pats = [flatten(blob, *how) for blob, how in zip(wax_meshes(), [
        (1.7, (-10.9, -3.4), .5), (.95, (3.4, -10), .35), (.85, (10.4, 4.6), 1.1), (.4, (-2.9, -11.4), 0), (.25, (-1.3, -9.2), 1), (.5, (-4.4, 9.4), 2)])]
    pieces = shards(parts['bottle'])
    for i, piece in enumerate(pieces):
        a = atan2(piece.location.y, piece.location.x) + rng.uniform(-.3, .3)
        out = Vector((piece.location.x, piece.location.y, 0)).normalized()
        far = 8.6 + 8.4 * ((i * .618) % 1) ** .8
        piece.location = far * cos(a), far * sin(a), 1.8 + .5 * (i % 5)
        # Laid flat, with either side up.
        flat = out.rotation_difference(Vector((0, 0, rng.choice((-1, 1)))))
        piece.rotation_euler = (Matrix.Rotation(rng.uniform(0, tau), 3, 'Z') @ flat.to_matrix() @ Matrix.Rotation(rng.uniform(-.2, .2), 3, 'X')).to_euler()
    cap.rotation_euler = 0, pi / 2 + .1, -.62
    lying = cap.rotation_euler.to_matrix()
    cap.location = 11.8, -5.4, -min((lying @ v.co).z for v in cap.data.vertices)
    lid = center(parts['crown'])
    lid.location, lid.rotation_euler = (-4.6, -13.6, 1.4), (.3, 0, 0)
    settle([*pieces, lid], [ground, parts['base'], cap, *pats])
    bpy.data.objects.remove(ground, do_unlink=True)
    puddle()


# ---- Export ----------------------------------------------------------------------------------------------------------
HEIGHT = 1.35  # In the game, before scaling.


def export_game():
    """The pieces in order: the base with the wax that stays in it, the lid with the crown cap under it, then the outside
    of the bottle between the two. The game makes the moving wax, the liquid and the broken glass itself."""
    metal = finish('Aluminium', METAL, METAL_ROUGH, 1)
    set_wax = finish('Wax', (.62, .038, .005), .34)
    top = base[-1][1]
    around = 12 * corners_around  # Whole columns between the creases of the folded base.
    skirt = outline([(5.35, 0), (2.9, 9.55, 1.6), (4.07, 13.8)], .34)
    lip = lambda r, z, n: [(r + .09 * cos(a), z + .09 * sin(a)) for a in np.linspace(0, tau, n, False)]
    shell = [p for p in outline(bottle, .4) if 13.5 < p[1] < 32.2]
    pool = open_lathe('Pool', outline([(3.72, 13.1), (3.72, 13.8, .3), (0, 14.2)], .3), set_wax, around)
    # Set wax is never level.
    for v in pool.data.vertices:
        x, y, z = v.co
        v.co.z += .32 * (1 - ((x * x + y * y) ** .5 / 3.9) ** 4) * sin(1.35 * x + 1.1 * sin(.9 * y) + .6) * cos(1.2 * y + .8 * x)
    groups = [
        [open_lathe('Base', skirt, metal, around), lathe('Rim', lip(4.03, 13.78, 8), metal, n=around),
         lathe('Foot', lip(5.32, .09, 8), metal, n=around), open_lathe('Bottom', [(0, .12), (5.3, .12)], black, around),
         pool],
        [lathe('Lid', sheet(outline([(2.87, 31.9), (2.3, 36.8, .28), (0, 36.8)], .4), .09), metal, n=72),
         lathe('Crown', sheet(outline([(1.62, 34.98), (1.56, 35.62, .15), (0, 35.62)]), .06), crown, n=40)],
        [open_lathe('Vessel', shell, glass, 96)],
    ]
    unit = HEIGHT / lid[-1][1]
    frame = Matrix.Scale(unit, 4) @ Matrix.Translation((0, 0, -lid[-1][1] / 2))
    for index, group in enumerate(groups):
        bpy.ops.object.select_all(action='DESELECT')
        for obj in group:
            obj.data.transform(frame)
            obj.data.attributes.remove(obj.data.attributes['rest'])
            obj.select_set(True)
        bpy.context.view_layer.objects.active = obj = group[0]
        if len(group) > 1:
            bpy.ops.object.join()
        obj.name, obj['piece'] = f'Piece{index}', index
        print(index, 'triangles', sum(len(f.vertices) - 2 for f in obj.data.polygons))
    at = lambda line, z: float(np.interp(z, *np.array([(q, r) for r, q in line]).T))
    outside = [p for p in outline(bottle, .3) if p[0] > 2.4]
    walls = [p for p in outline(cavity, .3) if p[0] > 2.1]
    neat = lambda rows: [[round(float(v), 3) for v in row] for row in rows]
    data = dict(
        height=HEIGHT, tall=round(lid[-1][1], 3), wide=round(2 * max(r for r, _ in lip(5.32, .09, 8)), 3), rim=round(top, 3),
        # Everything else is in centimetres, up from the foot: the bare glass between the metal, outside and inside.
        glass=neat((z, at(outside, z), at(walls, z)) for z in [13.9, 15.2, 16.4, 17.2, 17.9, 18.7, 20, 22.5, 25, 27.5, 30, 31.8]),
        cavity=neat((z, at(walls, z)) for z in np.arange(10.4, 33.5, .5)), fill=fill_line,
        base=neat((z, at(base, z)) for z in np.linspace(0, top, 24)), lid=neat([(31.9, 2.87), (36.5, 2.33), (36.8, 2.05)]),
        # Each row of creases: how far up the sheet it lies, and the radius and height of its corners once folded.
        folds=[dict(share=share, corners=neat(row)) for (share, *_), row in zip(rows, fold_nodes())])
    folder = Path(__file__).resolve().parents[2] / 'src/assets/models'
    (folder / 'lava-lamp.json').write_text(json.dumps(data, separators=(',', ':')) + '\n')
    bpy.ops.export_scene.gltf(filepath=str(folder / 'lava-lamp.glb'), export_format='GLB', export_extras=True)


if '--export' in sys.argv:
    export_game()
    sys.exit()

# ---- Studio ----------------------------------------------------------------------------------------------------------
scene.render.engine = 'CYCLES'
scene.cycles.samples = int(os.getenv('SAMPLES', '160'))
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 20
scene.cycles.transmission_bounces = 18
scene.cycles.sample_clamp_indirect = 8
devices = bpy.context.preferences.addons['cycles'].preferences
devices.compute_device_type = 'METAL'
devices.get_devices()
for device in devices.devices:
    device.use = device.type == 'METAL'
scene.cycles.device = 'GPU'
scene.render.resolution_percentage = int(os.getenv('SCALE', '100'))
scene.view_settings.look = 'AgX - Medium High Contrast'
scene.world = bpy.data.worlds.new('Studio')
scene.world.color = (.2, .23, .28)
bend = [(24 + 14 * sin(a), 14 - 14 * cos(a)) for a in (pi / 2 * k / 20 for k in range(1, 21))]
sweep = [(-90, 0), (24, 0), *bend, (38, 110)]
slate = finish('Slate', (.34, .36, .38) if wrecked else (.2, .23, .27), .5)
backdrop = new_object('Sweep', [(x, y, z) for y, z in sweep for x in (-140, 140)],
                      [(2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2) for i in range(len(sweep) - 1)], slate)
for face in backdrop.data.polygons:
    face.use_smooth = True


def aim_at(obj, target):
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat('-Z', 'Y').to_euler()


for at, size, power, tint in [((-26, -24, 34), (9, 40), 11000, (1, .96, .9)), ((27, -14, 24), (5, 38), 6500, (.86, .93, 1)),
                              ((0, 4, 62), (30, 14), 9000, (1, 1, 1)), ((0, 20, 30), (44, 26), 9000, (.86, .92, 1))]:
    bpy.ops.object.light_add(type='AREA', location=at)
    light = bpy.context.object
    light.data.shape = 'RECTANGLE'
    light.data.size, light.data.size_y = size
    light.data.energy, light.data.color = power * (.75 if wrecked else .62), tint
    # The last one lights the backdrop behind the lamp.
    aim_at(light, (0, 40, 22) if at[1] > 10 else (0, 0, 2 if wrecked else 17))
if wrecked:
    # Its reflection shows that the spill and the wax are wet.
    bpy.ops.object.light_add(type='AREA', location=(-7, 36, 25))
    light = bpy.context.object
    light.data.shape = 'RECTANGLE'
    light.data.size, light.data.size_y, light.data.energy = 26, 7, 2600
    aim_at(light, (0, 0, 0))
bpy.ops.object.camera_add()
camera = scene.camera = bpy.context.object


def shot(name, direction, target, distance, lens=85, size=(1000, 1400)):
    if views and name not in views:
        return
    camera.location = Vector(target) + Vector(direction).normalized() * distance
    aim_at(camera, target)
    camera.data.lens = lens
    camera.data.clip_end = 1000
    scene.render.resolution_x, scene.render.resolution_y = size
    scene.render.filepath = str(output / f'{name}.png')
    bpy.ops.render.render(write_still=True)


if wrecked:
    wreck(lamp(n=112))
    shot('crushed', (.25, -1, .62), (.6, -1.6, 1), 98, size=(1500, 1000))
    shot('crushed-detail', (.35, -1, .42), (2.2, -4.5, 1.6), 46, size=(1500, 1000))
elif views == ['cutaway']:
    lamp(half=True)
    wax_meshes()
    # Only the pool is cut, just in front of the liquid. The loose blobs stay whole.
    pool = bpy.data.objects['Wax 0']
    bm = bmesh.new()
    bm.from_mesh(pool.data)
    cut = bmesh.ops.bisect_plane(bm, geom=[*bm.verts, *bm.edges, *bm.faces], plane_co=(0, -.03, 0), plane_no=(0, -1, 0), clear_outer=True)
    bmesh.ops.triangle_fill(bm, edges=[e for e in cut['geom_cut'] if isinstance(e, bmesh.types.BMEdge)], use_beauty=True)
    bm.to_mesh(pool.data)
    bm.free()
    soften(pool, .6)
    for face in pool.data.polygons:
        face.use_smooth = abs(face.normal.y) < .999
    shot('cutaway', (.22, -1, .16), (0, 0, 18.4), 112)
else:
    lamp()
    wax_meshes()
    shot('studio', (0, -1, .2), (0, 0, 18.2), 112)
    shot('detail', (.35, -1, .24), (0, 0, 15.2), 52, size=(1400, 1050))
    shot('top', (-.4, -1, .5), (0, 0, 30.5), 50, size=(1400, 1050))
