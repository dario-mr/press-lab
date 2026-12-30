"""The workshop around the press: a clear-span steel hall with a sealed concrete floor.

Proportions follow two photographs of an empty warehouse by Craftsman Concrete Floors on Unsplash
(NADTQRbS0s4 and hnMqVv0EkRc): saw cuts that follow the column grid, girders a twelfth of the clear
height, guards on the lower third of the columns, and lamps drawn out into streaks by the floor.
Built in game units with the bed's top at the origin, Z up and the default camera towards -Y.
Views use the game's own camera: home corner far low close behind. Pass a subset in VIEWS.
SAMPLES=96 SCALE=100 /Applications/Blender.app/Contents/MacOS/Blender -b \
  --factory-startup --python-exit-code 1 -P scripts/preview/workshop.py
Add `-- --export` to bake the hall's light and write its model and textures for the game.
"""

import os
import sys
from math import cos, pi, radians, sin, tau
from pathlib import Path
from random import Random

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(Path(__file__).parent))
from nodes import Nodes  # noqa: E402

OUT = ROOT / ".previews/workshop"
OUT.mkdir(parents=True, exist_ok=True)
FLOOR = -0.65
HALF = 32.6  # from the press to each wall
CLEAR = 16.3  # to the underside of the purlins
METRE = 2.13  # the press stands about 1.8 m tall
BAY = HALF * 2 / 5
SLAB = BAY / 2  # the press stands in the middle of one, clear of the saw cuts
LOW = False  # build the plain shapes that the game draws, for the detailed ones to be baked onto
DADO = 3.0

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
rng = Random(4)


# --- Materials ---------------------------------------------------------------------------


def painted(name, color, rough=0.5, metal=0.0, grime=0.5, streaks=0.3, chips=0.0):
    """Paint on steel or masonry in an old hall: uneven, dusty near the floor, with runs down its face."""
    n = Nodes(name, rough, metal)
    broad, fine = n.noise(0.35, 4), n.noise(3.1, 5)
    height = n.math("SUBTRACT", n.add("SeparateXYZ", {0: n.at}).outputs[2], FLOOR)
    runs = n.step(0.52, 0.8, n.noise(2.6, 4, (1, 1, 0.045)))
    low = n.math("MULTIPLY", n.step(1.6, 0.0, height), n.math("MULTIPLY_ADD", fine, 0.8, 0.35))
    dirt = n.math("MULTIPLY", n.math("MAXIMUM", low, n.math("MULTIPLY", runs, streaks)), grime)
    base = n.mix(tuple(v * 0.8 for v in color), tuple(min(1, v * 1.16) for v in color), broad)
    base = n.mix(base, (0.05, 0.043, 0.034), dirt)
    if chips:
        base = n.mix(base, (0.09, 0.075, 0.062), n.math("MULTIPLY", n.step(0.66, 0.69, n.noise(5.5, 6, rough=0.65)), chips))
    return n.done(base, n.math("MULTIPLY_ADD", dirt, 0.35, n.math("MULTIPLY_ADD", fine, 0.16, rough - 0.08)), None, fine, 0.004)


def glow(name, color, strength):
    n = Nodes(name, 1)
    n.set(n.shader.inputs["Base Color"], (0, 0, 0, 1))
    n.set(n.shader.inputs["Emission Color"], (*color, 1))
    n.set(n.shader.inputs["Emission Strength"], strength)
    return n.mat


def daylight():
    """Obscured glass: brighter towards the sky, uneven with dust, no two panes alike."""
    n = Nodes("Daylight", 0.3)
    height = n.math("SUBTRACT", n.add("SeparateXYZ", {0: n.at}).outputs[2], FLOOR)
    pane = n.add("NewGeometry").outputs["Random Per Island"]
    dust = n.math("MULTIPLY_ADD", n.noise(0.9, 5), 0.5, 0.72)
    n.set(n.shader.inputs["Base Color"], (0.02, 0.025, 0.03, 1))
    n.set(n.shader.inputs["Emission Color"], n.mix((0.3, 0.46, 0.6), (0.52, 0.72, 0.9), n.step(8.7, 12, height)))
    n.set(n.shader.inputs["Emission Strength"], n.math("MULTIPLY", dust, n.math("MULTIPLY_ADD", pane, 0.6, 1.5)))
    return n.mat


def concrete():
    """A power-floated slab, sealed and worn: cloudy, scuffed, saw-cut into bays, and marked out round the press."""
    global CONCRETE
    n = Nodes("Sealed concrete", 0.3)
    x, y, _ = n.add("SeparateXYZ", {0: n.at}).outputs
    cloud, mottle, grit = n.noise(0.13, 3), n.noise(1.5, 12, rough=0.72), n.noise(16, 5, rough=0.7)
    # The float's blades leave broad curved strokes.
    warp = n.add("TexNoise", {"Vector": n.at, "Scale": 0.5, "Detail": 2}).outputs[1]
    curl = n.add("VectorMath", {0: n.at, 1: n.add("VectorMath", {0: warp, 1: (4, 4, 0)}, operation="MULTIPLY").outputs[0]}, operation="ADD").outputs[0]
    curl = n.add("VectorMath", {0: curl, 1: (0.5, 7, 1)}, operation="MULTIPLY").outputs[0]
    swirl = n.add("TexNoise", {"Vector": curl, "Scale": 1.0, "Detail": 5, "Roughness": 0.6}).outputs[0]
    tone = n.math("MULTIPLY_ADD", cloud, 0.34, n.math("MULTIPLY_ADD", mottle, 0.85, n.math("MULTIPLY_ADD", swirl, 0.12, -0.16)))
    # Darker than most concrete, for the bed of the press to stand out.
    base = n.mix((0.038, 0.046, 0.05), (0.099, 0.109, 0.112), n.step(0.2, 0.85, tone))
    base = n.mix(base, (0.043, 0.045, 0.045), n.math("MULTIPLY", n.step(0.6, 0.72, grit), 0.32))
    base = n.mix(base, (0.25, 0.25, 0.24), n.math("MULTIPLY", n.step(0.66, 0.74, n.noise(23, 4, rough=0.7)), 0.18))

    CONCRETE = {"tone": base}

    # Each slab was poured on its own day.
    cell = n.add("CombineXYZ", {0: n.math("FLOOR", n.math("DIVIDE", n.math("ADD", x, SLAB / 2), SLAB)), 1: n.math("FLOOR", n.math("DIVIDE", n.math("ADD", y, SLAB / 2), SLAB))}).outputs[0]
    pour = n.add("TexWhiteNoise", {0: cell}, noise_dimensions="3D").outputs[0]
    base = n.mix(base, (0.025, 0.026, 0.027), n.math("MULTIPLY", pour, 0.22))

    # Saw cuts, with the dirt that gathers along them.
    away = [n.math("MULTIPLY", n.math("ABSOLUTE", n.math("SUBTRACT", n.math("FRACT", n.math("DIVIDE", v, SLAB)), 0.5)), SLAB) for v in (x, y)]
    cut = n.math("MINIMUM", *away)
    joint = n.step(0.02, 0.011, cut)
    grime = n.math("MULTIPLY", n.step(0.24, 0.0, n.math("ADD", cut, n.math("MULTIPLY", mottle, 0.16))), 0.5)

    # Hairline cracks, only here and there.
    bend = n.add("VectorMath", {0: n.at, 1: n.add("VectorMath", {0: n.add("TexNoise", {"Vector": n.at, "Scale": 0.9, "Detail": 6}).outputs[1], 1: (1.3, 1.3, 0)}, operation="MULTIPLY").outputs[0]}, operation="ADD").outputs[0]
    crack = n.add("TexVoronoi", {"Vector": bend, "Scale": 0.13}, feature="DISTANCE_TO_EDGE").outputs[0]
    crack = n.math("MULTIPLY", n.step(0.0022, 0.0006, crack), n.math("MULTIPLY", n.step(0.56, 0.66, n.noise(0.11, 2)), n.step(5.5, 8.0, n.add("VectorMath", {0: n.at}, operation="LENGTH").outputs[1])))

    # Oil and water have dried where people work.
    near = n.step(9.0, 1.5, n.add("VectorMath", {0: n.at}, operation="LENGTH").outputs[1])
    stain = n.math("MULTIPLY", n.step(0.57, 0.66, n.noise(0.75, 6, rough=0.55)), n.math("MULTIPLY_ADD", near, 0.5, 0.18))
    spots = n.math("MULTIPLY", n.step(0.7, 0.72, n.noise(2.7, 2)), n.math("MULTIPLY", near, 0.6))
    base = n.mix(base, (0.036, 0.034, 0.031), n.math("MULTIPLY", n.math("MAXIMUM", n.math("MAXIMUM", grime, stain), spots), 0.75))
    base = n.mix(base, (0.018, 0.018, 0.018), n.math("MULTIPLY", n.math("MAXIMUM", joint, crack), 0.85))

    CONCRETE.update(rough=n.math("ADD", n.math("MULTIPLY_ADD", n.noise(0.34, 6, rough=0.6), 0.2, n.math("MULTIPLY_ADD", mottle, 0.13, n.math("MULTIPLY_ADD", swirl, 0.04, 0.03))), n.math("MULTIPLY", n.step(0.64, 0.7, n.noise(1.9, 3, (1, 0.05, 1))), 0.08)), stain=n.math("MAXIMUM", n.step(0.57, 0.66, n.noise(0.75, 6, rough=0.55)), n.step(0.7, 0.72, n.noise(2.7, 2))), cloud=cloud)

    # The painted outline of the press's cell, scuffed through to the slab.
    edge = n.math("MAXIMUM", n.math("SUBTRACT", n.math("ABSOLUTE", x), 2.15), n.math("SUBTRACT", n.math("ABSOLUTE", y), 1.74))
    line = n.step(0.052, 0.046, n.math("ABSOLUTE", edge))
    kept = n.step(0.62, 0.5, n.math("MULTIPLY_ADD", n.noise(9, 7, rough=0.7), 0.7, n.math("MULTIPLY", n.noise(1.6, 3), 0.42)))
    line = n.math("MULTIPLY", line, n.math("MULTIPLY_ADD", kept, 0.85, 0.08))
    base = n.mix(base, (0.52, 0.29, 0.035), line)

    # Wheels and boots polish some places and scour others.
    worn = n.math("MULTIPLY_ADD", n.noise(0.34, 6, rough=0.6), 0.2, n.math("MULTIPLY_ADD", mottle, 0.13, n.math("MULTIPLY_ADD", swirl, 0.04, 0.03)))
    scour = n.math("MULTIPLY", n.step(0.64, 0.7, n.noise(1.9, 3, (1, 0.05, 1))), 0.08)
    shine = n.math("ADD", worn, n.math("ADD", scour, n.math("MULTIPLY", n.math("MAXIMUM", joint, grime), 0.4)))
    relief = n.math("MULTIPLY_ADD", n.math("MAXIMUM", joint, crack), -1.0, n.math("MULTIPLY_ADD", n.noise(1.3, 3), 0.22, n.math("MULTIPLY_ADD", swirl, 0.02, n.math("MULTIPLY", grit, 0.04))))
    return n.done(base, shine, None, relief, 0.011)


