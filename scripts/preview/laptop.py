"""Original 16-inch Press Lab laptop, modelled in centimetres with its working parts inside.

Views: studio front back corner inside flat layers point crater. Pass a subset in VIEWS.
The flat and point views are staged by hand to show the intended damage; loose keys and
shards settle under Blender's rigid body solver. Needs rsvg-convert for the artwork.
Append -- --export to write the game model and its collision hulls instead.
"""

import json
import os
import sys
from math import cos, hypot, pi, radians, sin
from pathlib import Path
from random import Random

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
os.environ.setdefault("MODEL", "laptop")
import laptop_art as art
from laptop_art import LID, WELL, D, W, keys
from masonry import noise
from studio import aim, cam, out, scene, shot, tube

GAME = "--export" in sys.argv
views = [] if GAME else os.getenv("VIEWS", "studio front back corner inside flat layers point crater").split()
K = 13.8 / W
OPEN = radians(69.85)
HINGE = (0, 12.0, 0.98)
CELL = (8.2, 10.8)
scene.view_settings.exposure = float(os.getenv("EXPOSURE", "-0.45"))
if os.getenv("GPU", "1") == "1":
    preferences = bpy.context.preferences.addons["cycles"].preferences
    preferences.compute_device_type = "METAL"
    preferences.get_devices()
    scene.cycles.device = "GPU"

# ---------------------------------------------------------------- materials


