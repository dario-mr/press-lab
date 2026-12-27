"""A 68-key mechanical keyboard, modelled in centimetres with its switches, plate and board.

Views: studio top profile close bench switches layers break wave folded. Pass a subset in VIEWS. The last two are
staged by hand to show the intended damage; loose caps settle under Blender's rigid body solver. Needs rsvg-convert.
SAMPLES=32 SCALE=50 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \
  --python-exit-code 1 -P scripts/preview/keyboard.py
Append -- --export to write the game model and its collision shapes instead.

Proportions were measured on photographs from Wikimedia Commons. No part of them is used here:
  2018 Bay Area Mechanical Keyboard Meetup (45034591675), (31006275737) and (45896083132): bezel, layout and wedge
  Keycap-profiles.webp: the height and slope of each OEM row
  Cherry MX Red switches in G80-3850 (closeup): switch housing and slider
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
from mathutils import Euler, Matrix, Vector, noise

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
os.environ["MODEL"] = "keyboard"
import laptop_art as art
from nodes import Nodes
from studio import out, scene, shot

GAME = "--export" in sys.argv
views = [] if GAME else os.getenv("VIEWS", "studio top profile close bench switches layers break wave folded").split()
scene.view_settings.exposure = -0.45
if os.getenv("GPU", "1") == "1":
    preferences = bpy.context.preferences.addons["cycles"].preferences
    preferences.compute_device_type = "METAL"
    preferences.get_devices()
    scene.cycles.device = "GPU"

P = 1.905  # key pitch
GAP = 0.095  # between caps
FIELD = 16 * P, 5 * P
BEZEL, CLEAR = 0.6, 0.08
CASE = [side + 2 * (BEZEL + CLEAR) for side in FIELD]
RIM = 0.72  # bezel above the plate
SEAT = 0.58  # caps above the plate
TILT, LIFT = radians(6), 1.851  # The front of the bezel stands 2 cm above the bed.
UNIT = 25  # centimetres per scene unit
K = 14 / CASE[0]
CREASES = -7.6, 0, 7.6  # where the game model can snap

ROWS = [
    [("Esc", 1)] + [(k, 1) for k in "!1 @2 #3 $4 %5 ^6 &7 *8 (9 )0 _- +=".split()] + [("Backspace", 2), ("Del", 1)],
    [("Tab", 1.5)] + [(k, 1) for k in "QWERTYUIOP"] + [("{[", 1), ("}]", 1), ("|\\", 1.5), ("PgUp", 1)],
    [("Caps", 1.75)] + [(k, 1) for k in "ASDFGHJKL"] + [(":;", 1), ("\"'", 1), ("Enter", 2.25), ("PgDn", 1)],
    [("Shift", 2.25)] + [(k, 1) for k in "ZXCVBNM"] + [("<,", 1), (">.", 1), ("?/", 1), ("Shift", 1.75), ("up", 1), ("End", 1)],
    [("Ctrl", 1.25), ("mark", 1.25), ("Alt", 1.25), ("space", 6.25), ("Alt", 1), ("Fn", 1), ("Ctrl", 1), ("left", 1), ("down", 1), ("right", 1)],
]
# Back and front of each row's caps. The rows curve towards the typist.
HEIGHTS = [(1.16, 1.05), (0.88, 0.91), (0.76, 0.91), (0.76, 1.05), (0.76, 1.05)]
CREAM, TEAL, CORAL, INK = "#e8dfca", "#2f5661", "#e2502b", "#27323b"
DEEPEN = 1.25  # exponent on the game's paint


def keys():
    """Name, row, centre and width in units of every cap."""
    for row, line in enumerate(ROWS):
        x = -8 * P
        for name, units in line:
            yield name, row, x + units * P / 2, (2 - row) * P, units
            x += units * P


def legends(width=4096):
    parts = []
    for name, _, x, y, units in keys():
        arrow = {"up": 0, "right": 90, "down": 180, "left": 270}.get(name)
        plain = len(name) < 3 and arrow is None and name != "Fn" or name == "space"
        paint = CORAL if name in ("Esc", "Enter") else CREAM if plain else TEAL
        ink = INK if plain else CREAM
        left, top = (x + 8 * P) * 100 - units * P * 50, (2.5 * P - y) * 100 - P * 50
        parts.append(f'<rect x="{left - 1:.1f}" y="{top - 1:.1f}" width="{units * P * 100 + 2:.1f}" height="{P * 100 + 2:.1f}" fill="{paint}"/>')

        def text(value, dx, dy, size):
            parts.append(f'<text x="{left + dx:.1f}" y="{top + dy:.1f}" font-size="{size}" fill="{ink}" {art.FONT}>{art.escape(value)}</text>')

        if arrow is not None:
            parts.append(f'<path d="M-19 12L0 -17L19 12z" fill="{ink}" transform="translate({left + P * 50:.1f} {top + 86:.1f}) rotate({arrow})"/>')
        elif name == "mark":
            parts.append(f'<g transform="translate({left + units * P * 50 - 27:.1f} {top + 59:.1f}) scale(2)">{art.MARK.format(ink)}</g>')
        elif len(name) == 1:
            text(name, 47, 84, 56)
        elif plain and name != "space":
            text(name[0], 47, 70, 40)
            text(name[1], 47, 122, 40)
        elif name != "space":
            text(name, 45, 74, 34)
    return art.render(out / "legends.png", width, *FIELD, "".join(parts))


# ---------------------------------------------------------------- materials


def plain(name, color, rough, metal=0.0, grain=0.0, scale=60, stretch=(1, 1, 1)):
    n = Nodes(name, rough, metal)
    return n.done(color, height=n.noise(scale, 3, stretch) if grain else None, depth=grain)


def printed(name, image, rough, grain, scale):
    n = Nodes(name, rough)
    tex = n.add("TexImage")
    tex.image = bpy.data.images.load(image)
    return n.done(tex.outputs[0], height=n.noise(scale, 3) if grain else None, depth=grain or 0.001)


art.board(out / "board.png")
cap_mat = printed("Keycap", legends(), 0.46, 0.0016, 55)
board_mat = printed("Circuit board", str(out / "board.png"), 0.38, 0, 1)
case_mat = plain("Case", (0.012, 0.05, 0.066), 0.4, grain=0.0016, scale=45)
plate_mat = plain("Brushed plate", (0.66, 0.67, 0.68), 0.3, 1, 0.0008, 14, (0.06, 5, 5))
nylon = plain("Switch housing", (0.014, 0.015, 0.017), 0.42)
stem_mat = plain("Switch stem", (0.72, 0.055, 0.018), 0.3)
steel = plain("Steel", (0.52, 0.53, 0.55), 0.26, 1)
gold = plain("Gold", (0.86, 0.6, 0.2), 0.25, 1)
rubber = plain("Rubber", (0.012, 0.012, 0.013), 0.75)
torn_plastic = plain("Broken plastic", (0.07, 0.2, 0.235), 0.75, grain=0.012, scale=9)
fibre = plain("Broken board", (0.45, 0.5, 0.24), 0.85, grain=0.006, scale=30)

# ---------------------------------------------------------------- modelling


def ring(w, h, r, z, at=(0, 0), n=5, e=1):
    """A rounded rectangle as points. `e` divides its straight edges, and `z` can depend on x and y."""
    corners = ((1, 1), (-1, 1), (-1, -1), (1, -1))
    arc = lambda q, a: (corners[q][0] * (w / 2 - r) + r * cos(a * pi / 2), corners[q][1] * (h / 2 - r) + r * sin(a * pi / 2))
    found = []
    for q in range(4):
        found += [arc(q, q + i / n) for i in range(n + 1)]
        a, b = arc(q, q + 1), arc((q + 1) % 4, q + 1)
        found += [(a[0] + (b[0] - a[0]) * i / e, a[1] + (b[1] - a[1]) * i / e) for i in range(1, e)]
    found = [(x + at[0], y + at[1]) for x, y in found]
    return np.array([(x, y, z(x, y) if callable(z) else z) for x, y in found])


class Solid:
    """Several closed shapes in one mesh."""

    def __init__(self):
        self.verts, self.faces, self.looks, self.mats = [], [], [], []

    def face(self, points, mat):
        if mat not in self.mats:
            self.mats.append(mat)
        self.faces.append(points)
        self.looks.append(self.mats.index(mat))

    def loft(self, rings, mat):
        start, k = len(self.verts), len(rings[0])
        self.verts += [tuple(p) for r in rings for p in r]
        self.face(list(range(start, start + k)), mat)
        for j in range(len(rings) - 1):
            a = start + j * k
            for i in range(k):
                self.face([a + i, a + (i + 1) % k, a + k + (i + 1) % k, a + k + i], mat)
        self.face(list(range(len(self.verts) - k, len(self.verts))), mat)
        return self

    def box(self, w, h, z0, z1, mat, at=(0, 0), r=0.03, bevel=0.02, top=(0, 0)):
        """A block whose top can be smaller than its foot by `top`. Small ones have no bevels in the game."""
        s, t = w - top[0], h - top[1]
        if GAME and w < 2:
            block = lambda a, b, z: ring(a, b, r, z, at, 2) if r > 0.1 else np.array([(at[0] + i * a / 2, at[1] + j * b / 2, z) for i, j in ((1, 1), (-1, 1), (-1, -1), (1, -1))])
            return self.loft([block(w, h, z0), block(s, t, z1)], mat)
        return self.loft([
            ring(w - 2 * bevel, h - 2 * bevel, r, z0, at, 3), ring(w, h, r, z0 + bevel, at, 3),
            ring(s, t, r, z1 - bevel, at, 3), ring(s - 2 * bevel, t - 2 * bevel, r, z1, at, 3),
        ], mat)

    def object(self, name, uv=None, crease=32):
        data = bpy.data.meshes.new(name)
        data.from_pydata(self.verts, [], self.faces)
        for m in self.mats:
            data.materials.append(m)
        data.polygons.foreach_set("material_index", self.looks)
        if uv:
            layer = data.uv_layers.new(name="UVMap")
            for f in data.polygons:
                for i in f.loop_indices:
                    layer.data[i].uv = uv(f.index, data.vertices[data.loops[i].vertex_index].co)
        bm = bmesh.new()
        bm.from_mesh(data)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(data)
        bm.free()
        return place(name, data, crease)


def place(name, data, crease=32):
    data.shade_smooth()
    data.set_sharp_from_angle(angle=radians(crease))
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    return obj


def supports(units):
    """Where a wide cap has extra stems."""
    return () if units < 2 else (-5, 5) if units > 6 else (-1.19, 1.19)


def cap(name, row, kx, ky, units):
    """A hollow OEM cap standing on z = 0, with the sockets for its stems."""
    w, h = units * P - GAP, P - GAP
    back, front = HEIGHTS[row]
    tw, th, ty = w - 0.54, h - 0.48, 0.1

    def top(x, y):
        t = (y - ty) / th + 0.5
        slope = front + (back - front) * t
        if name == "space":
            return slope + 0.09 * (1 - (2 * t - 1) ** 2)
        return slope - 0.075 * (1 - (2 * x / tw) ** 2)

    even = dict(n=2, e=4) if GAME else dict(n=6, e=12)
    foot = ring(w, h, 0.07, 0, **even)
    edge = ring(tw, th, 0.2, top, (0, ty), **even)
    lip = ring(tw - 0.17, th - 0.17, 0.12, top, (0, ty), **even)
    shoulder = foot + (edge - foot) * 0.9
    ceiling = min(back, front) - 0.24
    solid = Solid()
    rings = [ring(tw - 0.18, th - 0.18, 0.1, ceiling, (0, ty), **even), ring(w - 0.26, h - 0.26, 0.04, 0, **even), foot, shoulder]
    rings += [(1 - s) ** 2 * shoulder + 2 * s * (1 - s) * edge + s * s * lip for s in ((0.5, 1) if GAME else (0.25, 0.5, 0.75, 1))]
    for f in (0.5,) if GAME else (0.8, 0.6, 0.4, 0.2):
        flat = (lip - (0, ty, 0)) * (f, f, 0) + (0, ty, 0)
        flat[:, 2] = [top(x, y) for x, y, _ in flat]
        rings.append(flat)
    solid.loft(rings, cap_mat)
    inside = 1 + 2 * len(foot)
    skin = len(solid.faces)
    for x in (0, *supports(units)):
        post = [ring(0.55, 0.55, 0.27, z, (x, 0), 3 if GAME else 6) for z in (0.36, 0.03, 0.03, ceiling + 0.02)]
        # The socket is a cross, but a round-cornered one hides in its shadow at this size.
        for z, inner in zip((0.36, 0.03), post):
            inner[:] = cross(x, z, len(inner))
        solid.loft(post, cap_mat)
    if name in "FJ":
        solid.box(0.42, 0.06, top(0, -0.42) - 0.02, top(0, -0.42) + 0.035, cap_mat, (0, -0.42), 0.025, 0.012)

    def uv(face, co):
        # The print stays off the inside.
        x, y = (-w / 2 + 0.03, h / 2 - 0.03) if face < inside or face >= skin else co.xy
        return (kx + x) / FIELD[0] + 0.5, (ky + y) / FIELD[1] + 0.5

    obj = solid.object("Cap", uv)
    obj["hull"] = [v for a, b, c, t in ((w, h, 0, 0), (tw, th, ty, 1)) for i in (-1, 1) for j in (-1, 1)
                   for v in (i * a / 2, c + j * b / 2, t * top(i * a / 2, c + j * b / 2))]
    return obj


def cross(x, z, count):
    """The socket's outline, sampled at the same angles as the round post outside it."""
    found = []
    for i in range(count):
        a = 2 * pi * i / count
        c, s = cos(a), sin(a)
        r = max(min(half / max(abs(v), 1e-9) for half, v in zip(arm, (c, s))) for arm in ((0.21, 0.065), (0.065, 0.21)))
        found.append((x + r * c, r * s, z))
    return np.array(found)