def rubber_marks():
    """Black streaks left by a forklift's tyres, broken up by the slab's grain."""
    n = Nodes("Tyre marks", 0.42)
    n.done((0.012, 0.012, 0.012))
    across = n.add("Attribute", attribute_name="across").outputs["Fac"]
    fade = n.add("Attribute", attribute_name="fade").outputs["Fac"]
    grain = n.math("MULTIPLY_ADD", n.noise(7, 6, rough=0.7), 0.7, n.math("MULTIPLY", n.noise(0.8, 3), 0.5))
    soft = n.step(1.0, 0.55, n.math("ABSOLUTE", across))
    n.set(n.shader.inputs["Alpha"], n.math("MULTIPLY", n.math("MULTIPLY", n.step(0.52, 0.78, grain), soft), n.math("MULTIPLY", fade, 0.55)))
    return n.mat


CLADDING = painted("Cladding", (0.185, 0.25, 0.28), 0.46, 0.0, 0.55, 0.45)
BLOCK = painted("Dado", (0.034, 0.066, 0.085), 0.42, 0.0, 0.65, 0.2, 0.35)
PANEL = painted("Perforated steel", (0.055, 0.102, 0.15), 0.4, 0.12, 0.26, 0.2)
OCHRE = painted("Ochre", (0.36, 0.2, 0.045), 0.42, 0.0, 0.4, 0.2, 0.6)
FRAME = painted("Frame steel", (0.035, 0.044, 0.05), 0.45, 0.0, 0.3, 0.1, 0.2)
SHUTTER = painted("Shutter", (0.17, 0.215, 0.235), 0.38, 0.35, 0.6, 0.55)
DECK = painted("Roof deck", (0.5, 0.54, 0.56), 0.42, 0.3, 0.0, 0.0)
LOCKER = painted("Lockers", (0.115, 0.155, 0.175), 0.36, 0.0, 0.4, 0.15, 0.3)
GALVANISED = painted("Galvanised", (0.36, 0.37, 0.37), 0.4, 0.8, 0.3, 0.1)
BLACK = painted("Black", (0.012, 0.012, 0.013), 0.5, 0.0, 0.1, 0.0)
RED = painted("Signal red", (0.4, 0.022, 0.015), 0.3, 0.0, 0.15, 0.0)
WHITE = painted("White", (0.6, 0.6, 0.57), 0.45, 0.0, 0.3, 0.2)
DRUM = painted("Drum blue", (0.03, 0.085, 0.17), 0.36, 0.0, 0.35, 0.1, 0.4)
TIMBER = painted("Pallet timber", (0.3, 0.2, 0.115), 0.75, 0.0, 0.5, 0.4)
GLASS = daylight()
SKYLIGHT = glow("Skylight", (0.72, 0.85, 1.0), 7)
LAMP = glow("Lamp", (1.0, 0.86, 0.68), 120)
WASH = glow("Wash lamp", (1.0, 0.86, 0.68), 60)
EXIT = glow("Exit sign", (0.05, 0.62, 0.22), 1.6)


# --- Geometry ----------------------------------------------------------------------------

place = Matrix()  # turns a wall's drawing to its side of the hall
# Too shallow to need a shape of their own in the game.
DETAILS = {"Drawer", "Pull", "Label", "Latch", "Clamp", "Locker door", "Louvre", "Handle", "Number", "Push bar", "Kick plate", "Exit sign", "Extinguisher sign", "Cabinet door", "Cabinet lock", "Button", "Bung", "Bollard band"}


def mesh(name, verts, faces, mat, smooth=False):
    data = bpy.data.meshes.new(name)
    data.from_pydata([place @ Vector(v) for v in verts], [], faces)
    data.materials.append(mat)
    if smooth:
        data.shade_smooth()
        data.set_sharp_from_angle(angle=radians(40))
    ob = bpy.data.objects.new(name, data)
    scene.collection.objects.link(ob)
    return ob


def on_wall(x, out, z):
    """Along the wall, out from it, and up from the floor."""
    return Vector((x, HALF - out, FLOOR + z))


def box(name, size, at, mat, edge=0.02):
    """A box centred on a point of the wall."""
    if LOW and name in DETAILS:
        return
    w, d, h = (v / 2 for v in size)
    c = on_wall(*at)
    points = [c + Vector((x * w, y * d, z * h)) for x in (-1, 1) for y in (-1, 1) for z in (-1, 1)]
    ob = mesh(name, points, [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)], mat)
    if edge and not LOW:
        mod = ob.modifiers.new("Edge", "BEVEL")
        mod.width, mod.segments = min(edge, min(size) * 0.3), 2
    return ob


def extrude(name, outline, start, end, mat, up=(0, 0, 1), closed=True, smooth=False):
    """Push a section from one point to another. Its Y axis points up."""
    start, end = Vector(start), Vector(end)
    way = (end - start).normalized()
    side = way.cross(Vector(up)).normalized()
    top = side.cross(way)
    n = len(outline)
    verts = [p + side * x + top * y for p in (start, end) for x, y in outline]
    faces = [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n if closed else n - 1)]
    if closed:
        faces += [tuple(range(n))[::-1], tuple(range(n, 2 * n))]
    return mesh(name, verts, faces, mat, smooth)


def section(depth, width, web, flange):
    """An I beam, centred."""
    d, w, t = depth / 2, width / 2, web / 2
    return [(-w, -d), (w, -d), (w, flange - d), (t, flange - d), (t, d - flange), (w, d - flange), (w, d), (-w, d), (-w, d - flange), (-t, d - flange), (-t, flange - d), (-w, flange - d)]


