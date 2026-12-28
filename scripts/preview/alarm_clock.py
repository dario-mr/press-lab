"""Alarm clock studio studies. One Blender unit is 1 cm, and the clock stands 13 cm tall. Its face looks along -Y.

An original wind-up clock with two bells, without brand marks. Its proportions were measured on these photographs:
https://commons.wikimedia.org/wiki/File:Alarm_Clocks_20101107a.jpg (front, bells, handle, hammer and feet)
https://commons.wikimedia.org/wiki/File:Alarm_Clocks_20101105.jpg (bells and hammer from the side)
https://commons.wikimedia.org/wiki/File:Classic_alarm_clock_20180513.jpg (depth, bell posts and the lean on the rear rim)
https://commons.wikimedia.org/wiki/File:Clocks_001.JPG (dial with a small alarm dial)
https://commons.wikimedia.org/wiki/File:Réveil-matin_Bayard-arrière.jpg (keys, knobs and holes in the back)
https://commons.wikimedia.org/wiki/File:Deutsches_Uhrenmuseum_2117_(Junghans).jpg (movement)
https://commons.wikimedia.org/wiki/File:Alarm_clock_mainspring.JPG (mainspring)
No photograph, model or texture from them is used here. Needs rsvg-convert for the dial.

It renders to .previews/alarmclock/. STATE=cracked shows the first damage and STATE=crushed a finished crush. Set SAMPLES
and SCALE for quick proofs, and VIEW to a few of the names at the bottom. Append -- --export to write the lighter game
model and its measurements to src/assets/models/ instead.
"""
import json
import os
import subprocess
import sys
from math import acos, atan2, ceil, cos, hypot, pi, sin, tan, tau
from pathlib import Path
from random import Random

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