def switch():
    s = Solid()
    s.box(1.56, 1.56, 0.0, 0.1, nylon, r=0.08)
    n = 1 if GAME else 5
    s.loft([ring(1.4, 1.4, 0.06, 0.08, n=n), ring(1.36, 1.36, 0.06, 0.24, n=n), ring(1.1, 1.02, 0.08, 0.57, (0, 0.05), n), ring(1.04, 0.96, 0.08, 0.6, (0, 0.05), n)], nylon)
    s.box(0.72, 0.56, 0.5, 0.66, stem_mat, r=0.03)
    for w, h, top in ((0.41, 0.117, 0.96), (0.13, 0.4, 0.955)):
        s.box(w, h, 0.62, top, stem_mat, r=0.015, bevel=0.012)
    s.box(0.34, 0.2, 0.3, 0.4, steel, (0, -0.56), 0.05)
    s.box(1.39, 1.39, -0.5, 0.02, nylon, r=0.06)
    if GAME:
        return s.object("Switch").data
    s.box(0.4, 0.4, -0.82, -0.48, nylon, r=0.19)
    for x, y in ((-0.38, 0.25), (0.25, 0.5)):
        s.box(0.1, 0.05, -0.78, -0.48, gold, (x, y), 0.02, 0.01)
    return s.object("Switch").data