def lathe(name, profile, at, mat, n=32):
    if LOW and name in DETAILS:
        return
    n = n // 2 if LOW else n
    at = Vector(at)
    verts = [at + Vector((r * cos(tau * i / n), r * sin(tau * i / n), z)) for r, z in profile for i in range(n)]
    faces = [(j * n + i, j * n + (i + 1) % n, (j + 1) * n + (i + 1) % n, (j + 1) * n + i) for j in range(len(profile) - 1) for i in range(n)]
    return mesh(name, verts, faces, mat, True)


def pipe(name, points, radius, mat, n=12):
    data = bpy.data.curves.new(name, "CURVE")
    data.dimensions, data.bevel_depth, data.bevel_resolution = "3D", radius, 0 if LOW else 3
    line = data.splines.new("POLY")
    line.points.add(len(points) - 1)
    for p, at in zip(line.points, points):
        p.co = (*(place @ Vector(at)), 1)
    data.materials.append(mat)
    scene.collection.objects.link(bpy.data.objects.new(name, data))


def letters(text, size, at, mat):
    if LOW:
        return
    data = bpy.data.curves.new(text, "FONT")
    data.body, data.size, data.align_x, data.align_y, data.extrude = text, size, "CENTER", "CENTER", 0.004
    data.font = bpy.data.fonts.load("/System/Library/Fonts/Supplemental/DIN Condensed Bold.ttf", check_existing=True)
    data.materials.append(mat)
    ob = bpy.data.objects.new(text, data)
    ob.matrix_world = place @ Matrix.Translation(on_wall(*at)) @ Matrix.Rotation(pi / 2, 4, "X")
    scene.collection.objects.link(ob)


# --- The walls ---------------------------------------------------------------------------

POST = 0.62  # depth and width of a wall column
SILL, HEAD = 8.8, 12.2  # the band of windows


