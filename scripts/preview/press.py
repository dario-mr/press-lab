"""The hydraulic press: a welded frame, a guided platen and a cylinder through the crown.

Proportions follow two photographs on Wikimedia Commons: "20-ton-shop-press.jpg" (crown plates bolted
either side of the columns, ribs, barrel, hoses) and "Anatomy of a hydraulic press.jpg" (ram weldment, bolster).
Built in game units with the bed's top at the origin, Z up and the front towards -Y. The solid parts
fill the collision boxes in src/simulation/rig.mjs. Nothing can reach the crown's upper half.
The crown and columns look the same from behind, so one half is modelled and turned round for the other.
Views: front corner crown platen foot tools. Pass a subset in VIEWS.
SAMPLES=64 SCALE=100 /Applications/Blender.app/Contents/MacOS/Blender -b \
  --factory-startup --python-exit-code 1 -P scripts/preview/press.py
Append -- --export to write src/assets/models/press.glb: a lighter mesh, with the paint, wear,
and lettering baked into textures. ATLAS=1024 makes a quick rough one.
"""

import os
import sys
from math import atan2, cos, pi, radians, sin, tau
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / ".previews/press"
OUT.mkdir(parents=True, exist_ok=True)
LOW = "--export" in sys.argv
RAM = 0.138
AROUND = 60  # facets of the ram and the round heads: 40 once `lathe` lightens them, as the game's ram has
COLUMN = 1.19
GLAND = 2.45  # recessed, so the ram weldment nests inside the crown
OPEN, CLOSED = 2.08, 0.18  # travel of the platen's middle in the game

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


# --- Materials ---------------------------------------------------------------------------


class Nodes:
    """Short names for the shader nodes used below."""

    def __init__(self, name, rough, metal=0.0):
        self.mat = bpy.data.materials.new(name)
        self.mat.use_nodes = True
        self.tree = self.mat.node_tree
        self.shader = self.tree.nodes["Principled BSDF"]
        self.shader.inputs["Roughness"].default_value = rough
        self.shader.inputs["Metallic"].default_value = metal
        self.at = self.tree.nodes.new("ShaderNodeTexCoord").outputs["Object"]

    def add(self, kind, inputs=None, **props):
        node = self.tree.nodes.new("ShaderNode" + kind)
        for key, value in props.items():
            setattr(node, key, value)
        for key, value in (inputs or {}).items():
            self.set(node.inputs[key], value)
        return node

    def set(self, socket, value):
        if isinstance(value, bpy.types.NodeSocket):
            self.tree.links.new(value, socket)
        else:
            socket.default_value = value

    def noise(self, scale, detail=4, stretch=(1, 1, 1), rough=0.55):
        at = self.add("VectorMath", {0: self.at, 1: stretch}, operation="MULTIPLY").outputs[0]
        return self.add("TexNoise", {"Vector": at, "Scale": scale, "Detail": detail, "Roughness": rough}).outputs[0]

    def math(self, op, a, b=0.0, c=0.0):
        return self.add("Math", {0: a, 1: b, 2: c}, operation=op).outputs[0]

    def step(self, a, b, x):
        return self.add("MapRange", {"Value": x, "From Min": a, "From Max": b}, interpolation_type="SMOOTHSTEP").outputs[0]

    def mix(self, a, b, amount):
        a, b = [(*v, 1) if isinstance(v, tuple) else v for v in (a, b)]
        return self.add("Mix", {0: amount, 6: a, 7: b}, data_type="RGBA").outputs[2]

    def edges(self, size):
        """How close a point is to an outside corner."""
        ao = self.add("AmbientOcclusion", {"Distance": size}, inside=True, only_local=True, samples=6)
        return self.math("SUBTRACT", 1, ao.outputs["AO"])

    def corners(self, size):
        """How far a point is tucked between parts."""
        ao = self.add("AmbientOcclusion", {"Distance": size}, samples=6)
        return self.math("SUBTRACT", 1, ao.outputs["AO"])

    def done(self, color, rough=None, metal=None, height=None, depth=0.002):
        self.set(self.shader.inputs["Base Color"], color if isinstance(color, bpy.types.NodeSocket) else (*color, 1))
        if rough is not None:
            self.set(self.shader.inputs["Roughness"], rough)
        if metal is not None:
            self.set(self.shader.inputs["Metallic"], metal)
        if height is not None:
            bump = self.add("Bump", {"Height": height, "Distance": depth, "Strength": 1.0})
            self.set(self.shader.inputs["Normal"], bump.outputs[0])
        return self.mat


def enamel(name, color, primer, wear, rough=0.38, bead=False):
    """Sprayed paint, chipped to primer and steel on its corners, with dirt settled where parts meet."""
    n = Nodes(name, rough)
    rubbed = 0 if bead else 1  # a weld is all edges, so its paint only wears where the noise says
    broad, patch, chips, grain = n.noise(1.7), n.noise(9), n.noise(42, 6, rough=0.65), n.noise(230, 2)
    edge = n.edges(0.014)
    worn = n.math("MULTIPLY_ADD", edge, 0.95 * rubbed, n.math("MULTIPLY_ADD", chips, 0.55, n.math("MULTIPLY", patch, 0.32)))
    bare = n.step(1.02 - wear, 1.045 - wear, worn)
    primed = n.step(0.965 - wear, 0.99 - wear, worn)
    under = n.math("SUBTRACT", primed, bare)
    # Scuffs run mostly downwards, the way tools and hands pass.
    scuff = n.step(0.6, 0.78, n.noise(34, 5, (1, 1, 0.12)))
    dirt = n.step(0.35, 1.0, n.math("MULTIPLY_ADD", n.corners(0.11), 1.15, n.math("MULTIPLY", patch, 0.35)))
    film = n.math("MULTIPLY", n.step(0.45, 0.8, broad), 0.28)
    base = n.mix(color, tuple(v * 0.82 for v in color), broad)
    base = n.mix(base, tuple(min(1, v * 1.18 + 0.02) for v in color), n.math("MULTIPLY", scuff, 0.25))
    base = n.mix(base, (0.075, 0.06, 0.045), n.math("MAXIMUM", n.math("MULTIPLY", dirt, 0.72), film))
    base = n.mix(base, primer, n.math("MULTIPLY", under, 0.9))
    steel = n.mix((0.2, 0.195, 0.19), (0.13, 0.07, 0.04), n.step(0.5, 0.75, n.noise(70, 3)))
    base = n.mix(base, steel, bare)
    shine = n.math("MULTIPLY_ADD", dirt, 0.34, n.math("MULTIPLY_ADD", scuff, 0.14, n.math("MULTIPLY_ADD", patch, 0.12, rough - 0.05)))
    # Orange peel, and a step down where the paint is gone.
    relief = n.math("MULTIPLY_ADD", bare, -1.0, n.math("MULTIPLY_ADD", under, -0.45, n.math("MULTIPLY", grain, 0.12)))
    if bead:
        # The overlapping ripples of a weld, counted along its length.
        along = n.add("Attribute", attribute_name="along").outputs["Fac"]
        relief = n.math("ADD", relief, n.math("MULTIPLY", n.math("ABSOLUTE", n.math("SINE", n.math("MULTIPLY", along, 110))), 1.6))
    return n.done(base, shine, n.math("MULTIPLY", bare, 0.8), relief, 0.0014)


def ground_steel(name, along, tone=0.42):
    """Surface-ground plate: fine marks along X, stray scores, dull stains and bright rubbed corners."""
    n = Nodes(name, 0.3, 1.0)
    stretch = (1, 160, 160) if along else (160, 160, 1)
    lines, bands = n.noise(1.6, 5, stretch), n.noise(0.22, 3, stretch)
    stain, patch = n.noise(3.2, 5), n.noise(14, 5)
    score = n.step(0.69, 0.75, n.noise(1.5, 2, (2.6, 70, 70)))
    cross = n.step(0.7, 0.74, n.noise(1.3, 2, (60, 3.1, 60)))
    marks = n.math("MAXIMUM", score, n.math("MULTIPLY", cross, 0.7))
    dull = n.math("MULTIPLY", n.step(0.5, 0.78, n.math("MULTIPLY_ADD", stain, 0.6, n.math("MULTIPLY", patch, 0.42))), 0.6)
    edge = n.step(0.25, 0.6, n.edges(0.02))
    base = n.mix((tone, tone * 1.01, tone * 1.02), (tone * 0.66, tone * 0.64, tone * 0.61), dull)
    base = n.mix(base, (tone * 1.25,) * 3, n.math("MULTIPLY", lines, 0.55))
    base = n.mix(base, (tone * 0.42,) * 3, n.math("MULTIPLY", marks, 0.5))
    base = n.mix(base, (0.66, 0.66, 0.65), n.math("MULTIPLY", edge, 0.6))
    base = n.mix(base, (0.05, 0.043, 0.035), n.math("MULTIPLY", n.step(0.3, 1.0, n.corners(0.07)), 0.7))
    shine = n.math("MULTIPLY_ADD", dull, 0.15, n.math("MULTIPLY_ADD", bands, 0.12, n.math("MULTIPLY_ADD", marks, 0.12, 0.2)))
    relief = n.math("MULTIPLY_ADD", marks, -0.7, n.math("MULTIPLY", lines, 0.3))
    return n.done(base, shine, None, relief, 0.0006)


