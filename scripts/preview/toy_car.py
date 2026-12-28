"""Toy car studio studies. One Blender unit is 1 cm, at 1:20. The nose points along +X.

An original small city car of the 1960s, without brand marks. Proportions were measured on photographs of a Fiat 500:
https://commons.wikimedia.org/wiki/File:Fiat_500_L_(second_generation)_(side_view)_at_14th_Ibaraki_Vintage_Car_Show.jpg
https://commons.wikimedia.org/wiki/File:1968_Fiat_500_F_(1).jpg
https://commons.wikimedia.org/wiki/File:Fiat_500_(back).jpg
and on die-cast toys, for the thick pillars, the bright trim and the moulded seats:
https://commons.wikimedia.org/wiki/File:Fiat_Nuova_500L_1968_and_Fiat_500_America_(14006743322).jpg
No photograph, model or texture from them is used here.

Set SAMPLES and SCALE for quick proofs, and VIEW to a few of the names at the bottom.
Append -- --export to write the lighter game model and its measurements to src/assets/models/ instead.
"""
import json
import os
import sys
from math import atan2, cos, pi, sin, tau
from pathlib import Path
from random import Random

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import delaunay_2d_cdt

output = Path(__file__).resolve().parents[2] / '.previews/toy-car'
output.mkdir(exist_ok=True, parents=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
rng = Random(500)
GAME = '--export' in sys.argv


def lod(studio, game):
    return game if GAME else studio


def finish(name, rgb, rough, metal=0.0, coat=0.0, alpha=1.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes['Principled BSDF']
    for key, value in {'Base Color': (*rgb, 1), 'Roughness': rough, 'Metallic': metal, 'Coat Weight': coat,
                       'Coat Roughness': .04, 'Alpha': alpha}.items():
        shader.inputs[key].default_value = value
    return mat


# The bright workshop washes the paint out, so the game gets a deeper one.
paint = finish('Sunny enamel', lod((1, .53, 0), (.86, .37, 0)), .34, coat=.6)
chrome = finish('Chrome', (.8, .82, .84), .13, 1)
rubber = finish('Rubber', (.013, .013, .015), .72)
seam = lod(finish('Panel gap', (.045, .018, .002), .8), rubber)
black = finish('Black plastic', (.018, .019, .022), .5)
vinyl = finish('Red vinyl', (.42, .018, .016), .42)
cream = finish('Cream', (.86, .78, .6), .38)
steel = finish('Base plate', (.3, .31, .32), .42, .9)
ruby = finish('Tail lamp', (.62, .006, .008), .16, coat=.6)
amber = finish('Indicator', (.95, .2, .003), .18, coat=.6)
mirror = finish('Reflector', (.74, .85, .95), .2, .6)
bulb = finish('Bulb', (1, .95, .82), .2, coat=1)
lens = finish('Headlamp glass', (.9, .96, 1), .02, coat=1, alpha=.1)
glass = finish('Window', (.22, .42, .43), .03, coat=.3, alpha=lod(.16, .26))

# ---- The body, as a distance field -----------------------------------------------------------------------------------
# The middle of the car seen from the side, clockwise from the back of the floor.
side = np.array([
    (-5.6, 1.0), (-6.45, 1.12), (-7.05, 1.45), (-7.32, 2.1), (-7.23, 2.85), (-6.84, 3.32), (-6.15, 3.8), (-5.56, 4.36),
    (-4.91, 5.17), (-4.24, 5.93), (-3.66, 6.31), (-2.95, 6.53), (-2.0, 6.63), (-.8, 6.65), (.35, 6.6), (1.1, 6.48),
    (1.56, 6.24), (2.05, 5.72), (2.82, 4.86), (3.08, 4.68), (3.55, 4.62), (4.35, 4.52), (5.3, 4.22), (5.98, 3.82),
    (6.4, 3.42), (6.65, 2.9), (6.7, 2.25), (6.52, 1.6), (6.1, 1.18), (5.3, 1.0), (2.5, 1.0), (0, 1.0), (-2.8, 1.0)])
wheels = [(-4.6, 1.36), (4.6, 1.36)]
wheel_radius, arch_radius = 1.33, 1.5


def spline(points, steps=24):
    """A closed centripetal Catmull-Rom curve."""
    out, n = [], len(points)
    for i in range(n):
        a, b, c, d = (points[(i + k) % n] for k in (-1, 0, 1, 2))
        t1 = np.linalg.norm(b - a) ** .5
        t2 = t1 + np.linalg.norm(c - b) ** .5
        t3 = t2 + np.linalg.norm(d - c) ** .5
        for t in np.linspace(t1, t2, steps, endpoint=False):
            ab, bc, cd = a + (b - a) * t / t1, b + (c - b) * (t - t1) / (t2 - t1), c + (d - c) * (t - t2) / (t3 - t2)
            abc, bcd = ab + (bc - ab) * t / t2, bc + (cd - bc) * (t - t1) / (t3 - t1)
            out.append(abc + (bcd - abc) * (t - t1) / (t2 - t1))
    return np.array(out)


def polygon_distance(points, loop):
    """Signed distance to a closed outline, negative inside."""
    best, inside = np.full(len(points), 1e9), np.zeros(len(points), bool)
    for a, b in zip(loop, np.roll(loop, -1, 0)):
        edge, to = b - a, points - a
        t = np.clip(to @ edge / (edge @ edge), 0, 1)
        best = np.minimum(best, np.sum((to - t[:, None] * edge) ** 2, 1))
        if a[1] != b[1]:
            inside ^= ((a[1] > points[:, 1]) != (b[1] > points[:, 1])) & (points[:, 0] < a[0] + to[:, 1] * edge[0] / edge[1])
    return np.where(inside, -1, 1) * np.sqrt(best)


def blur(values, axis, radius=4):
    kernel = np.exp(-np.linspace(-2, 2, 2 * radius + 1) ** 2)
    pad = [(radius, radius) if k == axis else (0, 0) for k in range(values.ndim)]
    return np.apply_along_axis(lambda row: np.convolve(row, kernel / kernel.sum(), 'valid'), axis, np.pad(values, pad, 'edge'))


# Distances to the outline are looked up in a slightly blurred table, which keeps the surface free of facets.
cell, corner = .025, np.array([-8.6, -.6])
table_x, table_z = (np.arange(a, b, cell) for a, b in [(corner[0], 8.2), (corner[1], 8.2)])
table = polygon_distance(np.stack(np.meshgrid(table_x, table_z, indexing='ij'), -1).reshape(-1, 2), spline(side, 10))
table = blur(blur(table.reshape(len(table_x), len(table_z)), 0), 1)


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def curve(knots, x):
    """A smooth line through (position, value) knots."""
    knots = np.array(knots)
    fine = np.arange(knots[0, 0], knots[-1, 0], .02)
    return np.interp(x, fine, blur(np.interp(fine, *knots.T), 0, 16))


def body(p):
    """Distance from the painted surface, negative inside."""
    x, y, z = p[:, 0], np.abs(p[:, 1]), p[:, 2]
    # The nose, the windscreen and the tail bow outwards seen from above, and the bonnet and roof are crowned.
    bow = np.tanh(x / 2.2) * (y / 3) ** 2.8 * .62
    u = np.clip((x + bow - corner[0]) / cell, 0, len(table_x) - 1.001)
    v = np.clip((z + .03 * y * y * smooth(2.4, 3.8, z) - corner[1]) / cell, 0, len(table_z) - 1.001)
    i, j = u.astype(int), v.astype(int)
    fu, fv = u - i, v - j
    outline = (table[i, j] * (1 - fu) + table[i + 1, j] * fu) * (1 - fv) + (table[i, j + 1] * (1 - fu) + table[i + 1, j + 1] * fu) * fv
    # The sides lean in above the shoulder. They taper towards both ends and swell around the wheels.
    width = curve([(-1, 2.9), (.9, 2.94), (1.5, 3.08), (2.3, 3.18), (3, 3.19), (3.45, 3.12), (4.3, 2.86), (6.2, 2.42), (9, 1.7)], z)
    width = width * curve([(-9, .8), (-7.2, .88), (-5, .955), (-2.5, 1), (3, 1), (5.2, .975), (6.6, .94), (9, .85)], x)
    for wx, wz in wheels:
        width = width + .15 * np.exp(-((np.hypot(x - wx, z - wz) - 1.52) / .33) ** 2)
    sides = (y - width) * .97
    r = (.22 + .5 * smooth(1, 2.1, z)) * (1 - .3 * smooth(4.6, 5.2, z) * smooth(.8, 2, x))
    a, b = outline + r, sides + r
    return np.minimum(np.maximum(a, b), 0) + np.hypot(np.maximum(a, 0), np.maximum(b, 0)) - r


def gradient(field, p, h=.02):
    g = np.stack([field(p + h * e) - field(p - h * e) for e in np.eye(3)], 1)
    return g / np.maximum(np.linalg.norm(g, axis=1), 1e-9)[:, None]


def new_object(name, verts, faces, *mats):
    data = bpy.data.meshes.new(name)
    data.from_pydata([tuple(map(float, v)) for v in verts], [], [tuple(map(int, f)) for f in faces])
    for mat in mats:
        data.materials.append(mat)
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    data.polygons.foreach_set('use_smooth', [True] * len(data.polygons))
    return obj


def solid(name, field, mat, step, triangles):
    """Mesh the inside of a field with surface nets, settle it on the exact surface and thin it out."""
    axes = [np.arange(a, b, step) for a, b in [(-8, 7.6), (-3.9, 3.9), (.1, 7.2)]]
    shape = [len(a) for a in axes]
    values = field(np.stack(np.meshgrid(*axes, indexing='ij'), -1).reshape(-1, 3)).reshape(shape)
    inside = values < 0
    corners = sum(inside[tuple(slice(o, n - 1 + o) for o, n in zip((i, j, k), shape))].astype(int)
                  for i in (0, 1) for j in (0, 1) for k in (0, 1))
    cells = np.argwhere((corners > 0) & (corners < 8))
    index = np.full(corners.shape, -1)
    index[tuple(cells.T)] = np.arange(len(cells))
    verts = np.stack([axes[k][cells[:, k]] + step / 2 for k in range(3)], 1)
    for _ in range(5):
        verts -= gradient(field, verts) * np.clip(field(verts), -step, step)[:, None]
    faces = []
    for k in range(3):
        m, n = (k + 1) % 3, (k + 2) % 3
        low = tuple(slice(0, -1) if q == k else slice(1, -1) for q in range(3))
        high = tuple(slice(1, None) if q == k else slice(1, -1) for q in range(3))
        at = np.argwhere(inside[low] != inside[high]) + [0 if q == k else 1 for q in range(3)]
        ring = []
        for dm, dn in [(1, 1), (0, 1), (0, 0), (1, 0)]:
            shifted = at.copy()
            shifted[:, m] -= dm
            shifted[:, n] -= dn
            ring.append(index[tuple(shifted.T)])
        quads = np.stack(ring, 1)
        flip = ~inside[tuple(at.T)]
        quads[flip] = quads[flip][:, ::-1]
        faces.append(quads)
    obj = new_object(name, verts, np.concatenate(faces), mat)
    modify(obj, 'DECIMATE', ratio=min(1, triangles / (2 * len(obj.data.polygons))), use_symmetry=True, symmetry_axis='Y')
    return obj


def modify(obj, kind, **settings):
    mod = obj.modifiers.new(kind, kind)
    for key, value in settings.items():
        setattr(mod, key, value)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)
    return obj


def cut(obj, tool):
    modify(obj, 'BOOLEAN', operation='DIFFERENCE', object=tool, solver='MANIFOLD')
    bpy.data.objects.remove(tool, do_unlink=True)


# ---- Laying parts on the body ----------------------------------------------------------------------------------------
class Frame:
    """A flat drawing plane that looks at the body along `look`."""

    def __init__(self, origin, across, up):
        self.origin, self.across, self.up = map(Vector, (origin, across, up))
        self.across.normalize()
        self.up.normalize()
        self.look = self.up.cross(self.across)

    def at(self, a, b, depth=0.0):
        return self.origin + self.across * a + self.up * b + self.look * depth

    def hit(self, a, b):
        spot, normal, *_ = surface.ray_cast(self.at(a, b, -12), self.look)
        assert spot, f'{a, b} misses the body'
        normal = Vector(gradient(body, np.array([spot]))[0])
        return spot, normal


def rounded(points, radii, steps=7):
    """Round the corners of an outline. Each corner has its own radius."""
    out, n = [], len(points)
    for i, p in enumerate(points):
        r = radii[i] if isinstance(radii, (list, tuple)) else radii
        p, a, b = Vector(p), Vector(points[i - 1]), Vector(points[(i + 1) % n])
        a, b = a - p, b - p
        r = min(r, a.length * .49, b.length * .49)
        a, b = p + a.normalized() * r, p + b.normalized() * r
        out += [a.lerp(p, t).lerp(p.lerp(b, t), t) for t in (k / steps for k in range(steps + 1))] if r else [p]
    return out


def dense(points, step=lod(.12, .26), closed=True):
    out = []
    for a, b in zip(points, points[1:] + (points[:1] if closed else [])):
        n = max(1, round((b - a).length / step))
        out += [a.lerp(b, k / n) for k in range(n)]
    return out if closed else out + [points[-1]]


def ribbon(name, spots, mat, width, lift=lod(.014, .025), closed=True):
    """A flat strip on the surface, for panel gaps and vents."""
    verts, n = [], len(spots)
    for i, (p, normal) in enumerate(spots):
        before = spots[i - 1][0] if closed or i else p
        after = spots[(i + 1) % n][0] if closed or i < n - 1 else p
        aside = (after - before).cross(normal).normalized() * width / 2
        verts += [p + aside + normal * lift, p - aside + normal * lift]
    faces = [(2 * i, 2 * i + 1, 2 * j + 1, 2 * j) for i in range(n if closed else n - 1) for j in [(i + 1) % n]]
    return new_object(name, verts, faces, mat)


def rod(name, points, radius, mat, closed=False, sides=8):
    """A round bar through the points, without twist."""
    sides = lod(sides, max(5, sides // 2))
    n, verts, up = len(points), [], None
    points = [Vector(p) for p in points]
    for i, p in enumerate(points):
        along = points[(i + 1) % n if closed else min(i + 1, n - 1)] - points[i - 1 if closed else max(i - 1, 0)]
        up = (up or along.orthogonal())
        up = (up - along * (up.dot(along) / along.length_squared)).normalized()
        out = along.cross(up).normalized()
        verts += [p + (up * cos(tau * k / sides) + out * sin(tau * k / sides)) * radius for k in range(sides)]
    faces = [(i * sides + k, i * sides + (k + 1) % sides, j * sides + (k + 1) % sides, j * sides + k)
             for i in range(n if closed else n - 1) for j in [(i + 1) % n] for k in range(sides)]
    if not closed:
        faces += [tuple(range(sides))[::-1], tuple(range((n - 1) * sides, n * sides))]
    return new_object(name, verts, faces, mat)


def pane(name, outline, frame, mat, inset=.07, thick=.055, step=lod(.42, .7)):
    """A bent sheet of glass behind the surface, cut to a flat outline."""
    rim = dense([Vector(p) for p in outline], lod(.2, .45))
    xs, ys = [p.x for p in rim], [p.y for p in rim]
    loop = np.array([tuple(p) for p in rim])
    grid = np.array([(a, b) for a in np.arange(min(xs), max(xs), step) for b in np.arange(min(ys), max(ys), step)])
    grid = grid[polygon_distance(grid, loop) < -.12] if len(grid) else []
    flat = rim + [Vector(p) for p in grid]
    count = len(rim)
    faces = delaunay_2d_cdt(flat, [], [list(range(count))], 1, 1e-5)[2]
    hits = [frame.hit(*p) for p in flat]
    verts = [p - n * inset for p, n in hits] + [p - n * (inset + thick) for p, n in hits]
    total = len(flat)
    # Delaunay faces turn counterclockwise on the drawing plane, which faces away from the body.
    faces = [tuple(f) for f in faces] + [tuple(i + total for i in reversed(f)) for f in faces]
    faces += [(i, i + total, (i + 1) % count + total, (i + 1) % count) for i in range(count)]
    obj = new_object(name, verts, faces, mat)
    tidy(obj)
    return obj


def tidy(obj, angle=.6):
    """Turn every face outwards and keep sharp edges sharp."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.set_sharp_from_angle(angle=angle)
    return obj


def prism(outline, frame, near, far):
    """A block with a flat outline, used to cut the body."""
    n = len(outline)
    verts = [frame.at(*p, depth) for depth in (near, far) for p in outline]
    faces = [tuple(range(n)), tuple(range(n, 2 * n))[::-1]]
    faces += [(i, i + n, (i + 1) % n + n, (i + 1) % n) for i in range(n)]
    return tidy(new_object('Cutter', verts, faces, paint))


def lathe(name, profile, mat, steps=48, matrix=Matrix()):
    """Turn (distance along Y, radius) pairs around the Y axis."""
    steps = lod(steps, max(8, steps // 2))
    verts = [matrix @ Vector((r * cos(tau * i / steps), d, r * sin(tau * i / steps))) for d, r in profile for i in range(steps)]
    faces = [(j * steps + i, j * steps + (i + 1) % steps, (j + 1) * steps + (i + 1) % steps, (j + 1) * steps + i)
             for j in range(len(profile) - 1) for i in range(steps)]
    return tidy(new_object(name, verts, faces, mat))


def block(name, size, at, mat, bevel=.1, matrix=Matrix(), segments=lod(3, 1)):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        v.co = Vector(v.co[k] * size[k] for k in range(3))
    bmesh.ops.bevel(bm, geom=bm.edges, offset=bevel, segments=segments, profile=.5, affect='EDGES')
    data = bpy.data.meshes.new(name)
    bm.to_mesh(data)
    bm.free()
    data.materials.append(mat)
    data.transform(Matrix.Translation(at) @ matrix)
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    data.polygons.foreach_set('use_smooth', [True] * len(data.polygons))
    data.set_sharp_from_angle(angle=.7)
    return obj


def lettering(text, size, matrix, mat, depth=.012):
    bpy.ops.object.text_add()
    obj = bpy.context.object
    obj.data.body, obj.data.size, obj.data.extrude = text, size, depth
    obj.data.font = bpy.data.fonts.load('/System/Library/Fonts/Supplemental/DIN Condensed Bold.ttf', check_existing=True)
    obj.data.align_x = obj.data.align_y = 'CENTER'
    obj.data.resolution_u = lod(3, 1)
    bpy.ops.object.convert(target='MESH')
    obj.data.transform(matrix)
    obj.data.materials.append(mat)
    return obj


parts = {}


def part(group, *objects):
    parts.setdefault(group, []).extend(objects)


# The painted casting: a hollow shell, open underneath.
def hollow(p):
    q = p.copy()
    q[:, 2] = np.maximum(q[:, 2], 1.7)
    return np.maximum(body(q) + .19, .3 - p[:, 2])


# The game bends this skin at run time, so there it has an even mesh.
shell = solid('Body', body, paint, lod(.07, .24), lod(15000, 1e9))
surface = BVHTree.FromObject(shell, bpy.context.evaluated_depsgraph_get())
cut(shell, solid('Hollow', hollow, paint, lod(.1, .45), lod(4000, 1e9)))

left = Frame((0, 0, 0), (-1, 0, 0), (0, 0, 1))
right = Frame((0, 0, 0), (1, 0, 0), (0, 0, 1))
front = Frame((2.95, 0, 4.76), (0, 1, 0), (-.655, 0, .755))
back = Frame((-5.56, 0, 4.36), (0, -1, 0), (.63, 0, .777))
nose = Frame((0, 0, 0), (0, 1, 0), (0, 0, 1))
tail = Frame((0, 0, 0), (0, -1, 0), (0, 0, 1))

def facing(p, normal, up=(0, 0, 1)):
    """A matrix whose Z axis follows the normal and whose Y axis points up."""
    z = normal.normalized()
    x = Vector(up).cross(z).normalized()
    return Matrix.Translation(p) @ Matrix((x, z.cross(x), z)).transposed().to_4x4()


onto_z = Matrix.Rotation(pi / 2, 4, 'X')  # lathe's Y axis to Z


def headlamp(s):
    """Headlamps look a little further ahead than the curved wing they sit on."""
    p, n = nose.hit(s * 2.18, 3.02)
    return facing(p + Vector((-.1, 0, 0)), (n + Vector((.35, 0, 0))).normalized()) @ onto_z


def reflector(matrix, radius=.44, flutes=lod(15, 13)):
    """A silver bowl, pleated upright the way the ribs of a headlamp glass break it up."""
    verts, faces, rows = [], [], lod(16, 8)
    for i in range(2 * flutes + 1):
        x = radius * .999 * (i / flutes - 1)
        half = (radius * radius - x * x) ** .5
        for j in range(rows + 1):
            z = half * (2 * j / rows - 1)
            r = min(1, (x * x + z * z) ** .5 / radius)
            # The pleats fade out towards the rim, which has to meet the ring.
            verts.append(matrix @ Vector((x, -.3 + .47 * r ** 2.2 + (i % 2) * .035 * (1 - r ** 6), z)))
    for i in range(2 * flutes):
        for j in range(rows):
            a = i * (rows + 1) + j
            faces.append((a, a + 1, a + rows + 2, a + rows + 1))
    obj = new_object('Reflector', verts, faces, mirror)
    obj.data.set_sharp_from_angle(angle=.2)
    return obj


door_window = rounded([(-1.46, 4.44), (-1.46, 5.98), (1.12, 5.98), (2.1, 4.78), (2.1, 4.44)], [.2, .22, .22, .22, .14])
rear_window = rounded([(-4.5, 4.4), (-4.12, 5.05), (-3.35, 5.72), (-2.55, 5.98), (-1.96, 5.98), (-1.96, 4.4)], [.2, .5, .6, .4, .2, .2])
screen = rounded([(-2.36, .2), (-2.17, 1.86), (2.17, 1.86), (2.36, .2)], [.42, .4, .4, .42], 9)
heater = rounded([(-1.78, .36), (-1.58, 1.72), (1.58, 1.72), (1.78, .36)], [.4, .4, .4, .4], 9)


def mirrored(outline):
    return [Vector((-p.x, p.y)) for p in outline]


windows = {'Windscreen': (screen, front), 'Rear screen': (heater, back)}
for name, outline in [('Door window', door_window), ('Quarter window', rear_window)]:
    windows[name + ' right'] = outline, right
    windows[name + ' left'] = mirrored(outline), left
for name, (outline, frame) in windows.items():
    near, far = (-4, -1.2) if frame in (left, right) else (-2, 1.1)
    cut(shell, prism(outline, frame, near, far))
    trim = [p + n * .012 for p, n in (frame.hit(*q) for q in dense(outline))]
    part('trim', rod(name + ' trim', trim, .062, rubber if 'Quarter' in name or 'Rear' in name else chrome, closed=True))
for wx, wz in wheels:
    for frame, s in [(right, 1), (left, -1)]:
        arch = [Vector((s * wx + arch_radius * cos(tau * k / 64), wz + .02 + arch_radius * sin(tau * k / 64))) for k in range(64)]
        cut(shell, prism(arch, frame, -4.5, -1.95))
        # A dark housing keeps the inside of the casting out of sight.
        # It stops short of the corner under the bumper, where the body tucks in.
        angles = [pi * ((.2 if wx > 0 else .02) + .78 * k / 24) for k in range(25)]
        rim = [(wx + 1.58 * cos(a), wz + 1.58 * sin(a)) for a in angles]
        # It reaches into the skin of the body, or the seats would show through the gap.
        reach = np.linspace(2.6, 3.4, 81)
        edge = [max(y for y, d in zip(reach, body(np.array([(x, y, z) for y in reach]))) if d < -.03) for x, z in rim]
        rows = [Vector((x, -s * y, z)) for side in ([1.92] * 25, edge) for (x, z), y in zip(rim, side)]
        faces = [(k, k + 1, k + 26, k + 25) for k in range(24)] + [tuple(range(25))]
        part('interior', new_object('Wheel housing', rows, faces, black))
for s in (-1, 1):
    # Each lamp has a polished bowl, sunk into the wing.
    cut(shell, tidy(rod('Cutter', [headlamp(s) @ Vector((0, d, 0)) for d in (-.6, .6)], .43, paint, sides=48)))
part('body', shell)

# The painted outside takes its shading from the field. The cuts and the inside stay crisp.
data = shell.data
co = np.empty(len(data.vertices) * 3)
data.vertices.foreach_get('co', co)
co = co.reshape(-1, 3)
outside, normals = np.abs(body(co)) < .012, gradient(body, co)
loop_normals = np.zeros((len(data.loops), 3))
for f in data.polygons:
    outer = all(outside[v] for v in f.vertices) and Vector(normals[f.vertices[0]]).dot(f.normal) > .5
    for i, v in zip(f.loop_indices, f.vertices):
        loop_normals[i] = normals[v] if outer else f.normal
data.normals_split_custom_set(loop_normals)

# Panel gaps.
door = rounded([(-1.84, 1.5), (-1.84, 6.2), (1.0, 6.2), (2.5, 4.62), (2.88, 4.0), (2.88, 1.5)], [.42, .3, .35, .5, .5, .42])
for frame, outline in [(right, door), (left, mirrored(door))]:
    part('body', ribbon('Door gap', [frame.hit(*p) for p in dense(outline)], seam, .05))


def ring(center, across, up, start, stop, steps):
    """Where rays that turn around a point inside the body come out."""
    out = []
    for k in range(steps + 1):
        a = start + (stop - start) * k / steps
        ray = (Vector(across) * cos(a) + Vector(up) * sin(a)).normalized()
        spot = surface.ray_cast(Vector(center) + ray * 12, -ray)[0]
        out.append((spot, Vector(gradient(body, np.array([spot]))[0])))
    return out


bonnet = 3.66
nose_gap = ring((3.16, 0, bonnet), (1, 0, 0), (0, 1, 0), -pi / 2, pi / 2, 72)
cowl_gap = ring((3.16, 0, bonnet), (0, 1, 0), (0, 0, 1), 0, pi, 48)
part('body', ribbon('Bonnet gap', nose_gap, seam, .05, closed=False), ribbon('Cowl gap', cowl_gap, seam, .05, closed=False))
lid = rounded([(-2.0, 1.75), (-1.62, 4.02), (1.62, 4.02), (2.0, 1.75)], [.3, .35, .35, .3])
part('body', ribbon('Engine lid gap', [tail.hit(*p) for p in dense(lid)], seam, .05))
for s in (-1, 1):
    for k in range(6):
        z, half = 3.72 - .115 * k, .47
        part('body', ribbon('Vent', [tail.hit(s * .86 + half * t, z) for t in np.linspace(-1, 1, 7)], seam, .06, closed=False))

# Chrome: bumpers, handles, wipers, badge, sill strips.


def bumper(frame, height, half, wrap, gap, bends=lod(40, 16)):
    line = [(-half + 2 * half * k / bends, height) for k in range(bends + 1)]
    points = []
    for a, b in line:
        p, n = frame.hit(a, b)
        points.append(p + Vector((n.x, n.y, 0)).normalized() * gap)
    # Each end runs a little way along the side.
    for end, order in [(0, 1), (-1, -1)]:
        tip = points[end].copy()
        away = 1 if frame is tail else -1
        extra = [Vector((tip.x + away * wrap * t, tip.y * (1 + .035 * t), tip.z)) for t in (.33, .66, 1)]
        points = extra[::-1] + points if order == 1 else points + extra
    verts, faces, n, section = [], [], len(points), lod(14, 8)
    for i, p in enumerate(points):
        along = (points[min(i + 1, n - 1)] - points[max(i - 1, 0)]).normalized()
        out = along.cross(Vector((0, 0, 1)))
        out = -out if out.dot(p - Vector((0, 0, p.z))) < 0 else out
        shrink = .55 if i in (0, n - 1) else 1
        verts += [p + out * .1 * cos(tau * k / section) + Vector((0, 0, .21 * shrink * sin(tau * k / section))) for k in range(section)]
    faces = [(i * section + k, i * section + (k + 1) % section, (i + 1) * section + (k + 1) % section, (i + 1) * section + k)
             for i in range(n - 1) for k in range(section)]
    faces += [tuple(range(section)), tuple(range((n - 1) * section, n * section))]
    return tidy(new_object('Bumper', verts, faces, chrome), 1)


part('trim', bumper(nose, 2.02, 2.45, .5, .2), bumper(tail, 1.92, 2.4, .5, .2))
for frame, s in [(nose, 1), (tail, 1)]:
    for y in (-1.15, 1.15):
        p, n = frame.hit(y, 1.98)
        part('trim', block('Overrider', (.3, .22, .62), p + Vector((n.x, n.y, 0)).normalized() * .32, chrome, .09))


for s in (-1, 1):
    aim = headlamp(s)
    part('trim', lathe('Lamp rim', [(-.35, .4), (.16, .5), (.23, .52), (.27, .5), (.27, .44), (.2, .42)], chrome, 40, aim))
    # A bulb with a chrome shield in front of it.
    part('lamps', reflector(aim), lathe('Bulb', [(-.3, .06), (-.12, .13), (-.02, .13), (.02, .1)], bulb, 24, aim),
         lathe('Shield', [(0, .1), (.03, .1), (.06, .07), (.07, .005)], chrome, 24, aim),
         lathe('Headlamp', [(.18, .43), (.24, .42), (.29, .34), (.33, .22), (.345, .1), (.348, .005)], lens, 40, aim))
    p, n = nose.hit(s * 2.16, 2.42)
    aim = facing(p, (n + Vector((1, 0, 0))).normalized()) @ onto_z
    part('lamps', lathe('Side lamp', [(-.1, .19), (.05, .19), (.1, .15), (.12, .005)], amber, 24, aim))
    frame = right if s < 0 else left
    away = 1 if frame is right else -1
    p, n = frame.hit(away * 5.35, 3.3)
    part('lamps', lathe('Repeater', [(-.05, .1), (.04, .1), (.07, .005)], amber, 16, facing(p, n) @ onto_z))
    p, n = tail.hit(s * 2.42, 2.72)
    spot = facing(p, n)
    part('trim', block('Lamp frame', (.52, 1.02, .16), (0, 0, 0), chrome, .07))
    parts['trim'][-1].data.transform(spot)
    for size, y, mat in [(.56, -.17, ruby), (.3, .29, amber)]:
        part('lamps', block('Tail lamp', (.4, size, .16), (0, y, .06), mat, .06))
        parts['lamps'][-1].data.transform(spot)
    p, n = frame.hit(away * -1.35, 3.88)
    spot = facing(p, n)
    part('trim', block('Door handle', (.62, .1, .1), (0, 0, .16), chrome, .045), block('Handle foot', (.12, .13, .16), (-.2, 0, .06), chrome, .04))
    for obj in parts['trim'][-2:]:
        obj.data.transform(spot)
    # The bar between the wind-down window and the swivelling quarter light.
    part('trim', rod('Window bar', [frame.hit(away * x, z)[0] - frame.hit(away * x, z)[1] * .05 for x, z in [(.74, 4.44), (.74, 5.2), (.74, 5.96)]], .05, chrome))
    sill = [frame.hit(away * x, 1.24) for x in np.linspace(-2.85, 2.85, 24)]
    part('trim', rod('Sill strip', [q + m * .03 for q, m in sill], .055, chrome))
    # A round mirror on the door.
    p, n = frame.hit(away * 2.35, 4.42)
    tip = p + Vector((.1, n.y * .42, .4))
    part('trim', rod('Mirror stem', [p, p + n * .2, tip], .035, chrome),
         lathe('Mirror', [(-.12, .005), (-.1, .13), (-.03, .2), (.02, .215), (.035, .2), (.03, .005)], chrome, 28,
               facing(tip, Vector((-1, -.12 * n.y, 0))) @ onto_z))
    # Wipers rest on the glass.
    arm = [front.hit(s * .9 + a, b) for a, b in [(.5, .06), (.3, .33), (.02, .66)]]
    blade = [front.hit(s * .9 + a, b) for a, b in [(.42, .3), (.02, .66), (-.42, 1.02)]]
    part('trim', rod('Wiper arm', [q + m * .08 for q, m in arm], .024, chrome), rod('Wiper', [q + m * .05 for q, m in blade], .028, rubber))

p, n = nose.hit(0, 3.02)
part('trim', lathe('Badge', [(-.03, .25), (.05, .25), (.07, .22), (.06, .19), (.06, .005)], chrome, 32, facing(p, n) @ onto_z),
     lettering('PL', .27, facing(p + n * .07, n), black))
part('trim', rod('Bonnet strip', [q + m * .02 for q, m in ring((4.4, 0, 3.2), (1, 0, 0), (0, 0, 1), .33, 2.02, 30)], .04, chrome))
for frame, y, height in [(nose, 0, 1.52), (tail, 0, 2.62)]:
    p, n = frame.hit(0, height)
    if frame is nose:
        p, n = p + Vector((.18, 0, -.12)), Vector((1, 0, 0))
    spot = facing(p, n)
    part('trim', block('Plate', (1.7, .44, .07), (0, 0, .05), cream, .03), lettering('PR·355', .44, Matrix.Translation((0, -.03, .088)), black))
    for obj in parts['trim'][-2:]:
        obj.data.transform(spot)
p, n = tail.hit(0, 3.02)
part('trim', block('Plate lamp', (.62, .16, .2), (0, 0, .06), chrome, .07))
parts['trim'][-1].data.transform(facing(p, n))

# ---- Under the body --------------------------------------------------------------------------------------------------
floor_plan = [(-6.4, 1.7), (-6.1, 1.95), (-2.95, 1.95), (-2.95, 2.72), (2.95, 2.72), (2.95, 1.95), (5.55, 1.95), (5.9, 1.7)]
floor_plan = rounded(floor_plan + [(x, -y) for x, y in reversed(floor_plan)], .12, 3)
below = Frame((0, 0, 0), (1, 0, 0), (0, -1, 0))  # Looks up from the bench.
assert below.look.z > .99
base = prism([Vector((p.x, -p.y)) for p in floor_plan], below, .97, 1.15)
base.name = 'Base plate'
base.data.materials[0] = steel
part('chassis', base)
under = Matrix.Rotation(pi, 4, 'X')
part('chassis', lettering('PRESS LAB', .9, Matrix.Translation((0, .55, .96)) @ under, black, .02),
     lettering('CITY CAR   1:20', .5, Matrix.Translation((0, -.45, .96)) @ under, black, .02))
for x in (-2.35, 2.35):
    part('chassis', lathe('Rivet', [(-.12, .005), (-.1, .16), (-.04, .24), (.05, .26)], steel, 24, Matrix.Translation((x, 0, .96)) @ onto_z.inverted() @ Matrix.Rotation(pi, 4, 'X')))
for wx, wz in wheels:
    part('chassis', rod('Axle', [(wx, -2.9, wheel_radius), (wx, 2.9, wheel_radius)], .11, steel, sides=16))
    # The spring wire that carries the car. It bends before the casting takes any load.
    wire = [(wx + 1.15 * t, y, wheel_radius - .01 - .09 * t * t) for t in np.linspace(-1, 1, 15) for y in [0]]
    for y in (-1.5, 1.5):
        part('chassis', rod('Spring', [(a, y, c) for a, _, c in wire], .065, chrome))

# One red moulding: floor, seats and dashboard.
part('interior', block('Floor', (5.6, 4.9, .12), (-.1, 0, 1.24), vinyl, .04), block('Parcel shelf', (1.5, 4.4, .14), (-4.4, 0, 3.75), black, .05),
     block('Bulkhead', (.12, 4.7, 2.5), (2.9, 0, 2.45), black, .04))


def seat(x, y, width):
    lean = Matrix.Rotation(-.2, 4, 'Y')
    part('interior', block('Cushion', (1.55, width, .62), (x, y, 1.75), vinyl, .2),
         block('Backrest', (.42, width, 2.1), (x - .92, y, 2.95), vinyl, .18, lean))
    # Moulded ribs, a little proud of the front of the backrest.
    for k in range(5):
        rib = block('Rib', (.12, width / 7.5, 1.45), (.2, (k - 2) * width / 6, .06), vinyl, .055)
        rib.data.transform(Matrix.Translation((x - .92, y, 2.95)) @ lean)
        part('interior', rib)

for y in (-1.22, 1.22):
    seat(.75, y, 1.75)
seat(-2.55, 0, 4.3)
part('interior', block('Dashboard', (.5, 4.7, .62), (2.78, 0, 3.95), vinyl, .18))
wheel_at = facing((2.0, 1.22, 3.72), Vector((-.8, 0, .6)))
part('interior', rod('Steering wheel', [wheel_at @ Vector((.62 * cos(tau * k / 32), .62 * sin(tau * k / 32), 0)) for k in range(32)], .055, cream, True),
     rod('Column', [wheel_at @ Vector((0, 0, .04)), wheel_at @ Vector((0, 0, -.95))], .08, black),
     rod('Spoke', [wheel_at @ Vector((-.6, 0, 0)), wheel_at @ Vector((.6, 0, 0))], .04, black))

# ---- Wheels ----------------------------------------------------------------------------------------------------------
tyre = [(-.3, .86), (-.41, .93), (-.46, 1.06), (-.43, 1.2), (-.36, 1.29), (-.3, 1.318)]
for groove in (-.18, 0, .18):
    tyre += [(groove - .05, wheel_radius), (groove - .03, wheel_radius - .05), (groove + .03, wheel_radius - .05), (groove + .05, wheel_radius)]
tyre += [(-d, r) for d, r in reversed(tyre[:6])]
rim = [(.3, .87), (.4, .89), (.42, .85), (.33, .8), (.27, .72), (.27, .5)]
cap = [(.25, .6), (.36, .56), (.42, .47), (.44, .33), (.5, .28), (.53, .16), (.535, .005)]
for wx, _ in wheels:
    for s in (-1, 1):
        turn = Matrix.Translation((wx, s * 2.6, wheel_radius)) @ (Matrix() if s > 0 else Matrix.Rotation(pi, 4, 'Z'))
        group = f"wheel {'front' if wx > 0 else 'rear'} {'left' if s > 0 else 'right'}"
        part(group, lathe('Tyre', tyre, rubber, 56, turn), lathe('Rim', rim, cream, 48, turn), lathe('Hub cap', cap, chrome, 48, turn),
             lathe('Back', [(-.3, .87), (-.24, .84), (-.24, .11)], black, 32, turn))

# ---- Glass, broken along the lines it will shatter on ----------------------------------------------------------------


def clip(polygon, normal, offset):
    out = []
    for a, b in zip(polygon, polygon[1:] + polygon[:1]):
        da, db = a.dot(normal) - offset, b.dot(normal) - offset
        if da <= 0:
            out.append(a)
        if (da < 0) != (db < 0) and da != db:
            out.append(a.lerp(b, da / (da - db)))
    return out


def shards(outline, count):
    """Long splinters around a point of impact, clipped to the outline. The outline is convex apart from soft corners."""
    middle = sum(outline, Vector((0, 0))) / len(outline)
    width = max(p.x for p in outline) - min(p.x for p in outline)
    height = max(p.y for p in outline) - min(p.y for p in outline)
    sites = []
    while len(sites) < count:
        a, r = rng.uniform(0, tau), rng.uniform(.15, .5)
        p = middle + Vector((cos(a) * r * width, sin(a) * r * height))
        if all((p - q).length > .5 * (width * height / count) ** .5 for q in sites):
            sites.append(p)
    pieces = []
    for p in sites:
        polygon = list(outline)
        for q in sites:
            if q is not p and polygon:
                polygon = clip(polygon, (q - p).normalized(), (q - p).normalized().dot((p + q) / 2))
        if len(polygon) > 2:
            pieces.append(polygon)
    return pieces


wrecked = os.getenv('STATE') == 'crushed'
splinters = []
for name, (outline, frame) in windows.items():
    # The glass reaches a little way behind the frame.
    middle = sum(outline, Vector((0, 0))) / len(outline)
    grown = [p + (p - middle).normalized() * .05 for p in outline]
    if wrecked or GAME:
        for k, polygon in enumerate(shards(grown, 7 if 'screen' in name.lower() else 5)):
            part('shards', pane(f'{name} {k}', polygon, frame, glass))
            splinters.append((polygon, frame))
    if not wrecked:
        part('glass', pane(name, grown, frame, glass))

# ---- The crush -------------------------------------------------------------------------------------------------------


def crushed(p):
    """Where a point of the casting ends up under the flat plate: roof at the beltline, floor folded between the axles."""
    x, y, z = p
    belt, top = 4.3, 6.65
    if z > belt:
        t = (z - belt) / (top - belt)
        # The pillars bow out and the roof settles into the cabin, deepest in the middle.
        inner = max(0, 1 - (abs(y) / 2.5) ** 2) * max(0, 1 - ((x + 1.2) / 3.6) ** 2)
        y *= 1 + .16 * sin(pi * min(t, 1)) * (1 - inner * .5)
        z = belt + (z - belt) * .17 - .62 * inner * t + .1 * sin(2.3 * x + 1.4 * y) * t
    else:
        # The flanks bulge as the doors shorten.
        t = max(0, (z - 1) / (belt - 1))
        y *= 1 + .05 * sin(pi * t) * max(0, 1 - (x / 3.4) ** 2)
        z -= .28 * t * max(0, 1 - (x / 4.2) ** 2)
    # A crease between the axles.
    bend, hinge = .17, .15
    side = abs(x - hinge)
    soft = (side * side + .12) ** .5 - .12 ** .5
    return Vector((hinge + (x - hinge) * cos(bend) - (1 if x > hinge else -1) * (z - 1) * sin(bend) * min(1, side / .8), y, z + soft * sin(bend) - 1))


if wrecked:
    for group in ('body', 'trim', 'lamps', 'interior', 'chassis'):
        for obj in parts[group]:
            if obj.name.startswith(('Axle', 'Spring')):
                obj.hide_render = True
            if group == 'body':
                modify(obj, 'SUBSURF', subdivision_type='SIMPLE', levels=1) if len(obj.data.polygons) < 4000 else None
            for v in obj.data.vertices:
                v.co = crushed(v.co) + Vector((0, 0, .12))
    resting = {'wheel front left': ((6.1, 4.6, .46), 0), 'wheel front right': ((4.7, -5.3, .46), 1),
               'wheel rear left': ((-5.4, 4.9, 1.33), 2), 'wheel rear right': ((-6.4, -4.7, .46), 3)}
    for group, (at, k) in resting.items():
        home = Vector((4.6 if 'front' in group else -4.6, 2.6 if 'left' in group else -2.6, wheel_radius))
        flat = Matrix.Rotation((pi / 2 if 'left' in group else -pi / 2), 4, 'X') if at[2] < 1 else Matrix.Rotation(.7, 4, 'Z')
        for obj in parts[group]:
            obj.data.transform(Matrix.Translation(at) @ Matrix.Rotation(k * 1.1, 4, 'Z') @ flat @ Matrix.Translation(-home))
    for obj in parts['shards']:
        center = sum((v.co for v in obj.data.vertices), Vector()) / len(obj.data.vertices)
        side = Vector((center.x * .3, center.y, 0)).normalized() if abs(center.y) > 1.5 else Vector((center.x, rng.uniform(-2, 2), 0)).normalized()
        normal = min(obj.data.polygons, key=lambda f: -f.area).normal
        lie = normal.rotation_difference(Vector((0, 0, 1))).to_matrix().to_4x4()
        target = Vector((center.x * 1.05, center.y, 0)) + side * rng.uniform(1.2, 4.2)
        target.y += (1 if target.y > 0 else -1) * max(0, 3.8 - abs(target.y)) if abs(target.x) < 7.4 else 0
        obj.data.transform(Matrix.Translation(target + Vector((0, 0, .06))) @ Matrix.Rotation(rng.uniform(0, tau), 4, 'Z')
                           @ Matrix.Rotation(rng.uniform(-.05, .05), 4, 'X') @ lie @ Matrix.Translation(-center))

count = {group: sum(len(f.vertices) - 2 for o in objects for f in o.data.polygons) for group, objects in parts.items()}
print('triangles', sum(count.values()), count)

# ---- Game export -----------------------------------------------------------------------------------------------------
UNIT = 11.7  # Centimetres of the toy in one game unit.
BELT = 4.3
STATIONS = [-3, -2, -1, 0, 1, 2, 3]  # The floor can fold at any but the outer two.
ROOF = [-5.2, -3.5, -2, -1, 0, 1, 2, 3], [-2.25, -.8, .8, 2.25]


def swatches(mats):
    """One material for all the plain finishes. Each face points at the swatch of its own."""
    size, step = 64, 8
    color, orm = np.ones((size, size, 4), np.float32), np.ones((size, size, 4), np.float32)
    spots = {}
    for i, mat in enumerate(mats):
        shader = mat.node_tree.nodes['Principled BSDF'].inputs
        x, y = i % 8 * step, i // 8 * step
        value = np.array(shader['Base Color'].default_value[:3])
        color[y:y + step, x:x + step, :3] = np.where(value < .0031308, 12.92 * value, 1.055 * value ** (1 / 2.4) - .055)
        orm[y:y + step, x:x + step, 1:3] = shader['Roughness'].default_value, shader['Metallic'].default_value
        spots[mat.name] = (x + step / 2) / size, (y + step / 2) / size
    mat = bpy.data.materials.new('Fittings')
    mat.use_nodes = True
    nodes, wire = mat.node_tree.nodes, mat.node_tree.links.new
    shader, split = nodes['Principled BSDF'], nodes.new('ShaderNodeSeparateColor')
    for name, pixels, space, socket in (('toy-car-color', color, 'sRGB', shader.inputs['Base Color']),
                                        ('toy-car-finish', orm, 'Non-Color', split.inputs['Color'])):
        image = bpy.data.images.new(name, size, size)
        image.colorspace_settings.name = space
        image.pixels.foreach_set(pixels.ravel())
        image.pack()
        node = nodes.new('ShaderNodeTexImage')
        node.image = image
        wire(node.outputs['Color'], socket)
    wire(split.outputs['Green'], shader.inputs['Roughness'])
    wire(split.outputs['Blue'], shader.inputs['Metallic'])
    return mat, spots


def half_width(x, z):
    spot = surface.ray_cast(Vector((x, 9, z)), Vector((0, -1, 0)))[0]
    return spot.y if spot else 0


def height(x, y):
    spot = surface.ray_cast(Vector((x, y, 9)), Vector((0, 0, -1)))[0]
    return float(spot.z) if spot else BELT


def section(x, levels, limit=9):
    """Corners of the body at one station, from the measured surface."""
    return [(x, s * min(limit, half_width(x, z)), z) for z in levels for s in (-1, 1)]


def end_block(xs, low, tip):
    """The stiff structure ahead of or behind the cabin: narrow between the wheels, a little wider above them. The wheels have to get out from under it."""
    arch = 3.25
    narrow = [q for x in xs for q in section(x, (1.05, arch), 2)] + [(tip, s * 1.9, z) for s in (-1, 1) for z in (low - .2, low + .2)]
    wide = [q for x in xs for q in section(x, (arch, max(arch + .1, min(BELT, height(x, 0) - .08))), 2.3)]
    return [narrow, wide]


def export_game():
    """The pieces in order: the car without wheels and glass, four wheels, the whole panes, then their splinters."""
    names = ['wheel front left', 'wheel front right', 'wheel rear left', 'wheel rear right']
    pieces = [[o for g in ('body', 'trim', 'lamps', 'interior', 'chassis') for o in parts[g]], *(parts[n] for n in names),
              parts['glass'], *([o] for o in parts['shards'])]
    own = [paint, glass, lens]
    for mat in own:
        mat.use_backface_culling = True
    fittings, spots = swatches([m for m in (chrome, rubber, black, vinyl, cream, steel, ruby, amber, mirror, bulb)])
    corners = np.array([v.co for group in pieces for o in group for v in o.data.vertices])
    lo, hi = corners.min(0), corners.max(0)
    frame = Matrix.Scale(1 / UNIT, 4) @ Matrix.Translation(-Vector((lo + hi) / 2))
    axes = lambda p: [round(float(v), 5) for v in (p[0], p[2], -p[1])]
    at = lambda p: axes(frame @ Vector(p))
    flat = lambda points: [v for p in points for v in at(p)]
    data = dict(size=axes(((hi[0] - lo[0]) / UNIT, (lo[1] - hi[1]) / UNIT, (hi[2] - lo[2]) / UNIT)),
                unit=round(1 / UNIT, 6), belt=at((0, 0, BELT))[1], floor=at((0, 0, .97))[1],
                stations=[at((x, 0, 0))[0] for x in STATIONS],
                sections=[flat(section(x, (1.05, 1.9, 3.1, BELT))) for x in STATIONS],
                nose=[flat(b) for b in end_block((3, 4.6, 5.9, 6.5), 2.02, float(hi[0]))],
                tail=[flat(b) for b in end_block((-3, -4.6, -6.1, -7.0), 1.92, float(lo[0]))],
                # Behind the screens the cabin leaves room for the glass.
                roof=dict(x=[at((x, 0, 0))[0] for x in ROOF[0]], z=[at((0, y, 0))[2] for y in ROOF[1]],
                          top=[[at((0, 0, height(x, y) - (.3 if x >= 2 or x < -3.5 else 0)))[1] for y in ROOF[1]] for x in ROOF[0]]),
                wheels=dict(centers=[at((wx, s * 2.6, wheel_radius)) for wx in (4.6, -4.6) for s in (1, -1)],
                            radius=round(wheel_radius / UNIT, 5), half=round(.46 / UNIT, 5)),
                splinters=[])
    for polygon, look in splinters:
        kept = []
        for p in polygon:
            if not kept or min((p - q).length for q in kept) > .2:
                kept.append(p)
        # Real glass is too thin for the solver.
        hits = [look.hit(*p) for p in kept]
        points = [p - n * d for p, n in hits for d in (.02, .18)]
        middle = sum(points, Vector()) / len(points)
        data['splinters'].append(dict(center=at(middle), out=axes(sum((n for _, n in hits), Vector()).normalized()),
                                      vertices=[v for p in points for v in axes((p - middle) / UNIT)]))
    triangles = []
    for index, group in enumerate(pieces):
        for obj in group:
            mat = obj.data.materials[0]
            obj.data.transform(frame)
            layer = obj.data.uv_layers.get('UVMap') or obj.data.uv_layers.new(name='UVMap')
            if mat not in own:
                layer.data.foreach_set('uv', np.tile(spots[mat.name], len(layer.data)).astype(np.float32))
                obj.data.materials[0] = fittings
        bpy.ops.object.select_all(action='DESELECT')
        for obj in group:
            obj.select_set(True)
        bpy.context.view_layer.objects.active = obj = group[0]
        if len(group) > 1:
            bpy.ops.object.join()
        obj.name, obj['piece'] = f'Piece{index}', index
        triangles.append(sum(len(f.vertices) - 2 for f in obj.data.polygons))
    folder = Path(__file__).resolve().parents[2] / 'src/assets/models'
    (folder / 'toy-car.json').write_text(json.dumps(data, separators=(',', ':')) + '\n')
    bpy.ops.export_scene.gltf(filepath=str(folder / 'toy-car.glb'), export_format='GLB', export_extras=True, export_image_format='AUTO')
    print('pieces', len(pieces), 'triangles', sum(triangles), triangles[:6], data['size'])


if GAME:
    export_game()
    sys.exit()

# ---- Studio ----------------------------------------------------------------------------------------------------------
scene.render.engine = 'CYCLES'
scene.cycles.samples = int(os.getenv('SAMPLES', '48'))
scene.cycles.use_denoising = True
scene.render.resolution_percentage = int(os.getenv('SCALE', '100'))
scene.view_settings.look = 'AgX - Medium High Contrast'
scene.world = bpy.data.worlds.new('Studio')
scene.world.color = (.2, .23, .28)
sweep = [(-60, 0), (16, 0)] + [(16 + 12 * sin(a), 12 - 12 * cos(a)) for a in (pi / 2 * k / 16 for k in range(1, 17))] + [(28, 60)]
backdrop = new_object('Sweep', [(x, y, z) for y, z in sweep for x in (-90, 90)],
                      [(2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2) for i in range(len(sweep) - 1)], finish('Slate', (.1, .14, .19), .5))


def aim_at(obj, target):
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat('-Z', 'Y').to_euler()


rig = bpy.data.objects.new('Lights', None)
scene.collection.objects.link(rig)
for at, size, power, tint in [((-6, -13, 17), (15, 7), 3900, (1, .96, .9)), ((17, -9, 9), (4, 12), 1500, (.88, .94, 1)),
                              ((0, 3, 22), (18, 5), 2500, (1, 1, 1)), ((-19, 5, 9), (4, 13), 1700, (.9, .95, 1))]:
    bpy.ops.object.light_add(type='AREA', location=at)
    lamp = bpy.context.object
    lamp.data.shape = 'RECTANGLE'
    lamp.data.size, lamp.data.size_y = size
    lamp.data.energy, lamp.data.color = power, tint
    aim_at(lamp, (0, 0, 2))
    lamp.parent = rig
bpy.ops.object.camera_add()
camera = scene.camera = bpy.context.object


def shot(name, direction, target=(-.2, 0, 2.9), distance=41, lens=85, size=(1500, 1000)):
    """The set turns with the camera, so every view has the same light."""
    if os.getenv('VIEW') and name not in os.environ['VIEW'].split():
        return
    turn = atan2(direction[1], direction[0]) + pi / 2
    backdrop.rotation_euler.z = turn
    rig.rotation_euler = (0, 0, turn) if direction[2] > 0 else (pi, 0, turn + pi)
    camera.location = Vector(target) + Vector(direction).normalized() * distance
    aim_at(camera, target)
    camera.data.lens = lens
    scene.render.resolution_x, scene.render.resolution_y = size
    scene.render.filepath = str(output / f'{name}.png')
    bpy.ops.render.render(write_still=True)


if wrecked:
    shot('crushed', (.75, -1, .55), (0, -.6, 1), 54)
    shot('crushed-profile', (0, -1, .16), (0, 0, 1.6), 52)
else:
    shot('studio', (.8, -1, .42))
    shot('profile', (0, -1, .03), distance=46)
    shot('front', (1, 0, .12), distance=33)
    shot('rear', (-.85, -1, .5))
    shot('detail', (1, -.55, .3), (4.9, -.9, 2.7), 23)
    backdrop.hide_render = True
    shot('underside', (.45, -1, -.95), distance=48)
    backdrop.hide_render = False
    # Without the roof and the glass.
    for obj in parts['glass'] + [o for o in parts['trim'] if ' trim' in o.name or o.name.startswith(('Wiper', 'Window bar'))]:
        obj.hide_render = True
    for obj in parts['body']:
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        bmesh.ops.bisect_plane(bm, geom=[*bm.verts, *bm.edges, *bm.faces], plane_co=(0, 0, 4.42), plane_no=(0, 0, 1), clear_outer=True)
        bm.to_mesh(obj.data)
        bm.free()
    shot('cutaway', (.62, -1, .95))