def sheet(x0, x1, z0, z1):
    """Trapezoid liner sheet. Its ribs line up from one piece to the next."""
    pitch, deep = 0.426, 0.075
    if LOW:
        mesh("Cladding", [on_wall(x, 0.06 + deep, z) for x, z in ((x0, z0), (x1, z0), (x1, z1), (x0, z1))], [(0, 1, 2, 3)], CLADDING)
        return
    steps = [(0, 0), (0.42, 0), (0.55, deep), (0.87, deep)]
    line, k = [], int(x0 // pitch) - 1
    while k * pitch < x1:
        line += [((k + t) * pitch, d) for t, d in steps]
        k += 1
    line = [(x0, 0), *[(x, d) for x, d in line if x0 < x < x1], (x1, 0)]
    verts = [on_wall(x, 0.06 + d, z) for z in (z0, z1) for x, d in line]
    n = len(line)
    mesh("Cladding", verts, [(i, i + 1, n + i + 1, n + i) for i in range(n - 1)], CLADDING)


def dado(x0, x1):
    w, x = x1 - x0, (x0 + x1) / 2
    box("Dado", (w, 0.34, DADO - 0.2), (x, 0.17, DADO / 2 - 0.1), BLOCK, 0.03)
    box("Dado stripe", (w, 0.36, 0.2), (x, 0.18, DADO - 0.1), OCHRE, 0.03)
    box("Skirting", (w, 0.4, 0.22), (x, 0.2, 0.11), BLACK, 0.02)


def windows(x):
    """One bay of the strip: six panes over six, in steel sections."""
    wide, high = BAY - POST - 0.1, HEAD - SILL
    left = x - wide / 2
    if LOW:
        mesh("Pane", [on_wall(a, 0.04, z) for a, z in ((left, SILL), (left + wide, SILL), (left + wide, HEAD), (left, HEAD))], [(0, 1, 2, 3)], GLASS)
    for i in range(0 if LOW else 6):
        for j, (low, tall) in enumerate(((SILL, high * 0.62), (SILL + high * 0.62, high * 0.38))):
            w = wide / 6
            verts = [on_wall(left + i * w, 0.04, low), on_wall(left + (i + 1) * w, 0.04, low), on_wall(left + (i + 1) * w, 0.04, low + tall), on_wall(left + i * w, 0.04, low + tall)]
            mesh("Pane", verts, [(0, 1, 2, 3)], GLASS)
    for i in range(7):
        box("Mullion", (0.13 if i % 3 else 0.2, 0.2, high), (left + i * wide / 6, 0.12, (SILL + HEAD) / 2), FRAME, 0.015)
    for z, h in ((SILL, 0.2), (SILL + high * 0.62, 0.12), (HEAD, 0.2)):
        box("Transom", (wide, 0.22, h), (x, 0.12, z), FRAME, 0.015)
    box("Sill", (wide + 0.1, 0.42, 0.08), (x, 0.22, SILL - 0.13), GALVANISED, 0.015)


def shutter(x, number):
    """A roller shutter in its guides, with the barrel boxed in above, a motor and two bollards."""
    wide, high = 4.2 * METRE, 3.45 * METRE
    slat = 0.225
    curve = [(0.02, 0), (0.075, 0.04), (0.1, 0.1), (0.075, 0.16), (0.02, 0.2), (0.005, 0.212)]
    line = [(out, k * slat + z) for k in range(int(high / slat) + 1) for out, z in curve]
    if LOW:
        line = [(0.1, line[0][1]), (0.1, line[-1][1])]
    verts = [on_wall(x + s * wide / 2, 0.1 + out, 0.24 + z) for s in (-1, 1) for out, z in line]
    n = len(line)
    mesh("Shutter", verts, [(i, i + 1, n + i + 1, n + i) for i in range(n - 1)], SHUTTER, True)
    box("Bottom bar", (wide, 0.18, 0.24), (x, 0.17, 0.14), GALVANISED, 0.02)
    box("Seal", (wide, 0.1, 0.05), (x, 0.17, 0.02), BLACK, 0.01)
    for s in (-1, 1):
        box("Guide", (0.34, 0.36, high + 0.3), (x + s * (wide / 2 + 0.12), 0.2, high / 2 + 0.15), FRAME, 0.03)
        at = on_wall(x + s * (wide / 2 + 0.75), 1.5, 0)
        lathe("Bollard", [(0.19, 0), (0.19, 2.0), (0.17, 2.1), (0.1, 2.16), (0, 2.18)], at, OCHRE)
        for z in (1.15, 1.6):
            lathe("Bollard band", [(0.19, z), (0.194, z), (0.194, z + 0.22), (0.19, z + 0.22)], at, BLACK)
        lathe("Bollard foot", [(0.34, 0), (0.34, 0.035), (0.2, 0.04)], at, GALVANISED)
    box("Barrel box", (wide + 0.66, 1.0, 0.98), (x, 0.5, high + 0.6), SHUTTER, 0.05)
    box("Motor", (0.5, 0.62, 0.5), (x + wide / 2 + 0.66, 0.45, high + 0.42), FRAME, 0.06)
    box("Switch box", (0.34, 0.2, 0.55), (x + wide / 2 + 0.86, 0.46, 2.55), WHITE, 0.03)
    for z, mat in ((2.68, BLACK), (2.55, BLACK), (2.41, RED)):
        button = lathe("Button", [(0.045, -0.02), (0.045, 0.02), (0, 0.02)], (0, 0, 0), mat, 14)
        if button:
            button.matrix_world = place @ Matrix.Translation(on_wall(x + wide / 2 + 0.86, 0.57, z)) @ Matrix.Rotation(pi / 2, 4, "X") @ place.inverted()
    pipe("Conduit", [on_wall(x + wide / 2 + 0.86, 0.42, 2.8), on_wall(x + wide / 2 + 0.86, 0.42, high + 0.2)], 0.035, GALVANISED)
    letters(number, 1.15, (x - wide / 2 - 1.05, 0.352, 1.55), WHITE)


def wash(x, z, long=2.6):
    """A hooded batten on two arms, lighting the wall below it."""
    out = 1.75
    verts = [on_wall(x + dx * long / 2, out + dy * 0.14, z) for dx, dy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    mesh("Wash lamp", verts, [(0, 1, 2, 3)], WASH)
    box("Wash hood", (long + 0.12, 0.4, 0.14), (x, out, z + 0.09), FRAME, 0.03)
    for dx in (-1, 1):
        box("Wash arm", (0.06, out, 0.06), (x + dx * long * 0.36, out / 2, z + 0.14), FRAME, 0.01)


def lockers(x, count):
    w, h, d = 0.4 * METRE, 1.8 * METRE, 0.5 * METRE
    left = x - count * w / 2
    out = 0.42 + d / 2
    box("Locker plinth", (count * w - 0.06, d - 0.12, 0.2), (x, out, 0.1), BLACK, 0.01)
    box("Locker body", (count * w, d, h - 0.2), (x, out, h / 2 + 0.1), LOCKER, 0.02)
    front = 0.42 + d
    for i in range(count):
        at = left + (i + 0.5) * w
        box("Locker door", (w - 0.035, 0.04, h - 0.29), (at, front + 0.012, h / 2 + 0.1), (DRUM if i == (1 if x > 0 else 3) else LOCKER), 0.012)
        for low in (0.55, h - 0.62):
            for k in range(5):
                box("Louvre", (w * 0.5, 0.03, 0.026), (at, front + 0.036, low + k * 0.07), LOCKER, 0.01)
        box("Handle", (0.05, 0.07, 0.26), (at + w * 0.33, front + 0.06, h * 0.52), GALVANISED, 0.012)
        box("Number", (0.17, 0.01, 0.09), (at, front + 0.036, h - 0.85), WHITE, 0.004)


def pallets(x, out, count, turn=0.0):
    long, wide = 1.2 * METRE, 0.8 * METRE
    global place
    outer = place
    for k in range(count):
        c = on_wall(x + rng.uniform(-0.05, 0.05), out + rng.uniform(-0.04, 0.04), 0)
        place = outer @ Matrix.Translation(c) @ Matrix.Rotation(turn + rng.uniform(-0.03, 0.03), 4, "Z") @ Matrix.Translation(-c)
        z = k * 0.144 * METRE
        cx, co = c.x, HALF - c.y
        if LOW:
            box("Pallet", (long, wide, 0.3), (cx, co, z + 0.152), TIMBER)
            continue
        for i in range(3):
            y = (i - 1) * (wide / 2 - 0.1)
            box("Pallet foot", (long, 0.21, 0.045), (cx, co + y, z + 0.023), TIMBER, 0.006)
            for j in range(3):
                box("Pallet block", (0.28, 0.2, 0.166), (cx + (j - 1) * (long / 2 - 0.14), co + y, z + 0.128), TIMBER, 0.006)
        for j in range(3):
            box("Pallet bearer", (0.3, wide, 0.045), (cx + (j - 1) * (long / 2 - 0.15), co, z + 0.233), TIMBER, 0.006)
        for i in range(5):
            box("Pallet board", (long, 0.3 if i % 2 == 0 else 0.2, 0.046), (cx, co + (i - 2) * (wide - 0.3) / 4, z + 0.281), TIMBER, 0.006)
    place = outer


def drum(x, out, mat=DRUM):
    r, h = 0.29 * METRE, 0.88 * METRE
    ring = lambda z: [(r, z - 0.06), (r + 0.035, z - 0.025), (r + 0.035, z + 0.025), (r, z + 0.06)]
    lathe("Drum", [(r - 0.02, 0), (r + 0.02, 0.02), (r + 0.02, 0.06), (r, 0.09), *ring(h * 0.36), *ring(h * 0.66), (r, h - 0.09), (r + 0.02, h - 0.06), (r + 0.02, h), (r - 0.03, h), (r - 0.04, h - 0.05), (0, h - 0.05)], on_wall(x, out, 0), mat, 48)
    lathe("Bung", [(0.08, 0), (0.08, 0.04), (0, 0.04)], on_wall(x + r * 0.55, out, h - 0.05), GALVANISED, 16)


def way_out(x):
    """A steel door with a lit exit sign."""
    w, h = 1.0 * METRE, 2.1 * METRE
    box("Door frame", (w + 0.3, 0.44, h + 0.15), (x, 0.22, h / 2 + 0.07), FRAME, 0.03)
    box("Door", (w, 0.1, h), (x, 0.44, h / 2 + 0.02), LOCKER, 0.02)
    box("Push bar", (w * 0.8, 0.12, 0.1), (x, 0.56, h * 0.47), GALVANISED, 0.03)
    box("Kick plate", (w * 0.92, 0.02, 0.4), (x, 0.5, 0.3), GALVANISED, 0.008)
    box("Sign box", (1.3, 0.16, 0.5), (x, 0.42, h + 0.6), BLACK, 0.02)
    box("Exit sign", (1.2, 0.02, 0.42), (x, 0.51, h + 0.6), EXIT, 0.004)
    letters("EXIT", 0.42, (x, 0.525, h + 0.575), WHITE)


def extinguisher(x):
    at = on_wall(x, 0.6, 1.3)
    lathe("Extinguisher", [(0, 0), (0.15, 0.01), (0.165, 0.06), (0.165, 0.9), (0.13, 1.03), (0.05, 1.09), (0.05, 1.2), (0, 1.2)], at, RED, 24)
    box("Extinguisher head", (0.1, 0.24, 0.1), (x, 0.66, 2.55), BLACK, 0.02)
    box("Extinguisher sign", (0.42, 0.02, 0.42), (x, 0.15, 3.75), RED, 0.004)


def cabinet(x):
    box("Cabinet", (0.8 * METRE, 0.55, 1.9 * METRE), (x, 0.62, 2.35), GALVANISED, 0.04)
    box("Cabinet door", (0.76 * METRE, 0.05, 1.82 * METRE), (x, 0.92, 2.35), LOCKER, 0.02)
    box("Cabinet lock", (0.09, 0.06, 0.24), (x + 0.6, 0.97, 2.4), BLACK, 0.015)
    for dx in (-0.4, -0.2, 0):
        pipe("Conduit", [on_wall(x + dx, 0.3, 4.3), on_wall(x + dx, 0.3, SILL)], 0.045, GALVANISED)


def tool_panel(x, out):
    """Two perforated steel panels. Bake the shallow tools and their shadows into the front."""
    for side in (-1, 1):
        box("Tool panel", (2.12, 0.06, 1.68), (x + side * 1.07, out - 0.03, 2.8), PANEL)
    if LOW:
        return

    def point(dx, z, depth=0.057):
        return on_wall(x + dx, out + depth, z)

    # Square slots on a 50 mm pitch. One sheet of dark recesses per bench.
    verts, faces = [], []
    for i in range(-19, 20):
        if not i:
            continue
        for j in range(15):
            faces.append(tuple(range(len(verts), len(verts) + 4)))
            verts.extend(point(i * 0.107 + a, 2.05 + j * 0.107 + b, 0.003)
                         for a, b in ((-0.017, -0.02), (0.017, -0.02), (0.017, 0.02), (-0.017, 0.02)))
    mesh("Slots", verts, faces, BLACK)

    # Combination spanners hang from their ring ends on individual hooks.
    for i in range(7):
        dx, r = -1.926 + i * 0.214, 0.088 - i * 0.006
        bottom = 3.38 - 9.5 * r
        pipe("Hook", [point(dx, 3.441, 0), point(dx, 3.441, 0.094)], 0.014, FRAME)
        top = 3.441 - r * 0.54
        pipe("Ring", [point(dx + r * 0.72 * cos(tau * j / 16), top + r * 0.72 * sin(tau * j / 16))
                      for j in range(17)], r * 0.21, GALVANISED)
        box("Shank", (r * 0.61, 0.028, top - bottom - r), (x + dx, out + 0.057, (top + bottom) / 2), GALVANISED)
        fork = [(-0.49, -0.91), (-0.96, -0.33), (-0.97, 0.32), (-0.36, 0.79), (0.36, 0.79),
                (0.97, 0.32), (0.96, -0.33), (0.49, -0.91), (0.49, 0.09), (0, 0.37), (-0.49, 0.09)]
        extrude("Open jaw", [(a * r, b * r) for a, b in fork], point(dx, bottom, 0.04),
                point(dx, bottom, 0.074), GALVANISED)

    for dx, mat in ((-0.32, BLACK), (0.2, GALVANISED)):
        box("Hammer head", (0.42, 0.095, 0.18 if mat == BLACK else 0.123), (x + dx, out + 0.066, 3.4), mat)
        pipe("Hickory", [point(dx, 3.4), point(dx - 0.05, 2.51)], 0.041, TIMBER)
        for side in (-1, 1):
            box("Hook", (0.043, 0.12, 0.045), (x + dx + side * 0.091, out + 0.06, 3.29), FRAME)
    for dx, mat in ((0.65, RED), (0.963, OCHRE)):
        for side in (-1, 1):
            pipe("Pliers", [point(dx + side * a, z) for a, z in ((0.027, 3.51), (0.046, 3.37), (-0.076, 3.2))], 0.028, GALVANISED)
            pipe("Grip", [point(dx + side * a, z) for a, z in ((0.069, 3.22), (0.102, 3.07), (0.087, 2.91))], 0.033, mat)
    box("Driver rack", (0.85, 0.11, 0.063), (x + 1.595, out + 0.055, 3.18), BLACK)
    for i in range(5):
        dx = 1.28 + i * 0.16
        pipe("Shaft", [point(dx, 3.17), point(dx, 2.9 - 0.045 * i)], 0.015, GALVANISED)
        pipe("Driver", [point(dx, 3.2), point(dx, 3.45 + 0.014 * i)], 0.052, BLACK)
        pipe("Cap", [point(dx, 3.39), point(dx, 3.47 + 0.014 * i)], 0.054, RED if i < 2 else OCHRE)


def bench_vice(x, out):
    """Cast swivel base, sliding jaw overhanging the left end and a loose tommy bar."""
    lathe("Swivel", [(0.245, 0), (0.245, 0.042), (0.189, 0.06), (0.147, 0.14), (0, 0.14)],
          on_wall(x, out, 1.96), DRUM, 24)
    box("Slide", (0.83, 0.16, 0.117), (x - 0.194, out, 2.145), GALVANISED)
    box("Barrel", (0.48, 0.264, 0.21), (x + 0.012, out, 2.15), DRUM, 0.066)
    box("Anvil", (0.18, 0.23, 0.054), (x + 0.184, out, 2.265), GALVANISED)
    for dx, side in ((-0.49, 1), (-0.135, -1)):
        box("Jaw", (0.172, 0.29, 0.292), (x + dx, out, 2.23), DRUM, 0.046)
        box("Jaw plate", (0.056, 0.306, 0.092), (x + dx + side * 0.082, out, 2.345), GALVANISED)
    pipe("Hub", [on_wall(x + dx, out, 2.144) for dx in (-0.69, -0.57)], 0.079, FRAME)
    for t in (-0.53, 0.19):
        pipe("Stop", [on_wall(x - 0.643, out + 0.44 * t, 2.144 + t + dz) for dz in (-0.032, 0.032)], 0.044, GALVANISED)
    pipe("Handle", [on_wall(x - 0.643, out + 0.44 * t, 2.144 + t) for t in (-0.53, 0.19)], 0.021, GALVANISED)


def service_bench(x, out):
    """TAFF Tool JB4720 pedestal layout with a SanJi FZ-1007A style tool rack."""
    for dx in (-2.03, 2.03):
        for dy in (-0.64, 0.64):
            box("Foot", (0.232, 0.22, 0.048), (x + dx, out + dy, 0.024), FRAME)
            box("Leg", (0.156, 0.13, 1.827), (x + dx, out + dy, 0.955), LOCKER)
        box("Cross rail", (0.13, 1.24, 0.123), (x + dx, out, 0.325), LOCKER)
        box("Upright", (0.094, 0.14, 1.84), (x + dx, out - 0.77, 2.88), LOCKER)
    box("Stretcher", (4.05, 0.11, 0.19), (x, out - 0.63, 0.34), LOCKER)
    box("Apron", (4.12, 1.24, 0.15), (x, out, 1.795), LOCKER)
    box("Block top", (4.46, 1.66, 0.09), (x, out, 1.915), TIMBER, 0.012)
    box("Pedestal", (1.32, 1.39, 1.55), (x + 1.26, out, 0.95), LOCKER)
    z = 1.602
    for height in (0.17, 0.17, 0.22, 0.32, 0.46):
        box("Drawer", (1.205, 0.05, height - 0.014), (x + 1.26, out + 0.715, z - height / 2), DRUM)
        box("Pull", (1.173, 0.07, 0.055), (x + 1.26, out + 0.755, z - 0.039), GALVANISED)
        box("Label", (0.255, 0.012, 0.056), (x + 0.87, out + 0.745, z - 0.106), WHITE)
        z -= height
    box("Latch", (0.086, 0.03, 0.068), (x + 1.76, out + 0.704, 1.66), BLACK)
    tool_panel(x, out - 0.614)
    box("Task hood", (4.28, 0.79, 0.092), (x, out - 0.451, 3.705), LOCKER)
    mesh("Bench light", [on_wall(x + a, out + b, 3.65) for a, b in
                         ((-1.82, -0.31), (1.82, -0.31), (1.82, -0.17), (-1.82, -0.17))], [(0, 1, 2, 3)], WASH)
    bench_vice(x - 1.794, out + 0.43)
    # Open parts bins clipped to a rail, with a lowered lip for finger access.
    box("Bin rail", (1.66, 0.078, 0.096), (x + 1.175, out - 0.577, 2.443), FRAME)
    for i in range(4):
        dx = x + 0.578 + 0.4 * i
        mat = RED if i < 3 else DRUM
        box("Bin", (0.368, 0.417, 0.139), (dx, out - 0.346, 2.278), mat)
        box("Back", (0.365, 0.034, 0.209), (dx, out - 0.534, 2.377), mat)
        for side in (-1, 1):
            a = dx + side * 0.17
            extrude("Bin side", [(0, 0), (0.41, 0), (0.41, 0.207), (0.157, 0.207)],
                    on_wall(a, out - 0.137, 2.275), on_wall(a - 0.014, out - 0.137, 2.275), mat, up=(0, 0, 1))
        box("Label", (0.172, 0.018, 0.053), (dx, out - 0.135, 2.286), WHITE)


def tool_chest(x, out):
    """Mobile tool chest with alternating drawer depths and a push rail."""
    for dx in (-1.07, 1.07):
        for dy in (-0.44, 0.44):
            box("Caster", (0.25, 0.24, 0.33), (x + dx, out + dy, 0.165), BLACK)
    box("Chest", (2.65, 1.27, 1.69), (x, out, 1.16), RED)
    box("Rubber mat", (2.72, 1.32, 0.11), (x, out, 2.04), BLACK)
    for z in (0.76, 1.1, 1.37, 1.59, 1.79, 1.95):
        box("Drawer", (2.36, 0.04, 0.095), (x, out + 0.65, z - 0.028), FRAME)
        box("Pull", (2.27, 0.065, 0.042), (x, out + 0.68, z), GALVANISED)
    pipe("Rail", [on_wall(x + dx, out + dy, 1.83) for dx, dy in
                  ((1.3, -0.5), (1.62, -0.5), (1.62, 0.5), (1.3, 0.5))], 0.045, GALVANISED)
    box("Tool case", (1.24, 0.79, 0.35), (x - 0.4, out, 2.27), FRAME)
    for dx in (-0.82, 0.02):
        box("Latch", (0.11, 0.035, 0.16), (x + dx, out + 0.4, 2.31), GALVANISED)


def service_run(x, left):
    """Twin compressed air lines drop to a valve at the side of each bay."""
    side = -1 if left else 1
    for i, mat in enumerate((GALVANISED, DRUM)):
        along = x + side * (0.5 + 0.19 * i)
        high = 6.16 + 0.2 * i
        pipe("Supply", [on_wall(a, 0.42, z) for a, z in
                        ((x + side * (BAY - 0.6), high), (along + side * 0.22, high),
                         (along, high - 0.22), (along, 2.17))], 0.05, mat)
        box("Valve", (0.16, 0.25, 0.28), (along, 0.45, 2.19), RED)
    for i in range(5):
        box("Clamp", (0.07, 0.18, 0.51), (x + side * (1.1 + 2.7 * i), 0.41, 6.26), FRAME)


def wall(side, bays):
    """Five bays between columns. Each names what fills it."""
    global place
    place = Matrix.Rotation(side * pi / 2, 4, "Z")
    for i in range(6):
        x = -HALF + i * BAY
        if i in (0, 5):
            continue  # the side walls' last columns stand in the corners
        c = on_wall(x, POST / 2 + 0.12, 0)
        extrude("Post", section(POST, POST, 0.05, 0.075), c, c + Vector((0, 0, CLEAR)), FRAME, up=(0, 1, 0))
        box("Post guard", (POST + 0.05, POST + 0.05, 0.38 * 7.2), (x, POST / 2 + 0.12, 0.19 * 7.2), OCHRE, 0.03)
        box("Base plate", (1.0, 0.95, 0.06), (x, 0.5, 0.03), GALVANISED, 0.01)
    for i, what in enumerate(bays):
        x = -HALF + (i + 0.5) * BAY
        left, right = x - BAY / 2, x + BAY / 2
        windows(x)
        sheet(left, right, HEAD, CLEAR + 1.2)
        kind, *more = what.split()
        if kind == "shutter":
            half, top = 2.1 * METRE + 0.2, 3.45 * METRE
            for a, b in ((left, x - half), (x + half, right)):
                sheet(a, b, DADO, SILL)
                dado(a, b)
            sheet(x - half, x + half, top, SILL)
            shutter(x, more[0])
            wash(x, SILL - 0.35, 3.4)
        else:
            sheet(left, right, DADO, SILL)
            dado(left, right)
        if kind in ("store", "door", "power"):
            wash(x, 7.2)
        if kind == "lockers":
            lockers(x - 3.4, 5)
            lockers(x + 3.4, 5)
            wash(x, 7.2, 3.4)
            service_run(right, True)
            if side == 0:
                service_bench(-6.3, 6.8)
                tool_chest(6.6, 9.5)
                drum(8.95, 8.0, FRAME)
                drum(10.3, 7.84)
                pallets(-10.2, 5.3, 3, -0.08)
            else:
                tool_chest(-5.3, 4.8)
                service_bench(8.3, 6.5)
        if kind == "store":
            pallets(x - 3.2, 1.9, 7)
            pallets(x - 0.2, 1.9, 3, 0.05)
            for dx, out in ((2.6, 1.3), (4.0, 1.4), (3.3, 2.6)):
                drum(x + dx, out)
        if kind == "power":
            service_run(right, True)
            cabinet(x - 1.2)
            extinguisher(x + 1.4)
        if kind == "plain":
            service_run(left, False)
        if kind == "door":
            way_out(x)
            drum(x + 3.4, 1.3, FRAME)
    place = Matrix()


# --- Roof and floor ----------------------------------------------------------------------


def roof():
    top = FLOOR + CLEAR
    for i in range(6):
        y = -HALF + i * BAY + (0.4 if i == 0 else -0.4 if i == 5 else 0)
        extrude("Girder", section(1.4, 0.62, 0.06, 0.09), (-HALF, y, top - 0.7), (HALF, y, top - 0.7), FRAME)
    n = 25
    for i in range(n):
        x = -HALF + (i + 0.5) * HALF * 2 / n
        extrude("Purlin", [(-0.02, 0), (0.17, 0), (0.17, 0.03), (0.02, 0.03), (0.02, 0.45), (-0.17, 0.45), (-0.17, 0.42), (-0.02, 0.42)], (x, -HALF, top), (x, HALF, top), FRAME)
    pitch, deep = 0.53, 0.13
    line, y = [(-HALF, 0), (HALF, 0)] if LOW else [], HALF if LOW else -HALF
    while y < HALF:
        line += [(y, 0), (y + 0.2, 0), (y + 0.27, deep), (y + 0.46, deep)]
        y += pitch
    verts = [(x, y, top + 0.45 + z) for x in (-HALF, HALF) for y, z in line]
    k = len(line)
    mesh("Roof deck", verts, [(i, i + 1, k + i + 1, k + i) for i in range(k - 1)], DECK)
    step = HALF * 2 / n
    for y in (-BAY, BAY):
        for i in (4, 5, 9, 10, 14, 15, 19, 20):
            x = -HALF + (i + 0.5) * step
            a, b = x + 0.2, x + step - 0.2
            mesh("Skylight", [(a, y - BAY * 0.36, top + 0.43), (b, y - BAY * 0.36, top + 0.43), (b, y + BAY * 0.36, top + 0.43), (a, y + BAY * 0.36, top + 0.43)], [(0, 3, 2, 1)], SKYLIGHT)
    # Wind bracing in the end bays.
    for y0, y1 in ((-HALF, -HALF + BAY), (HALF - BAY, HALF)):
        for i in range(5):
            x0, x1 = -HALF + i * BAY, -HALF + (i + 1) * BAY
            pipe("Brace", [(x0, y0, top - 0.12), (x1, y1, top - 0.12)], 0.035, FRAME)
            pipe("Brace", [(x1, y0, top - 0.12), (x0, y1, top - 0.12)], 0.035, FRAME)


def lamps():
    """Three rows of LED battens on wires, one in the middle of each bay."""
    z = FLOOR + CLEAR - 2.6
    for x in (-BAY, 0, BAY):
        for i in range(5):
            y = -HALF + (i + 0.5) * BAY
            long, wide = 3.4, 0.62
            mesh("Lamp", [(x - wide / 2, y - long / 2, z), (x + wide / 2, y - long / 2, z), (x + wide / 2, y + long / 2, z), (x - wide / 2, y + long / 2, z)], [(0, 3, 2, 1)], LAMP)
            extrude("Lamp body", [(-0.36, -0.03), (-0.36, 0.05), (-0.2, 0.24), (0.2, 0.24), (0.36, 0.05), (0.36, -0.03), (0.33, -0.03), (0.33, 0.02), (-0.33, 0.02), (-0.33, -0.03)], (x, y - long / 2 - 0.05, z + 0.01), (x, y + long / 2 + 0.05, z + 0.01), FRAME)
            for dy in (-1.3, 1.3):
                pipe("Lamp wire", [(x, y + dy, z + 0.2), (x, y + dy, z + 2.6)], 0.012, FRAME)
        pipe("Lamp cable", [(x + 0.1, -HALF, FLOOR + CLEAR - 0.1), (x + 0.1, HALF, FLOOR + CLEAR - 0.1)], 0.04, GALVANISED)


def tyre_marks(name, points, width):
    """A strip along a curve, just above the slab. `across` and `fade` tell its paint where it is."""
    path = []
    points = [Vector((*p, 0)) for p in points]
    for i in range(len(points) - 1):
        a, b, c, d = points[max(i - 1, 0)], points[i], points[i + 1], points[min(i + 2, len(points) - 1)]
        for k in range(24):
            t = k / 24
            path.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t**3))
    verts, across, fade = [], [], []
    for i, p in enumerate(path):
        way = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
        side = Vector((-way.y, way.x, 0)) * width / 2
        for s in (-1, 0, 1):
            verts.append(p + side * s + Vector((0, 0, FLOOR + 0.002)))
            across.append(s)
            fade.append(min(1, 3.2 * sin(pi * i / (len(path) - 1))))
    faces = [(i * 3 + j, i * 3 + j + 1, i * 3 + j + 4, i * 3 + j + 3) for i in range(len(path) - 1) for j in (0, 1)]
    ob = mesh(name, verts, faces, MARKS)
    ob.data.attributes.new("across", "FLOAT", "POINT").data.foreach_set("value", across)
    ob.data.attributes.new("fade", "FLOAT", "POINT").data.foreach_set("value", fade)
    ob.visible_shadow = False