def plain(name, color, rough, metal=0.0, spots=0.12, dirt=0.5):
    n = Nodes(name, rough, metal)
    patch = n.noise(26, 5)
    base = n.mix(tuple(v * (1 - spots) for v in color), tuple(min(1, v * (1 + spots)) for v in color), patch)
    base = n.mix(base, (0.05, 0.043, 0.035), n.math("MULTIPLY", n.step(0.3, 1.0, n.corners(0.05)), dirt))
    return n.done(base, n.math("MULTIPLY_ADD", patch, 0.18, rough - 0.09))


def rubber_hose():
    n = Nodes("Hose rubber", 0.55)
    weave = n.math("MULTIPLY", n.noise(140, 2), 1.0)
    return n.done(n.mix((0.014, 0.0145, 0.015), (0.06, 0.057, 0.052), n.step(0.55, 0.85, n.noise(12, 5))), 0.56, None, weave, 0.0012)


# The game's tone curve pushes amber towards lemon, so its paint starts out redder.
YELLOW, CHARCOAL = (0.46, 0.196, 0.0155) if LOW else (0.5, 0.262, 0.022), (0.034, 0.043, 0.049)
yellow = enamel("Yellow enamel", YELLOW, (0.2, 0.17, 0.15), 0.25)
dark = enamel("Charcoal enamel", CHARCOAL, (0.16, 0.13, 0.11), 0.19, 0.42)
yellow_weld = enamel("Yellow weld", YELLOW, (0.2, 0.17, 0.15), 0.2, bead=True)
dark_weld = enamel("Charcoal weld", CHARCOAL, (0.16, 0.13, 0.11), 0.16, 0.42, bead=True)
soot = enamel("Skid enamel", (0.017, 0.019, 0.021), (0.12, 0.1, 0.09), 0.12, 0.55)
steel = ground_steel("Ground steel", True, 0.56)
upright = ground_steel("Guide steel", False, 0.38)
tool = ground_steel("Tool steel", True, 0.34)
chrome = plain("Hard chrome", (0.62, 0.64, 0.66), 0.1, 1.0, 0.03, 0.2)
zinc = plain("Zinc plate", (0.42, 0.41, 0.37), 0.34, 1.0)
bolt = plain("Bolt steel", (0.2, 0.198, 0.19), 0.4, 1.0, 0.3, 0.9)
oxide = plain("Black oxide", (0.035, 0.036, 0.038), 0.42, 0.75, 0.25)
bronze = plain("Bronze", (0.46, 0.25, 0.09), 0.36, 1.0, 0.2)
seal = plain("Rubber", (0.012, 0.012, 0.012), 0.62)
hose = rubber_hose()
ink = plain("Stencil black", (0.014, 0.014, 0.014), 0.55, 0, 0.3, 0)
white = plain("Print white", (0.74, 0.73, 0.69), 0.4, 0, 0.04, 0.2)
red = plain("Print red", (0.55, 0.018, 0.012), 0.4, 0, 0.06, 0)
glass = Nodes("Glass", 0.04)
glass.shader.inputs["Alpha"].default_value = 0.1
glass = glass.done((1, 1, 1))


# --- Geometry ----------------------------------------------------------------------------

parts = {}  # half: the right column and front crown plate; frame and fittings: the rest that stands still
group = "half"
STEPS = 3 if LOW else 5  # facets of a rounded corner


def keep(ob, mat, smooth=50, density=1.0, decal=False):
    """Finish a part. Decals are baked onto what lies under them; `density` is a part's share of the texture."""
    ob.data.materials.clear()
    ob.data.materials.append(mat)
    ob.data.shade_smooth()
    ob.data.set_sharp_from_angle(angle=radians(smooth))
    ob.data.attributes.new("density", "FLOAT", "FACE").data.foreach_set("value", [density] * len(ob.data.polygons))
    parts.setdefault(group + (" decals" if decal else ""), []).append(ob)
    return ob


def shrink(ob, tucked):
    """Give the faces hardly anyone sees less of the texture."""
    for poly in ob.data.polygons:
        if tucked(poly):
            ob.data.attributes["density"].data[poly.index].value *= 0.4


def link(name, data):
    ob = bpy.data.objects.new(name, data)
    scene.collection.objects.link(ob)
    return ob


def baked(ob):
    """Apply modifiers and curves, so every part is plain geometry in world space."""
    data = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    data.transform(ob.matrix_world)
    name = ob.name
    bpy.data.objects.remove(ob)
    return link(name, data)


def bevel(ob, width):
    mod = ob.modifiers.new("Bevel", "BEVEL")
    mod.width, mod.segments, mod.limit_method, mod.angle_limit = width, 1 if LOW else 2, "ANGLE", radians(40)
    bpy.context.view_layer.update()
    return baked(ob)


def box(name, size, at, mat, edge=0.01, **options):
    w, d, h = (v / 2 for v in size)
    points = [(x * w, y * d, z * h) for x in (-1, 1) for y in (-1, 1) for z in (-1, 1)]
    data = bpy.data.meshes.new(name)
    data.from_pydata(points, [], [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)])
    ob = link(name, data)
    ob.matrix_world = Matrix.Translation(at)
    return keep(bevel(ob, edge), mat, **options)


FRONT = Matrix.Rotation(pi / 2, 4, "X")  # a drawing's X and Y become the press's X and Z, facing the front
SIDE = Matrix.Rotation(pi / 2, 4, "Z") @ FRONT  # facing +X
BACK = Matrix.Rotation(pi, 4, "Z")


def plate(name, outline, thick, place, mat, holes=(), edge=0.006, **options):
    """A plate cut from a drawing. Holes are (x, y, radius) or outlines."""
    data = bpy.data.curves.new(name, "CURVE")
    data.dimensions, data.fill_mode = "2D", "BOTH"
    data.extrude, data.bevel_depth, data.bevel_resolution, data.offset = thick / 2 - edge, edge, 0 if LOW else 1, -edge
    n = 20 if LOW else 28
    rings = [outline]
    for hole in holes:
        if len(hole) == 3:
            x, y, r = hole
            hole = [(x + r * cos(tau * i / n), y - r * sin(tau * i / n)) for i in range(n)]
        rings.append(hole)
    for ring in rings:
        line = data.splines.new("POLY")
        line.points.add(len(ring) - 1)
        for p, (x, y) in zip(line.points, ring):
            p.co = (x, y, 0, 1)
        line.use_cyclic_u = True
    ob = link(name, data)
    ob.matrix_world = place
    bpy.context.view_layer.update()
    return keep(baked(ob), mat, **options)


def oblong(w, h, x=0.0, y=0.0):
    return [(x - w / 2, y - h / 2), (x + w / 2, y - h / 2), (x + w / 2, y + h / 2), (x - w / 2, y + h / 2)]


def rounded(points, radius, steps=STEPS):
    """Round the corners of an outline."""
    out = []
    for i, p in enumerate(points):
        p, a, b = Vector(p), Vector(points[i - 1]), Vector(points[(i + 1) % len(points)])
        r = min(radius, (a - p).length / 2.01, (b - p).length / 2.01)
        start, end = p + (a - p).normalized() * r, p + (b - p).normalized() * r
        out += [tuple(start.lerp(p, t).lerp(p.lerp(end, t), t)) for t in [k / steps for k in range(steps + 1)]]
    return out