def stabiliser():
    s = Solid()
    s.box(0.66, 1.2, 0, 0.44, nylon, r=0.05, top=(0.06, 0.1))
    for w, h, top in ((0.41, 0.117, 0.96), (0.13, 0.4, 0.955)):
        s.box(w, h, 0.4, top, stem_mat, r=0.015, bevel=0.012)
    return s.object("Stabiliser").data


def floor(up=0.0):
    """The level underside, seen from the tilted frame of the plate."""
    return lambda x, y: (0.12 + up - LIFT - y * sin(TILT)) / cos(TILT)


def case():
    curve, steps = (5, 4) if GAME else (10, 6)
    at = lambda inset, z, r=None: ring(CASE[0] - 2 * inset, CASE[1] - 2 * inset, r or 0.9 - inset, z, n=curve)
    wall = BEZEL
    chain = [at(0.28, floor(0.2)), at(0.28, -0.2), at(wall, -0.2, 0.15), at(wall, RIM - 0.05, 0.15), at(wall - 0.05, RIM, 0.2)]
    chain += [at(0.15 * (1 - sin(a)), RIM - 0.15 * (1 - cos(a))) for a in np.linspace(0, pi / 2, steps)]
    # The two halves of the shell meet in a fine line.
    chain += [at(0, -0.54), at(0.03, -0.55), at(0.03, -0.575), at(0, -0.585)]
    chain += [at(0.3 * (1 - cos(a)), floor(0.3 * (1 - sin(a)))) for a in np.linspace(0, pi / 2, steps)]
    shell = Solid().loft(chain, case_mat)
    y = CASE[1] / 2
    port = Solid()
    port.box(0.96, 0.36, -0.02, 0.012, steel, r=0.17, bevel=0.008).box(0.86, 0.26, 0, 0.016, rubber, r=0.12, bevel=0.004)
    socket = port.object("Port")
    socket.matrix_world = Matrix.Translation((-11.5, y, -1.15)) @ Matrix.Rotation(-pi / 2, 4, "X")
    return [shell.object("Case", crease=28), socket]