MARKS = rubber_marks()


def floor():
    mesh("Floor", [(-HALF, -HALF, FLOOR), (HALF, -HALF, FLOOR), (HALF, HALF, FLOOR), (-HALF, HALF, FLOOR)], [(0, 1, 2, 3)], concrete())
    # A forklift comes from the right-hand shutter, stops by the press and backs away.
    for off in (-0.95, 0.95):
        tyre_marks("Tyre", [(BAY + off, 29), (BAY + off, 19), (10.5 + off, 10), (6.2 + off, 3.6), (5.2 + off * 0.9, -2), (5.6 + off, -7)], 0.34)
        tyre_marks("Tyre", [(6.3 + off, -9), (5.4 + off, -3.5), (3 + off * 0.8, 4.2 + off), (-5, 7.5 + off), (-13 + off, 13), (-BAY + off, 28)], 0.3)
    # Close turns leave a second, shorter pair of scuffs near the loading lane.
    for off in (-0.88, 0.88):
        tyre_marks("Tyre", [(-11 + off, 20), (-10 + off, 12), (-7.6 + off, 6), (-5 + off, 2.0), (-4.2 + off, -4)], 0.28)
    tyre_marks("Skid", [(-5.2, -4.6), (-4.4, -2.4), (-4.5, 0.4)], 0.26)