def lathe(name, profile, place, mat, n=48, **options):
    """Spin (radius, height) about Z, listed so the outside faces out."""
    if LOW and n > 12:
        n = max(12, n * 2 // 3)
    verts = [(r * cos(tau * i / n), r * sin(tau * i / n), z) for r, z in profile for i in range(n)]
    faces = [(j * n + i, j * n + (i + 1) % n, (j + 1) * n + (i + 1) % n, (j + 1) * n + i)
             for j in range(len(profile) - 1) for i in range(n)]
    data = bpy.data.meshes.new(name)
    data.from_pydata(verts, [], faces)
    data.transform(place)
    data.validate()  # drops the faces that shrink to nothing on the axis
    return keep(link(name, data), mat, **options)


def drum(name, radius, low, high, place, mat, edge=0.006, n=48, **options):
    e = edge
    return lathe(name, [(0, low), (radius - e, low), (radius, low + e), (radius, high - e), (radius - e, high), (0, high)], place, mat, n, **options)


def sweep(name, points, radius, mat, n=16, smooth=0, **options):
    """A round section along a path, curved through its points in `smooth` steps each."""
    path = [Vector(p) for p in points]
    if smooth:
        fine = []
        for i in range(len(path) - 1):
            a, b, c, d = path[max(i - 1, 0)], path[i], path[i + 1], path[min(i + 2, len(path) - 1)]
            for k in range(smooth):
                t = k / smooth
                fine.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t**3))
        path = fine + [path[-1]]
    if LOW:
        n = n * 5 // 8
    rings, along, side, length = [], [], (path[1] - path[0]).orthogonal().normalized(), 0.0
    for i, p in enumerate(path):
        way = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
        side = (side - way * side.dot(way)).normalized()
        up = way.cross(side)
        length += (p - path[i - 1]).length if i else 0
        rings += [tuple(p + radius * (side * cos(tau * j / n) + up * sin(tau * j / n))) for j in range(n)]
        along += [length] * n
    faces = [(i * n + j, i * n + (j + 1) % n, (i + 1) * n + (j + 1) % n, (i + 1) * n + j) for i in range(len(path) - 1) for j in range(n)]
    faces += [tuple(range(n))[::-1], tuple(range((len(path) - 1) * n, len(path) * n))]
    data = bpy.data.meshes.new(name)
    data.from_pydata(rings, [], faces)
    data.attributes.new("along", "FLOAT", "POINT").data.foreach_set("value", along)
    return keep(link(name, data), mat, 60, **options)


def weld(points, mat, radius=0.014):
    """A fillet weld. Its paint draws the row of overlapping ripples."""
    return sweep("Weld", points, radius, yellow_weld if mat == yellow else dark_weld, 12)


def screw(at, place, radius, turn=0.0):
    """A nut on its washer, with the stud's end showing along `place`'s Z. `radius` reaches the corners; the rest follows ISO 4032."""
    at = Matrix.Translation(at) @ place @ Matrix.Rotation(turn, 4, "Z")
    flat = radius * 0.866
    d = flat * 2 / 1.5
    base = d * 0.15
    lathe("Washer", [(d, 0), (d, base - 0.001), (d - 0.001, base), (d * 0.7, base)], at, bolt, 27)
    # The corners are turned off at 30 degrees, which leaves an arc on every flat.
    n, top, land = 18, base + d * 0.8, flat * 0.96
    rim = [flat / cos(tau * i / n % (pi / 3) - pi / 6) for i in range(n)]
    rings = [[(r, base) for r in rim], [(r, top - (r - land) * 0.577) for r in rim], [(land, top)] * n, [(d * 0.53, top)] * n, [(d * 0.47, top - d * 0.06)] * n]
    verts = [(r * cos(tau * i / n), r * sin(tau * i / n), z) for ring in rings for i, (r, z) in enumerate(ring)]
    data = bpy.data.meshes.new("Nut")
    data.from_pydata(verts, [], [(j * n + i, j * n + (i + 1) % n, (j + 1) * n + (i + 1) % n, (j + 1) * n + i) for j in range(len(rings) - 1) for i in range(n)])
    data.transform(at)
    keep(link("Nut", data), bolt, 25)
    r, pitch = d / 2, d * 0.13
    thread = [(r * k, top + pitch * z) for k, z in ((0.88, -0.5), (1, 0), (0.88, 0.5), (1, 1), (0.88, 1.5), (0.97, 1.9), (0.84, 2.5), (0, 2.5))]
    lathe("Stud", thread, at, bolt, 12)


def cap_screw(at, place, radius, mat=oxide):
    """A socket head cap screw."""
    at = Matrix.Translation(at) @ place
    h = radius * 1.25
    lathe("Cap screw", [(radius, 0), (radius, h * 0.9), (radius * 0.88, h), (radius * 0.56, h), (radius * 0.5, h * 0.4), (0, h * 0.4)], at, mat, 24)


def flush_screw(at, place, radius, **options):
    """A countersunk screw, level with the surface it holds."""
    lathe("Flush screw", [(radius, 0.0003), (radius * 0.85, 0.0006), (0, 0.0006)], Matrix.Translation(at) @ place, oxide, 32, **options)


def rivet(x, z, y, place=Matrix()):
    drum("Rivet", 0.007, 0, 0.004, place @ on_front(x, z, y), zinc, 0.002, 12, decal=True)


def letters(text, size, place, mat, align="CENTER", space=1.0):
    data = bpy.data.curves.new("Lettering", "FONT")
    data.body, data.size, data.align_x, data.align_y, data.space_character = text, size, align, "CENTER", space
    data.extrude = 0.0004
    data.font = bpy.data.fonts.load("/System/Library/Fonts/Supplemental/DIN Condensed Bold.ttf", check_existing=True)
    ob = link("Lettering", data)
    ob.matrix_world = place
    bpy.context.view_layer.update()
    return keep(baked(ob), mat, decal=True)


def on_front(x, z, y):
    return Matrix.Translation((x, y, z)) @ FRONT


def disc(count, radius, start=0.0):
    return [(radius * cos(start + tau * i / count), radius * sin(start + tau * i / count)) for i in range(count)]


# --- Half the frame ----------------------------------------------------------------------


def column():
    wall = 0.052
    # A channel that opens towards the bed. The platen's shoes run inside it.
    x0, x1, d = 0.15, -0.15, 0.245
    channel = [(x0, -d), (x0, d), (x1, d), (x1, d - wall), (x0 - wall, d - wall), (x0 - wall, wall - d), (x1, wall - d), (x1, -d)]
    soft, k = [], STEPS + 1
    for i in range(len(channel)):
        soft += rounded(channel, 0.05 if i in (0, 1) else 0.028 if i in (4, 5) else 0.008)[i * k : i * k + k]
    post = plate("Column", soft, 2.665, Matrix.Translation((COLUMN, 0, 1.15)), yellow, edge=0.004)
    shrink(post, lambda poly: abs(poly.center.y) < d - wall + 0.001 and poly.center.x < COLUMN + x0 - wall + 0.001)

    # The foot fills the collar's box: a flange, a rib front and back, and its bolts.
    foot = Matrix.Translation((COLUMN, 0, -0.152))
    plate("Foot", rounded(oblong(0.39, 0.62), 0.03), 0.056, foot, yellow)
    weld([(1.352, -0.22, -0.12), (1.352, 0.22, -0.12)], yellow)
    for y in (-1, 1):
        box("Guide rail", (0.1, 0.022, 2.28), (1.105, y * 0.1825, 1.16), upright, 0.003, density=0.7)
        for i in range(8):
            flush_screw((1.105, y * 0.1715, 0.16 + i * 0.285), Matrix.Rotation(y * pi / 2, 4, "X"), 0.014, decal=True)
        weld([(COLUMN - 0.14, y * 0.25, -0.12), (COLUMN + 0.14, y * 0.25, -0.12)], yellow)
        rib = Matrix.Translation((COLUMN, y * 0.245, -0.126)) @ SIDE @ Matrix.Diagonal((y, 1, 1, 1))
        plate("Foot rib", [(0, 0), (0.06, 0), (0.06, 0.02), (0.012, 0.1), (0, 0.1)], 0.026, rib, yellow, edge=0.003)
        for x in (-0.1, 0.1):
            screw((COLUMN + x, y * 0.278, -0.124), Matrix(), 0.026, turn=x * 9 + y)