def feet():
    """Rubber feet, on the bed rather than on the tilted frame."""
    found = []
    for x in (-13.6, 13.6):
        for y in (-4.2, 4.2):
            foot = Solid().box(1.9, 0.8, 0, 0.16, rubber, r=0.38, bevel=0.04).object("Foot")
            foot.matrix_world = Matrix.Translation((x, y, 0))
            found.append(foot)
    return found


def plate():
    w, h = (side + 2 * CLEAR + 0.4 for side in FIELD)
    return Solid().box(w, h, -0.15, 0, plate_mat, r=0.2, bevel=0.015).object("Plate")


def board():
    s = Solid()
    s.box(FIELD[0] - 0.2, FIELD[1] - 0.2, -0.66, -0.5, board_mat, r=0.2, bevel=0.01)
    r = Random(4)
    for _, _, x, y, _ in keys():
        s.box(0.28, 0.13, -0.51, -0.42, nylon, (x + 0.45, y - 0.82), 0.02, 0.01)
        s.box(0.16, 0.1, -0.51, -0.45, gold, (x - r.uniform(0.3, 0.6), y - 0.84), 0.02, 0.01)
    uv = lambda _, co: (co.x / art.W + 0.5, co.y / art.D + 0.5)
    return s.object("Board", uv)


def keyboard():
    """Every part in its place, on the bed at z = 0."""
    tilted = Matrix.Translation((0, 0, LIFT)) @ Matrix.Rotation(TILT, 4, "X")
    parts = dict(case=case(), plate=[plate()], board=[board()], switches=[], caps=[])
    click, brace = switch(), stabiliser()
    for name, row, x, y, units in keys():
        parts["switches"].append(at_key(click, x, y))
        parts["switches"] += [at_key(brace, x + dx, y) for dx in supports(units)]
        c = cap(name, row, x, y, units)
        c.matrix_world = Matrix.Translation((x, y, SEAT))
        c["key"], c["units"] = name, units
        parts["caps"].append(c)
    for o in every(parts):
        o.matrix_world = tilted @ o.matrix_world
    parts["feet"] = feet()
    for o in [o for o in scene.objects if o.name in ("Switch", "Stabiliser")]:
        bpy.data.objects.remove(o)
    return parts


def at_key(data, x, y):
    o = bpy.data.objects.new("Seated", data)
    scene.collection.objects.link(o)
    o.matrix_world = Matrix.Translation((x, y, 0))
    return o


def every(parts):
    return [o for group in parts.values() for o in group]


# ---------------------------------------------------------------- damage


def fold(angle, dent=0.0, ease=1.0):
    """Bends the board into a V along the middle, as a blade does. `dent` drops the sheet under the edge."""
    pivot = 2.3
    steps = np.linspace(0, 1, 41)

    def field(p, soft=True):
        s = p[0]
        t = min(abs(s) / ease, 1)
        reach = np.trapezoid(np.cos(angle * steps * t), steps) * t * ease + max(abs(s) - ease, 0) * cos(angle)
        rise = np.trapezoid(np.sin(angle * steps * t), steps) * t * ease + max(abs(s) - ease, 0) * sin(angle)
        turn = angle * t
        up = p[2] - pivot
        side = 1 if s >= 0 else -1
        drop = dent * np.exp(-((s / ease / 1.5) ** 2)) if soft else 0
        return Vector((side * (reach - up * sin(turn)), p[1], pivot + rise + up * cos(turn) - drop))

    return field