def finish(name, color, rough, metal=0.0, image=None, blend=False, grain=0.0, glow=0.0, clear=0.0):
    """A principled finish. Artwork replaces the colour, or lies over it where it is opaque."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nodes, link = m.node_tree.nodes, m.node_tree.links.new
    s = nodes["Principled BSDF"]
    s.inputs["Base Color"].default_value = (*color, 1)
    s.inputs["Roughness"].default_value = rough
    s.inputs["Metallic"].default_value = metal
    s.inputs["Coat Weight"].default_value = clear
    s.inputs["Coat Roughness"].default_value = 0.04
    if image:
        tex = nodes.new("ShaderNodeTexImage")
        tex.image = bpy.data.images.load(image, check_existing=True)
        tex.interpolation = "Cubic"
        source = tex.outputs["Color"]
        if blend:
            mix = nodes.new("ShaderNodeMix")
            mix.data_type = "RGBA"
            mix.inputs["A"].default_value = (*color, 1)
            link(tex.outputs["Alpha"], mix.inputs["Factor"])
            link(source, mix.inputs["B"])
            source = mix.outputs["Result"]
            fade = nodes.new("ShaderNodeMath")
            fade.operation = "MULTIPLY_ADD"
            fade.inputs[1].default_value, fade.inputs[2].default_value = -metal, metal
            link(tex.outputs["Alpha"], fade.inputs[0])
            link(fade.outputs[0], s.inputs["Metallic"])
        link(source, s.inputs["Base Color"])
        if glow:
            link(source, s.inputs["Emission Color"])
            s.inputs["Emission Strength"].default_value = glow
    if grain:
        # Bead-blasted metal scatters light through fine relief.
        tex = nodes.new("ShaderNodeTexNoise")
        tex.inputs["Scale"].default_value = 26
        tex.inputs["Detail"].default_value = 3
        link(nodes.new("ShaderNodeTexCoord").outputs["Object"], tex.inputs["Vector"])
        bump = nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = grain
        bump.inputs["Distance"].default_value = 0.004
        link(tex.outputs["Fac"], bump.inputs["Height"])
        link(bump.outputs["Normal"], s.inputs["Normal"])
    return m


prints = {name: str(out / f"art-{name}.png") for name in ("deck", "display", "dead", "board", "battery")}
art.deck(out / "art-deck.png")
art.display(out / "art-display.png")
art.display(out / "art-dead.png", True)
art.board(out / "art-board.png")
art.battery(out / "art-battery.png", *CELL)

shell = finish("Anodised graphite", (0.2, 0.215, 0.24), 0.36, 0.95, prints["deck"], True, 0.08)
lidskin = finish("Anodised lid", (0.2, 0.215, 0.24), 0.36, 0.95, grain=0.08)
raw = finish("Bare aluminium", (0.74, 0.75, 0.76), 0.3, 1)
cap = finish("Key cap", (0.017, 0.019, 0.022), 0.42, 0, prints["deck"], True)
gold = finish("Power key", (1.0, 0.58, 0.085), 0.4, 0, prints["deck"], True)
tray = finish("Keyboard tray", (0.012, 0.013, 0.015), 0.6)
pad = finish("Touchpad glass", (0.15, 0.162, 0.182), 0.55, 0.6)
rubber = finish("Rubber", (0.012, 0.012, 0.013), 0.75)
plastic = finish("Black plastic", (0.02, 0.021, 0.024), 0.45)
white = finish("Diffuser", (0.86, 0.88, 0.9), 0.35)
clip = finish("Key clip", (0.75, 0.78, 0.8), 0.45)
panel = finish("Display", (0, 0, 0), 0.4, 0, prints["display"], glow=1.0)
dead = finish("Dead display", (0, 0, 0), 0.4, 0, prints["dead"], glow=0.75)
pcb = finish("Circuit board", (0.01, 0.1, 0.07), 0.38, 0, prints["board"])
fibre = finish("Board edge", (0.45, 0.5, 0.24), 0.8)
pouch = finish("Battery", (0.02, 0.02, 0.02), 0.34, 0, prints["battery"])
foil = finish("Pouch seam", (0.5, 0.52, 0.55), 0.3, 0.9)
copper = finish("Copper", (0.87, 0.4, 0.2), 0.26, 1)
steel = finish("Steel", (0.5, 0.51, 0.53), 0.3, 1)
chip = finish("Chip", (0.025, 0.027, 0.03), 0.4)
flex = finish("Flex cable", (0.62, 0.23, 0.03), 0.4)
yellow = finish("Badge", (1.0, 0.58, 0.085), 0.3, 0.2, clear=0.5)
glass = finish("Cover glass", (0.93, 0.985, 0.97), 0.0)
glass.node_tree.nodes["Principled BSDF"].inputs["Transmission Weight"].default_value = 1
glass.node_tree.nodes["Principled BSDF"].inputs["IOR"].default_value = 1.5

# ---------------------------------------------------------------- modelling


def outline(w, h, r, n=8):
    r = max(min(r, w / 2 - 1e-4, h / 2 - 1e-4), 1e-4)
    corners = ((1, 1), (-1, 1), (-1, -1), (1, -1))
    return [
        (sx * (w / 2 - r) + r * cos((q + i / n) * pi / 2), sy * (h / 2 - r) + r * sin((q + i / n) * pi / 2))
        for q, (sx, sy) in enumerate(corners)
        for i in range(n + 1)
    ]


def soft(z0, z1, low, high=None, m=4):
    """Section through a slab with rounded lower and upper edges."""
    m = max(1, m // 2) if GAME else m
    high = low if high is None else high
    lower = [(z0 + low * (1 - cos(a)), low * (1 - sin(a))) for i in range(m + 1) for a in [i / m * pi / 2]]
    upper = [(z1 - high * (1 - cos(a)), high * (1 - sin(a))) for i in range(m, -1, -1) for a in [i / m * pi / 2]]
    return lower + upper


def link(name, data, mat, crease=35):
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    if mat and not data.materials:
        data.materials.append(mat)
    for poly in data.polygons:
        poly.use_smooth = True
    data.set_sharp_from_angle(angle=radians(crease))
    return obj


def slab(name, w, h, r, rings, mat, at=(0, 0), n=8, uv=(W, D), origin=(0, 0)):
    """Loft a rounded rectangle through (height, inset) rings, with its artwork seen from above."""
    n = max(1, n // 2) if GAME else n
    k = 4 * (n + 1)
    verts = [(x + at[0], y + at[1], z) for z, i in rings for x, y in outline(w - 2 * i, h - 2 * i, r - i, n)]
    faces = [tuple(reversed(range(k))), tuple(range(len(verts) - k, len(verts)))]
    faces += [(j * k + i, j * k + (i + 1) % k, (j + 1) * k + (i + 1) % k, (j + 1) * k + i) for j in range(len(rings) - 1) for i in range(k)]
    data = bpy.data.meshes.new(name)
    data.from_pydata(verts, [], faces)
    paint(data, uv, origin)
    return link(name, data, mat)


def paint(data, uv=(W, D), origin=(0, 0)):
    layer = data.uv_layers.get("UVMap") or data.uv_layers.new(name="UVMap")
    for loop in data.loops:
        x, y, _ = data.vertices[loop.vertex_index].co
        layer.data[loop.index].uv = ((x - origin[0]) / uv[0] + 0.5, (y - origin[1]) / uv[1] + 0.5)


def carve(obj, cutters, mat):
    """Subtract solids. The cut faces show the given material."""
    for c in cutters:
        c.data.materials.clear()
        c.data.materials.append(mat)
        mod = obj.modifiers.new("Cut", "BOOLEAN")
        mod.object, mod.operation, mod.solver, mod.material_mode = c, "DIFFERENCE", "EXACT", "TRANSFER"
    data = bpy.data.meshes.new_from_object(obj.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    obj.modifiers.clear()
    obj.data = data
    for c in cutters:
        bpy.data.objects.remove(c)
    paint(data)
    data.set_sharp_from_angle(angle=radians(35))
    return obj


def side_cut(w, h, r, side, y, z, deep=1.2):
    """A port-shaped cutter pushed into the left or right edge."""
    c = slab("Port", w, h, r, [(-deep, 0), (deep, 0)], raw, n=6)
    c.data.transform(Matrix.Translation((side * W / 2, y, z)) @ Euler((pi / 2, 0, pi / 2)).to_matrix().to_4x4())
    return c


def box(name, w, h, z0, z1, mat, at, bevel=0.03, r=0.06, **kw):
    if GAME and name in ("Part", "Fin", "Clip"):
        return slab(name, w, h, r, [(z0, 0), (z1, 0)], mat, at, **kw)
    return slab(name, w, h, r, soft(z0, z1, bevel, m=2), mat, at, 3, **kw)


PORTS = [(-1, 8.6, 0.9, 0.32, 0.15), (-1, 7.0, 0.9, 0.32, 0.15), (-1, 5.5, 0.38, 0.38, 0.19), (1, 8.4, 1.5, 0.5, 0.1), (1, 6.4, 0.9, 0.32, 0.15), (1, 3.7, 2.5, 0.26, 0.05)]
TOP = 1.42
SILICON = (0, 7.0)
FANS = [(-10.9, 7.6), (10.9, 7.6)]
FAN = 3.1


def top_case():
    rings = [(0.32, 0.22), (0.4, 0.1), (0.55, 0.02), (0.68, 0)] + soft(0.7, TOP, 0.001, 0.09, 5)[5:]
    body = slab("Top case", W, D, 1.35, rings, shell, n=14)
    cuts = [
        slab("Cavity", W - 0.44, D - 0.44, 1.15, [(0.1, 0), (TOP - 0.2, 0)], raw, n=14),
        slab("Well", WELL[0], WELL[1], 0.35, [(0.9, 0), (2, 0)], raw, (0, WELL[2])),
        slab("Pad opening", 14.7, 8.9, 0.55, [(0.9, 0), (2, 0)], raw, (0, -6.6)),
        slab("Hinge notch", 27.4, 1.5, 0.12, [(0.52, 0), (2, 0)], raw, (0, D / 2)),
        slab("Thumb scoop", 5.4, 0.9, 0.3, [(1.02, 0), (1.3, 0), (2, -0.6)], raw, (0, -D / 2 - 0.05)),
    ]
    cuts += [side_cut(w, h, r, side, y, 0.86) for side, y, w, h, r in PORTS]
    return carve(body, cuts, raw)


def base():
    """Everything in the keyboard half, keyed by how it should break."""
    parts = {"case": [top_case()], "keys": [], "clips": [], "guts": [], "floor": []}
    floor = slab("Floor", W, D, 1.35, [(0.1, 0.75), (0.13, 0.62), (0.22, 0.4), (0.32, 0.25), (0.36, 0.25)], lidskin, n=14)
    parts["floor"] = [floor]
    for x in (-1, 1):
        for y in (-1, 1):
            parts["floor"].append(slab("Foot", 1.7, 1.7, 0.85, soft(0, 0.14, 0.05), rubber, (x * 14.6, y * 9.3), 10))
    parts["case"].append(slab("Tray", WELL[0] + 0.3, WELL[1] + 0.3, 0.35, [(1.03, 0), (1.09, 0)], tray, (0, WELL[2])))
    parts["case"].append(slab("Touchpad", 14.62, 8.82, 0.52, soft(TOP - 0.2, TOP - 0.012, 0.02), pad, (0, -6.6)))
    for name, x, y, w, h in keys():
        mat = gold if name == "power" else cap
        rings = [(1.17, 0.04), (1.2, 0), (1.32, 0.02), (1.385, 0.045), (1.41, 0.085), (1.418, 0.14)]
        if GAME:
            rings = [(1.17, 0.02), (1.32, 0.02), (1.395, 0.055), (1.418, 0.14)]
        key = slab(f"Key {name}", w, h, 0.17, rings, mat, (x, y), 5)
        parts["keys"].append(key)
        parts["clips"].append(box("Clip", 0.62, min(h, 0.7) * 0.9, 1.09, 1.165, clip, (x, y)))
    for side, y, w, h, r in PORTS:
        if h > 0.35 and w > 0.5 or w < 0.5:
            continue
        tongue = slab("Contact", w * 0.72, 0.07, 0.03, [(-0.3, 0), (0.3, 0)], plastic, n=2)
        tongue.data.transform(Matrix.Translation((side * (W / 2 - 0.4), y, 0.86)) @ Euler((pi / 2, 0, pi / 2)).to_matrix().to_4x4())
        parts["case"].append(tongue)
    parts["guts"] = guts()
    return parts


def guts():
    r = Random(12)
    found = []
    for i, x in enumerate((-12.95, -4.33, 4.33, 12.95)):
        cell = slab("Battery", *CELL, 0.45, [(0.4, 0.2), (0.44, 0.06), (0.52, 0), (0.86, 0), (0.95, 0.07), (0.98, 0.22)], pouch, (x, -6.2), 6, CELL, (x, -6.2))
        seam = slab("Seam", CELL[0] + 0.22, CELL[1] + 0.22, 0.3, [(0.55, 0), (0.6, 0)], foil, (x, -6.2), 4)
        found.append([cell, seam])
    # The board fills the gap between the fans and runs under the palm rest.
    centre = [slab("Board", 14.8, 10.3, 0.5, [(0.52, 0), (0.62, 0)], pcb, (0, 5.75), 5)]
    wings = [[slab("Board", 6.7, 3.2, 0.3, [(0.52, 0), (0.62, 0)], pcb, (s * 10.85, 2.2), 5)] for s in (-1, 1)]
    x, y = SILICON
    centre += [
        box("Package", 4.4, 3.6, 0.62, 0.7, finish("Substrate", (0.02, 0.09, 0.06), 0.4), (x, y)),
        box("Die", 2.4, 1.9, 0.7, 0.79, finish("Silicon", (0.42, 0.45, 0.52), 0.08, 0.9), (x, y)),
    ]
    centre += [box("Memory", 1.15, 1.5, 0.62, 0.75, chip, (sx * 3.15, y + sy)) for sx in (-1, 1) for sy in (-1, 1)]
    centre += [box("Storage", 1.6, 2.1, 0.62, 0.76, chip, (sx, 2.5)) for sx in (-5.6, -3.7, 3.9, 5.9)]
    centre += [box("Shield", 3.6, 1.7, 0.62, 0.82, steel, (0, 3.2), 0.05, 0.15)]
    centre += [box("Coil", 0.62, 0.62, 0.62, 0.9, chip, (-6.4 + i * 0.78, 10.1), 0.06, 0.1) for i in range(8)]
    centre += [box("Coil", 0.62, 0.62, 0.62, 0.9, chip, (1.2 + i * 0.78, 10.1), 0.06, 0.1) for i in range(8)]
    for group, cx, cy, w, h, count in ((centre, 0, 5.75, 14, 9.6, 210), (wings[0], -10.85, 2.2, 6.1, 2.7, 46), (wings[1], 10.85, 2.2, 6.1, 2.7, 46)):
        for _ in range(count // 2 if GAME else count):
            px, py = cx + r.uniform(-w, w) / 2, cy + r.uniform(-h, h) / 2
            if group is centre and abs(px - x) < 4 and abs(py - y) < 2.1:
                continue
            a, b = r.choice(((0.12, 0.2), (0.2, 0.12), (0.3, 0.18), (0.45, 0.45), (0.7, 0.5)))
            group.append(box("Part", a, b, 0.62, 0.62 + r.uniform(0.06, 0.13), r.choice((chip, chip, clip, foil, copper, fibre)), (px, py), 0.01, 0.02))
    for side, wing in zip((-1, 1), wings):
        wing.append(box("Socket", 2.2, 0.5, 0.62, 0.85, clip, (side * 10.8, 1.0)))
    found += [centre, *wings]
    for cx, cy in FANS:
        housing = slab("Fan housing", 2 * FAN + 0.3, 2 * FAN + 0.3, 1.5, soft(0.4, 0.96, 0.05), plastic, (cx, cy), 10)
        carve(housing, [slab("Eye", 2 * FAN - 0.7, 2 * FAN - 0.7, FAN, [(0.5, 0), (2, 0)], raw, (cx, cy), 14)], plastic)
        fan = [housing, slab("Hub", 2.1, 2.1, 1.05, soft(0.5, 0.92, 0.06), steel, (cx, cy), 12)]
        verts, faces = [], []
        for i in range(37):
            a = i * 2 * pi / 37
            n = len(verts)
            for t in (0, 0.33, 0.66, 1):
                q, rad = a + 0.55 * t * t, 1.0 + t * 1.62
                for z in (0.54, 0.86):
                    for o in (-0.02, 0.02):
                        verts.append((cx + rad * cos(q) - o * sin(q), cy + rad * sin(q) + o * cos(q), z))
            for j in range(3):
                b = n + 4 * j
                faces += [(b, b + 4, b + 6, b + 2), (b + 1, b + 3, b + 7, b + 5), (b + 2, b + 6, b + 7, b + 3), (b, b + 1, b + 5, b + 4)]
            faces += [(n, n + 2, n + 3, n + 1), (n + 12, n + 13, n + 15, n + 14)]
        data = bpy.data.meshes.new("Blades")
        data.from_pydata(verts, [], faces)
        fan.append(link("Blades", data, steel))
        fins = [box("Fin", 0.05, 0.7, 0.42, 0.95, copper, (cx - 2.7 + 0.15 * i, 11.35), 0.005, 0.01) for i in range(37)]
        found.append(fan + fins)
    pipe = []
    for lift, half in ((0.0, 13.2), (0.62, 13.2)):
        run = tube("Heat pipe", [(-half, 10.75, 0), (-8, 10.65, 0), (-6.6, 9.3 + lift, 0), (-3.2, y + 0.35 + lift, 0), (3.2, y + 0.35 + lift, 0), (6.6, 9.3 + lift, 0), (8, 10.65, 0), (half, 10.75, 0)], 0.27, copper, True)
        if GAME:
            run.data.bevel_resolution, run.data.resolution_u = 1, 5
        data = bpy.data.meshes.new_from_object(run.evaluated_get(bpy.context.evaluated_depsgraph_get()))
        bpy.data.objects.remove(run)
        data.transform(Matrix.Translation((0, 0, 0.93)) @ Matrix.Diagonal((1, 1, 0.42, 1)))
        pipe.append(link("Heat pipe", data, copper))
    pipe.append(box("Cold plate", 3.0, 2.5, 0.79, 0.86, copper, (x, y + 0.1), 0.02, 0.2))
    found.append(pipe)
    for side in (-1, 1):
        found.append([slab("Speaker", 2.5, 11.2, 0.4, soft(0.42, 1.02, 0.08), plastic, (side * 15.9, 5.4), 5), slab("Cone", 1.7, 5.6, 0.85, soft(1.0, 1.06, 0.03), foil, (side * 15.9, 6.6), 8)])
        found.append([box("Flex", 1.5, 3.4, 0.99, 1.01, flex, (side * 5.6, -0.6), 0.002, 0.1)])
    return found


def lid(screen=panel):
    """The display half lies flat on its back here, screen up and hinged along y = 0."""
    y = LID / 2 + 0.35
    back = slab("Lid", W, LID, 1.3, soft(-0.62, -0.08, 0.16, 0.03, 5), lidskin, (0, y), 14)
    carve(back, [slab("Recess", W - 0.34, LID - 0.34, 1.13, [(-0.42, 0), (1, 0)], raw, (0, y), 14)], raw)
    inner = dict(uv=(W, LID), origin=(0, y))
    parts = {
        "back": [back], "sheet": [slab("Diffuser", W - 0.4, LID - 0.4, 1.1, [(-0.4, 0), (-0.24, 0)], white, (0, y), 14)],
        "panel": [slab("Panel", W - 0.4, LID - 0.4, 1.1, [(-0.23, 0), (-0.15, 0)], screen, (0, y), 14, **inner)],
        "glass": [slab("Glass", W - 0.36, LID - 0.36, 1.12, soft(-0.145, -0.03, 0.025), glass, (0, y), 14)],
        "hinge": [],
    }
    gasket = slab("Gasket", W - 0.02, LID - 0.02, 1.29, [(-0.12, 0), (-0.015, 0.02), (0.01, 0.08)], rubber, (0, y), 14)
    parts["back"].append(carve(gasket, [slab("Inside", W - 0.32, LID - 0.32, 1.14, [(-1, 0), (1, 0)], rubber, (0, y), 14)], rubber))
    # The badge is inlaid into the outside of the lid.
    u = 4.4 / 27
    badge = [slab("Badge", 25 * u, 25 * u, 5 * u, [(-0.632, 0.05), (-0.6, 0)], yellow, (0, y), 8)]
    carve(badge[0], [slab("Inside", 21 * u, 21 * u, 3.4 * u, [(-1, 0), (1, 0)], yellow, (0, y), 8)], yellow)
    for w, h, bx, by in ((3.3, 7.4, 0, 5.1), (15, 3.5, 0, 0.25), (15, 2, 0, -6.5)):
        badge.append(slab("Badge", w * u, h * u, 0.02, [(-0.632, 0.02), (-0.6, 0)], yellow, (bx * u, y + by * u), 2))
    parts["back"] += badge
    barrel = tube("Barrel", [(-13.55, 0, 0), (13.55, 0, 0)], 0.4, plastic)
    if GAME:
        barrel.data.bevel_resolution = 2
    data = bpy.data.meshes.new_from_object(barrel.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(barrel)
    parts["hinge"].append(link("Barrel", data, plastic))
    parts["hinge"].append(slab("Hinge cover", 27.0, 1.1, 0.1, [(-0.36, 0), (-0.16, 0)], plastic, (0, 0.5), 3))
    for side in (-1, 1):
        parts["hinge"].append(box("Bracket", 2.6, 1.5, -0.32, -0.2, steel, (side * 11.4, -0.55), 0.02, 0.2))
        parts["hinge"] += [slab("Screw", 0.36, 0.36, 0.18, soft(-0.2, -0.13, 0.03), steel, (side * 11.4 + o, -0.9), 6) for o in (-0.8, 0, 0.8)]
    return parts


def every(parts):
    """Flatten nested groups of objects."""
    if isinstance(parts, dict):
        parts = parts.values()
    for item in parts:
        if isinstance(item, (list, tuple, dict)) or type(parts) is type({}.values()):
            yield from every(item)
        else:
            yield item


def move(objects, matrix):
    for obj in every(objects):
        obj.matrix_world = matrix @ obj.matrix_world


def swing(angle):
    return Matrix.Translation(HINGE) @ Matrix.Rotation(angle, 4, "X")


def clear():
    for obj in list(scene.objects):
        if obj.type == "MESH" and obj.name != "Sweep":
            bpy.data.objects.remove(obj)


def stage(turn, at=(0, 0, 0)):
    """Scale the centimetre model into the studio and turn it."""
    bpy.context.view_layer.update()
    m = Matrix.Diagonal((K, K, K, 1)) @ Matrix.Rotation(turn, 4, "Z") @ Matrix.Translation(at)
    for obj in scene.objects:
        if obj.type == "MESH" and obj.name != "Sweep":
            obj.matrix_world = m @ obj.matrix_world


# ---------------------------------------------------------------- damage


def refine(obj, step):
    """Slice a mesh along a grid so that large faces can bend."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    for axis in (0, 1):
        values = [v.co[axis] for v in bm.verts]
        lo, hi = min(values), max(values)
        count = int((hi - lo) / step)
        normal = Vector((axis == 0, axis == 1, 0))
        for i in range(1, count):
            bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=normal * (lo + (hi - lo) * i / count), plane_no=normal)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.to_mesh(obj.data)
    bm.free()
    return obj