# --- The press and the camera ------------------------------------------------------------


def press():
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(ROOT / "src/assets/models/press.glb"))
    for ob in set(bpy.data.objects) - before:
        ob.hide_render = ob.name.split(".")[0] in ("point", "wedge", "cylinder", "vblock", "ring", "spikes")
        if ob.name.split(".")[0] == "flat":
            ob.location.z = 1.5  # openPlateY
        if ob.name.split(".")[0] == "needle":
            ob.rotation_mode, ob.rotation_euler = "XYZ", (0, -radians(225), 0)
    # The game draws the ram itself.
    chrome = next(m for m in bpy.data.materials if m.name.startswith("Piston"))
    lathe("Ram", [(0.138, 1.6), (0.138, 2.46)], (0, 0, 0), chrome, 48)
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(ROOT / "src/assets/models/cola-can.glb"))
    can = next(ob for ob in set(bpy.data.objects) - before if ob.type == "MESH")
    can.scale *= 1.06 / can.dimensions.z
    bpy.context.view_layer.update()
    can.location = (-0.1, -0.1, can.location.z - min((can.matrix_world @ v.co).z for v in can.data.vertices))


def work_light():
    """The game's sun: a hard lamp up on the right that lights the press and draws its shadow."""
    bpy.ops.object.light_add(type="AREA", location=(5.1, -8.5, 11.4))
    ob = bpy.context.object
    ob.data.shape, ob.data.size, ob.data.energy, ob.data.color = "DISK", 1.1, 1500, (1, 0.95, 0.87)
    ob.data.spread = radians(70)
    ob.rotation_euler = (Vector((0, 0, 0.4)) - ob.location).to_track_quat("-Z", "Y").to_euler()
    ob.visible_glossy = False