def frame(field, p, e=0.3, **kw):
    """How the field moves and turns a small rigid part at p."""
    a, b = (field(p + Vector((d, 0, 0)), **kw) for d in (-e, e))
    x = (b - a).normalized()
    y = Vector((0, 1, 0))
    m = Matrix((x, y, x.cross(y))).transposed().to_4x4()
    m.translation = (a + b) / 2
    return m @ Matrix.Translation(-p)


def sliced(obj, xs):
    """Bake the placement and cut the faces along these planes, so that the part can bend or break."""
    obj.data.transform(obj.matrix_world)
    obj.matrix_world = Matrix()
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    for axis, values in enumerate(xs):
        for v in values:
            normal = Vector([i == axis for i in range(3)])
            bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=normal * v, plane_no=normal)
    return bm


def snapped(obj, seed, inside, at=0.0, gap=0.04):
    """Two halves of a brittle part, parted along a ragged line that shows the `inside`."""
    step = 0.6 if GAME else 0.3
    whole = sliced(obj, (at + np.arange(-2, 2.01, 0.2), np.arange(-5.4, 5.5, step), np.arange(0.2, 3.2, step)))
    shift = lambda v: 0.75 * noise.noise(v * 0.33 + Vector((0, seed, 0))) + 0.28 * noise.noise(v * 1.5 + Vector((0, 0, seed)))
    halves = []
    for side in (-1, 1):
        bm = whole.copy()
        moved = {v: shift(Vector((0, v.co.y, v.co.z))) for v in bm.verts}
        for v, d in moved.items():
            v.co.x += d * max(0, 1 - abs(v.co.x - at) / 2.6)
        cut = bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(at + side * gap, 0, 0), plane_no=(-side, 0, 0), clear_outer=True)
        edges = [e for e in cut["geom_cut"] if isinstance(e, bmesh.types.BMEdge)]
        for f in bmesh.ops.triangle_fill(bm, use_beauty=True, edges=edges)["geom"]:
            if isinstance(f, bmesh.types.BMFace):
                f.material_index = len(obj.data.materials)
        for v in bm.verts:
            v.co.x -= shift(Vector((0, v.co.y, v.co.z))) * max(0, 1 - abs(v.co.x - at) / 2.6)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        data = bpy.data.meshes.new(obj.name)
        bm.to_mesh(data)
        bm.free()
        for m in (*obj.data.materials, inside):
            data.materials.append(m)
        halves.append(place(obj.name, data, 28))
    whole.free()
    bpy.data.objects.remove(obj)
    return halves


def wreck(parts, field):
    """The case and the board snap in two. The plate folds and carries the switches with it."""
    def give(obj):
        for v in obj.data.vertices:
            v.co = field(v.co)
        obj.data.set_sharp_from_angle(angle=radians(28))

    for side, half in zip((-1, 1), snapped(parts["case"][0], 7, torn_plastic)):
        half.matrix_world = frame(field, Vector((side * 9, 0, 1)), soft=False)
    for half in snapped(parts["board"][0], 21, fibre):
        give(half)
    sheet = parts["plate"][0]
    bm = sliced(sheet, (np.arange(-4, 4.1, 0.2),))
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.to_mesh(sheet.data)
    bm.free()
    give(sheet)
    bpy.context.view_layer.update()
    for o in [*parts["switches"], *parts["caps"], *parts["feet"], parts["case"][1]]:
        at = o.matrix_world.translation.copy()
        o.matrix_world = frame(field, at, soft=o not in parts["feet"]) @ o.matrix_world


def blade(tip):
    """The game's wedge and ram, with its edge across the board."""
    ram, high, half = 0.138 * UNIT, 0.38 * UNIT, 0.225 * UNIT
    s = Solid()
    s.face([0, 1, 2], steel)
    s.verts = [(x, y, z + tip) for y in (-half, half) for x, z in ((0, 0), (ram, high), (-ram, high))]
    for f in ([5, 4, 3], [0, 3, 4, 1], [1, 4, 5, 2], [2, 5, 3, 0]):
        s.face(f, steel)
    s.loft([ring(2 * ram, 2 * ram, ram - 1e-3, tip + z, n=24) for z in (high, high + 14)], steel)
    o = s.object("Blade")
    bevel = o.modifiers.new("Edge", "BEVEL")
    bevel.width, bevel.segments = 0.06, 3