def points(obj):
    p = np.empty(len(obj.data.vertices) * 3)
    obj.data.vertices.foreach_get("co", p)
    return p.reshape(-1, 3)


def bend(obj, field, crease=26):
    """Move every vertex through a field of the rest position."""
    obj.data.vertices.foreach_set("co", field(points(obj)).ravel())
    obj.data.update()
    obj.data.set_sharp_from_angle(angle=radians(crease))


def follow(obj, field):
    """Carry a rigid part along with the bent sheet under it."""
    c = points(obj).mean(0)
    e = 0.3
    a = field(np.array([c, c + (e, 0, 0), c - (e, 0, 0), c + (0, e, 0), c - (0, e, 0)]))
    x = Vector(a[1] - a[2]).normalized()
    z = x.cross(Vector(a[3] - a[4])).normalized()
    turn = Matrix((x, z.cross(x), z)).transposed().to_4x4()
    obj.data.transform(Matrix.Translation(a[0]) @ turn @ Matrix.Translation(-c))


def cells(seeds):
    """Half-planes around each seed. A point p is inside where p.n < k."""
    seeds = [np.array((*s, 0), float) for s in seeds]
    return [[(b - a, (b - a) @ (a + b) / 2) for b in seeds if b is not a] for a in seeds]


def creased(p, seed, length=6.0):
    """Sheet metal folds along straight lines, so sum triangle waves instead of smooth bumps. 0..1."""
    r = Random(seed)
    total = 0
    for i in range(4):
        a, stretch = r.uniform(0, pi), length * r.uniform(0.7, 1.7)
        q = (p[:, 0] * cos(a) + p[:, 1] * sin(a)) / stretch + r.random() + 0.16 * noise(p * (1, 1, 0), 0.12, seed + i)
        total = total + np.abs((q % 1) * 2 - 1) ** 2.2
    return total / 4