output = Path(__file__).resolve().parents[2] / '.previews/alarmclock'
output.mkdir(exist_ok=True, parents=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
rng = Random(1876)
state = os.getenv('STATE', '')
views = os.getenv('VIEW', '').split()
GAME = '--export' in sys.argv


def lod(studio, game):
    return game if GAME else studio



# ---- Materials -------------------------------------------------------------------------------------------------------


def finish(name, rgb, rough, metal=0.0, **inputs):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes['Principled BSDF']
    for key, value in {'Base Color': (*rgb, 1), 'Roughness': rough, 'Metallic': metal, **inputs}.items():
        shader.inputs[key].default_value = value
    return mat


def link(mat, out, into):
    mat.node_tree.links.new(out, into)


def clear(name, rgb, rough):
    """Glass that lets the light through to what lies behind it."""
    mat = finish(name, rgb, rough, **{'Transmission Weight': 1, 'IOR': 1.5})
    nodes = mat.node_tree.nodes
    mix, path, open_air = (nodes.new('ShaderNode' + kind) for kind in ('MixShader', 'LightPath', 'BsdfTransparent'))
    link(mat, path.outputs['Is Shadow Ray'], mix.inputs[0])
    link(mat, nodes['Principled BSDF'].outputs[0], mix.inputs[1])
    link(mat, open_air.outputs[0], mix.inputs[2])
    link(mat, mix.outputs[0], nodes['Material Output'].inputs['Surface'])
    return mat


# The bright workshop washes the paint out, so the game gets a deeper one.
enamel = finish('Jade enamel', lod((.10, .43, .35), (.02, .185, .14)), .3, **{'Coat Weight': .7, 'Coat Roughness': .04})
bare = finish('Inside of the case', (.42, .43, .42), .42, .9)
brass = finish('Polished brass', (.91, .65, .29), .17, 1)
gear_brass = finish('Wheel brass', (.76, .5, .17), .29, 1)
steel = finish('Steel', (.56, .57, .58), .25, 1)
plate = finish('Movement plate', (.5, .5, .49), .4, 1)
blued = finish('Blued spring steel', (.055, .065, .095), .27, .9)
black = finish('Black lacquer', (.008, .008, .009), .32)
red = finish('Red lacquer', (.52, .016, .012), .35)
hole = finish('Hole', (.004, .004, .004), .9)
card = finish('Cream', (.8, .72, .55), .5)
glass = clear('Glass', (.98, 1, .99), .01)
cut_glass = clear('Broken glass', (.86, .97, .94), .02)
crack_edge = finish('Broken edge', (.74, .88, .85), .35, **{'Coat Weight': 1})

# ---- Shapes ----------------------------------------------------------------------------------------------------------


def outline(corners, step=9.0):
    """A line of (radius, distance) corners. A third number rounds a corner off."""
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
        steps = max(lod(2, 1), ceil((pi - 2 * half) / lod(.16, .8)))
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


# Turned parts of the case lie along Y, from the face at the front to the keys at the back.
BACKWARDS = Matrix.Rotation(-pi / 2, 4, 'X')


def lathe(name, loop, mat, matrix=BACKWARDS, n=128):
    """Turns a closed loop of (radius, distance) around an axis."""
    n = lod(n, max(10, n * 3 // 8))
    k = len(loop)
    verts = [matrix @ Vector((r * cos(tau * i / n), r * sin(tau * i / n), d)) for i in range(n) for r, d in loop]
    faces = [(i * k + p, (i + 1) % n * k + p, (i + 1) % n * k + q, i * k + q)
             for i in range(n) for p in range(k) for q in [(p + 1) % k] if loop[p][0] or loop[q][0]]
    return soften(new_object(name, verts, faces, mat))


def along(start, towards):
    """Puts a turned part on a line."""
    return Matrix.Translation(start) @ Vector((0, 0, 1)).rotation_difference(Vector(towards)).to_matrix().to_4x4()


def pin(name, start, end, radius, mat, bevel=.03, n=32):
    start, end = Vector(start), Vector(end)
    tall = (end - start).length
    bevel = min(bevel, radius * .45, tall * .45)
    return lathe(name, outline([(0, 0), (radius, 0, bevel), (radius, tall, bevel), (0, tall)]), mat, along(start, end - start), n)


def stamped(name, loops, thickness, mat, matrix=Matrix(), bevel=.012):
    """A flat part cut from sheet. The first loop is its edge, and the others are holes."""
    bevel = lod(bevel, 0)
    curve = bpy.data.curves.new(name, 'CURVE')
    curve.dimensions, curve.fill_mode = '2D', 'BOTH'
    curve.extrude, curve.bevel_depth, curve.bevel_resolution, curve.offset = thickness / 2 - bevel, bevel, 1, -bevel
    for loop in loops:
        spline = curve.splines.new('POLY')
        spline.points.add(len(loop) - 1)
        spline.points.foreach_set('co', [c for x, y in loop for c in (x, y, 0, 1)])
        spline.use_cyclic_u = True
    temporary = bpy.data.objects.new(name, curve)
    scene.collection.objects.link(temporary)
    data = bpy.data.meshes.new_from_object(temporary.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(temporary, do_unlink=True)
    data.transform(matrix)
    data.materials.clear()
    data.materials.append(mat)
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    return soften(obj, .3)


def upright(x, y, z, turn=0.0):
    """Stands a flat part up, so that it is seen from the front as it was drawn."""
    return Matrix.Translation((x, y, z)) @ Matrix.Rotation(pi / 2, 4, 'X') @ Matrix.Rotation(turn, 4, 'Z')


def circle(radius, n=48, at=(0, 0)):
    return [(at[0] + radius * cos(tau * i / n), at[1] + radius * sin(tau * i / n)) for i in range(n)]


def smooth_path(points, steps=10, closed=False):
    """A centripetal Catmull-Rom curve through the points."""
    steps = lod(steps, max(2, steps // 3))
    points = [Vector(p) for p in points]
    if closed:
        points = [points[-1], *points, points[0], points[1]]
    else:
        points = [2 * points[0] - points[1], *points, 2 * points[-1] - points[-2]]
    out = []
    for a, b, c, d in zip(points, points[1:], points[2:], points[3:]):
        t1 = (b - a).length ** .5
        t2 = t1 + (c - b).length ** .5
        t3 = t2 + (d - c).length ** .5
        for k in range(steps):
            t = t1 + (t2 - t1) * k / steps
            ab, bc, cd = a.lerp(b, t / t1), b.lerp(c, (t - t1) / (t2 - t1)), c.lerp(d, (t - t2) / (t3 - t2))
            out.append(ab.lerp(bc, t / t2).lerp(bc.lerp(cd, (t - t1) / (t3 - t1)), (t - t1) / (t2 - t1)))
    return out if closed else out + [points[-2]]


def wire(name, points, radius, mat, closed=False, sides=16):
    """A round bar through the points, without twist."""
    assert len(points) >= (3 if closed else 2), name
    sides = lod(sides, max(4, sides // 2))
    n, verts, up = len(points), [], None
    points = [Vector(p) for p in points]
    for i, p in enumerate(points):
        ahead = points[(i + 1) % n if closed else min(i + 1, n - 1)] - points[i - 1 if closed else max(i - 1, 0)]
        up = up or ahead.orthogonal()
        up = (up - ahead * (up.dot(ahead) / ahead.length_squared)).normalized()
        out = ahead.cross(up).normalized()
        verts += [p + (up * cos(tau * k / sides) + out * sin(tau * k / sides)) * radius for k in range(sides)]
    faces = [(i * sides + k, i * sides + (k + 1) % sides, j * sides + (k + 1) % sides, j * sides + k)
             for i in range(n if closed else n - 1) for j in [(i + 1) % n] for k in range(sides)]
    if not closed:
        faces += [tuple(range(sides))[::-1], tuple(range((n - 1) * sides, n * sides))]
    return soften(new_object(name, verts, faces, mat), .9)


# ---- Measurements ----------------------------------------------------------------------------------------------------
R = 4.5  # The outside of the bezel. The photographs were measured in this unit.
drum_radius = .93 * R
front, back = -.54 * R, .54 * R
opening = .8 * R
dial_at = front + .74
bell_radius, bell_height, bell_angle, bell_at, bell_y = .38 * R, .43 * R, .541, 1.045 * R, -.5
foot_root, foot_tip = Vector((-.614 * R, -1.3, -.71 * R)), Vector((-.82 * R, -1.5, -1.115 * R))
handle_line = [(-.72, 1.262), (-.655, 1.3), (-.6, 1.345), (-.56, 1.44), (-.505, 1.61), (-.45, 1.715), (-.342, 1.8), (-.18, 1.832), (0, 1.838)]

parts = {}


def part(group, *objects):
    parts.setdefault(group, []).extend(objects)
    return objects


# ---- Case ------------------------------------------------------------------------------------------------------------


def unpaint(obj, inside):
    """Only the outside of the sheet is enamelled."""
    obj.data.materials.append(bare)
    for face in obj.data.polygons:
        face.material_index = int(inside(face))


def case():
    drum = outline([(drum_radius, front + .4), (drum_radius, back - .1)], lod(.07, .6))
    shell = part('drum', lathe('Drum', sheet(drum, .06), enamel, n=lod(288, 128)))[0]
    unpaint(shell, lambda f: f.normal.x * f.center.x + f.normal.z * f.center.z < -.5)
    part('drum', lathe('Rear rim', [(drum_radius + .06 + .15 * cos(a), back - .16 + .15 * sin(a)) for a in np.linspace(0, tau, lod(20, 6), False)], enamel, n=128))
    ring = outline([(drum_radius - .04, front + .62), (R, front + .6, .12), (R, front, .3), (.905 * R, front, .22), (.885 * R, front + .17, .06),
                    (.835 * R, front + .1, .09), (opening + .04, front + .32)])
    part('bezel', lathe('Bezel', sheet(ring, .06), brass, n=lod(160, 200)))
    # A cream ring joins the glass to the dial.
    part('bezel', lathe('Flange', sheet([(opening + .05, front + .34), (opening - .06, dial_at)], -.04), card))
    dome = [(r, front + .36 - .2 * (1 - (r / opening) ** 2)) for r in np.linspace(0, opening + .04, lod(12, 7))]
    part('glass', lathe('Glass', sheet(dome, .09), glass))

    # The back: a shallow lid with four nuts, sound holes and a slot for the regulator.
    lid = outline([(drum_radius - .08, back - .3), (drum_radius - .08, back - .06, .1), (3.8, back - .06, .25), (3.5, back + .06, .3), (0, back + .06)], lod(.5, .7))
    unpaint(part('lid', lathe('Lid', sheet(lid, .06), enamel, n=lod(128, 96)))[0], lambda f: f.normal.y < -.2)
    face = back + .06
    turned = Matrix.Rotation(pi, 4, 'Z')  # Drawn as seen from behind.
    for x, z in [(-.45, .37), (.45, .34), (-.45, -.58), (.4, -.6)]:
        spot = turned @ Vector((x * R, 0, z * R))
        part('lid', stamped('Nut', [circle(.23, 6)], .16, brass, upright(spot.x, face + .08, spot.z), .03),
             pin('Screw', spot + Vector((0, face, 0)), spot + Vector((0, face + .24, 0)), .1, steel))
    holes = [(-.7 + .04 * (k % 2) + .028 * (abs(k - 4) ** 1.5) / 4, .28 - .07 * k) for k in range(9)] + \
            [(-.58 + .04 * (k % 2) + .028 * (abs(k - 4) ** 1.5) / 4, .28 - .07 * k) for k in range(9)]
    for x, z in holes:
        spot = turned @ Vector((x * R, 0, z * R))
        part('lid', stamped('Sound hole', [circle(.095, lod(20, 8))], .012, hole, upright(spot.x, face + .007, spot.z), .001))
    slot = [(cos(a) * .56, sin(a) * .56) for a in np.linspace(.75, pi - .75, 20)] + [(cos(a) * .44, sin(a) * .44) for a in np.linspace(pi - .75, .75, 20)]
    part('lid', stamped('Regulator slot', [slot], .012, hole, upright(0, face + .007, -.72 * R), .001),
         pin('Regulator', (0, face - .02, -.72 * R + .5), (0, face + .18, -.72 * R + .5), .05, steel))
    for k, (x, z, turn) in enumerate([(-.39, -.1, 1.25), (.4, -.14, .08)]):
        spot = turned @ Vector((x * R, 0, z * R))
        hub = spot + Vector((0, face - .1, 0))
        bow = [(0, .03), (.42, -.04), (.72, .06), (.8, .27), (.66, .47), (.36, .45), (0, .36)]
        bow = bow + [(-x, z) for x, z in bow[-2:0:-1]]
        loop = smooth_path([(x, z, 0) for x, z in bow], 6, closed=True)
        loop = [upright(spot.x, face + .55, spot.z, turn) @ Vector(p) for p in loop]
        part(f'key {k}', pin('Key post', hub, hub + Vector((0, .85, 0)), .2, brass, .05), wire('Key loop', loop, .085, brass, True))
    for z in (.1, -.27):
        ridges = [(.2 + (.014 if i % 2 else 0), i * tau / 48) for i in range(48)]
        part('lid', stamped('Knob', [[(r * cos(a), r * sin(a)) for r, a in ridges]], .42, steel, upright(0, face + .42, z * R), .02),
             pin('Knob post', (0, face - .1, z * R), (0, face + .3, z * R), .1, steel))

    for side in (-1, 1):
        mirror = Matrix.Diagonal((side, 1, 1))
        root, tip = mirror @ foot_root, mirror @ foot_tip
        tall = (tip - root).length
        leg = outline([(0, -.2), (.13, -.2), (.13, .02), (.27, .02, .04), (.27, .2, .06), (.19, .24), (.21, .34, .1), (.13, tall, .1), (0, tall)])
        part('foot ' + 'left right'.split()[side > 0], lathe('Foot', leg, brass, along(root, tip - root), 40))


# ---- Dial and hands --------------------------------------------------------------------------------------------------


def dial_art(path, size=lod(2048, 1024)):
    """The printed card, drawn in centimetres with Y down."""
    spot = lambda r, minute: (r * sin(tau * minute / 60), -r * cos(tau * minute / 60))
    track, numerals, small = (.715 * R, .67 * R), .553 * R, (0, -.285 * R, .148 * R)
    art = [f'<circle r="{r}" fill="none" stroke="#17130f" stroke-width=".022"/>' for r in track]
    for minute in range(60):
        (x1, y1), (x2, y2) = spot(track[1], minute), spot(track[0], minute)
        art.append(f'<path d="M{x1} {y1}L{x2} {y2}" stroke="#17130f" stroke-width="{.022 if minute % 5 else .085}"/>')
    text = lambda x, y, height, label, family: (f'<text transform="translate({x} {y + .35 * height}) scale({height / 100})" font-size="100" letter-spacing="-5" '
                                                f'text-anchor="middle" fill="#17130f" {family}>{label}</text>')
    for hour in range(1, 13):
        art.append(text(*spot(numerals, 5 * hour), 1.02, hour, 'font-family="\'Bodoni 72\'" font-weight="bold"'))
        art.append(text(small[0] + spot(small[2] * .76, 5 * hour)[0], small[1] + spot(small[2] * .76, 5 * hour)[1], .17, hour, 'font-family="Helvetica Neue, sans-serif"'))
        x, y = spot(small[2] * .98, 5 * hour)
        art.append(f'<circle cx="{small[0] + x}" cy="{small[1] + y}" r=".018" fill="#17130f"/>')
    art.append(f'<circle cx="{small[0]}" cy="{small[1]}" r="{small[2] * 1.08}" fill="none" stroke="#17130f" stroke-width=".016"/>')
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{-opening} {-opening} {2 * opening} {2 * opening}">'
           f'<rect x="-9" y="-9" width="18" height="18" fill="#ece1c4"/>{"".join(art)}</svg>')
    subprocess.run(['rsvg-convert', '-w', str(size), '-o', str(path)], input=svg.encode(), check=True)


def hand(name, shape, tail, y, minutes, mat, at=(0, 0)):
    """A flat hand from half widths along its length."""
    lengths, halves = np.array(shape).T
    fine = np.linspace(-tail, lengths[-1], lod(60, 24))
    widths = np.interp(fine, lengths, halves)
    widths = np.convolve(np.pad(widths, 2, 'edge'), [.1, .2, .4, .2, .1], 'valid')
    loop = [(w, d) for d, w in zip(fine, widths)] + [(-w, d) for d, w in zip(fine[::-1], widths[::-1])]
    return stamped(name, [loop], .035, mat, upright(at[0], y, at[1], -tau * minutes / 60), .008)


def dial():
    dial_art(output / 'dial.png')
    printed = finish('Printed card', (1, 1, 1), .52)
    image = printed.node_tree.nodes.new('ShaderNodeTexImage')
    image.image, image.extension = bpy.data.images.load(str(output / 'dial.png')), 'EXTEND'
    link(printed, image.outputs[0], printed.node_tree.nodes['Principled BSDF'].inputs['Base Color'])
    # The card reaches behind the flange, so that no gap opens when the case bends.
    rings = np.linspace(.0, opening + .25, lod(16, 7))
    card_face = lathe('Dial', [(r, dial_at) for r in rings] + [(r, dial_at + .045) for r in rings[::-1]], printed, n=lod(96, 88))
    card_face.data.materials.append(steel)
    layer = card_face.data.uv_layers.new(name='UVMap')
    for face in card_face.data.polygons:
        face.material_index = int(face.normal.y > .5)
        for corner in face.loop_indices:
            p = card_face.data.vertices[card_face.data.loops[corner].vertex_index].co
            layer.data[corner].uv = .5 + p.x / (2 * opening), .5 + p.z / (2 * opening)
    part('dial', card_face)
    part('hour hand', hand('Hour hand', [(-.3, .085), (1.0, .07), (1.12, .16), (1.3, .31), (1.45, .32), (1.65, .2), (1.85, .085), (2.2, .012)], .3, dial_at - .16, 50.8, black))
    part('minute hand', hand('Minute hand', [(-.35, .08), (1.35, .065), (1.7, .13), (2.0, .21), (2.15, .21), (2.5, .1), (3.12, .012)], .35, dial_at - .24, 9.4, black))
    part('second hand', hand('Second hand', [(-1.05, .1), (-.7, .075), (-.5, .03), (2.95, .012)], 1.05, dial_at - .31, 21.5, red),
         lathe('Cap', outline([(0, front + .3), (.17, front + .32, .06), (.2, dial_at - .28)]) + [(0, dial_at - .28)], brass, n=40))
    part('dial', pin('Arbor', (0, dial_at + .1, 0), (0, dial_at - .26, 0), .07, steel),
         hand('Alarm hand', [(-.1, .035), (.32, .03), (.4, .055), (.6, .008)], .1, dial_at - .07, 30, black, (0, .285 * R)),
         pin('Alarm cap', (0, dial_at, .285 * R), (0, dial_at - .1, .285 * R), .065, brass, .02))


# ---- Bells, handle and hammer ----------------------------------------------------------------------------------------


def bell_frame(side):
    out = Vector((side * sin(bell_angle), 0, cos(bell_angle)))
    return along(out * bell_at + Vector((0, bell_y, 0)), out)


def handle(move=lambda p: p):
    half = [Vector((x * R, bell_y, z * R)) for x, z in handle_line]
    path = smooth_path(half + [Vector((-p.x, bell_y, p.z)) for p in half[-2::-1]])
    return wire('Handle', [move(p) for p in path], .135, brass, sides=20)


def tops():
    r, h = bell_radius, bell_height
    # The dome of the photographs is a little taller than half a ball and has a rolled lip.
    dome = [(r + .035, -.02), (r + .05, .03), (r + .01, .07)] + [(r * cos(a) ** .92, .07 + (h - .07) * sin(a) ** .96) for a in np.linspace(.03, pi / 2 - .09, lod(30, 11))]
    for side, name in ((-1, 'left'), (1, 'right')):
        frame = bell_frame(side)
        part(f'bell {name}', lathe('Bell', sheet(dome, .065), brass, frame, 96))
        # The post holds the bell on the case, and the acorn nut also clamps the handle.
        part(f'post {name}', lathe('Post', outline([(0, drum_radius - bell_at - .1), (.13, drum_radius - bell_at - .1), (.13, lod(h + .1, .02)), (0, lod(h + .1, .02))]), steel, frame, 24),
             lathe('Collar', outline([(0, drum_radius - bell_at - .02), (.26, drum_radius - bell_at - .02), (.26, drum_radius - bell_at + .12, .04), (0, drum_radius - bell_at + .12)]), brass, frame, 32))
        nut = stamped('Nut', [circle(.25, 6)], .2, brass, frame @ Matrix.Translation((0, 0, h + .22)), .03)
        acorn = lathe('Acorn', [(0, h + .3)] + [(.19 * cos(a), h + .32 + .19 * sin(a)) for a in np.linspace(0, pi / 2, 10)], brass, frame, 32)
        part(f'nut {name}', nut, acorn, lathe('Washer', outline([(0, h + .06), (.27, h + .06), (.27, h + .12), (0, h + .12)]), brass, frame, 32))
    part('handle', handle())
    top = Vector((-.09 * R, bell_y, 1.115 * R))
    part('hammer', wire('Hammer stem', smooth_path([(-.05, bell_y, drum_radius - .2), (-.08, bell_y, drum_radius + .25), top]), .05, steel, sides=12),
         pin('Hammer head', top - Vector((.4, 0, 0)), top + Vector((.4, 0, 0)), .165, brass, .06),
         pin('Grommet', (-.05, bell_y, drum_radius - .02), (-.05, bell_y, drum_radius + .04), .2, hole))


# ---- Movement --------------------------------------------------------------------------------------------------------


def wheel(name, at, radius, teeth, mat=gear_brass, thickness=.09, spokes=4, hooked=False, turn=0.0, arbor=True):
    """A stamped wheel on its arbor, with a pinion behind it."""
    x, y, z = at
    deep = .085 if radius > .5 else .11
    edge = []
    for i in range(teeth):
        shape = [(-.02, 1), (.12, 1 - 1.5 * deep), (.75, 1 - 1.5 * deep)] if hooked else [(-.17, 1), (.17, 1), (.3, 1 - deep), (.7, 1 - deep)]
        edge += [(radius * r * cos(tau * (i + k) / teeth), radius * r * sin(tau * (i + k) / teeth)) for k, r in shape]
    rim, hub, arm = radius * .76, radius * .26, radius * .085
    windows = []
    for s in range(spokes if radius > .45 else 0):
        a, b = tau * s / spokes, tau * (s + 1) / spokes
        outer = [(rim * cos(t), rim * sin(t)) for t in np.linspace(a + arm / rim, b - arm / rim, lod(14, 7))]
        inner = [(hub * cos(t), hub * sin(t)) for t in np.linspace(b - arm / hub, a + arm / hub, lod(6, 3))]
        windows.append(outer + inner)
    pinion = [(.17 * (1 if i % 2 else .72) * cos(tau * i / 20), .17 * (1 if i % 2 else .72) * sin(tau * i / 20)) for i in range(20)]
    made = [stamped(name, [edge, *windows], thickness, mat, upright(x, y, z, turn)),
            stamped(name + ' pinion', [pinion], lod(.3, .16), steel, upright(x, y + lod(.2, .12), z), .015)]
    # A loose wheel in the game lies on its flat hull, so its arbor has to be short.
    return made + ([pin(name + ' arbor', (x, y - lod(.3, .12), z), (x, y + lod(.55, .25), z), .05, steel, .02, 16)] if arbor else [])


def mainspring(name, at, radius, width, turns):
    """A ribbon of blued steel. The inner turns lie close together, and the loose outer ones hang to one side."""
    x, y, z = at
    turns = lod(turns, turns * .6)
    steps = int(turns * lod(48, 20))
    verts, faces = [], []
    for i in range(steps + 1):
        t = i / steps
        a, r = tau * turns * t, .24 + (radius - .24) * t ** 1.5
        aside = .16 * radius * t ** 2
        for r2, depth in ((r, -width / 2), (r + .035, -width / 2), (r + .035, width / 2), (r, width / 2)):
            verts.append((x + aside + r2 * cos(a), y + depth, z + r2 * sin(a)))
    for i in range(steps):
        faces += [(4 * i + k, 4 * i + (k + 1) % 4, 4 * i + 4 + (k + 1) % 4, 4 * i + 4 + k) for k in range(4)]
    faces += [(3, 2, 1, 0), tuple(4 * steps + k for k in range(4))]
    return soften(new_object(name, verts, faces, blued), .9)


def movement():
    near, far = dial_at + .55, 1.55
    wide = [(-1.0, 2.95), (1.0, 2.95), (2.2, 2.2), (2.75, .9), (2.75, -1.3), (1.9, -2.7), (-1.9, -2.7), (-2.75, -1.3), (-2.75, .9), (-2.2, 2.2)]
    wide = [(p.x, p.y) for a, b in zip(wide, wide[1:] + wide[:1]) for p in [Vector(a).lerp(Vector(b), .1), Vector(a).lerp(Vector(b), .9)]]
    windows = [circle(.42, 32, (0, -1.75)), circle(.3, 28, (-1.1, 1.75)), circle(.3, 28, (1.3, 1.65))]
    pillars = [(-1.75, 2.05), (1.75, 2.05), (-1.7, -2.2), (1.7, -2.2)]
    screws = [circle(.05, 12, spot) for spot in [(0, 0), (-1.55, -.35), (1.45, -.45), (.55, 1.05), (-.55, .95), (0, 2.05)]]
    # The front plate is cut away around the springs, as on cheap movements.
    slim = [(-1.95, 2.4), (-1.55, 2.4), (-.75, 1.75), (.0, 1.72), (.95, 1.75), (1.55, 2.4), (1.95, 2.4), (2.1, 2.2), (2.1, 1.85), (1.2, .95), (.5, .42), (.42, -.4), (.95, -1.15),
            (2.05, -1.95), (2.05, -2.4), (1.9, -2.55), (1.4, -2.55), (.5, -1.75), (-.5, -1.75), (-1.4, -2.55), (-1.9, -2.55), (-2.05, -2.4), (-2.05, -1.95), (-.55, -.7), (-.42, -.4),
            (-.42, .4), (-1.1, 1.05), (-2.1, 1.85), (-2.1, 2.2)]
    part('front plate', stamped('Front plate', [slim, circle(.3, 24, (.1, 1.12)), circle(.17, 20, (-.35, -1.35))], .09, plate, upright(0, near, 0)))
    part('back plate', stamped('Back plate', [wide, *windows, *screws], .09, plate, upright(0, far, 0)))
    for k, (x, z) in enumerate(pillars):
        part(f'pillar {k}', pin('Pillar', (x, near, z), (x, far, z), .13, steel))
        part('front plate', stamped('Pillar nut', [circle(.2, 6)], .12, brass, upright(x, near - .1, z), .02))
    part('great wheel', *wheel('Great wheel', (1.45, 1.2, -.45), 1.45, 60, spokes=5))
    part('mainspring', mainspring('Mainspring', (1.45, .55, -.45), 1.38, .85, 10))
    part('alarm wheel', *wheel('Alarm wheel', (-1.55, 1.2, -.35), 1.15, 48, turn=.5))
    part('alarm spring', mainspring('Alarm spring', (-1.55, .6, -.35), 1.1, .7, 8))
    part('centre wheel', *wheel('Centre wheel', (0, near + .22, 0), 1.2, 54, turn=.3))
    part('third wheel', *wheel('Third wheel', (-.55, near + .42, 1.15), .95, 44, turn=.2))
    part('escape wheel', *wheel('Escape wheel', (.75, near + .3, 1.35), .62, 15, steel, .06, hooked=True))
    # The wheels behind the dial turn the hands.
    part('hour wheel', *wheel('Hour wheel', (0, near - .2, 0), .82, 40, turn=.1, arbor=False))
    part('minute wheel', *wheel('Minute wheel', (.55, near - .32, -1.05), .62, 30, turn=.4, arbor=False))
    ring = lathe('Balance rim', [(.92 + .07 * cos(a), .95 + .07 * sin(a)) for a in np.linspace(0, tau, lod(16, 8), False)], steel, Matrix.Translation((0, 0, 1.95)) @ BACKWARDS, 72)
    arm = stamped('Balance arm', [[(-.9, -.06), (-.2, -.08), (0, -.16), (.2, -.08), (.9, -.06), (.9, .06), (.2, .08), (0, .16), (-.2, .08), (-.9, .06)]], .05, steel, upright(0, .95, 1.95, .9))
    hair = [(.1 + .44 * t, 7.5 * tau * t) for t in np.linspace(0, 1, lod(300, 110))]
    part('balance', ring, arm, pin('Balance staff', (0, lod(.55, .8), 1.95), (0, lod(1.5, 1.2), 1.95), .05, steel, .02, 16),
         wire('Hairspring', [(r * cos(a), 1.12, 1.95 + r * sin(a)) for r, a in hair], .013, blued, sides=6))


# ---- Glass that breaks -----------------------------------------------------------------------------------------------


def shards(spokes=11, hit=(.5, 1.5)):
    """Long splinters that run from the point where the bezel pinches the glass."""
    edge = opening + .03
    level = lambda x, z: front + .36 - .2 * (1 - (x * x + z * z) / opening ** 2)
    turns = [tau * (k + rng.uniform(-.28, .28)) / spokes for k in range(spokes)]
    reach = lambda a: -(hit[0] * cos(a) + hit[1] * sin(a)) + ((hit[0] * cos(a) + hit[1] * sin(a)) ** 2 + edge ** 2 - hit[0] ** 2 - hit[1] ** 2) ** .5
    at = lambda a, share: (hit[0] + reach(a) * share * cos(a), hit[1] + reach(a) * share * sin(a))
    knots = [(rng.uniform(.16, .26), rng.uniform(.5, .72)) for _ in turns]
    pieces = []
    for k, a in enumerate(turns):
        b = turns[(k + 1) % spokes] + (tau if k == spokes - 1 else 0)
        (a1, a2), (b1, b2) = knots[k], knots[(k + 1) % spokes]
        rim = [at(t, 1) for t in np.linspace(a, b, lod(9, 5))]
        cells = [[hit, at(a, a1), at(b, b1)], [at(a, a1), at(a, a2), at(b, b2), at(b, b1)], [at(a, a2), *rim, at(b, b2)]]
        # Some splinters stay long.
        if k % 3 == 1:
            cells[1:] = [[at(a, a1), at(a, a2), *rim, at(b, b2), at(b, b1)]]
        for loop in cells:
            n = len(loop)
            mx, mz = (sum(c) / n for c in zip(*loop))
            # The broken edges are rough and slope a little, so a crack shows as a pale line.
            inset = lambda x, z, by: (x + (mx - x) * by / hypot(mx - x, mz - z), z + (mz - z) * by / hypot(mx - x, mz - z))
            verts = [(x, level(x, z) + depth, z) for depth, by in ((0, .034), (.09, .008)) for x, z in (inset(*p, by) for p in loop)]
            faces = [tuple(range(n)), tuple(range(n, 2 * n))[::-1], *((i, i + n, (i + 1) % n + n, (i + 1) % n) for i in range(n))]
            piece = new_object('Shard', verts, faces, cut_glass, crack_edge)
            for face in piece.data.polygons[2:]:
                face.material_index = 1
            pieces.append(soften(piece, .3))
    return pieces


# ---- Damage ----------------------------------------------------------------------------------------------------------


def every(*groups):
    return [obj for group in groups for obj in parts[group]]


def center(obj):
    middle = sum((v.co for v in obj.data.vertices), Vector()) / len(obj.data.vertices)
    obj.data.transform(Matrix.Translation(-middle))
    obj.location = middle
    return obj


def join(group):
    """Makes one loose body of a group."""
    bpy.ops.object.select_all(action='DESELECT')
    for obj in parts[group]:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = obj = parts[group][0]
    if len(parts[group]) > 1:
        bpy.ops.object.join()
    parts[group] = [obj]
    return center(obj)


def squash(p, flat, crumple):
    """Flattens the round case to `flat` of its height. Its sheet keeps its length, so the sides go out."""
    r, a = hypot(p.x, p.z), atan2(p.z, p.x)
    wide = 1 + .52 * (1 - flat) - .12 * (1 - flat) ** 2
    blunt = 1 - .38 * (1 - flat)
    c, s = cos(a), sin(a)
    x = r * wide * (abs(c) ** blunt if c > 0 else -abs(c) ** blunt)
    z = r * flat * (abs(s) ** blunt if s > 0 else -abs(s) ** blunt)
    # Creases run from front to back along the roof, and the roof sags between them.
    fold = lambda v: 2 * hypot(v - round(v), .035)
    over = max(0, s) ** 2 * min(1, r / 3)
    z -= crumple * over * (.55 * fold(.21 * x + .11 * p.y + .3) + .32 * fold(.43 * x - .2 * p.y) + .5 * max(0, 1 - (x / 3.4) ** 2))
    y = p.y + crumple * .22 * (fold(.3 * x + .2 * z) - .5) * min(1, r / 3)
    return Vector((x, y, z))


def bend(objects, move):
    for obj in objects:
        for v in obj.data.vertices:
            v.co = move(v.co)
        soften(obj)


def settle(loose, still):
    """Drops the loose parts around the case and lets them come to rest. A few corners of each stand in for its mesh."""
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
    scene.frame_end = world.point_cache.frame_end = 160
    for frame in range(1, 161):
        scene.frame_set(frame)
    graph = bpy.context.evaluated_depsgraph_get()
    for obj, proxy in zip(loose, proxies):
        obj.matrix_world = proxy.evaluated_get(graph).matrix_world.copy()
    bpy.ops.rigidbody.world_remove()
    for proxy in proxies:
        bpy.data.objects.remove(proxy, do_unlink=True)


def ground():
    return new_object('Ground', [(x, y, z) for z in (-4, 0) for x in (-60, 60) for y in (-60, 60)], [(0, 1, 3, 2), (4, 5, 7, 6)])


def pose(obj, at, turn):
    obj.location, obj.rotation_euler = at, turn


def fold_handle(down, lean):
    """The handle is the first thing the plate meets. It folds over and its sides bow out."""
    foot, top = handle_line[2][1] * R, handle_line[-1][1] * R

    def move(p):
        t = max(0, (p.z - foot) / (top - foot))
        return Vector((p.x * (1 + .34 * down * sin(pi * .8 * t)), p.y + lean * t, p.z - down * (top - foot) * t - .5 * down * t * max(0, 1 - (p.x / 1.9) ** 2)))
    bpy.data.objects.remove(parts['handle'][0], do_unlink=True)
    parts['handle'] = [handle(move)]


def crack():
    """The first damage: the handle is down, one bell is off and the other askew, the case is out of round and the glass has cracked."""
    fold_handle(.8, .9)
    flat = .93
    for obj in parts.pop('glass'):
        bpy.data.objects.remove(obj, do_unlink=True)
    pieces = parts['glass'] = shards()
    for piece in pieces:
        center(piece)
        piece.location += Vector((rng.uniform(-.012, .012), rng.uniform(-.05, .01), rng.uniform(-.012, .012)))
        piece.rotation_euler = [rng.uniform(-.03, .03) for _ in range(3)]
        apply(piece)
    bend([o for o in every('drum', 'bezel', 'lid') if o.name.startswith(('Drum', 'Rear rim', 'Bezel', 'Lid', 'Flange'))], lambda p: squash(p, flat, .2))
    bend(pieces, lambda p: squash(p, flat, 0))
    left, right = bell_frame(-1), bell_frame(1)
    drop = Matrix.Translation((0, 0, -.42))
    # The handle still hangs on the left post. Its other end came free with the right bell.
    hinge = Matrix.Translation((-.72 * R, bell_y, 1.262 * R))
    swing = drop @ hinge @ Matrix.Rotation(.13, 4, 'Y') @ Matrix.Rotation(-.09, 4, 'Z') @ hinge.inverted()
    for obj in every('hammer', 'post left', 'post right', 'nut left'):
        obj.data.transform(drop)
    for obj in every('handle'):
        obj.data.transform(swing)
    for obj in every('bell left'):
        obj.data.transform(drop @ left @ Matrix.Rotation(-.3, 4, 'Y') @ Matrix.Translation((.32, 0, -.1)) @ left.inverted())
    # What has fallen lies on the bed.
    chips = [pieces.pop(k) for k in (17, 9, 3)]
    fallen = [(every('bell right'), right.inverted(), (7.4, -3.0), Matrix.Rotation(-.75, 4, 'Z') @ Matrix.Rotation(1.95, 4, 'X')),
              (every('nut right'), right.inverted(), (5.2, -6.2), Matrix.Rotation(1.45, 4, 'Y')),
              *(([chip], Matrix.Translation(-sum((v.co for v in chip.data.vertices), Vector()) / len(chip.data.vertices)), at, Matrix.Rotation(turn, 4, 'Z') @ Matrix.Rotation(-pi / 2, 4, 'X'))
                for chip, at, turn in zip(chips, [(-1.6, -6.2), (1.7, -5.4), (3.2, -7.6)], [.4, 2, 4]))]
    for objects, home, (x, y), turn in fallen:
        for obj in objects:
            obj.data.transform(turn @ home)
        low = min(v.co.z for obj in objects for v in obj.data.vertices)
        for obj in objects:
            obj.data.transform(stand.inverted() @ Matrix.Translation((x, y, -low)))
    pieces += chips


def apply(obj):
    bpy.context.view_layer.update()
    obj.data.transform(obj.matrix_world)
    obj.matrix_world = Matrix()


def wreck():
    """The end of the crush: a flat case with its front torn off, and the movement spilled over the bed."""
    fold_handle(.95, 2.6)
    for obj in parts.pop('glass'):
        bpy.data.objects.remove(obj, do_unlink=True)
    pieces = [center(piece) for piece in shards()]
    flat = .36
    bend(every('drum'), lambda p: squash(p, flat, 1))
    low = min(v.co.z for v in parts['drum'][0].data.vertices)
    for obj in every('drum'):
        obj.data.transform(Matrix.Translation((0, 1.2, -low)))
    bend(every('bezel'), lambda p: squash(p, .72, .5))
    bend(every('lid'), lambda p: squash(p + Vector((0, .5 * cos(.8 * p.x + .3 * p.z), 0)), .8, .7))
    bend(every('dial'), lambda p: Vector((p.x, p.y - .55 * abs(p.z * .8 + p.x * .5) ** 1.15 * .5, p.z * .96)))
    # The back plate stays in the case and slides half out of it.
    for obj in parts['back plate']:
        obj.data.transform(Matrix.Translation((.5, -.5, 1.0)) @ Matrix.Rotation(.12, 4, 'Z') @ Matrix.Rotation(-1.32, 4, 'X') @ Matrix.Translation((0, -1.55, 0)))
    ends = {name: join(name) for name in list(parts) if name not in ('drum', 'back plate')}
    lay = {  # Place and turn before it drops. Flat parts start close to flat.
        'bezel': ((-2.6, -6.6, 1.9), (-pi / 2 + .12, .06, .3)), 'dial': ((2.9, -5.0, 2.4), (-pi / 2 + .35, .1, -.35)),
        'lid': ((1.2, 9.6, 1.7), (pi / 2 - .1, 0, .5)), 'handle': ((1.0, 4.6, 5.2), (.5, 0, .3)),
        'bell left': ((-9.4, -1.6, 1.4), (.25, -.35, 0)), 'bell right': ((9.6, -2.6, 1.8), (2.0, .5, .6)),
        'post left': ((-7.6, -5.0, 1), (1.4, .3, .8)), 'post right': ((7.0, 3.8, 1), (1.5, 0, 2)),
        'nut left': ((-6.7, -7.6, .8), (0, .3, 0)), 'nut right': ((11.4, .9, .8), (.6, 0, 0)), 'hammer': ((-6.4, 5.6, 1), (.2, 1.4, .4)),
        'foot left': ((-9.2, 3.0, .8), (1.3, .3, .5)), 'foot right': ((8.8, -6.3, .8), (1.4, 0, 1.5)),
        'key 0': ((-3.8, 8.8, .8), (.2, 0, .4)), 'key 1': ((5.6, 7.6, .8), (.1, .2, 2)),
        'hour hand': ((-2.4, -5.6, .9), (-pi / 2, 0, 1.0)), 'minute hand': ((-3.6, -10.2, .5), (-pi / 2, 0, .5)), 'second hand': ((5.6, -9.4, .6), (-pi / 2, 0, -.7)),
        'great wheel': ((-.7, -8.0, .8), (-pi / 2 + .1, .1, .3)), 'mainspring': ((-2.4, -5.9, 1.2), (-pi / 2, 0, .5)),
        'alarm wheel': ((6.4, -5.4, 1.2), (-pi / 2 + .2, 0, 0)), 'alarm spring': ((2.0, -9.4, .9), (-pi / 2, .05, 2)),
        'centre wheel': ((-6.0, -3.0, 2.4), (-pi / 2 + .9, .2, .9)), 'third wheel': ((4.2, -7.6, .9), (-pi / 2 - .1, 0, .2)),
        'escape wheel': ((-5.6, -9.2, .6), (-pi / 2, .1, 0)), 'hour wheel': ((7.8, -8.6, .6), (-pi / 2, 0, .4)),
        'front plate': ((-8.2, -10.2, .8), (-pi / 2 + .1, 0, .7)), 'pillar 0': ((4.8, -11.4, .5), (0, 0, 1)), 'pillar 1': ((-11.6, -5.6, .5), (0, 0, 2)),
        'pillar 2': ((10.6, -7.2, .5), (0, 0, .4)), 'pillar 3': ((-3.0, -12.4, .5), (0, 0, 1.4)),
        'minute wheel': ((-8.0, -5.8, .6), (-pi / 2, 0, 1.2)), 'balance': ((.6, -11.4, .8), (-pi / 2 + .12, 0, .8)),
    }
    for name, (at, turn) in lay.items():
        pose(ends[name], at, turn)
    for i, piece in enumerate(pieces):
        a = -pi / 2 + 1.25 * sin(2.4 * i) + rng.uniform(-.15, .15)
        far = 5.2 + 6.8 * ((i * .618) % 1)
        pose(piece, (far * cos(a) * 1.15, far * sin(a), 2.8 + .35 * (i % 9)), (-pi / 2 + rng.uniform(-.3, .3), rng.uniform(-.3, .3), rng.uniform(0, tau)))
    bed = ground()
    settle([*ends.values(), *pieces], [bed, parts['drum'][0]])
    bpy.data.objects.remove(bed, do_unlink=True)


# ---- Game export -----------------------------------------------------------------------------------------------------
UNIT = 11.7  # Centimetres in one game unit, as for the toy car.
# What each piece weighs, in grams. The case is heavier than a real one, or it would sink into the bed. The first six bend, and so have an outline of their own in alarmClock.ts.
PIECES = {
    'case': 260, 'bezel': 36, 'glass': 0, 'lid': 46, 'dial': 16, 'handle': 20,
    'bell left': 40, 'bell right': 40, 'hammer': 8, 'foot left': 8, 'foot right': 8, 'hour hand': 2, 'minute hand': 2, 'second hand': 2,
    'front plate': 22, 'back plate': 28, 'great wheel': 18, 'mainspring': 32, 'alarm wheel': 13, 'alarm spring': 24, 'centre wheel': 11,
    'third wheel': 8, 'escape wheel': 5, 'hour wheel': 5, 'minute wheel': 4, 'balance': 8, 'pillar 0': 4, 'pillar 1': 4, 'pillar 2': 4, 'pillar 3': 4,
}
SPLINTER = 1


def picture(name, pixels, space):
    image = bpy.data.images.new(name, pixels.shape[1], pixels.shape[0], alpha=True)
    image.colorspace_settings.name = space
    image.pixels.foreach_set(pixels.ravel())
    image.pack()
    return image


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
    mat = finish('Fittings', (1, 1, 1), .5)
    nodes = mat.node_tree.nodes
    shader, split = nodes['Principled BSDF'], nodes.new('ShaderNodeSeparateColor')
    for name, pixels, space, socket in (('alarm-clock-color', color, 'sRGB', shader.inputs['Base Color']),
                                        ('alarm-clock-finish', orm, 'Non-Color', split.inputs['Color'])):
        node = nodes.new('ShaderNodeTexImage')
        node.image = picture(name, pixels, space)
        link(mat, node.outputs['Color'], socket)
    link(mat, split.outputs['Green'], shader.inputs['Roughness'])
    link(mat, split.outputs['Blue'], shader.inputs['Metallic'])
    return mat, spots


def window():
    """Clear glass on the left half of its picture, and the pale edge of a break on the right."""
    pixels = np.empty((16, 16, 4), np.float32)
    pixels[:, :8], pixels[:, 8:] = (.86, .93, .9, .2), (.93, .98, .96, .82)
    mat = finish('Glass', (1, 1, 1), .04)
    node = mat.node_tree.nodes.new('ShaderNodeTexImage')
    node.image = picture('alarm-clock-glass', pixels, 'sRGB')
    shader = mat.node_tree.nodes['Principled BSDF'].inputs
    link(mat, node.outputs['Color'], shader['Base Color'])
    link(mat, node.outputs['Alpha'], shader['Alpha'])
    return mat, {glass.name: (.25, .5), cut_glass.name: (.25, .5), crack_edge.name: (.75, .5)}


def corners_of(objects, thick=.16):
    """The points of a loose part that a hull around it needs. Real sheet is too thin for the solver."""
    points = np.array([v.co for obj in objects for v in obj.data.vertices])
    middle = (points.min(0) + points.max(0)) / 2
    if objects[0].name.startswith(('Hour hand', 'Minute hand', 'Second hand', 'Pillar')):
        # A long part lies still on a plain box. With more corners it keeps rocking.
        turn = np.linalg.eigh(np.cov(points[:, [0, 2]].T))[1]
        axes = np.array([(turn[0, 0], 0, turn[1, 0]), (0, 1, 0), (turn[0, 1], 0, turn[1, 1])])
        along = points @ axes.T
        half = np.maximum(np.ptp(along, 0), thick) / 2
        middle = (along.min(0) + along.max(0)) / 2 @ axes
        return Vector(middle), [Vector(middle + np.array((a, b, c)) * half @ axes) for a in (-1, 1) for b in (-1, 1) for c in (-1, 1)]
    kept = []
    for lift in (-1.2, -.12, .12, 1.2):
        for a in np.linspace(0, tau, 12, False):
            p = points[int(np.argmax((points - middle) @ np.array((cos(a), lift, sin(a)))))]
            if all(np.linalg.norm(p - q) > .1 for q in kept):
                kept.append(p)
    # Only the corners count: a wheel has a thick pinion, but its rim is thin.
    lack = thick - np.ptp(np.array(kept)[:, 1])
    if lack > 0:
        kept = [p + (0, side * lack / 2, 0) for side in (-1, 1) for p in kept]
    # The rim hides the ends of the spindle from the oblique samples.
    if objects[0].name.endswith('wheel') or objects[0].name == 'Balance rim':
        kept.extend((points[points[:, 1].argmin()], points[points[:, 1].argmax()]))
    return Vector(middle), [Vector(p) for p in kept]


def export_game():
    """The pieces in the order of PIECES, then the splinters of the glass."""
    parts['case'] = parts.pop('drum') + parts.pop('post left') + parts.pop('post right')
    # The end of a post snaps off with its bell.
    for side, name in ((-1, 'left'), (1, 'right')):
        stud = lathe('Stud', [(0, .02), (.13, .02), (.13, bell_height + .1), (0, bell_height + .1)], steel, bell_frame(side), 24)
        parts[f'bell {name}'] += [stud, *parts.pop(f'nut {name}')]
    keys = [parts.pop('key 0'), parts.pop('key 1')]
    knobs = [obj for obj in parts['lid'] if obj.name.startswith('Knob')]
    parts['lid'] += keys[0] + keys[1]
    names = list(PIECES)
    groups = [parts.pop(name) for name in names]
    assert not parts, parts.keys()
    whole = np.array([stand @ v.co for objects in groups for obj in objects for v in obj.data.vertices])
    lo, hi = whole.min(0), whole.max(0)
    frame = Matrix.Scale(1 / UNIT, 4) @ Matrix.Translation(-Vector((lo + hi) / 2)) @ stand
    axes = lambda p: [round(float(v), 5) for v in (p[0], p[2], -p[1])]
    size = lambda *values: [round(float(v) / UNIT, 5) for v in values]
    loose = lambda objects: (lambda middle, points: dict(center=axes(frame @ middle), vertices=[v for p in points for v in axes(frame @ p - frame @ middle)]))(*corners_of(objects))
    splinters = [[piece] for piece in shards()]

    def rear_supports(group):
        # The foremost face already lies inside the disc. Keep the four corners furthest behind it.
        points = np.array([v.co for obj in group for v in obj.data.vertices])
        for x in (-.25, .25):
            for z in (-.25, .25):
                yield axes(frame @ Vector(points[np.argmax(points @ (x, 1, z))]))

    data = dict(
        size=[size(v)[0] for v in (hi[0] - lo[0], hi[2] - lo[2], hi[1] - lo[1])], unit=round(1 / UNIT, 6),
        # The case has its own directions, because the clock leans back. Its middle is on the axis of the drum.
        middle=axes(frame @ Vector()), top=axes(stand.to_3x3() @ Vector((0, 0, 1))), front=axes(stand.to_3x3() @ Vector((0, -1, 0))),
        # Where the right bell points.
        bell=axes(stand.to_3x3() @ Vector((sin(bell_angle), 0, cos(bell_angle)))),
        # Radius and distance towards the front, of the drum alone and with its front ring.
        drum=[size(drum_radius + .06, -front - .4), size(drum_radius + .06, -back + .45), size(drum_radius + .21, -back + .16), size(drum_radius + .05, -back)],
        bezel=[size(R, -front), size(R, -front - .6)], opening=size(opening)[0], lid=size(drum_radius - .08, -back + .3, -back - .16),
        # The lid rests on its keys and knobs when it falls on its back.
        lidSupports=[p for group in [*keys, knobs] for p in rear_supports(group)],
        flange=size(opening - .06, -dial_at), dial=size(opening + .25, -dial_at + .06, -dial_at - .1),
        handle=dict(foot=size(handle_line[2][1] * R)[0], crest=size(handle_line[-1][1] * R)[0], y=size(-bell_y)[0], radius=size(.135)[0],
                    line=[size(x * R, z * R) for x, z in handle_line]),
        index={name: i for i, name in enumerate(PIECES)},
        weights=[*PIECES.values(), *[SPLINTER] * len(splinters)],
        loose=[loose(objects) for objects in (*groups[names.index('bell left'):], *splinters)])
    fittings, spots = swatches([bare, brass, gear_brass, steel, plate, blued, black, red, hole, card])
    pane, panes = window()
    own = [enamel, bpy.data.materials['Printed card']]
    for mat in (*own, fittings):
        mat.use_backface_culling = True
    triangles = []
    for index, objects in enumerate((*groups, *splinters)):
        for obj in objects:
            obj.data.transform(frame)
            layer = obj.data.uv_layers.get('UVMap') or obj.data.uv_layers.new(name='UVMap')
            used = list(obj.data.materials)
            for face in obj.data.polygons:
                mat = used[face.material_index]
                spot = panes.get(mat.name) or spots.get(mat.name)
                if spot:
                    for corner in face.loop_indices:
                        layer.data[corner].uv = spot
            for slot, mat in enumerate(used):
                obj.data.materials[slot] = pane if mat.name in panes else fittings if mat.name in spots else mat
        bpy.ops.object.select_all(action='DESELECT')
        for obj in objects:
            obj.select_set(True)
        bpy.context.view_layer.objects.active = obj = objects[0]
        if len(objects) > 1:
            bpy.ops.object.join()
        obj.name, obj['piece'] = f'Piece{index}', index
        if index < len(PIECES):
            obj['part'] = names[index]
        triangles.append(sum(len(f.vertices) - 2 for f in obj.data.polygons))
    folder = Path(__file__).resolve().parents[2] / 'src/assets/models'
    (folder / 'alarm-clock.json').write_text(json.dumps(data, separators=(',', ':')) + '\n')
    bpy.ops.export_scene.gltf(filepath=str(folder / 'alarm-clock.glb'), export_format='GLB', export_extras=True, export_image_format='AUTO')
    print('pieces', len(triangles), 'triangles', sum(triangles), dict(zip(PIECES, triangles)), data['size'])


# ---- Studio ----------------------------------------------------------------------------------------------------------
case()
dial()
tops()
movement()
# It leans back on its rear rim.
heel = Vector((0, back - .16, -(drum_radius + .21)))
lean = atan2(heel.z - (foot_tip.z - .05), heel.y - foot_tip.y)
stand = Matrix.Rotation(-lean, 4, 'X')
stand = Matrix.Translation((0, 0, -(stand @ heel).z)) @ stand
if GAME:
    export_game()
    sys.exit()
if state == 'cracked':
    crack()
if state == 'crushed':
    wreck()
else:
    for objects in parts.values():
        for obj in objects:
            obj.data.transform(stand)
print('triangles', {g: sum(len(f.vertices) - 2 for o in objects for f in o.data.polygons) for g, objects in parts.items()})
corners = np.array([v.co for objects in parts.values() for o in objects for v in o.data.vertices])
print('size', corners.max(0) - corners.min(0), 'lowest', corners.min(0)[2], 'lean', lean)

scene.render.engine = 'CYCLES'
scene.cycles.samples = int(os.getenv('SAMPLES', '160'))
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 16
scene.cycles.transmission_bounces = 12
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
scene.world.color = (.42, .45, .5)
sweep = [(-60, 0), (16, 0)] + [(16 + 12 * sin(a), 12 - 12 * cos(a)) for a in (pi / 2 * k / 16 for k in range(1, 17))] + [(28, 60)]
backdrop = new_object('Sweep', [(x, y, z) for y, z in sweep for x in (-90, 90)],
                      [(2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2) for i in range(len(sweep) - 1)], finish('Slate', (.075, .09, .11), .5))
for face in backdrop.data.polygons:
    face.use_smooth = True


def aim_at(obj, target):
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat('-Z', 'Y').to_euler()


rig = bpy.data.objects.new('Lights', None)
scene.collection.objects.link(rig)
for at, size, power, tint in [((-9, -14, 19), (13, 9), 3600, (1, .96, .9)), ((18, -9, 11), (4, 14), 1500, (.88, .94, 1)),
                              ((0, 3, 26), (18, 6), 2600, (1, 1, 1)), ((-19, 5, 10), (4, 14), 1700, (.9, .95, 1))]:
    bpy.ops.object.light_add(type='AREA', location=at)
    lamp = bpy.context.object
    lamp.data.shape = 'RECTANGLE'
    lamp.data.size, lamp.data.size_y = size
    lamp.data.energy, lamp.data.color = power, tint
    aim_at(lamp, (0, 0, 4))
    lamp.parent = rig
bpy.ops.object.camera_add()
camera = scene.camera = bpy.context.object


def shot(name, direction, target=(0, 0, 6.3), distance=41, lens=85, size=(1200, 1400)):
    """The set turns with the camera, so every view has the same light."""
    if views and name not in views:
        return
    turn = atan2(direction[1], direction[0]) + pi / 2
    backdrop.rotation_euler.z = rig.rotation_euler.z = turn
    camera.location = Vector(target) + Vector(direction).normalized() * distance
    aim_at(camera, target)
    camera.data.lens = lens
    scene.render.resolution_x, scene.render.resolution_y = size
    scene.render.filepath = str(output / f'{name}.png')
    bpy.ops.render.render(write_still=True)


if state == 'cracked':
    shot('cracked', (.4, -1, .3), (1.8, 0, 4.9), 43, size=(1400, 1300))
    shot('cracked-detail', (.3, -1, .2), (0, -2, 6.4), 28, size=(1400, 1100))
elif state == 'crushed':
    shot('crushed', (.3, -1, .72), (.3, -2.2, .6), 66, size=(1500, 1000))
    shot('crushed-detail', (.25, -1, .5), (-.4, -5.4, .8), 34, size=(1500, 1000))
else:
    shot('studio', (.62, -1, .32))
    shot('front', (0, -1, .03))
    shot('profile', (1, 0, .03))
    shot('rear', (-.6, 1, .3))
    shot('detail', (-.42, -1, .34), (.2, -1, 8.9), 27, size=(1400, 1050))
    # Without the front, as the case opens.
    for obj in every('glass', 'dial', 'hour hand', 'minute hand', 'second hand', 'bezel', 'hour wheel', 'minute wheel'):
        obj.hide_render = True
    shot('cutaway', (.3, -1, .2))
    shown = [g for g in parts if g.startswith('pillar') or g.endswith(('plate', 'wheel', 'spring', 'balance'))]
    for group, objects in parts.items():
        for obj in objects:
            obj.hide_render = group not in shown
    shot('movement', (.75, -1, .4), (0, 0, 5), 24, size=(1400, 1200))