def crown():
    low, end, top = 2.375, 2.7, 2.985
    outline = [(-1.39, low), (1.39, low), (1.39, end), (1.02, 2.86), (0.56, top), (-0.56, top), (-1.02, 2.86), (-1.39, end)]
    front = plate("Crown plate", rounded(outline, 0.05), 0.06, on_front(0, 0, -0.31), yellow, [(-0.86, 2.79, 0.045), (0.86, 2.79, 0.045)], density=1.25)
    shrink(front, lambda poly: poly.normal.y > 0.9)
    box("Lower flange", (2.72, 0.07, 0.042), (0, -0.322, low + 0.012), yellow, 0.006)
    weld([(-1.33, -0.346, low + 0.034), (1.33, -0.346, low + 0.034)], yellow, 0.013)
    for x in (-0.66, 0.66):
        # Tapered ribs, as on the photographed press.
        rib = Matrix.Translation((x, -0.338, 0)) @ SIDE @ Matrix.Diagonal((-1, 1, 1, 1))
        plate("Crown rib", [(0, low + 0.03), (0.034, low + 0.03), (0.034, low + 0.07), (0.022, 2.8), (0, 2.83)], 0.034, rib, yellow, edge=0.004)
        for dx in (-0.021, 0.021):
            weld([(x + dx, -0.342, low + 0.06), (x + dx, -0.342, 2.8)], yellow, 0.0095)
    for x in (-1, 1):
        # The lower pair clears the flange's weld.
        for dx, z in [(-0.085, 2.488), (0.085, 2.488), (-0.085, 2.634), (0.085, 2.634)]:
            screw((x * COLUMN + dx, -0.34, z), Matrix.Rotation(pi / 2, 4, "X"), 0.038, turn=dx * 31 + z * 7)
    for y in (-1, 1):
        box("Spacer", (0.3, 0.036, 0.3), (COLUMN, y * 0.262, 2.54), dark, 0.004, density=0.6)
    box("Cross web", (0.05, 0.56, 0.32), (0.4, 0, 2.74), yellow, 0.005, density=0.6)
    letters("PRESS LAB", 0.21, on_front(-0.27, 2.71, -0.3406), ink, space=1.04)
    letters("HYDRAULIC PRESS  20 t", 0.066, on_front(-0.27, 2.585, -0.3406), ink, space=1.12)


# --- The rest of the frame ---------------------------------------------------------------


def cylinder():
    up = Matrix()
    # The cylinder's seat between the two crown plates.
    seat = oblong(1.24, 0.56)
    plate("Seat", seat, 0.07, Matrix.Translation((0, 0, 2.61)), yellow, [(0, 0, 0.236)], density=0.6)
    plate("Top seat", seat, 0.045, Matrix.Translation((0, 0, 2.9)), yellow, [(0, 0, 0.24)])
    # Barrel, its bolted flange inside the crown, and the gland that wipes the ram.
    lathe("Barrel", [(0.232, 2.56), (0.232, 3.12)], up, dark, 72)
    lathe("Flange", [(0.17, 2.5), (0.264, 2.5), (0.272, 2.508), (0.272, 2.566), (0.264, 2.574), (0.17, 2.574)], up, steel, 72, density=0.7)
    for x, y in disc(10, 0.239, 0.31):
        cap_screw((x, y, 2.5), Matrix.Rotation(pi, 4, "X"), 0.018)
    lathe("Gland", [(0.15, GLAND), (0.2, GLAND), (0.206, GLAND + 0.006), (0.206, 2.502), (0.15, 2.502)], up, oxide, 64)
    lathe("Wiper", [(RAM, GLAND - 0.012), (0.147, GLAND - 0.014), (0.158, GLAND), (0.158, GLAND + 0.01), (RAM, GLAND + 0.01)], up, seal, 64)
    lathe("End cap", [(0.23, 3.105), (0.252, 3.105), (0.258, 3.111), (0.258, 3.2), (0.246, 3.212), (0.1, 3.212), (0.094, 3.206), (0, 3.206)], up, steel, 72, density=1.3)
    for x, y in disc(8, 0.2, 0.2):
        cap_screw((x, y, 3.212), up, 0.024)
    n = 36 if LOW else 72
    weld([(0.236 * cos(tau * i / n), 0.236 * sin(tau * i / n), 2.93) for i in range(n + 1)], yellow, 0.013)
    drum("Bleed screw", 0.022, 3.206, 3.236, up, bronze, 0.003, 6)


def hydraulics():
    """Two hoses from the cylinder, down the back of the right column and into the pump in the base."""
    for i, (port, high) in enumerate([(-22, 3.055), (24, 2.99)]):
        a = radians(port)
        way = Matrix.Rotation(a, 4, "Z") @ Matrix.Rotation(pi / 2, 4, "Y")
        at = lambda r: (r * cos(a), r * sin(a), high)
        there = Matrix.Translation((0, 0, high)) @ way
        drum("Port", 0.05, 0.21, 0.262, there, dark, 0.004, 32)
        lathe("Adaptor", [(0.036, 0.26), (0.036, 0.284), (0.03, 0.29), (0.03, 0.3)], there, zinc, 6)
        lathe("Hose nut", [(0.03, 0.298), (0.041, 0.301), (0.041, 0.336), (0.034, 0.342)], there, zinc, 6)
        # A crimped ferrule grips the hose.
        ferrule = [(0.028, 0.34), (0.036, 0.346), (0.036, 0.36), (0.033, 0.366), (0.033, 0.4), (0.036, 0.406), (0.036, 0.424), (0.028, 0.43)]
        lathe("Ferrule", ferrule, there, zinc, 24)
        x, back = 1.12 + 0.13 * i, 0.4 + 0.02 * i
        route = [at(0.4), at(0.5), (0.8 + 0.07 * i, -0.02 + 0.2 * i, 3.1 - 0.03 * i), (x - 0.03, back - 0.1, 2.93), (x, back, 2.6), (x, back + 0.01, 2.0),
                 (x, back - 0.01, 1.2), (x, back + 0.02, 0.4), (x, back + 0.05, 0.02), (x, back + 0.05, -0.12)]
        sweep("Hose", route, 0.028, hose, 16, 7 if LOW else 14, density=0.6)
        lathe("Ferrule", [(0.028, 0.0), (0.036, 0.006), (0.036, 0.075), (0.028, 0.08)], Matrix.Translation((x, back + 0.05, -0.15)), zinc, 24)
        drum("Bulkhead nut", 0.046, -0.185, -0.148, Matrix.Translation((x, back + 0.05, 0)), zinc, 0.004, 6)
    for z in (0.75, 1.75):
        box("Hose clamp", (0.3, 0.075, 0.07), (1.185, 0.405, z), seal, 0.012)
        box("Clamp plate", (0.3, 0.01, 0.07), (1.185, 0.448, z), zinc, 0.003)
        screw((1.185, 0.453, z), Matrix.Rotation(-pi / 2, 4, "X"), 0.018)
        box("Clamp bracket", (0.09, 0.14, 0.05), (1.185, 0.31, z), yellow, 0.004)


DIAL = (0.27, -0.34, 2.69)


def gauge():
    """A pressure gauge from 0 to 400 bar. The needle turns about DIAL."""
    global group
    x, y, z = DIAL
    face = on_front(x, z, y)
    lathe("Bezel", [(0.15, 0), (0.156, 0.006), (0.156, 0.052), (0.15, 0.064), (0.138, 0.068), (0.13, 0.062), (0.128, 0.05), (0.128, 0.012)], face, chrome, 96, density=1.5)
    lathe("Dial", [(0.13, 0.013), (0, 0.013)], face, white, 64, density=3)
    angle = lambda v: radians(225 - 270 * v / 400)
    for v in range(0, 401, 10):
        major = v % 100 == 0
        long = 0.022 if major else 0.014 if v % 50 == 0 else 0.009
        a = angle(v)
        tick = box("Tick", (long, 0.0044 if major else 0.002, 0.0006), (0, 0, 0), red if v > 320 else ink, 0.0001, decal=True)
        tick.data.transform(face @ Matrix.Translation((0, 0, 0.0138)) @ Matrix.Rotation(a, 4, "Z") @ Matrix.Translation((0.118 - long / 2, 0, 0)))
        if major:
            letters(str(v), 0.03, face @ Matrix.Translation((0.076 * cos(a), 0.076 * sin(a), 0.0138)), ink)
    letters("bar", 0.026, face @ Matrix.Translation((0, -0.055, 0.0138)), ink)

    # Modelled at zero pressure, pointing along X from its own origin.
    group = "needle"
    plate("Needle", [(-0.034, -0.0055), (0.105, -0.0016), (0.105, 0.0016), (-0.034, 0.0055)], 0.003, FRONT @ Matrix.Translation((0, 0, 0.024)), ink, edge=0.0004)
    drum("Hub", 0.0125, 0.014, 0.031, FRONT, ink, 0.002, 24)
    group = "glass"
    lathe("Glass", [(0.13, 0.054), (0, 0.054)], face, glass, 64)
    group = "fittings"