def scatter(loose, seed, reach):
    """Drop loose caps over the wreck and keep where they come to rest."""
    r = Random(seed)
    solids = [o for o in scene.objects if o.type == "MESH" and o not in fixed and o not in loose]
    bpy.ops.mesh.primitive_cube_add(size=200, location=(0, 0, -100))
    bed = bpy.context.object
    bpy.ops.rigidbody.world_add()
    world = scene.rigidbody_world
    world.substeps_per_frame, world.solver_iterations = 20, 30

    def body(obj, kind, shape):
        bpy.context.view_layer.objects.active = obj
        bpy.ops.rigidbody.object_add(type=kind)
        b = obj.rigid_body
        b.collision_shape, b.use_margin, b.collision_margin, b.friction, b.restitution = shape, True, 0.004, 0.7, 0.05
        b.linear_damping, b.angular_damping = 0.2, 0.4

    for o in [*solids, bed]:
        body(o, "PASSIVE", "BOX" if o is bed else "CONVEX_HULL" if o.name.startswith(("Seated", "Cap")) else "MESH")
    for i, o in enumerate(loose):
        x, y, _ = o.matrix_world.translation
        away = Vector((x, y)).normalized() * r.uniform(*reach)
        turn = Euler([r.uniform(-pi, pi) for _ in range(3)])
        o.matrix_world = Matrix.LocRotScale((x * 0.5 + away.x * 0.8, y + away.y * 1.6, 5 + 0.5 * i), turn, None)
        body(o, "ACTIVE", "CONVEX_HULL")
    scene.frame_end = world.point_cache.frame_end = 240
    for step in range(1, 241):
        scene.frame_set(step)
    settled = {o: o.matrix_world.copy() for o in loose}
    bpy.ops.rigidbody.world_remove()
    for o, m in settled.items():
        o.matrix_world = m
    bpy.data.objects.remove(bed)


# ---------------------------------------------------------------- views

fixed = set(scene.objects)


def look(name, turn, target, span, angle, size=(1400, 1050)):
    """Shrink the scene to fit the studio lights, then turn it to the camera."""
    rig = bpy.data.objects.new("Rig", None)
    scene.collection.objects.link(rig)
    bpy.context.view_layer.update()
    for o in scene.objects:
        if o.type == "MESH" and o not in fixed:
            o.parent = rig
    rig.matrix_world = m = Matrix.Rotation(turn, 4, "Z") @ Matrix.Diagonal((K, K, K, 1))
    shot(name, *size, m @ Vector(target), span * K, angle)
    for o in rig.children:
        o.parent = None
    bpy.data.objects.remove(rig)


def clear():
    for o in set(scene.objects) - fixed:
        bpy.data.objects.remove(o)


if {"studio", "top", "profile", "close", "bench"} & set(views):
    keyboard()
    for view, *args in (
        ("studio", -0.5, (0, 0, 1.2), 36, 0.62),
        ("top", 0, (0, 0, 2), 35, 1.5, (1400, 640)),
        ("profile", -1.2, (0, 0, 1.6), 25, 0.14, (1400, 640)),
        ("bench", -0.3, (0, 0, 1.8), 40, 0.12),
        ("close", -0.42, (-11.2, 2.0, 3), 11.5, 0.66),
    ):
        if view in views:
            look(view, *args)
    clear()

if "switches" in views:
    parts = keyboard()
    lifted = [c for c in parts["caps"] if hypot(c.matrix_world.translation.x - 9.6, c.matrix_world.translation.y + 0.6) < 4.2]
    for c in lifted:
        c.hide_render = True
    # One lies upside down on its neighbours, to show the sockets.
    enter = next(c for c in lifted if c["key"] == "Enter")
    enter.hide_render = False
    enter.matrix_world = Matrix.LocRotScale((3.2, 0.95, 4.42), Euler((pi + TILT, 0, 0.12)), None)
    look("switches", -0.35, (7.6, 0.2, 2.4), 13, 0.68)
    clear()

if "layers" in views:
    parts = keyboard()
    for group, up in (("board", 3.6), ("plate", 6.4), ("switches", 6.4), ("caps", 10.2)):
        for o in parts[group]:
            o.matrix_world = Matrix.Translation((0, 0, up)) @ o.matrix_world
    look("layers", -0.5, (0, 0, 6.6), 40, 0.42)
    clear()

if "wave" in views:
    parts = keyboard()
    field = fold(radians(2.2), 1.0)
    wreck(parts, field)
    r = Random(11)
    reach = 7.4  # how far the wave has got from the blade
    seat = {c: c.matrix_world.translation.copy() for c in parts["caps"] if c["key"] != "space"}
    near = {c: hypot(p.x, max(0, abs(p.y) - 3) * 0.6) for c, p in seat.items()}
    taken = [p for c, p in seat.items() if near[c] > reach]
    for c in sorted(near, key=near.get, reverse=True):
        if near[c] > reach:
            continue
        # The first caps are already high. The outer ones are only just coming off.
        flight = 1 - near[c] / reach
        away = Vector((seat[c].x + (0.6 if seat[c].x > 0 else -0.6), seat[c].y, 0)).normalized()
        for _ in range(300):
            at = seat[c] + away * 7 * flight * r.uniform(0.6, 1.4) + Vector((r.gauss(0, flight), r.gauss(0, flight), 0.35 + 9 * flight**1.2 * r.uniform(0.6, 1.2)))
            if all((at - other).length > 1.88 + 0.5 * flight for other in taken):
                break
        taken.append(at)
        c.matrix_world = Matrix.LocRotScale(at, Euler([r.gauss(0, 0.06 + 2.2 * flight) for _ in range(3)]), None)
    space = next(c for c in parts["caps"] if c["key"] == "space")
    space.matrix_world = Matrix.LocRotScale((-6.5, -8.6, 3.4), Euler((0.5, 0.16, 0.2)), None)
    blade(field(Vector((0, 0, LIFT)))[2] + 0.1)
    look("wave", -0.42, (0, 0, 4.2), 36, 0.42)
    clear()