def wander(p, size=0.45, scale=0.5):
    flat = p * (1, 1, 0)
    return np.stack([noise(flat, scale, 3), noise(flat, scale, 11), 0 * p[:, 0]], 1) * size + np.stack(
        [noise(flat, scale * 5, 7), noise(flat, scale * 5, 23), 0 * p[:, 0]], 1) * size * 0.22


def split(obj, cells, ripped=None, inside=None):
    """Cut a solid into one piece per cell. Ripped metal wanders; glass runs straight."""
    pieces = []
    rest = points(obj)
    start = bmesh.new()
    start.from_mesh(obj.data)
    if ripped:
        for v, d in zip(start.verts, wander(rest, ripped)):
            v.co += Vector(d)
    for planes in cells:
        bm = start.copy()
        for n, k in planes:
            normal = Vector(n)
            r = bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], dist=1e-5, plane_co=normal * k / normal.length_squared, plane_no=normal, clear_outer=True)
            edges = [e for e in r["geom_cut"] if isinstance(e, bmesh.types.BMEdge)]
            if edges:
                filled = bmesh.ops.triangle_fill(bm, use_beauty=True, use_dissolve=False, edges=edges, normal=normal)
                for f in filled["geom"]:
                    if isinstance(f, bmesh.types.BMFace):
                        f.material_index = 0 if inside is None else len(obj.data.materials)
        if not bm.faces:
            pieces.append(None)
            bm.free()
            continue
        data = bpy.data.meshes.new(obj.name)
        bm.to_mesh(data)
        bm.free()
        for m in obj.data.materials:
            data.materials.append(m)
        if inside is not None:
            data.materials.append(inside)
        piece = link(obj.name, data, None)
        if ripped:
            q = points(piece)
            p = q.copy()
            for _ in range(6):
                p = q - wander(p, ripped)
            data.vertices.foreach_set("co", p.ravel())
        pieces.append(piece)
    start.free()
    bpy.data.objects.remove(obj)
    return pieces


def join(objects):
    objects = [o for o in objects if o]
    if not objects:
        return None
    bpy.ops.object.select_all(action="DESELECT")
    for o in objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    if len(objects) > 1:
        bpy.ops.object.join()
    return bpy.context.view_layer.objects.active


def about(obj, matrix):
    """Transform around the part's own centre."""
    bpy.context.view_layer.update()
    c = obj.matrix_world @ Vector(points(obj).mean(0))
    obj.matrix_world = Matrix.Translation(c) @ matrix @ Matrix.Translation(-c) @ obj.matrix_world


def scatter(loose, seed, spots):
    """Drop loose parts over the wreck and keep where they come to rest."""
    r = Random(seed)
    solids = [o for o in scene.objects if o.type == "MESH" and o.name != "Sweep" and o not in loose]
    bpy.ops.mesh.primitive_cube_add(size=200, location=(0, 0, -100))
    bed = bpy.context.object
    bpy.ops.rigidbody.world_add()
    scene.rigidbody_world.substeps_per_frame = 20
    scene.rigidbody_world.solver_iterations = 30

    def body(obj, kind, shape):
        bpy.context.view_layer.objects.active = obj
        bpy.ops.rigidbody.object_add(type=kind)
        b = obj.rigid_body
        b.collision_shape, b.use_margin, b.collision_margin, b.friction, b.restitution = shape, True, 0.004, 0.75, 0.05
        if kind == "ACTIVE":
            b.linear_damping, b.angular_damping = 0.2, 0.4

    for o in solids:
        body(o, "PASSIVE", "MESH")
    body(bed, "PASSIVE", "BOX")
    for i, o in enumerate(loose):
        c = points(o).mean(0)
        o.data.transform(Matrix.Translation(-c))
        x, y, spread = spots[i % len(spots)]
        tilt = Euler((r.uniform(-0.7, 0.7) + (pi if r.random() < 0.22 else 0), r.uniform(-0.7, 0.7), r.uniform(-pi, pi)))
        o.matrix_world = Matrix.LocRotScale(Vector((x + r.gauss(0, spread), y + r.gauss(0, spread), 3 + 0.45 * i)), tilt, None)
        body(o, "ACTIVE", "CONVEX_HULL")
    scene.frame_end = 200
    scene.rigidbody_world.point_cache.frame_end = 200
    for frame in range(1, 201):
        scene.frame_set(frame)
    settled = {o: o.matrix_world.copy() for o in loose}
    bpy.ops.rigidbody.world_remove()
    for o, m in settled.items():
        o.matrix_world = m
    bpy.data.objects.remove(bed)


def web(x, y, rings, seed, keep=lambda x, y: True):
    """Seeds for a cobweb: cracks radiate from the impact, joined by a few rings."""
    r = Random(seed)
    found = [(x, y)]
    spokes = [2 * pi * (i + r.uniform(-0.33, 0.33)) / 17 for i in range(17)]
    for radius, share in rings:
        for i, spoke in enumerate(spokes):
            if i % share:
                continue
            a = spoke + r.uniform(-0.05, 0.05)
            q = radius * r.uniform(0.78, 1.24)
            px, py = x + q * cos(a), y + q * sin(a)
            if keep(px, py):
                found.append((px, py))
    return found


def broken_lid(impact, rings, seed, folds, missing, crease, screen=dead):
    """Bent shell pieces with a shattered panel on top. Returns the shards that came loose."""
    parts = lid(screen)
    r = Random(seed)

    def buckle(p):
        q = p.copy()
        flat = p * (1, 1, 0)
        q[:, 2] += crease(p) + 0.2 * creased(p, 6, 9) + 0.02 * noise(flat, 0.4, 5)
        return q

    loose = []
    tilts = [Matrix.Translation(((s[0]) * 0.03, 0, 0)) @ Matrix.Rotation(r.uniform(-0.03, 0.03), 4, "Z") for s in folds]
    for obj in parts["back"] + parts["sheet"]:
        refine(obj, 0.7)
        for piece, tilt in zip(split(obj, cells(folds), 0.5, raw if obj.name != "Diffuser" else white), tilts):
            if piece:
                bend(piece, buckle)
                piece.matrix_world = tilt @ piece.matrix_world
    seeds = web(*impact, rings, seed, lambda x, y: abs(x) < W / 2 + 0.5 and -0.6 < y < LID + 1.2)
    shards = zip(split(parts["panel"][0], cells(seeds), None, chip), split(parts["glass"][0], cells(seeds)))
    for i, (seed_point, shard) in enumerate(zip(seeds, map(list, shards))):
        shard = join(shard)
        if not shard:
            continue
        nearest = min(range(len(folds)), key=lambda j: hypot(folds[j][0] - seed_point[0], folds[j][1] - seed_point[1]))
        follow(shard, buckle)
        shard.matrix_world = tilts[nearest]
        if missing(*seed_point, r):
            loose.append(shard)
        else:
            lift = r.uniform(0.0, 0.05)
            about(shard, Matrix.Translation((r.uniform(-0.03, 0.03), r.uniform(-0.03, 0.03), lift)) @ Euler((r.gauss(0, 0.016), r.gauss(0, 0.016), r.gauss(0, 0.006))).to_matrix().to_4x4())
    return parts, loose