def setup():
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    for device in prefs.devices:
        device.use = device.type == "METAL"
    scene.cycles.device = "GPU"
    scene.cycles.use_denoising = True
    scene.cycles.sample_clamp_indirect = 8
    scene.cycles.max_bounces = 8
    scene.view_settings.view_transform = "ACES 1.3"
    scene.view_settings.exposure = 0.25
    scene.world = bpy.data.worlds.new("Hall")
    scene.world.color = (0, 0, 0)


def render():
    setup()
    scene.cycles.samples = int(os.getenv("SAMPLES", "96"))
    scene.render.resolution_percentage = int(os.getenv("SCALE", "100"))
    # The game's camera: field of view 36 degrees, from above, in game axes.
    shots = {
        "home": ((0, 3.4, 7.3), (0, 1.17, 0), 1500, 1080),
        "corner": ((7, 2.4, 6.5), (0, 1.2, 0), 1500, 1080),
        "far": ((0, 5, 19), (0, 1.2, 0), 1500, 1080),
        "low": ((-6, 0.4, 5), (0, 1.4, 0), 1500, 1080),
        "close": ((1.5, 1.6, 3.6), (0, 0.6, 0), 1500, 1080),
        "behind": ((-7, 3, -7), (0, 1.2, 0), 1500, 1080),
    }
    bpy.ops.object.camera_add()
    cam = scene.camera = bpy.context.object
    cam.data.sensor_fit, cam.data.angle, cam.data.clip_end = "VERTICAL", radians(36), 200
    for name in os.getenv("VIEWS", " ".join(shots)).split():
        (x, y, z), (tx, ty, tz), width, height = shots[name]
        cam.location = (x, -z, y)
        cam.rotation_euler = (Vector((tx, -tz, ty)) - cam.location).to_track_quat("-Z", "Y").to_euler()
        scene.render.resolution_x, scene.render.resolution_y = width, height
        scene.render.filepath = str(OUT / f"{name}.png")
        bpy.ops.render.render(write_still=True)


def hall():
    global rng
    rng = Random(4)
    before = set(scene.objects)
    wall(0, ["store", "shutter 1", "lockers", "shutter 2", "power"])
    wall(1, ["door", "plain", "store", "plain", "power"])
    wall(2, ["power", "shutter 4", "lockers", "shutter 3", "store"])
    wall(3, ["store", "plain", "door", "plain", "store"])
    roof()
    lamps()
    return [ob for ob in scene.objects if ob not in before]


# --- Export ------------------------------------------------------------------------------

ATLAS = int(os.getenv("ATLAS", "4096"))


def only(*obs):
    bpy.ops.object.select_all(action="DESELECT")
    for ob in obs:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = obs[-1]