if "folded" in views:
    parts = keyboard()
    angle = radians(7.5)
    wreck(parts, fold(angle, 0.35, 0.5))
    bpy.context.view_layer.update()
    # A V can't balance on its corner, so one half ends up flat on the bed.
    wreckage = [o for o in scene.objects if o not in fixed]
    down = Matrix.Rotation(angle, 4, "Y")
    low = min((down @ o.matrix_world @ v.co).z for o in wreckage if o.name.startswith(("Case", "Foot")) for v in o.data.vertices)
    for o in wreckage:
        o.matrix_world = Matrix.Translation((0, 0, -low)) @ down @ o.matrix_world
    bpy.context.view_layer.update()
    loose = [c for c in parts["caps"] if hypot(c.matrix_world.translation.x, 0.5 * c.matrix_world.translation.y) < 7.6]
    scatter(loose, 5, (3, 6.5))
    look("folded", -0.42, (-1.6, -1.2, 1.6), 46, 0.62)
    clear()

if "break" in views:
    # The right half on its own, with everything the break exposes.
    parts = keyboard()
    for group, seed, inside in (("case", 7, torn_plastic), ("board", 21, fibre), ("plate", 14, plate_mat)):
        bpy.data.objects.remove(snapped(parts[group][0], seed, inside)[0])
    for o in [*parts["switches"], *parts["caps"], *parts["feet"], parts["case"][1]]:
        if o.matrix_world.translation.x < 0.6:
            bpy.data.objects.remove(o)
    look("break", 0.85, (0.8, 0, 1.7), 13, 0.3)
    clear()


# ---------------------------------------------------------------- game export