def broken_base(field, seeds, place, popped, seed, ripped=0.5, petal=lambda p, i: 0):
    """Tear the case along cells, letting each piece take its keys along."""
    parts = base()
    r = Random(seed)
    zones = cells(seeds)
    torn = [lambda p, i=i: field(p) + petal(p, i) for i in range(len(seeds))]

    def sunk(p):
        """Hold the parts inside clear of the sheet pressing down on them."""
        q = field(p)
        drop = p[:, 2] - q[:, 2]
        q[:, 2] = np.maximum(q[:, 2] - 0.45 * drop, 0.02 + 0.12 * p[:, 2])
        return q

    for obj in list(parts["case"]):
        if len(obj.data.vertices) > 200 or obj.name.startswith("Tray"):
            refine(obj, 0.55)
        for piece, m, shape in zip(split(obj, zones, ripped, raw if obj.name != "Tray" else tray), place, torn):
            if piece:
                bend(piece, shape)
                piece.matrix_world = m
    loose = []
    for key, small in zip(parts["keys"], parts["clips"]):
        c = points(key).mean(0)
        zone = min(range(len(seeds)), key=lambda j: hypot(seeds[j][0] - c[0], seeds[j][1] - c[1]))
        follow(small, torn[zone])
        small.matrix_world = place[zone]
        if popped(c[0], c[1], r):
            loose.append(key)
            continue
        follow(key, torn[zone])
        key.matrix_world = place[zone]
        about(key, Euler((r.gauss(0, 0.035), r.gauss(0, 0.035), r.gauss(0, 0.02))).to_matrix().to_4x4())
    for obj in every([parts["guts"], parts["floor"]]):
        if len(obj.data.vertices) > 60 and obj.name.split(".")[0] in ("Battery", "Seam", "Board", "Floor", "Heat pipe", "Cold plate", "Speaker"):
            refine(obj, 0.8)
            if not obj.name.startswith("Board"):
                bend(obj, sunk)
                continue
            for i, piece in enumerate(split(obj, zones, 0.3, fibre)):
                if piece:
                    bend(piece, lambda p: sunk(p) + 0.45 * petal(p, i))
        else:
            follow(obj, sunk)
    return parts, loose


def pressed(p):
    """Squeezed between plates: the top drops onto the hard parts, the walls bow out."""
    q = p.copy()
    flat = p * (1, 1, 0)
    t = np.clip((p[:, 2] - 0.3) / 1.12, 0, 1)
    q[:, 2] -= t * (0.2 + 0.42 * creased(p, 3, 9) ** 1.6 + 0.03 * noise(flat, 0.5, 4))
    for axis, half in ((0, W / 2), (1, D / 2)):
        edge = np.clip((np.abs(p[:, axis]) - half + 0.8) / 0.8, 0, 1)
        q[:, axis] += np.sign(p[:, axis]) * edge * np.sin(pi * t) * (0.12 + 0.3 * creased(p, 8, 5))
    return q


def tip(x, y, z=0.0, lift=0.0, roll=0.0, yaw=0.0, at=(0, 0, 0.7)):
    return Matrix.Translation(Vector(at) + Vector((x, y, z))) @ Euler((lift, roll, yaw)).to_matrix().to_4x4() @ Matrix.Translation(-Vector(at))


# ---------------------------------------------------------------- views

# The strip lights shape the metal. Kept out of the display, they do not hide the picture.
unlit = bpy.data.collections.new("Unlit by strips")
for light in [o for o in scene.objects if o.type == "LIGHT"]:
    light.light_linking.receiver_collection = unlit


def shield():
    for obj in [o for o in scene.objects if o.type == "MESH" and o.name.split(".")[0] in ("Glass", "Panel")]:
        unlit.objects.link(obj)
    for item in unlit.collection_objects:
        item.light_linking.link_state = "EXCLUDE"


if {"studio", "front", "back", "corner"} & set(views):
    whole = base()
    screen = lid()
    move(screen, swing(OPEN))
    shield()
    for view, turn, args in (
        ("front", 0.0, ((0, 0.6, 4.1), 19, 0.2)),
        ("studio", -0.62, ((0, 1.2, 3.7), 23.5, 0.5)),
        ("corner", -0.62, ((5.2, -1.6, 0.4), 7.6, 0.6)),
        ("back", 2.62, ((-1.3, 0, 3.5), 24, 0.36)),
    ):
        if view in views:
            before = {o: o.matrix_world.copy() for o in scene.objects if o.type == "MESH"}
            stage(turn)
            shot(view, 1400, 1050, *args)
            for o, m in before.items():
                o.matrix_world = m
    clear()

if "inside" in views:
    whole = base()
    upper = Matrix.Translation((0, 14.6, 0.2)) @ Matrix.Rotation(radians(66), 4, "X") @ Matrix.Translation((0, D / 2, -0.3))
    move([whole["case"], whole["keys"], whole["clips"]], upper)
    stage(-0.42, (0, -4, 0))
    shot("inside", 1400, 1050, (0, 0.8, 3.3), 28, 0.72)
    clear()

if {"flat", "layers"} & set(views):
    # Six torn sections. The right-hand ones slide off the battery and the fan.
    seeds = [(-12, -7), (-1, -6.5), (12, -7.5), (-11, 6), (1.5, 5.5), (13.5, 6)]
    place = [
        tip(-0.5, -0.3, 0.05, 0.02, 0.02, 0.02, (-12, -7, 0.7)), tip(0, -0.35, 0, 0.03, 0, -0.015, (-1, -6, 0.7)),
        tip(6.2, -3.4, -0.1, 0.0, 0.055, -0.3, (12, -7, 0.7)), tip(-0.35, 0.1, 0.06, -0.02, 0.03, -0.012, (-11, 6, 0.7)),
        tip(0.1, 0.15, 0.16, 0.0, -0.05, 0.01, (1.5, 5.5, 0.7)), tip(4.9, 1.6, 0.55, 0.03, 0.2, -0.2, (13, 6, 0.7)),
    ]
    _, loose = broken_base(pressed, seeds, place, lambda x, y, r: r.random() < (0.34 if x > 2 else 0.12), 5)
    fold = lambda p: 0.95 * np.exp(-np.abs(p[:, 1] - 12 - 0.35 * p[:, 0]) / 2.6) + 0.35 * np.exp(-np.abs(p[:, 0] - 9 + 0.2 * p[:, 1]) / 1.8)
    top, shards = broken_lid((3.5, 11), ((0.9, 3), (2.3, 2), (4.6, 1), (8.6, 1), (15.5, 1), (25, 1)), 8,
                             [(-9, 5), (-8, 20), (9, 6), (11, 19)], lambda x, y, r: r.random() < (0.5 if hypot(x - 3.5, y - 11) < 5 else 0.12), fold)
    behind = Matrix.Translation((0.6, 13.6, 0.66)) @ Matrix.Rotation(-0.035, 4, "Z") @ Matrix.Rotation(-0.004, 4, "X")
    bpy.context.view_layer.update()
    names = ("Lid", "Diffuser", "Panel", "Glass", "Gasket", "Badge", "Barrel", "Hinge cover", "Bracket", "Screw")
    for o in scene.objects:
        if o.type == "MESH" and o.name.split(".")[0] in names:
            o.matrix_world = behind @ o.matrix_world
    scatter(loose + shards, 4, [(12, -3, 5), (5, -2, 6), (15, 8, 4), (0, 4, 6), (-10, -12, 5), (4, 16, 6), (20, 0, 3)])
    shield()
    stage(-0.5, (-1.5, -11, 0))
    if "flat" in views:
        shot("flat", 1400, 1050, (0.3, 0, 0), 27, 0.82)
    if "layers" in views:
        shot("layers", 1400, 1000, (2.2, 3.8, 0.3), 7.5, 0.62)
    clear()