def markings():
    # A steel rule for the stroke, riveted to the right column.
    x, y = 1.085, -0.2455
    box("Rule", (0.062, 0.006, 1.36), (x, y - 0.002, 1.46), upright, 0.0015, density=2)
    for i in range(131):
        long = 0.03 if i % 10 == 0 else 0.022 if i % 5 == 0 else 0.013
        box("Mark", (long, 0.0006, 0.0018), (x + 0.03 - long / 2, y - 0.0052, 0.81 + i * 0.01), ink, 0.0001, decal=True)
        if i % 10 == 0:
            letters(str(i // 10), 0.026, on_front(x - 0.014, 0.81 + i * 0.01, y - 0.0052), ink)
    for z in (0.79, 2.13):
        rivet(x, z, y - 0.004)


def base():
    # Open in the middle, where the bed covers it.
    top = plate("Top plate", oblong(2.84, 2.0), 0.055, Matrix.Translation((0, 0, -0.2075)), dark, [oblong(1.94, 1.94)[::-1]], edge=0.008)
    shrink(top, lambda poly: poly.normal.z < -0.9)
    # Walls set in under the top plate.
    for y in (-1, 1):
        box("Wall", (2.8, 0.03, 0.28), (0, y * 0.97, -0.365), dark, 0.003, density=1.2 if y < 0 else 0.5)
        weld([(-1.38, y * 0.984, -0.236), (1.38, y * 0.984, -0.236)], dark, 0.012)
    for x in (-1, 1):
        box("Wall", (0.03, 1.94, 0.28), (x * 1.385, 0, -0.365), dark, 0.004)
        weld([(x * 1.4, -0.95, -0.236), (x * 1.4, 0.95, -0.236)], dark, 0.012)
        for y in (-1, 1):
            rib = Matrix.Translation((x * COLUMN, y * 0.984, 0)) @ SIDE @ Matrix.Diagonal((y, 1, 1, 1))
            plate("Base rib", [(0, -0.49), (0.05, -0.49), (0.05, -0.47), (0.014, -0.25), (0, -0.25)], 0.05, rib, dark, edge=0.004)
    # A rubber-footed skid.
    plate("Skid", oblong(3.06, 2.14, 0, 0.04), 0.11, Matrix.Translation((0, 0, -0.53)), soot, [oblong(2.76, 1.88)[::-1]], edge=0.014)
    box("Mat", (3.02, 2.1, 0.062), (0, 0.04, -0.614), seal, 0.01, density=0.5)
    for x in (-1.475, 1.475):
        for y in (-0.93, 1.01):
            screw((x, y, -0.475), Matrix(), 0.03, turn=x + y)
    for x in (-0.9, 0.9):
        for y in (-0.9, 0.9):
            flush_screw((x, y, 0), Matrix(), 0.04)


# --- The moving parts --------------------------------------------------------------------


def weldment():
    """What joins the platen to the ram. Heights are measured from the platen's middle."""
    low = 0.1
    for y in (-1, 1):
        shape = [(-1.16, low), (1.16, low), (1.16, 0.18), (0.98, 0.18), (0.3, 0.27), (-0.3, 0.27), (-0.98, 0.18), (-1.16, 0.18)]
        plate("Beam plate", rounded(shape, 0.02), 0.045, on_front(0, 0, y * 0.145), dark, [(-0.62, 0.178, 0.028), (0.62, 0.178, 0.028)])
        weld([(-0.96, y * 0.171, low + 0.029), (0.96, y * 0.171, low + 0.029)], dark, 0.01)
    box("Beam foot", (1.96, 0.45, 0.034), (0, 0, low + 0.012), dark, 0.006)
    for x in (-0.86, -0.48, 0.48, 0.86):
        for y in (-0.202, 0.202):
            cap_screw((x, y, low + 0.029), Matrix(), 0.02)
    for x in (-0.36, 0.36):
        box("Beam web", (0.035, 0.25, 0.15), (x, 0, 0.18), dark, 0.004)
    # The ram bolts to this flange.
    lathe("Ram flange", [(RAM, 0.23), (0.236, 0.23), (0.242, 0.236), (0.242, 0.292), (0.234, 0.3), (0.176, 0.3), (0.168, 0.308), (0.168, 0.342), (0.16, 0.35), (RAM, 0.35)], Matrix(), steel, 64)
    for x, y in disc(8, 0.206, 0.39):
        cap_screw((x, y, 0.3), Matrix(), 0.019)
    lathe("Ram socket", [(0.2, 0.1), (0.2, 0.24)], Matrix(), dark, 48)
    for x in (-1, 1):
        # Shoes run between the guide rails on bronze pads.
        box("Shoe", (0.12, 0.3, 0.42), (x * 1.13, 0, 0.13), dark, 0.01)
        box("Shoe arm", (0.12, 0.26, 0.2), (x * 1.05, 0, 0.15), dark, 0.008)
        for y in (-1, 1):
            box("Wear pad", (0.09, 0.022, 0.4), (x * 1.115, y * 0.158, 0.13), bronze, 0.004)
        drum("Grease nipple", 0.011, 0.33, 0.37, Matrix.Translation((x * 1.13, 0, 0)), bronze, 0.003, 12)


def flat():
    box("Platen", (2, 2, 0.2), (0, 0, 0), steel, 0.018)


def bed():
    box("Bed", (2, 2, 0.2), (0, 0, -0.1), steel, 0.016)


# Each head and fixture fills its collider in src/simulation/pressHeads.ts or bedFixtures.ts. Heads stand on their
# tips and share the ram's chrome, so they run into it without a seam.


def point():
    lathe("Point", [(0, 0), (RAM, 0.42)], Matrix(), chrome, AROUND)


def wedge():
    w, l, h = RAM, 0.225, 0.38
    plate("Wedge", [(-w, h), (0, 0), (w, h)], l * 2, FRONT, chrome, edge=0.002)


def punch():
    r, h = RAM, 0.35
    lathe("Punch", [(0, 0), (r - 0.005, 0), (r, 0.005), (r, h)], Matrix(), chrome, AROUND)


def vblock():
    w, top, g, relief = 0.6, 0.3, 0.25, 0.018
    shape = [(-w, 0), (w, 0), (w, top), (g, top), (relief, top - g + relief), (relief, top - g - 0.02), (-relief, top - g - 0.02), (-relief, top - g + relief), (-g, top), (-w, top)]
    plate("V-block", shape, 1.6, FRONT, tool, edge=0.008)


def ring():
    lathe("Ring", [(0.28, 0.01), (0.29, 0), (0.592, 0), (0.6, 0.008), (0.6, 0.242), (0.592, 0.25), (0.292, 0.25), (0.28, 0.238), (0.28, 0.01)], Matrix(), tool, 96)


def spikes():
    box("Spike plate", (1.6, 1.6, 0.05), (0, 0, 0.025), dark, 0.008)
    for i in range(5):
        for j in range(5):
            at = Matrix.Translation(((i - 2) * 0.32, (j - 2) * 0.32, 0.05))
            lathe("Spike", [(0.05, 0), (0.004, 0.146), (0, 0.15)], at, tool, 28)


def model(name, *builders):
    global group
    group = name
    for build in builders:
        build()


def move(name, x, y, z):
    for ob in parts[name]:
        ob.location = (x, y, z)


def turned():
    """The other half of the frame: the first, turned round the ram."""
    for name in ("half", "half decals"):
        for ob in parts[name]:
            twin = link(ob.name, ob.data)
            twin.matrix_world = BACK
            parts.setdefault("twin", []).append(twin)


def stroke(height):
    """Bring the platen's middle to this height, with the ram reaching down to it."""
    for ob in parts.pop("ram", []):
        bpy.data.objects.remove(ob)
    model("ram", lambda: lathe("Ram", [(RAM, height + 0.12), (RAM, GLAND + 0.02)], Matrix(), chrome, AROUND))
    move("weldment", 0, 0, height)
    move("flat", 0, 0, height)


def check_clearance(height):
    """No part of the platen may cut into the frame."""
    stroke(height)
    bpy.context.view_layer.update()

    def solid(ob):
        data = ob.data.copy()
        data.transform(ob.matrix_world)
        return BVHTree.FromPolygons([v.co for v in data.vertices], [p.vertices for p in data.polygons])

    frame = [(ob, solid(ob)) for name in ("half", "half decals", "twin", "frame", "fittings", "bed") for ob in parts[name]]
    for ob in parts["weldment"] + parts["flat"]:
        tree = solid(ob)
        hits = {other.name for other, still in frame if tree.overlap(still)}
        assert not hits, f"{ob.name} cuts into {hits} at {height}"


# --- Stage: the lamps and windows of src/rendering/hallReflections.ts --------------------


def cycles(samples):
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    for device in prefs.devices:
        device.use = device.type == "METAL"
    scene.cycles.device = "GPU"
    scene.cycles.samples = samples


def stage():
    cycles(int(os.getenv("SAMPLES", "64")))
    scene.cycles.use_denoising = True
    scene.cycles.sample_clamp_indirect = 6
    scene.render.resolution_percentage = int(os.getenv("SCALE", "100"))
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.world = bpy.data.worlds.new("Hall")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs[0].default_value = (0.105, 0.118, 0.13, 1)

    n = Nodes("Workshop floor", 0.7)
    stain = n.noise(0.9, 6)
    tone = n.mix((0.075, 0.083, 0.088), (0.15, 0.155, 0.155), n.math("MULTIPLY_ADD", n.noise(24, 6), 0.35, n.math("MULTIPLY", stain, 0.65)))
    curve = [(-30, 0), (7, 0)] + [(7 + 4 * sin(i * pi / 24), 4 - 4 * cos(i * pi / 24)) for i in range(1, 13)] + [(11, 30)]
    data = bpy.data.meshes.new("Floor")
    data.from_pydata([(x, y, z - 0.645) for y, z in curve for x in (-40, 40)], [], [(i, i + 1, i + 3, i + 2) for i in range(0, len(curve) * 2 - 2, 2)])
    keep(link("Floor", data), n.done(tone, n.math("MULTIPLY_ADD", stain, 0.3, 0.42), None, n.noise(60, 4), 0.003))

    def lamp(at, size, power, color, target):
        bpy.ops.object.light_add(type="AREA", location=at)
        ob = bpy.context.object
        ob.data.shape, ob.data.size, ob.data.size_y = "RECTANGLE", *size
        ob.data.energy, ob.data.color = power, color
        ob.rotation_euler = (Vector(target) - ob.location).to_track_quat("-Z", "Y").to_euler()

    lamp((3.6, -6, 8.4), (1.8, 1.8), 1150, (1, 0.94, 0.85), (0, 0, 0.8))
    for x in (-5, 0, 5):
        lamp((x, 0, 7.6), (0.6, 17), 300, (1, 0.94, 0.86), (x, 0.001, 0))
    lamp((-11.5, 0, 4), (4, 14), 620, (0.78, 0.88, 1), (0, 0, 0.5))
    lamp((11.5, 0, 4.6), (3, 14), 330, (0.78, 0.88, 1), (0, 0, 0.5))
    lamp((0, 10, 5.2), (20, 5), 900, (0.78, 0.88, 1), (0, 0, 0.5))
    lamp((3, -11.5, 3.8), (14, 4.5), 620, (1, 0.94, 0.86), (0, 0, 0.5))


def look(name, width, height, at, target, lens):
    if name not in views:
        return
    bpy.ops.object.camera_add(location=at)
    cam = scene.camera = bpy.context.object
    cam.rotation_euler = (Vector(target) - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = lens
    scene.render.resolution_x, scene.render.resolution_y = width, height
    scene.render.filepath = str(OUT / f"{name}.png")
    bpy.ops.render.render(write_still=True)


# --- Export ------------------------------------------------------------------------------

ATLAS = int(os.getenv("ATLAS", "2048"))


def solid(name, obs):
    """Join parts into one mesh, keeping only the faces that open space can see, turned towards it."""
    bm = bmesh.new()
    mats = []
    for ob in obs:
        data = ob.data.copy()
        data.transform(ob.matrix_world)
        while data.uv_layers:  # curves bring their own
            data.uv_layers.remove(data.uv_layers[0])
        if data.materials[0] not in mats:
            mats.append(data.materials[0])
        data.polygons.foreach_set("material_index", [mats.index(data.materials[0])] * len(data.polygons))
        bm.from_mesh(data)
    bm.normal_update()
    data = bpy.data.meshes.new(name)
    for mat in mats:
        data.materials.append(mat)
    return link(name, data), bm


def visible(bm, others=()):
    """Drop hidden faces and flip any that face inwards. Nobody looks up from the floor under the press."""
    bm.verts.index_update()
    verts, polys = [v.co.copy() for v in bm.verts], [[v.index for v in f.verts] for f in bm.faces]
    for ob in others:
        start = len(verts)
        verts += [ob.matrix_world @ v.co for v in ob.data.vertices]
        polys += [[start + i for i in p.vertices] for p in ob.data.polygons]
    tree = BVHTree.FromPolygons(verts, polys)
    # An even spread of directions.
    rays = [Vector((sin(a) * (1 - z * z) ** 0.5, cos(a) * (1 - z * z) ** 0.5, z)) for i in range(40) for z, a in [(1 - (2 * i + 1) / 40, i * 2.39996)]]

    def under(at, ray):
        if ray.z >= 0:
            return False
        x, y, _ = at + ray * ((-0.644 - at.z) / ray.z)
        return at.z <= -0.644 or abs(x) < 1.53 and abs(y - 0.04) < 1.07

    def sees(points, normal):
        for p in points:
            for ray in rays:
                if ray.dot(normal) < 0.08:
                    continue
                at = p + normal * 0.0004
                hit = tree.ray_cast(at, ray)
                if hit[0] is None and not under(at, ray):
                    return True
        return False

    hidden = []
    for face in bm.faces:
        middle = face.calc_center_median()
        points = [middle] + [middle.lerp(v.co, t) for t in (0.9, 0.995) for v in face.verts]
        if sees(points, face.normal):
            continue
        if sees(points, -face.normal):
            face.normal_flip()
        else:
            hidden.append(face)
    print("Hidden", len(hidden), "of", len(bm.faces))
    bmesh.ops.delete(bm, geom=hidden, context="FACES")


def bars(bm):
    """Cut the base's hollow frames into bars, which fill a square better than rings do."""
    for x in (-1.38, -0.97, 0.97, 1.38):
        low = [f for f in bm.faces if f.calc_center_median().z < -0.17]
        geom = [*low, *{e for f in low for e in f.edges}, *{v for f in low for v in f.verts}]
        cut = bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(x, 0, 0), plane_no=(1, 0, 0))["geom_cut"]
        bmesh.ops.split_edges(bm, edges=[e for e in cut if isinstance(e, bmesh.types.BMEdge)])


def shade(ob):
    """Round bevels with their neighbours' normals, so flat faces stay flat."""
    for poly in ob.data.polygons:
        poly.use_smooth = True
    ob.data.set_sharp_from_angle(angle=radians(50))
    mod = ob.modifiers.new("Normals", "WEIGHTED_NORMAL")
    mod.keep_sharp, mod.weight = True, 100
    only(ob)
    bpy.ops.object.modifier_apply(modifier=mod.name)


def only(*obs):
    bpy.ops.object.select_all(action="DESELECT")
    for ob in obs:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = obs[-1]


def unwrap(ob):
    """Lay the faces out in one square, larger where `density` asks."""
    only(ob)
    ob.data.uv_layers.new(name="UVMap")
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=radians(60), island_margin=0, area_weight=0, correct_aspect=False, scale_to_bounds=False)
    bpy.ops.uv.average_islands_scale()
    bm = bmesh.from_edit_mesh(ob.data)
    uv, density = bm.loops.layers.uv.active, bm.faces.layers.float["density"]
    for face in bm.faces:
        for loop in face.loops:
            loop[uv].uv *= face[density]
    bmesh.update_edit_mesh(ob.data)
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=True, scale=True, rotate_method="AXIS_ALIGNED", margin_method="FRACTION", margin=0.0008, shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")
    loops = np.empty(len(ob.data.loops) * 2, np.float32)
    ob.data.uv_layers[0].data.foreach_get("uv", loops)
    ob.data.calc_loop_triangles()
    u = loops.reshape(-1, 2)
    area = sum(abs(np.linalg.det([u[t.loops[1]] - u[t.loops[0]], u[t.loops[2]] - u[t.loops[0]]])) / 2 for t in ob.data.loop_triangles)
    print(ob.name, "fills", round(float(area), 2), "with", round((float(area) / sum(p.area for p in ob.data.polygons)) ** 0.5, 3), "of its width per unit")


def emit(mat, kind):
    """Make a material glow with one of its own properties, to bake it. Returns what undoes it."""
    tree = mat.node_tree
    shader, output = tree.nodes["Principled BSDF"], tree.nodes["Material Output"]
    glow = tree.nodes.new("ShaderNodeEmission")
    extra = [glow]

    def feed(name, socket):
        source = shader.inputs[name]
        if source.is_linked:
            tree.links.new(source.links[0].from_socket, socket)
        else:
            socket.default_value = source.default_value

    if kind == "color":
        feed("Base Color", glow.inputs[0])
    elif kind == "finish":
        pair = tree.nodes.new("ShaderNodeCombineColor")
        extra.append(pair)
        feed("Roughness", pair.inputs[1])
        feed("Metallic", pair.inputs[2])
        tree.links.new(pair.outputs[0], glow.inputs[0])
    else:
        glow.inputs[0].default_value = (1, 1, 1, 1)
    tree.links.new(glow.outputs[0], output.inputs[0])

    def undo():
        tree.links.new(shader.outputs[0], output.inputs[0])
        for node in extra:
            tree.nodes.remove(node)

    return undo


def bake(ob, kind, size, decals=None, samples=16):
    """One map of a mesh, as linear floats."""
    image = bpy.data.images.new(kind, size, size, float_buffer=True, is_data=True)
    image.generated_color = (0, 0, 0, 0)
    mats = {m for o in (ob, decals) if o for m in o.data.materials}
    undo = [emit(m, kind) for m in mats] if kind in ("color", "finish", "cover") else []
    for m in ob.data.materials:
        slot = m.node_tree.nodes.new("ShaderNodeTexImage")
        slot.image = image
        m.node_tree.nodes.active = slot
    only(*filter(None, (decals, ob)))
    scene.cycles.samples = samples
    how = "AO" if kind == "shade" else "EMIT"
    options = dict(use_selected_to_active=True, cage_extrusion=0.006, max_ray_distance=0.012, margin=0) if decals else dict(margin=size // 128)
    bpy.ops.object.bake(type=how, use_clear=True, **options)
    for m in ob.data.materials:
        m.node_tree.nodes.remove(m.node_tree.nodes.active)
    for back in undo:
        back()
    data = np.empty(size * size * 4, np.float32)
    image.pixels.foreach_get(data)
    bpy.data.images.remove(image)
    return data.reshape(size, size, 4)[..., :3]


def smaller(data, times=2):
    h, w, c = data.shape
    return data.reshape(h // times, times, w // times, times, c).mean((1, 3))


def picture(name, data, srgb=False):
    h, w, _ = data.shape
    image = bpy.data.images.new(name, w, h, is_data=not srgb)
    data = np.clip(data, 0, 1)
    if srgb:
        data = np.where(data < 0.0031308, data * 12.92, 1.055 * data ** (1 / 2.4) - 0.055)
    image.pixels.foreach_set(np.dstack([data, np.ones((h, w))]).astype(np.float32).ravel())
    image.pack()
    return image


def textured(name, color, finish, normal=None, tint=1.0):
    """A plain material over finished images. Occlusion shares the finish map, in red."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes, wire = mat.node_tree.nodes, mat.node_tree.links.new
    shader = nodes["Principled BSDF"]
    picked = {}
    for key, image in (("color", color), ("finish", finish), ("normal", normal)):
        if image:
            picked[key] = nodes.new("ShaderNodeTexImage")
            picked[key].image = image
    if tint == 1:
        wire(picked["color"].outputs[0], shader.inputs["Base Color"])
    else:
        mix = nodes.new("ShaderNodeMix")
        mix.data_type, mix.blend_type = "RGBA", "MULTIPLY"
        mix.inputs[0].default_value, mix.inputs[7].default_value = 1, (tint, tint, tint, 1)
        wire(picked["color"].outputs[0], mix.inputs[6])
        wire(mix.outputs[2], shader.inputs["Base Color"])
    split = nodes.new("ShaderNodeSeparateColor")
    wire(picked["finish"].outputs[0], split.inputs[0])
    wire(split.outputs[1], shader.inputs["Roughness"])
    wire(split.outputs[2], shader.inputs["Metallic"])
    if normal:
        bump, around = nodes.new("ShaderNodeNormalMap"), nodes.new("ShaderNodeUVMap")
        around.uv_map = "Grain"
        wire(around.outputs[0], picked["normal"].inputs[0])
        wire(picked["normal"].outputs[0], bump.inputs["Color"])
        wire(bump.outputs[0], shader.inputs["Normal"])
    mat.use_backface_culling = True
    return mat


def orange_peel(size=512):
    """The fine grain of sprayed paint, as a normal map of half a unit that repeats without a seam."""
    freq = np.hypot(*np.meshgrid(np.fft.fftfreq(size, 1 / size), np.fft.fftfreq(size, 1 / size)))
    noise = np.fft.fft2(np.random.default_rng(1).normal(size=(size, size)))
    height = np.fft.ifft2(noise * np.exp(-(((freq - 80) / 35) ** 2))).real
    slope = np.dstack([np.roll(height, 1, 1) - np.roll(height, -1, 1), np.roll(height, 1, 0) - np.roll(height, -1, 0)])
    normal = np.dstack([slope / slope.std() * 0.014, np.ones((size, size))])
    return picture("Paint grain", normal / np.linalg.norm(normal, axis=2, keepdims=True) / 2 + 0.5)


def atlas(name, size, obs, decals, others, peel):
    """Bake everything about these parts into one set of maps. Returns the mesh that wears them."""
    ob, bm = solid(name, obs)
    visible(bm, others)
    bars(bm)
    bm.to_mesh(ob.data)
    shade(ob)
    for part in obs:
        part.hide_render = True
    unwrap(ob)
    # Everything is baked at twice the size and shrunk, which smooths the lettering's edges.
    big = size * 2
    color, finish = bake(ob, "color", big), bake(ob, "finish", big)
    # One mesh, because Blender bakes each selected object in a pass of its own.
    decals, bm = solid(name + " decals", decals)
    bm.to_mesh(decals.data)
    cover = bake(ob, "cover", big, decals, 4)
    color += (bake(ob, "color", big, decals, 4) - color) * cover
    finish += (bake(ob, "finish", big, decals, 4) - finish) * cover
    bpy.data.objects.remove(decals)
    # Broad shade only: the dirt already darkens the corners themselves.
    finish = smaller(finish)
    finish[..., 0] = 0.25 + 0.75 * bake(ob, "shade", size, samples=48)[..., 0]
    grain = ob.data.uv_layers.new(name="Grain").data
    painted = [m.name.endswith(("enamel", "weld")) for m in ob.data.materials]
    for poly in ob.data.polygons:
        a, b = [(1, 2), (0, 2), (0, 1)][max(range(3), key=lambda i: abs(poly.normal[i]))]
        for i in poly.loop_indices:
            at = ob.data.vertices[ob.data.loops[i].vertex_index].co
            grain[i].uv = (at[a] * 2, at[b] * 2) if painted[poly.material_index] else (0, 0)
    mat = textured(name, picture(name + " color", smaller(color), True), picture(name + " finish", smaller(finish)), peel)
    ob.data.materials.clear()
    ob.data.materials.append(mat)
    ob.data.polygons.foreach_set("material_index", [0] * len(ob.data.polygons))
    return ob


def ground_sheet():
    """Two by two units of the bed's ground steel, enough for any flat face without a repeat."""
    data = bpy.data.meshes.new("Sheet")
    data.from_pydata([(-1, -1, 0), (1, -1, 0), (1, 1, 0), (-1, 1, 0)], [], [(0, 1, 2, 3)])
    data.uv_layers.new(name="UVMap").data.foreach_set("uv", [0, 0, 1, 0, 1, 1, 0, 1])
    data.materials.append(steel)
    ob = link("Sheet", data)
    ob.location.z = 50  # clear of anything that would shade it
    # Darker and duller than the renders: the game's sun makes the bed glare otherwise.
    color, finish = smaller(bake(ob, "color", ATLAS * 2)) * 0.63, smaller(bake(ob, "finish", ATLAS * 2), 4) * (1, 1.4, 1)
    maps = picture("Ground steel color", color, True), picture("Ground steel finish", np.maximum(finish, (1, 0, 0)))
    bpy.data.objects.remove(ob)
    return maps


def steel_part(name, obs, mats, others=()):
    """A part cut from the ground sheet: its grain runs along X, or round it if it was turned."""
    ob, bm = solid(name, obs)
    visible(bm, others)
    uv = bm.loops.layers.uv.new("UVMap")
    round_part = obs[0].name.split(".")[0] in ("Ring", "Spike")
    for face in bm.faces:
        n, middle = face.normal, face.calc_center_median()
        flat_face = abs(n.z) > 0.9
        for loop in face.loops:
            x, y, z = loop.vert.co
            if flat_face:
                at = (x, y)
            elif round_part:
                turn = atan2(y, x) - atan2(middle.y, middle.x)
                at = ((atan2(middle.y, middle.x) + atan2(sin(turn), cos(turn))) * 0.3, z - 0.7)
            else:
                at = (x, z + 0.4) if abs(n.y) > abs(n.x) else (y, z - 0.4)
            loop[uv].uv = (at[0] / 2 + 0.5, at[1] / 2 + 0.5)
    bm.to_mesh(ob.data)
    slots = [mats[m.name] for m in ob.data.materials]
    ob.data.materials.clear()
    for mat in slots:
        ob.data.materials.append(mat)
    shade(ob)
    return ob


def join(name, *obs):
    only(*obs)
    bpy.ops.object.join()
    ob = bpy.context.object
    ob.name = name
    return ob


def export():
    cycles(16)
    scene.world = bpy.data.worlds.new("Plain")
    scene.world.light_settings.distance = 0.5
    # The platen waits in mid-air, clear of the crown and the bed, while its shade is baked.
    height = 1.25
    stroke(height)
    for name, obs in parts.items():
        for ob in obs:
            ob.hide_render = name.endswith("decals") or name in ("fittings", "weldment", "flat", "needle", "glass", "point", "wedge", "cylinder", "vblock", "ring", "spikes")
    bpy.context.view_layer.update()
    peel = orange_peel()
    # The half is used twice, so it is baked without the gauge, hoses and rule that only one side has,
    # and without the platen, which would leave its shade on the guides.
    half = atlas("Paint", ATLAS, parts["half"], parts["half decals"], parts["twin"] + parts["frame"] + parts["bed"], peel)
    for ob in parts["twin"]:
        ob.hide_render = True
    twin = link("Twin", half.data.copy())
    twin.matrix_world = BACK
    for ob in parts["fittings"] + parts["weldment"] + parts["flat"]:
        ob.hide_render = False
    for name in ("frame", "fittings", "weldment"):
        for ob in parts[name]:
            ob.data.attributes.new("moving", "FLOAT", "FACE").data.foreach_set("value", [float(name == "weldment")] * len(ob.data.polygons))
    machine = atlas("Machine", ATLAS * 3 // 2, parts["frame"] + parts["fittings"] + parts["weldment"], parts["fittings decals"], [half, twin, *parts["bed"], *parts["flat"]], peel)
    arm = link("Arm", machine.data.copy())
    for ob, keep_moving in ((machine, False), (arm, True)):
        bm = bmesh.new()
        bm.from_mesh(ob.data)
        layer = bm.faces.layers.float["moving"]
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if (f[layer] > 0.5) != keep_moving], context="FACES")
        bm.to_mesh(ob.data)
        bm.free()
    arm.data.transform(Matrix.Translation((0, 0, -height)))

    sheet = ground_sheet()
    mats = {"Ground steel": textured("Steel", *sheet), "Tool steel": textured("Tools", *sheet, tint=0.86), "Charcoal enamel": Nodes("Black enamel", 0.45).done((0.034, 0.043, 0.049)),
            "Hard chrome": Nodes("Piston", 0.16, 0.94).done((0.552, 0.645, 0.68))}
    needle = Nodes("Needle", 0.5).done((0.014, 0.014, 0.014))
    for ob in parts["needle"]:
        ob.data.materials[0] = needle
    stroke(0)
    bpy.context.view_layer.update()
    slab = steel_part("bed", parts["bed"], mats, [half, machine])  # before those two become one
    nodes = [
        join("frame", twin, machine, *parts["glass"], half),
        slab,
        join("flat", arm, steel_part("Platen", parts["flat"], mats)),
        *(steel_part(name, parts[name], mats) for name in ("point", "wedge", "cylinder", "vblock", "ring", "spikes")),
        join("needle", *parts["needle"]),
    ]
    for ob in nodes[3:6]:
        ob.data.transform(Matrix.Translation((0, 0, -0.1)))  # from the tip to the middle of the plate it replaces
    nodes[-1].location = DIAL
    for ob in nodes:
        for layer in ("density", "along", "moving"):
            if layer in ob.data.attributes:
                ob.data.attributes.remove(ob.data.attributes[layer])
        print(ob.name, sum(len(p.vertices) - 2 for p in ob.data.polygons), "triangles", [m.name for m in ob.data.materials])
    only(*nodes)
    path = ROOT / "src/assets/models/press.glb"
    bpy.ops.export_scene.gltf(filepath=str(path), use_selection=True, export_image_format="WEBP", export_image_quality=95, export_animations=False)
    print("Exported", path.stat().st_size, "bytes")


# --- Build -------------------------------------------------------------------------------

model("half", column, crown)
model("frame", cylinder, base)
model("fittings", hydraulics, gauge, markings)
model("bed", bed)
model("weldment", weldment)
model("flat", flat)
turned()
check_clearance(CLOSED)
check_clearance(OPEN)
for name, build in (("point", point), ("wedge", wedge), ("cylinder", punch), ("vblock", vblock), ("ring", ring), ("spikes", spikes)):
    if LOW or "tools" in os.getenv("VIEWS", "tools"):
        model(name, build)

if LOW:
    export()
    sys.exit()

views = os.getenv("VIEWS", "front corner crown platen foot tools").split()
model("stage", stage)
tools = [name for name in ("point", "wedge", "cylinder", "vblock", "ring", "spikes") if name in parts]
for name in tools:
    for ob in parts[name]:
        ob.hide_render = True
for ob in parts["needle"]:
    ob.matrix_world = Matrix.Translation(DIAL) @ Matrix.Rotation(-radians(225), 4, "Y")
bpy.ops.import_scene.gltf(filepath=str(ROOT / "src/assets/models/cola-can.glb"))
can = bpy.context.selected_objects[0]
can.scale *= 1.06 / can.dimensions.z  # canHeight in the game
can.location.z = 0
bpy.context.view_layer.update()
can.location = (-0.42, -0.1, -min((can.matrix_world @ v.co).z for v in can.data.vertices))
look("front", 1500, 1300, (0, -8.5, 3.45), (0, 0, 1.2), 52)
look("corner", 1500, 1400, (4.9, -6.3, 3.5), (0, 0, 1.22), 50)
look("crown", 1500, 1000, (1.05, -4.1, 3.5), (0.12, 0, 2.66), 50)
stroke(1.45)
look("platen", 1500, 1000, (-1.5, -3.6, 2.35), (0.4, 0, 1.62), 48)
look("foot", 1500, 1000, (2.3, -3.2, 0.95), (0.72, -0.5, 0.02), 50)

if "tools" in views:
    # Heads and fixtures stand in a row on the floor, the heads on a length of ram.
    can.hide_render = True
    for name, items in parts.items():
        for ob in items:
            ob.hide_render = name not in (*tools, "stage")
    for name, top in (("point", 0.42), ("wedge", 0.38), ("cylinder", 0.35)):
        model(name, lambda: lathe("Ram end", [(RAM, top), (RAM, top + 0.45), (0, top + 0.45)], Matrix(), chrome, AROUND))
    for name, x in zip(tools, (-3.0, -2.5, -2.0, -1.0, 0.6, 2.2)):
        move(name, x, 0, -0.645)
    look("tools", 1800, 760, (0, -8, 3.2), (0, 0, -0.3), 46)