def atlas(size=2048):
    """The legends, the board and one swatch per plain finish. Returns the material and a UV lookup."""
    color, orm = np.zeros((size // 2, size, 4), np.float32), np.zeros((size // 2, size, 4), np.float32)
    color[..., 3] = orm[..., 3] = 1
    spots = {}

    def pixels(path):
        image = bpy.data.images.load(str(path), check_existing=True)
        w, h = image.size
        found = np.empty(w * h * 4, np.float32)
        image.pixels.foreach_get(found)
        return found.reshape(h, w, 4)[..., :3]

    def put(image, x, y, rough):
        h, w = image.shape[:2]
        # The workshop lamps wash paint out.
        color[y:y + h, x:x + w, :3] = image**DEEPEN
        orm[y:y + h, x:x + w, 1] = rough
        return h

    sheet = pixels(out / "legends.png")
    high = put(sheet.reshape(sheet.shape[0] // 2, 2, size, 2, 3).mean((1, 3)), 0, 0, 0.46)
    spots["Keycap"] = lambda u, v: (u, v * high / (size / 2))
    top, dots = high + 16, 30  # pixels per centimetre of board
    art.board(out / "atlas-board.png", int(art.W * dots))
    drawing = pixels(out / "atlas-board.png")
    x0, y0 = (int((whole - side) / 2 * dots) for whole, side in zip((art.W, art.D), FIELD))
    put(drawing[y0:y0 + int(FIELD[1] * dots), x0:x0 + int(FIELD[0] * dots)], 0, top, 0.38)
    spots["Circuit board"] = lambda u, v: ((u * art.W * dots - x0) / size, (v * art.D * dots - y0 + top) / (size / 2))
    for i, m in enumerate(m for m in bpy.data.materials if m.name not in spots):
        s = m.node_tree and m.node_tree.nodes.get("Principled BSDF")
        if not s:
            continue
        x, y = 1000 + i % 8 * 40, top + i // 8 * 40
        value = np.array(s.inputs["Base Color"].default_value[:3])
        put(np.broadcast_to(np.where(value < 0.0031308, 12.92 * value, 1.055 * value ** (1 / 2.4) - 0.055), (40, 40, 3)), x, y, s.inputs["Roughness"].default_value)
        orm[y:y + 40, x:x + 40, 2] = s.inputs["Metallic"].default_value
        spots[m.name] = lambda u, v, x=x, y=y: ((x + 20) / size, (y + 20) / (size / 2))

    # The fracture display looks for this name to find where two sections part.
    m = bpy.data.materials.new("Keyboard")
    m.use_nodes = m.use_backface_culling = True
    nodes, wire = m.node_tree.nodes, m.node_tree.links.new
    s, parts = nodes["Principled BSDF"], nodes.new("ShaderNodeSeparateColor")
    for name, data, space, socket in (("keyboard-color", color, "sRGB", s.inputs["Base Color"]), ("keyboard-finish", orm, "Non-Color", parts.inputs["Color"])):
        image = bpy.data.images.new(name, size, size // 2)
        image.colorspace_settings.name = space
        image.pixels.foreach_set(data.ravel())
        image.pack()
        node = nodes.new("ShaderNodeTexImage")
        node.image = image
        wire(node.outputs["Color"], socket)
    wire(parts.outputs["Green"], s.inputs["Roughness"])
    wire(parts.outputs["Blue"], s.inputs["Metallic"])
    return m, spots


def tidy(obj):
    """Merge the flat faces left over from slicing."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.dissolve_limit(bm, angle_limit=radians(1.5), verts=bm.verts[:], edges=bm.edges[:], delimit={"MATERIAL"})
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.validate()
    obj.data.set_sharp_from_angle(angle=radians(28))


def export_game():
    """The caps come first, in the order of `keys`, then the sections of the case from left to right."""
    parts = keyboard()
    bpy.context.view_layer.update()
    edges = [-CASE[0] / 2, *CREASES, CASE[0] / 2]
    sections = [[] for _ in edges[1:]]
    shell, socket = parts["case"]
    for obj, inside in ((shell, torn_plastic), (parts["board"][0], fibre)):
        for i, x in enumerate(CREASES):
            left, obj = snapped(obj, 7 + 5 * i + len(obj.data.materials), inside, x, 0)
            tidy(left)
            tidy(obj)
            sections[i].append(left)
        sections[-1].append(obj)
    # The plate creases along straight lines, so its pieces stay joined where they fold.
    tilted = parts["plate"][0].matrix_world.copy()
    bpy.data.objects.remove(parts["plate"][0])
    reach = [-(FIELD[0] / 2 + CLEAR + 0.2), *CREASES, FIELD[0] / 2 + CLEAR + 0.2]
    for group, a, b in zip(sections, reach, reach[1:]):
        sheet = Solid().box(b - a, FIELD[1] + 2 * CLEAR + 0.4, -0.15, 0, plate_mat, ((a + b) / 2, 0), 0.005, 0.004).object("Plate")
        sheet.matrix_world = tilted
        group.append(sheet)
    for obj in [*parts["switches"], *parts["feet"], socket]:
        x = obj.matrix_world.translation.x
        sections[sum(x > at for at in CREASES)].append(obj)

    body, spots = atlas()
    bpy.context.view_layer.update()
    pieces = [[c] for c in parts["caps"]] + sections
    corners = np.array([o.matrix_world @ v.co for group in pieces for o in group for v in o.data.vertices])
    lo, hi = corners.min(0), corners.max(0)
    frame = Matrix.Scale(1 / UNIT, 4) @ Matrix.Translation(-Vector((lo + hi) / 2))
    axes = lambda p: [round(v, 5) for v in (p.x, p.z, -p.y)]
    units = sum(c["units"] for c in parts["caps"])
    data = dict(size=axes(Vector((hi[0] - lo[0], lo[1] - hi[1], hi[2] - lo[2])) / UNIT), caps=[])
    for c in parts["caps"]:
        hull = np.array(c["hull"]).reshape(-1, 3)
        hull = [frame @ c.matrix_world @ Vector(p) for p in hull]
        center = sum(hull, Vector()) / len(hull)
        # Real caps are too light for the solver to hold up against the ram.
        data["caps"].append(dict(center=axes(center), volume=round(0.35 * c["units"] / units, 6), vertices=[v for p in hull for v in axes(p - center)]))
    at = lambda *p: axes(frame @ tilted @ Vector(p))
    data["rim"] = [at(0, side * CASE[1] / 2, RIM)[1] for side in (1, -1)]
    data["creases"] = [at(x, 0, 0) for x in CREASES]
    data["axis"] = axes(tilted.to_3x3() @ Vector((0, 1, 0)))

    triangles = []
    for index, group in enumerate(pieces):
        for obj in group:
            obj.data = obj.data.copy()
            obj.data.transform(frame @ obj.matrix_world)
            obj.matrix_world = Matrix()
            layer = obj.data.uv_layers.get("UVMap") or obj.data.uv_layers.new(name="UVMap")
            names = [m.name for m in obj.data.materials]
            for f in obj.data.polygons:
                for i in f.loop_indices:
                    layer.data[i].uv = spots[names[f.material_index]](*layer.data[i].uv)
            obj.data.materials.clear()
            obj.data.materials.append(body)
        bpy.ops.object.select_all(action="DESELECT")
        for obj in group:
            obj.select_set(True)
        bpy.context.view_layer.objects.active = obj = group[0]
        if len(group) > 1:
            bpy.ops.object.join()
        for key in list(obj.keys()):
            del obj[key]
        obj.name, obj["piece"] = f"Piece{index}", index
        triangles.append(sum(len(f.vertices) - 2 for f in obj.data.polygons))
    for obj in list(bpy.data.objects):
        if not obj.name.startswith("Piece"):
            bpy.data.objects.remove(obj)
    folder = Path(__file__).resolve().parents[2] / "src/assets/models"
    (folder / "keyboard.json").write_text(json.dumps(data, separators=(",", ":")) + "\n")
    bpy.ops.export_scene.gltf(filepath=str(folder / "keyboard.glb"), export_format="GLB", export_extras=True, export_image_format="WEBP", export_image_quality=88)
    print("pieces", len(pieces), "triangles", sum(triangles), "caps", sum(triangles[:-4]), "sections", triangles[-4:], data["size"], data["rim"], data["creases"], data["axis"])


if GAME:
    export_game()