if {"point", "crater"} & set(views):
    HIT = np.array((0, 4.457))

    def punched(p):
        """The cone drives petals of the keyboard down to the bed and drags the case after them."""
        q = p.copy()
        flat = p * (1, 1, 0)
        away = p[:, :2] - HIT
        r = np.hypot(*away.T) + 1e-6
        t = np.clip((p[:, 2] - 0.12) / 1.3, 0, 1)
        dip = 1.2 * np.clip(1.12 - r / 5.6, 0, 1) ** 1.25 + 0.2 * np.exp(-((r / 9) ** 2))
        q[:, 2] -= t * dip * (1 + 0.12 * noise(flat, 0.8, 4)) - t * 0.18 * np.exp(-(((r - 6.4) / 1.8) ** 2)) * (1 + noise(flat, 0.4, 9))
        q[:, :2] += away / r[:, None] * (0.55 * np.exp(-r / 2.6) * np.clip(r / 0.5, 0, 1))[:, None]
        return q

    r = Random(2)
    seeds = [(HIT[0] + 3 * cos(a), HIT[1] + 3 * sin(a)) for i in range(7) for a in [2 * pi * (i + r.uniform(-0.18, 0.18)) / 7 + 0.3]]
    place = [tip(0.16 * cos(a), 0.16 * sin(a), 0.02 * (i % 3), at=(0, 4.4, 0.7)) for i, a in enumerate(2 * pi * (j / 7) + 0.3 for j in range(7))]
    near = lambda x, y: hypot(x - HIT[0], y - HIT[1])


    def petal(p, i):
        """Each sector opens away from the cone as a pointed flap."""
        away = np.array([*(np.array(seeds[i]) - HIT), 0]) / 3
        return away * (1.5 * np.exp(-((np.hypot(p[:, 0] - HIT[0], p[:, 1] - HIT[1]) / 3.2) ** 2)))[:, None]

    _, loose = broken_base(punched, seeds, place, lambda x, y, r: r.random() < (1 if near(x, y) < 3.4 else 0.4 if near(x, y) < 6 else 0.05), 7, 0.4, petal)
    top, shards = broken_lid((-2.5, 5.5), ((0.8, 3), (2.0, 2), (4.4, 1), (9, 1), (17, 1), (28, 1)), 21, [(-9, 12), (10, 12)],
                             lambda x, y, r: r.random() < (0.45 if hypot(x + 2.5, y - 5.5) < 2.4 else 0.015), lambda p: 0.22 * np.exp(-np.abs(p[:, 0] + 0.15 * p[:, 1]) / 3))
    behind = Matrix.Translation((2.2, 15.4, 0.66)) @ Matrix.Rotation(-0.1, 4, "Z")
    bpy.context.view_layer.update()
    names = ("Lid", "Diffuser", "Panel", "Glass", "Gasket", "Badge", "Barrel", "Hinge cover", "Bracket", "Screw")
    for o in scene.objects:
        if o.type == "MESH" and o.name.split(".")[0] in names:
            o.matrix_world = behind @ o.matrix_world
    scatter(loose + shards, 9, [(0, 4, 7), (6, 0, 6), (-7, -2, 6), (3, -9, 6), (14, 2, 5)])
    shield()
    stage(-0.5, (-1.5, -11, 0))
    if "point" in views:
        shot("point", 1400, 1050, (0.3, 0, 0), 27, 0.82)
    if "crater" in views:
        shot("crater", 1400, 1050, (-1.6, -1.9, 0.3), 7.5, 0.85)
    clear()

# ---------------------------------------------------------------- game export

EDGE, GAP = finish("Glass edge", (0.42, 0.55, 0.53), 0.18), 32


def copied(objects):
    """Fresh copies, so one model can yield both a whole and its pieces."""
    found = []
    for o in every(objects):
        c = o.copy()
        c.data = o.data.copy()
        scene.collection.objects.link(c)
        found.append(c)
    return found


def settle(objects):
    """Bake each part's placement into its mesh."""
    bpy.context.view_layer.update()
    for o in every(objects):
        o.data.transform(o.matrix_world)
        o.matrix_world = Matrix()
    return objects