def outwards(data):
    """Turn a shape's faces out, or a sheet's towards the hall. Light is baked only on the front of a face."""
    bm = bmesh.new()
    bm.from_mesh(data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if any(e.is_boundary for e in bm.edges):
        inside = Vector((0, 0, 5))
        # Close to nothing for a pipe, which is open too but goes all the way round.
        if sum((inside - f.calc_center_median()).normalized().dot(f.normal) * f.calc_area() for f in bm.faces) < -0.2 * sum(f.calc_area() for f in bm.faces):
            bmesh.ops.reverse_faces(bm, faces=bm.faces)
    bm.to_mesh(data)
    bm.free()


def joined(name, obs):
    """One mesh in place of many objects, with their modifiers applied."""
    graph = bpy.context.evaluated_depsgraph_get()
    parts = []
    for ob in obs:
        data = bpy.data.meshes.new_from_object(ob.evaluated_get(graph))
        data.transform(ob.matrix_world)
        outwards(data)
        parts.append(bpy.data.objects.new(name, data))
    for part in parts:
        scene.collection.objects.link(part)
    for ob in obs:
        bpy.data.objects.remove(ob)
    only(*parts)
    bpy.ops.object.join()
    ob = bpy.context.object
    ob.name = name
    return ob


def visible(ob):
    """Drop the faces that no camera in the hall can see, and turn the others towards it."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bm.normal_update()
    tree = BVHTree.FromBMesh(bm)
    cameras = [Vector((x, y, z)) for z in (0.0, 3.5, 11.5) for x in (-24, -14, -5, 5, 14, 24) for y in (-24, -14, -5, 5, 14, 24)]
    hidden = []
    for face in bm.faces:
        middle = face.calc_center_median()
        points = [middle] + [middle.lerp(v.co, t) for v in face.verts for t in (0.97, 0.6)]
        seen = 0
        for point in points:
            for camera in cameras:
                way = camera - point
                facing = way.dot(face.normal)
                if abs(facing) < 0.02 * way.length:
                    continue
                side = 1 if facing > 0 else -1
                if side != seen and tree.ray_cast(point + face.normal * side * 0.0005, way.normalized(), way.length)[0] is None:
                    seen = side
                    if side > 0:
                        break
            if seen > 0:
                break
        if seen < 0:
            face.normal_flip()
        elif not seen:
            hidden.append(face)
    print("Hidden", len(hidden), "of", len(bm.faces))
    bmesh.ops.delete(bm, geom=hidden, context="FACES")
    # Purlins and lamp cables run the length of the hall. Cut at each bay, they fill a square better.
    for way in ((1, 0, 0), (0, 1, 0)):
        for i in range(1, 5):
            geom = [*bm.verts, *bm.edges, *bm.faces]
            cut = bmesh.ops.bisect_plane(bm, geom=geom, plane_co=Vector(way) * (i * BAY - HALF), plane_no=way)["geom_cut"]
            bmesh.ops.split_edges(bm, edges=[e for e in cut if isinstance(e, bmesh.types.BMEdge)])
    bm.to_mesh(ob.data)
    bm.free()


def unwrap(ob):
    """One square for everything, larger where the default camera looks and smaller up in the roof."""
    only(ob)
    ob.data.uv_layers.new(name="UVMap")
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=radians(60), island_margin=0, area_weight=0, correct_aspect=False, scale_to_bounds=False)
    bpy.ops.uv.average_islands_scale()
    bm = bmesh.from_edit_mesh(ob.data)
    uv = bm.loops.layers.uv.active
    for face in bm.faces:
        at = face.calc_center_median()
        size = 0.45 if at.z > FLOOR + HEAD + 0.3 else 0.6 if at.z > FLOOR + SILL - 0.05 else 1.45 if at.y > HALF - 5 else 1
        # Reserve enough texels for the silhouettes baked onto the two tool panels.
        if ob.data.materials[face.material_index] == PANEL and abs(face.normal.y) > 0.99:
            size = 5
        for loop in face.loops:
            loop[uv].uv *= size
    bmesh.update_edit_mesh(ob.data)
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=True, scale=True, rotate_method="AXIS_ALIGNED", margin_method="FRACTION", margin=0.0008, shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")
    loops = np.empty(len(ob.data.loops) * 2, np.float32)
    ob.data.uv_layers[0].data.foreach_get("uv", loops)
    ob.data.calc_loop_triangles()
    u = loops.reshape(-1, 2)
    area = sum(abs(np.linalg.det([u[t.loops[1]] - u[t.loops[0]], u[t.loops[2]] - u[t.loops[0]]])) / 2 for t in ob.data.loop_triangles)
    print(ob.name, len(ob.data.loop_triangles), "triangles fill", round(float(area), 2))


def bake(ob, size, how, samples, source=None, **options):
    """A picture of a mesh, as linear floats."""
    image = bpy.data.images.new("Bake", size, size, float_buffer=True, is_data=True)
    image.generated_color = (0, 0, 0, 0)
    tree = ob.data.materials[0].node_tree
    slot = tree.nodes.new("ShaderNodeTexImage")
    slot.image, tree.nodes.active = image, slot
    only(*filter(None, (source, ob)))
    scene.cycles.samples = samples
    if source:
        options.update(use_selected_to_active=True, cage_extrusion=0.13, max_ray_distance=1.5)
    bpy.ops.object.bake(type=how, use_clear=True, margin=options.pop("margin", size // 256), **options)
    tree.nodes.remove(slot)
    data = np.empty(size * size * 4, np.float32)
    image.pixels.foreach_get(data)
    bpy.data.images.remove(image)
    return data.reshape(size, size, 4)[..., :3]


def denoised(data):
    """Run a baked picture through the renderer's own noise filter."""
    h, w, _ = data.shape
    image = bpy.data.images.new("Noisy", w, h, float_buffer=True, is_data=True)
    image.pixels.foreach_set(np.dstack([data, np.ones((h, w))]).astype(np.float32).ravel())
    path = str(OUT / "denoised.exr")
    tree = scene.compositing_node_group = bpy.data.node_groups.new("Denoise", "CompositorNodeTree")
    tree.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    source, clean, out = tree.nodes.new("CompositorNodeImage"), tree.nodes.new("CompositorNodeDenoise"), tree.nodes.new("NodeGroupOutput")
    source.image = image
    tree.links.new(source.outputs[0], clean.inputs["Image"])
    tree.links.new(clean.outputs[0], out.inputs[0])
    scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = w, h, 100
    scene.render.image_settings.file_format, scene.render.image_settings.color_depth = "OPEN_EXR", "32"
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    scene.compositing_node_group = None
    bpy.data.images.remove(image)
    result = bpy.data.images.load(path)
    result.colorspace_settings.name = "Non-Color"
    back = np.empty(h * w * 4, np.float32)
    result.pixels.foreach_get(back)
    bpy.data.images.remove(result)
    Path(path).unlink()
    return back.reshape(h, w, 4)[..., :3]


def save(name, data, quality, view="Standard"):
    """Write a picture for the game, as this view of the renderer shows it."""
    h, w, _ = data.shape
    image = bpy.data.images.new(name, w, h, float_buffer=True)
    image.pixels.foreach_set(np.dstack([data, np.ones((h, w))]).astype(np.float32).ravel())
    scene.view_settings.view_transform = view
    settings = scene.render.image_settings
    settings.file_format, settings.color_mode, settings.quality = "WEBP", "RGB", quality
    path = ROOT / f"src/assets/textures/{name}.webp"
    image.save_render(str(path), scene=scene)
    print(name, w, h, path.stat().st_size, "bytes")


def glowing(mat, *sockets):
    """Make a material show these three values, each as one colour. Returns what undoes it."""
    tree = mat.node_tree
    output = tree.nodes["Material Output"]
    trio, glow = tree.nodes.new("ShaderNodeCombineColor"), tree.nodes.new("ShaderNodeEmission")
    for socket, into in zip(sockets, trio.inputs):
        tree.links.new(socket, into)
    tree.links.new(trio.outputs[0], glow.inputs[0])
    tree.links.new(glow.outputs[0], output.inputs[0])
    return lambda: tree.links.new(tree.nodes["Principled BSDF"].outputs[0], output.inputs[0])


def flat(name, half, mat):
    data = bpy.data.meshes.new(name)
    data.from_pydata([(-half, -half, FLOOR), (half, -half, FLOOR), (half, half, FLOOR), (-half, half, FLOOR)], [], [(0, 1, 2, 3)])
    data.uv_layers.new(name="UVMap").data.foreach_set("uv", [0, 0, 1, 0, 1, 1, 0, 1])
    data.materials.append(mat)
    ob = bpy.data.objects.new(name, data)
    scene.collection.objects.link(ob)
    return ob


def export(shapes):
    global LOW
    setup()
    detailed = joined("Detailed", shapes)
    LOW = True
    lights, plain = {}, []
    for ob in hall():
        mat = ob.data.materials[0]
        (lights.setdefault(mat.name, []) if mat in (LAMP, WASH, SKYLIGHT) else plain).append(ob)
    low = joined("hall", plain)
    lights = [joined(name, obs) for name, obs in lights.items()]
    for ob in lights:
        ob.hide_render = True
    visible(low)
    unwrap(low)
    picture = Nodes("Hall", 1)
    low.data.materials.clear()
    low.data.materials.append(picture.mat)
    low.data.polygons.foreach_set("material_index", [0] * len(low.data.polygons))

    # Seen from the press, because the sheet steel shines.
    bpy.ops.object.camera_add(location=(0, -5, 3))
    scene.camera = bpy.context.object
    scene.render.bake.view_from = "ACTIVE_CAMERA"
    light = int(os.getenv("SAMPLES", "128"))
    walls = bake(low, ATLAS, "COMBINED", light, detailed)
    print("Brightest wall", np.percentile(walls, (50, 90, 99, 99.9)))
    # Its exposure is right for the walls only: data must stay as it is.
    exposure, scene.view_settings.exposure = scene.view_settings.exposure, 0
    walls = denoised(walls) * 2**exposure
    save("hall", walls, 90, "ACES 1.3")
    low.hide_render = True

    ground = next(ob for ob in scene.objects if ob.name == "Floor")
    marks = [ob for ob in scene.objects if ob.name.startswith(("Tyre", "Skid"))]
    lamp = next(ob for ob in scene.objects if ob.type == "LIGHT")
    big = flat("Ground", HALF, ground.data.materials[0])
    ground.hide_render = True
    for ob in marks:
        ob.hide_render = True
    size = ATLAS // 4
    options = dict(pass_filter={"DIRECT", "INDIRECT"})
    lamp.hide_render = True
    hall_light = denoised(bake(big, size, "DIFFUSE", light * 4, **options))
    others = [ob for ob in scene.objects if ob not in (big, lamp) and ob.type != "CAMERA" and not ob.hide_render]
    for ob in others:
        ob.hide_render = True
    lamp.hide_render = False
    work = bake(big, size, "DIFFUSE", light, **options)
    print("Hall light", hall_light.reshape(-1, 3).mean(0), hall_light.max(), "work light", work.reshape(-1, 3).max(0))
    undo = glowing(big.data.materials[0], CONCRETE["cloud"], CONCRETE["cloud"], CONCRETE["cloud"])
    cloud = bake(big, size, "EMIT", 4)[..., 1]
    undo()
    rubber = joined("Rubber", marks)
    alpha = MARKS.node_tree.nodes["Principled BSDF"].inputs["Alpha"].links[0].from_socket
    glowing(MARKS, alpha, alpha, alpha)
    rubber = bake(big, size, "EMIT", 16, rubber, margin=0)[..., 1]
    light = lambda data: data @ (0.2126, 0.7152, 0.0722) * (1 - np.minimum(rubber * 1.4, 0.7))
    save("floor-light", np.dstack([light(hall_light) / 2, light(work) / 4, cloud]), 95)

    slab = flat("Slab", SLAB / 2, big.data.materials[0])
    big.hide_render = True
    glowing(slab.data.materials[0], CONCRETE["rough"], CONCRETE["tone"], CONCRETE["stain"])
    fine = bake(slab, ATLAS, "EMIT", 4)
    save("floor", fine.reshape(ATLAS // 2, 2, ATLAS // 2, 2, 3).mean((1, 3)), 92)

    for ob in lights:
        ob.hide_render = False
    low.hide_render = False
    only(*lights, low)
    path = ROOT / "src/assets/models/hall.glb"
    bpy.ops.export_scene.gltf(filepath=str(path), use_selection=True, export_normals=False, export_animations=False)
    print("Exported", path.stat().st_size, "bytes")


shapes = hall()
floor()
press()
work_light()
if "--export" in sys.argv:
    export(shapes)
else:
    render()