def tidy(obj, angle=1.5):
    """Merge the flat faces left over from slicing."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.dissolve_limit(bm, angle_limit=radians(angle), verts=bm.verts[:], edges=bm.edges[:], delimit={"MATERIAL", "UV", "SHARP"})
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.validate()


def pixels(path):
    image = bpy.data.images.load(str(path), check_existing=True)
    w, h = image.size
    found = np.empty(w * h * 4, np.float32)
    image.pixels.foreach_get(found)
    return found.reshape(h, w, 4)


def atlas():
    """Pack the artwork and one swatch per plain finish. Returns the materials and a UV lookup."""
    size = 2048
    color, orm = np.zeros((size, size, 4), np.float32), np.zeros((size, size, 4), np.float32)
    color[..., 3] = orm[..., 3] = 1
    srgb = lambda c: [12.92 * v if v <= 0.0031308 else 1.055 * v ** (1 / 2.4) - 0.055 for v in c]
    looks = {}
    for m in bpy.data.materials:
        s = m.node_tree and m.node_tree.nodes.get("Principled BSDF")
        if s:
            looks[m.name] = srgb(s.inputs["Base Color"].default_value[:3]), s.inputs["Roughness"].default_value, s.inputs["Metallic"].default_value

    # The workshop lights metal harder than the studio does.
    for name, tone in (("Anodised graphite", (0.085, 0.092, 0.105)), ("Anodised lid", (0.085, 0.092, 0.105)), ("Touchpad glass", (0.065, 0.071, 0.082)), ("Diffuser", (0.3, 0.32, 0.34))):
        looks[name] = srgb(tone), *looks[name][1:]

    def fill(name, rows, cols):
        rgb, rough, metal = looks[name]
        color[rows, cols, :3] = rgb
        orm[rows, cols, 1:3] = rough, metal

    # The deck: painted key caps in the metal, with the legends and perforations over both.
    art.deck(out / "atlas-deck.png", size)
    legend = pixels(out / "atlas-deck.png")
    high = legend.shape[0]
    dot = size / W
    fill("Anodised graphite", slice(0, high), slice(None))
    for name, x, y, w, h in keys():
        ends = [slice(int((c + half - side / 2 - 0.04) * dot), int((c + half + side / 2 + 0.04) * dot) + 1) for c, half, side in ((y, D / 2, h), (x, W / 2, w))]
        fill("Power key" if name == "power" else "Key cap", *ends)
    a = legend[..., 3:]
    color[:high, :, :3] += (legend[..., :3] - color[:high, :, :3]) * a
    orm[:high, :, 2:3] *= 1 - a
    planar = lambda u, v: (u, v * high / size)
    spots = {name: planar for name in ("Anodised graphite", "Key cap", "Power key")}

    # The board only fills part of its drawing; the battery label fills all of it.
    top, scale = high + GAP, 40
    art.board(out / "atlas-board.png", int(W * scale))
    board = pixels(out / "atlas-board.png")
    x0, y0 = int((W / 2 - 14.4) * scale), int((D / 2 + 0.4) * scale)
    x1, y1 = int((W / 2 + 14.4) * scale), int((D / 2 + 11.1) * scale)
    color[top:top + y1 - y0, : x1 - x0, :3] = board[y0:y1, x0:x1, :3]
    orm[top:top + y1 - y0, : x1 - x0, 1:3] = looks["Circuit board"][1:]
    spots["Circuit board"] = lambda u, v: ((u * W * scale - x0) / size, (v * D * scale - y0 + top) / size)
    left = x1 - x0 + GAP
    art.battery(out / "atlas-battery.png", *CELL, 380)
    label = pixels(out / "atlas-battery.png")
    color[top:top + label.shape[0], left:left + 380, :3] = label[..., :3]
    orm[top:top + label.shape[0], left:left + 380, 1:3] = looks["Battery"][1:]
    spots["Battery"] = lambda u, v, x=left: ((x + u * 380) / size, (top + v * label.shape[0]) / size)

    left += 380 + GAP
    for i, name in enumerate(n for n in looks if n not in spots):
        x, y = left + i % 6 * 40, top + i // 6 * 40
        fill(name, slice(y, y + 40), slice(x, x + 40))
        spots[name] = lambda u, v, x=x, y=y: ((x + 20) / size, (y + 20) / size)

    def texture(name, data, space):
        image = bpy.data.images.new(name, data.shape[1], data.shape[0])
        image.colorspace_settings.name = space
        image.pixels.foreach_set(np.clip(data, 0, 1).ravel())
        image.pack()
        return image

    def surface(name, image=None, orm=None, glow=None, strength=1.0):
        m = bpy.data.materials.new(name)
        m.use_nodes = m.use_backface_culling = True
        nodes, wire = m.node_tree.nodes, m.node_tree.links.new
        s = nodes["Principled BSDF"]
        s.inputs["Base Color"].default_value = (0, 0, 0, 1)
        if glow:
            # An etched, coated screen. Plain gloss would mirror the ceiling lamps over the picture.
            s.inputs["Roughness"].default_value, s.inputs["Specular IOR Level"].default_value = 0.4, 0.1

        def sample(source):
            node = nodes.new("ShaderNodeTexImage")
            node.image = source
            return node.outputs["Color"]

        if image:
            wire(sample(image), s.inputs["Base Color"])
            parts = nodes.new("ShaderNodeSeparateColor")
            wire(sample(orm), parts.inputs["Color"])
            wire(parts.outputs["Green"], s.inputs["Roughness"])
            wire(parts.outputs["Blue"], s.inputs["Metallic"])
        if glow:
            wire(sample(glow), s.inputs["Emission Color"])
            s.inputs["Emission Strength"].default_value = strength
        return m

    art.display(out / "atlas-display.png", False, 1536)
    art.display(out / "atlas-dead.png", True, 1024)
    load = lambda name: bpy.data.images.load(str(out / f"atlas-{name}.png"))
    body = surface("Body", texture("laptop-color", color, "sRGB"), texture("laptop-finish", orm[::2, ::2], "Non-Color"))
    screens = {"Display": surface("Screen", glow=load("display"), strength=1.25), "Dead display": surface("Broken screen", glow=load("dead"), strength=0.75)}
    return body, screens, spots


def export_game():
    r = Random(5)
    whole, tilted = base(), swing(OPEN)
    tree = []

    def piece(objects, hull=(), volume=0.0, children=(), **extra):
        return dict(objects=[o for o in every([objects]) if o], hull=hull, volume=volume, children=list(children), **extra)

    # Hulls: a flat outline between two heights, in the deck's frame or the lid's.
    def prism(points, z0, z1, matrix=Matrix()):
        return [matrix @ Vector((*p, z)) for z in (z0, z1) for p in points]

    rect = lambda x0, x1, y0, y1: [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]

    def clipped(points, planes):
        for n, k in planes:
            found = []
            for a, b in zip(points, points[1:] + points[:1]):
                da, db = a[0] * n[0] + a[1] * n[1] - k, b[0] * n[0] + b[1] * n[1] - k
                if da <= 0:
                    found.append(a)
                if (da <= 0) != (db <= 0):
                    t = da / (da - db)
                    found.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
            points = found
        return points

    def area(points):
        return abs(sum(a[0] * b[1] - a[1] * b[0] for a, b in zip(points, points[1:] + points[:1]))) / 2 if points else 0

    # ---- keyboard half
    ground = every([whole["floor"]])
    ground = list(ground)
    deck = copied([whole["case"], whole["keys"], ground])
    bent = lambda p: pressed(p)

    def sunk(p):
        q = pressed(p)
        drop = p[:, 2] - q[:, 2]
        q[:, 2] = np.maximum(q[:, 2] - 0.45 * drop, 0.02 + 0.12 * p[:, 2])
        return q

    seeds = [(-12, -7), (-1, -6.5), (12, -7.5), (-11, 6), (1.5, 5.5), (13.5, 6)]
    # Finer tears, for what a narrow tool lands on. Three of them meet under the centred ram.
    fine = [[(-14.5, -9), (-9, -8), (-12, -3)], [(-4, -9), (3, -8), (-1, -3)], [(9, -9), (15, -9), (12, -3.5)],
            [(-15, 3), (-9, 3), (-12, 9.5)], [(0, 8.4), (-3.4, 2.4), (3.4, 2.4)], [(11, 3), (16, 4), (12.5, 9.5)]]
    zones, inner = cells(seeds), [cells(f) for f in fine]
    nearest = lambda options, c: min(range(len(options)), key=lambda j: hypot(options[j][0] - c[0], options[j][1] - c[1]))
    sections, slivers = [[] for _ in seeds], [[[] for _ in f] for f in fine]
    for obj in whole["case"]:
        if len(obj.data.vertices) > 100 or obj.name.startswith("Tray"):
            refine(obj, 1.05)
        inside = tray if obj.name.startswith("Tray") else raw
        small = split(copied([obj])[0], [a + b for a, group in zip(zones, inner) for b in group], 0.5, inside)
        large = split(obj, zones, 0.5, inside)
        for part in small + large:
            if part:
                bend(part, bent)
        for i in range(len(seeds)):
            sections[i].append(large[i])
            for j in range(3):
                slivers[i][j].append(small[3 * i + j])
    loose = []
    for key, small in zip(whole["keys"], whole["clips"]):
        c = points(key).mean(0)
        i = nearest(seeds, c)
        j = nearest(fine[i], c)
        follow(key, bent)
        if r.random() < (0.62 if hypot(c[0], c[1] - 4.457) < 4.5 else 0.3) and key.name != "Key space":
            follow(small, bent)
            sections[i].append(small)
            slivers[i][j] += copied([small])
            loose.append(key)
        else:
            sections[i].append(key)
            slivers[i][j] += copied([key])
            bpy.data.objects.remove(small)

    foot = rect(-W / 2, W / 2, -D / 2, D / 2)
    wx, wy, wc = WELL
    low, high = wc - wy / 2, wc + wy / 2
    left, right, below, above = ((1, 0, 0), -wx / 2), ((-1, 0, 0), -wx / 2), ((0, 1, 0), low), ((0, -1, 0), -high)
    middle = [((0, -1, 0), -low), ((0, 1, 0), high)]
    regions = [([below], 1.06), ([above], 1.06), ([left, *middle], 1.06), ([right, *middle], 1.06),
               ([((-1, 0, 0), wx / 2), ((1, 0, 0), wx / 2), *middle], 0.97)]

    def plate(planes):
        """A section's hulls: the sheet around the keyboard, and the lower one under the keys."""
        shapes = [(clipped(foot, planes + region), top) for region, top in regions]
        return [prism(p, 0.7, top) for p, top in shapes if area(p) > 0.6], 0.2 * area(clipped(foot, planes))

    parts = [piece(*[sections[i]], *plate(zones[i]), [piece(slivers[i][j], *plate(zones[i] + inner[i][j]), laptop="case") for j in range(3)], laptop="case") for i in range(len(seeds))]
    for key in loose:
        lo, hi = points(key).min(0), points(key).max(0)
        parts.append(piece(key, [prism(rect(lo[0], hi[0], lo[1], hi[1]), lo[2], hi[2])], 0.5 * float(np.prod(hi - lo)), laptop="key"))
    # The flex joins the board, and the speakers and fans keep to themselves.
    *found, = whole["guts"]
    cells4, (centre, *wings), fans, pipe = found[:4], found[4:7], found[7:9], found[9]
    speakers = [found[10], found[12]]
    flexes = [found[11], found[13]]
    for group in [*cells4, centre + pipe + flexes[0] + flexes[1], *wings, *fans, *speakers]:
        lo, hi = points(group[0]).min(0), points(group[0]).max(0)
        for obj in group:
            if len(obj.data.vertices) > 40 and obj.name.split(".")[0] in ("Battery", "Seam", "Board", "Heat pipe"):
                bend(refine(obj, 1.6), sunk)
            else:
                follow(obj, sunk)
        parts.append(piece(group, [prism(rect(lo[0], hi[0], lo[1], hi[1]), 0.3, 0.69)], 0.4 * float(np.prod((hi - lo)[:2]))))
    halves = cells([(-8, 1), (8, -1)])
    for obj, shape in ((ground[0], halves),):
        torn = split(refine(obj, 1.5), shape, 0.5, raw)
    for side, planes, half in zip((-1, 1), halves, torn):
        bend(half, sunk)
        feet = [f for f in ground[1:] if points(f).mean(0)[0] * side > 0]
        outline2 = clipped(foot, planes)
        parts.append(piece([half, *feet], [prism(outline2, 0, 0.28)], 0.1 * area(outline2)))
    tree.append(piece(deck, [prism(foot, 0, TOP)], W * D * 0.7, parts, laptop="deck"))

    # ---- display half, still lying flat
    top = lid(panel)
    for o in top["glass"]:
        bpy.data.objects.remove(o)
    screen = top["panel"][0]
    y = LID / 2 + 0.35
    frame, view = rect(-W / 2, W / 2, 0.35, 0.35 + LID), rect(-W / 2 + 0.2, W / 2 - 0.2, 0.55, 0.15 + LID)
    # One pane carries the picture under its glass.
    bpy.data.objects.remove(screen)
    screen = slab("Pane", W - 0.36, LID - 0.36, 1.12, [(-0.23, 0), (-0.045, 0), (-0.03, 0.02)], EDGE, (0, y), 14, (W, LID), (0, y))

    def picture(obj, mat):
        data = obj.data
        data.materials.append(mat)
        for f in data.polygons:
            if f.normal.z > 0.9:
                f.material_index = len(data.materials) - 1

    glassy = copied([screen])[0]
    picture(screen, panel)
    picture(glassy, dead)
    back = [*top["back"], *top["sheet"]]
    shut = [*copied([back, top["hinge"]]), screen]

    impact, rings = (3.5, 11), ((0.9, 3), (2.3, 2), (4.6, 1), (8.6, 1), (15.5, 1), (25, 1))
    sites = web(*impact, rings, 8, lambda x, y: abs(x) < W / 2 + 0.5 and -0.6 < y < LID + 1.2)
    webbed = cells(sites)
    folds = [(-9, 5), (-8, 20), (9, 6), (11, 19)]
    crease = lambda p: 0.5 * np.exp(-np.abs(p[:, 1] - 12 - 0.35 * p[:, 0]) / 2.6) + 0.2 * np.exp(-np.abs(p[:, 0] - 9 + 0.2 * p[:, 1]) / 1.8)

    def buckle(p):
        q = p.copy()
        q[:, 2] += crease(p) + 0.16 * creased(p, 6, 9)
        return q

    first, later, held = [], [], [[] for _ in folds]
    cracked = []
    for site, planes, shard in zip(sites, webbed, split(glassy, webbed, None, EDGE)):
        polygon = clipped(view, planes)
        if not shard or area(polygon) < 0.12:
            if shard:
                bpy.data.objects.remove(shard)
            continue
        # Hairline gaps show the bright sheet behind the picture.
        c = points(shard).mean(0)
        shrink = Matrix.Translation(c) @ Matrix.Diagonal((0.985, 0.985, 1, 1)) @ Euler((r.gauss(0, 0.008), r.gauss(0, 0.008), r.gauss(0, 0.004))).to_matrix().to_4x4() @ Matrix.Translation(-c)
        shard.data.transform(shrink)
        near = hypot(site[0] - impact[0], site[1] - impact[1]) < 6
        shape = [prism(polygon, -0.23, 0.13, tilted)], 0.2 * area(polygon)
        if near and r.random() < 0.4:
            first.append(piece(shard, *shape, laptop="screen"))
            continue
        cracked += copied([shard])
        if r.random() < (0.6 if near else 0.3):
            later.append(piece(shard, *shape, laptop="screen"))
        else:
            follow(shard, buckle)
            held[nearest(folds, site)].append(shard)
    cracked += copied([back, top["hinge"]])
    torn = [[] for _ in folds]
    for obj in back:
        refine(obj, 1.2)
        for group, part in zip(torn, split(obj, cells(folds), 0.5, white if obj.name.startswith("Diffuser") else raw)):
            if part:
                bend(part, buckle)
                group.append(part)
    shells = []
    for group, glued, planes in zip(torn, held, cells(folds)):
        polygon = clipped(frame, planes)
        shells.append(piece(group + glued, [prism(polygon, -0.55, -0.1, tilted)], 0.45 * area(polygon), laptop="screen"))
    barrel = piece(top["hinge"], [prism(rect(-13.5, 13.5, -0.4, 0.4), -0.4, 0.4, tilted)], 12.0, laptop="screen")
    broken = piece(cracked, [prism(frame, -0.62, -0.24, tilted)], W * LID * 0.55, [*shells, barrel, *later], laptop="screen")
    tree.append(piece(shut, [prism(frame, -0.62, 0.01, tilted)], W * LID * 0.6, [broken, *first], laptop="screen"))
    for obj in {o for c in tree[1:] for o in walk(c)}:
        obj.matrix_world = tilted @ obj.matrix_world
    settle([o for c in tree for o in walk(c)])

    # ---- one material, one frame, numbered depth first
    body, screens, spots = atlas()
    corners = np.concatenate([points(o) for c in tree for o in c["objects"]])
    lo, hi = corners.min(0), corners.max(0)
    s = 1.38 / W
    frame = Matrix.Scale(s, 4) @ Matrix.Translation(-Vector((lo + hi) / 2))
    rounded = lambda v: [round(x, 5) for x in v]
    axes = lambda p: Vector((p.x, p.z, -p.y))
    count = 0

    def write(cell):
        nonlocal count
        index, count = count, count + 1
        for obj in cell["objects"]:
            if len(obj.data.vertices) > 40:
                tidy(obj)
            skin(obj, body, screens, spots)
            obj.data.transform(frame)
        obj = join(cell["objects"])
        obj.name = f"Piece{index}"
        obj["piece"] = index
        shapes = [[axes(frame @ p) for p in hull] for hull in cell["hull"]]
        middle = lambda hull: sum(hull, Vector()) / len(hull)
        center = sum(map(middle, shapes), Vector()) / len(shapes)
        if len(shapes) > 1:
            every_point = [p for hull in shapes for p in hull]
            center = Vector([(min(p[i] for p in every_point) + max(p[i] for p in every_point)) / 2 for i in range(3)])
        entry = dict(center=rounded(center), volume=round(cell["volume"] * s ** 3, 9))
        entry["laptop"] = cell.get("laptop", "part")
        flat = lambda hull, c: [v for p in hull for v in rounded(p - c)]
        if len(shapes) == 1:
            entry["vertices"] = flat(shapes[0], center)
        else:
            entry["parts"] = [dict(center=rounded(middle(h)), volume=0, vertices=flat(h, middle(h))) for h in shapes]
        if cell["children"]:
            entry["children"] = [write(c) for c in cell["children"]]
        return entry

    data = dict(size=rounded(map(abs, axes(Vector((hi - lo) * s)))), cells=[write(c) for c in tree])
    keep = {f"Piece{i}" for i in range(count)}
    for obj in list(bpy.data.objects):
        if obj.name not in keep:
            bpy.data.objects.remove(obj)
    folder = Path(__file__).resolve().parents[2] / "src/assets/models"
    (folder / "laptop.json").write_text(json.dumps(data, separators=(",", ":")) + "\n")
    bpy.ops.export_scene.gltf(filepath=str(folder / "laptop.glb"), export_format="GLB", export_extras=True, export_image_format="WEBP", export_image_quality=86)
    triangles = {o.name: sum(len(p.vertices) - 2 for p in o.data.polygons) for o in bpy.data.objects}
    print("pieces", count, "triangles", sum(triangles.values()), "whole", triangles["Piece0"], triangles[f"Piece{1 + sum(1 for _ in walk_cells(tree[0]['children']))}"], data["size"])


def walk_cells(items):
    for c in items:
        yield c
        yield from walk_cells(c["children"])


def walk(cell):
    yield from cell["objects"]
    for c in cell["children"]:
        yield from walk(c)


def skin(obj, body, screens, spots):
    """Point every face at its finish in the atlas."""
    data = obj.data
    layer = data.uv_layers.get("UVMap") or data.uv_layers.new(name="UVMap")
    names = [m.name for m in data.materials]
    used = [n for n in screens if n in names]
    finishes = [names[f.material_index] for f in data.polygons]
    data.materials.clear()
    for m in (body, *(screens[n] for n in used)):
        data.materials.append(m)
    for f, name in zip(data.polygons, finishes):
        f.material_index = 1 + used.index(name) if name in screens else 0
        if name in screens:
            continue
        for i in f.loop_indices:
            layer.data[i].uv = spots[name](*layer.data[i].uv)


if GAME:
    export_game()
