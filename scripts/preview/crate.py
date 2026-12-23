"""Nailed pine crate with exterior end cleats, 54 x 39 x 44 cm.

Modelled at 1:4 in the shared studio. Views: studio angle corner open broken
splinter. Pass a subset in VIEWS to render them in separate processes. Append
-- --export to write the boards to src/assets/models/crate.json instead.
"""

import json
import os
import sys
from math import asin, cos, floor, hypot, pi, sin
from pathlib import Path
from random import Random

import bpy
from mathutils import Matrix, Vector, noise

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
os.environ.setdefault("MODEL", "crate")
from studio import material, mesh, scene, shot

views = os.getenv("VIEWS", "studio angle corner open broken splinter").split()
W, H, D = 13.5, 9.75, 11
T = 0.56
GAP = 0.3
CLEAT = 1.55
SCALE = 0.7
scene.cycles.shading_system = True
scene.view_settings.exposure = float(os.getenv("EXPOSURE", "-0.35"))


def pine():
    m, shader = material("Pine", (1, 1, 1), 0.7)
    shader.inputs["Specular IOR Level"].default_value = 0.3
    nodes, link = m.node_tree.nodes, m.node_tree.links.new
    script = nodes.new("ShaderNodeScript")
    script.script = bpy.data.texts.load(str(Path(__file__).with_suffix(".osl")))
    script.update()
    for name in ("P0", "Size", "Pith", "Knot", "Look", "Nails", "Cut"):
        attribute = nodes.new("ShaderNodeAttribute")
        attribute.attribute_name = name
        link(attribute.outputs["Fac" if name == "Cut" else "Vector"], script.inputs[name])
    link(script.outputs["Col"], shader.inputs["Base Color"])
    link(script.outputs["Rough"], shader.inputs["Roughness"])
    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Distance"].default_value = 0.016
    bump.inputs["Strength"].default_value = 0.6
    link(script.outputs["Height"], bump.inputs["Height"])
    link(bump.outputs["Normal"], shader.inputs["Normal"])
    return m


wood = pine()
steel, shader = material("Nail", (0.13, 0.115, 0.105), 0.5)
shader.inputs["Metallic"].default_value = 0.85


class Board:
    """Stock in its own frame: grain on X, width on Y, outer face at +Z."""

    def __init__(self, seed, length, width, nails=(0, 0, 0)):
        rng = Random(seed * 101 + 7)
        self.seed, self.size, self.nails = seed, (length, width, T), nails
        self.pith = (rng.uniform(-0.7, 0.7) * width, -rng.uniform(1.1, 4.2), rng.uniform(0.04, 0.1) * rng.choice((-1, 1)))
        knot = rng.random() < 0.6
        self.knot = (rng.uniform(-0.33, 0.33) * length, rng.uniform(-0.28, 0.28) * width, rng.uniform(0.09, 0.24) if knot else 0)
        self.look = (rng.uniform(0.82, 1.1), rng.random(), rng.uniform(0, 40))
        self.bow = rng.uniform(-0.03, 0.03)

    def splinters(self, y, z, at):
        """Ragged tension break: pointed bundles of fibre of uneven length."""
        reach = 0.75 * sin(y * 1.9 + at * 5) + 0.3 * sin(y * 5.3 + at)
        best = 9
        cell = 0.115
        j, k = floor(y / cell), floor(z / cell)
        for a in range(j - 1, j + 2):
            for b in range(k - 1, k + 2):
                r = Random(hash((a, b, round(at * 100), self.seed)))
                d = hypot(y - (a + r.random()) * cell, z - (b + r.random()) * cell)
                if d < best:
                    best, length = d, r.expovariate(2.1) * r.choice((-1, 1, 1))
        return reach + max(-1.7, min(1.9, length)) * max(0, 1 - (best / cell) ** 1.3)

    def piece(self, x0=None, x1=None, y0=None, y1=None):
        """Cut stock at x (a ragged break) or y (a split along the grain)."""
        L, w, t = self.size
        ragged = x0 is not None, x1 is not None
        split = y0 is not None, y1 is not None
        lo, hi = -w / 2 if y0 is None else y0, w / 2 if y1 is None else y1
        nu = max(5, round((hi - lo) / (0.026 if any(ragged) else 0.14)))
        nv = 20 if any(ragged) else 6
        ns = 150
        corner = 0.055
        us = [0, 0.03] + [0.03 + 0.94 * i / nu for i in range(1, nu)] + [0.97, 1]
        vs = [0, 0.1] + [0.1 + 0.8 * i / nv for i in range(1, nv)] + [0.9, 1]
        U, V = len(us), len(vs)

        def point(u, v, s, inset=0):
            """s runs 0..1 between the two ends of this fibre."""
            z = (vs[v] - 0.5) * t
            yy = lo + (hi - lo) * us[u]
            a = -L / 2 if x0 is None else x0 + self.splinters(yy, z, x0)
            b = L / 2 if x1 is None else x1 + self.splinters(yy, z, x1)
            x = a + (b - a) * s
            edge = [lo, hi]
            for i in (0, 1):
                if split[i]:
                    edge[i] += 0.1 * noise.noise((x * 0.45, self.seed, i * 0)) + 0.035 * noise.noise((x * 2.7, z * 5, self.seed))
            y = edge[0] + (edge[1] - edge[0]) * us[u]
            # Uneven eased arrises, with the odd bruise knocked out of them.
            if u in (0, U - 1) and v in (0, V - 1) and not split[u > 0]:
                n = noise.noise((x * 1.3, y * 9, z * 9 + self.seed))
                e = corner * (0.55 + 0.5 * n) + 0.17 * max(0, n - 0.42)
                y -= e * (1 if u else -1)
                z -= e * (1 if v else -1)
            y -= inset * (us[u] * 2 - 1)
            z -= inset * (vs[v] * 2 - 1)
            return (x, y, z)

        loop = [(u, 0) for u in range(U - 1)] + [(U - 1, v) for v in range(V - 1)]
        loop += [(u, V - 1) for u in range(U - 1, 0, -1)] + [(0, v) for v in range(V - 1, 0, -1)]
        n = len(loop)
        verts, faces, cuts = [], [], []
        ease = 0.045 / L
        stations = [ease] + [ease + (1 - 2 * ease) * i / ns for i in range(1, ns)] + [1 - ease]
        for s in stations:
            verts += [point(u, v, s) for u, v in loop]
        for i in range(ns):
            for j in range(n):
                k = (j + 1) % n
                faces.append((i * n + j, i * n + k, (i + 1) * n + k, (i + 1) * n + j))
                u = {loop[j][0], loop[k][0]}
                cuts.append(2 if (u == {0} and split[0]) or (u == {U - 1} and split[1]) else 0)
        for end in (0, 1):
            base = len(verts)
            verts += [point(u, v, end, 0 if ragged[end] else 0.03) for v in range(V) for u in range(U)]
            ring = ns * n * end
            for j in range(n):
                k = (j + 1) % n
                a, b = (base + loop[i][1] * U + loop[i][0] for i in (j, k))
                quad = (ring + j, ring + k, b, a)
                faces.append(quad if end else quad[::-1])
                cuts.append(2 if ragged[end] else 0)
            for v in range(V - 1):
                for u in range(U - 1):
                    a = base + v * U + u
                    quad = (a, a + 1, a + U + 1, a + U)
                    faces.append(quad if end else quad[::-1])
                    cuts.append(2 if ragged[end] else 1)
        rest = verts
        verts = [(x, y, z + self.bow * (1 - (2 * x / L) ** 2)) for x, y, z in verts]
        ob = mesh("Board", verts, faces, wood)
        data = ob.data
        data.set_sharp_from_angle(angle=0.6)
        data.attributes.new("P0", "FLOAT_VECTOR", "POINT").data.foreach_set("vector", [c for p in rest for c in p])
        data.attributes.new("Cut", "FLOAT", "FACE").data.foreach_set("value", cuts)
        for name in ("Size", "Pith", "Knot", "Look", "Nails"):
            data.attributes.new(name, "FLOAT_VECTOR", "POINT").data.foreach_set("vector", list(getattr(self, name.lower())) * len(verts))
        return ob

    def nail_points(self):
        nx, ny, pitch = self.nails
        if pitch:
            return [(k * pitch + s * nx, s * ny) for k in (-1, 0, 1) for s in (-1, 1)]
        return [(a * nx, b * ny) for a in (-1, 1) for b in (-1, 1)] if nx else []


def nail(parent, x, y, out=0, bend=0, tip=1.25):
    """Flat-head wire nail. Positive out backs the head off the face."""
    r = Random(round(x * 977 + y * 131) + parent.name.__hash__() % 97)
    z = T / 2 + out
    head = [(0, 0.01), (0.085, 0.009), (0.1, 0.003), (0.103, -0.012), (0.09, -0.024), (0.036, -0.045)]
    shaft = [(0.036, -tip * i / 9) for i in range(1, 9)] + [(0.03, -tip), (0.001, -tip - 0.1)]
    path = head + shaft
    N = 20
    verts = [
        (q * cos(2 * pi * i / N) + bend * max(0, -h) ** 2, q * sin(2 * pi * i / N), h)
        for q, h in path for i in range(N)
    ]
    faces = [(k * N + i, (k + 1) * N + i, (k + 1) * N + (i + 1) % N, k * N + (i + 1) % N) for k in range(len(path) - 1) for i in range(N)]
    ob = mesh("Nail", verts, faces, steel)
    ob.parent = parent
    ob.location = (x, y, z)
    ob.rotation_euler = (r.uniform(-0.05, 0.05), r.uniform(-0.05, 0.05), r.random() * 6)
    return ob


def frame(center, along, across):
    a, b = Vector(along), Vector(across)
    m = Matrix((a, b, a.cross(b))).transposed().to_4x4()
    m.translation = center
    return m


# Every part keeps a rest frame, so the exploded view and debris reuse stock.
parts = {}
inner = H - 2 * T
slat = (inner - 2 * GAP) / 3
plank = (D - 2 * GAP * 0.8) / 3
seed = 3
for i in (-1, 0, 1):
    for s in (-1, 1):
        z = i * (slat + GAP)
        y = i * (plank + GAP * 0.8)
        nails = (W / 2 - T * 1.1, 0.27 * slat, 0)
        end = Vector((0, 0, 0))
        for key, size, holes, m in [
            (("side", s, i), (W, slat), nails, frame((0, s * (D - T) / 2, z), (-s, 0, 0), (0, 0, 1))),
            (("lid" if s > 0 else "base", 0, i), (W, plank), (nails[0], 0.29 * plank, 0), frame((0, y, s * (H - T) / 2), (1, 0, 0), (0, s, 0))),
            (("end", s, i), (D - 2 * T - 0.04, slat), (0, 0, 0), frame((s * (W / 2 - 1.5 * T), 0, z), (0, s, 0), (0, 0, 1))),
        ]:
            seed += 1
            parts[key] = Board(seed, *size, holes), m
for s in (-1, 1):
    for side in (-1, 1):
        seed += 1
        parts["cleat", s, side] = (
            Board(seed, inner - 0.04, CLEAT, (0.75, 0.36, slat + GAP)),
            frame((s * (W - T) / 2, side * (D / 2 - T - CLEAT / 2 - 0.02), 0), (0, 0, 1), (0, -s, 0)),
        )

if "--export" in sys.argv:
    # The game rebuilds each board around its break, so ship the stock and
    # growth ring parameters rather than triangles. Three.js has Y up.
    UNIT = 12.5

    def game(v, scale=1):
        return [round(c / scale, 6) + 0.0 for c in (v[0], v[2], -v[1])]

    boards = [
        dict(
            part=key[0], center=game(m.translation, UNIT), along=game(m.col[0]), across=game(m.col[1]),
            nails=[[round(c, 4) for c in p] for p in board.nail_points()],
            **{k: [round(c, 4) for c in getattr(board, k)] for k in ("size", "pith", "knot", "look")},
        )
        for key, (board, m) in parts.items()
    ]
    target = Path(__file__).resolve().parents[2] / "src/assets/models/crate.json"
    size = [W / UNIT, H / UNIT, D / UNIT]
    target.write_text(json.dumps(dict(unit=UNIT, size=size, boards=boards), separators=(",", ":")) + "\n")
    sys.exit()

root = bpy.data.objects.new("Crate", None)
scene.collection.objects.link(root)
root.scale = (SCALE,) * 3


def assemble(shift=lambda key: (0, 0, 0)):
    obs = []
    for key, (board, m) in parts.items():
        ob = board.piece()
        ob.parent = root
        ob.matrix_local = Matrix.Translation(Vector(shift(key)) + Vector((0, 0, H / 2))) @ m
        for x, y in board.nail_points():
            nail(ob, x, y)
        obs.append(ob)
    return obs


def clear():
    for ob in list(root.children_recursive):
        bpy.data.objects.remove(ob, do_unlink=True)


if {"studio", "angle", "corner"} & set(views):
    assemble()
    if "studio" in views:
        shot("studio", 1200, 900, (0, 0, 3.35), 13.4, 0.3)
    root.rotation_euler.z = -1.02
    if "angle" in views:
        shot("angle", 1200, 900, (0, 0, 3.0), 18.6, 0.62)
    if "corner" in views:
        root.rotation_euler.z = -0.72
        spot = root.rotation_euler.to_matrix() @ Vector((W / 2, -D / 2, H * 0.8)) * SCALE
        shot("corner", 1200, 900, spot + Vector((0.1, 0, -0.15)), 4.5, 0.5)
    clear()

if "open" in views:
    root.rotation_euler.z = -0.72

    def lift(key):
        kind, s, i = key
        return {
            "lid": (0, 0, 3.6), "side": (0, s * (3.2 if s < 0 else 0), 0),
        }.get(kind, (0, 0, 0))

    assemble(lift)
    shot("open", 1200, 1000, (0, 0.2, 3.9), 20, 0.52)
    clear()


def lay(key, x, y, turn, z=0.0, tilt=0.0, roll=0.0, flip=False, keep=0.55, **cut):
    """Rest a piece on the bed or pile. Its lowest point sits at z."""
    board, _ = parts[key]
    ob = board.piece(**cut)
    ob.parent = root
    ob.rotation_euler = (roll + (pi if flip else 0), tilt, turn)
    rot = ob.rotation_euler.to_matrix()
    middle = sum((v.co for v in ob.data.vertices), Vector()) / len(ob.data.vertices)
    middle = rot @ middle
    low = min((rot @ v.co).z for v in ob.data.vertices)
    ob.location = (x - middle.x, y - middle.y, z - low)
    r = Random(board.seed)
    for a, b in board.nail_points():
        inside = (cut.get("x0") or -99) + 0.8 < a < (cut.get("x1") or 99) - 0.8
        inside = inside and (cut.get("y0") or -99) + 0.15 < b < (cut.get("y1") or 99) - 0.15
        if inside and r.random() < keep:
            # Withdrawn nails sit proud where the joint pulled apart.
            up = not flip
            nail(ob, a, b, out=r.choice((0, 0, 0.35, 0.7)) if up else 0, bend=r.uniform(-0.35, 0.35), tip=1.25 if flip else 0.5)
    return ob


def slivers(count, reach, seed):
    r = Random(seed)
    for i in range(count):
        a, q = r.random() * 2 * pi, r.uniform(0.45, 1) * reach
        length = r.uniform(0.5, 2.3)
        stock = Board(200 + i, 12, 2.6)
        y = r.uniform(-1, 0.9)
        x = r.uniform(-4, 3)
        ob = stock.piece(x0=x, x1=x + length + 0.8, y0=y, y1=y + r.uniform(0.06, 0.2))
        ob.parent = root
        ob.scale = (1, 1, r.uniform(0.15, 0.4))
        ob.rotation_euler.z = r.random() * pi
        rot = ob.rotation_euler.to_matrix()
        c = rot @ Vector((x + length / 2 + 0.4, y, 0))
        low = min(v.co.z for v in ob.data.vertices) * ob.scale.z
        ob.location = (q * cos(a) * 1.25 - c.x, q * sin(a) * 0.8 - c.y, 0.005 - low)


if "broken" in views:
    root.rotation_euler.z = -0.16
    P = plank + 0.35
    # Floor boards stay together, the lid lands on them and snaps mid-span.
    lay(("base", 0, -1), 0.1, -P, 0.02, flip=True)
    lay(("base", 0, 0), -0.1, 0, -0.015, flip=True)
    lay(("base", 0, 1), 0.2, P, 0.03, flip=True)
    z = T + 0.09
    lay(("lid", 0, -1), -3.4, -P + 0.5, 0.09, z, x1=0.4)
    lay(("lid", 0, -1), 4.0, -P - 0.2, -0.13, z, x0=0.4)
    lay(("lid", 0, 0), -2.7, 0.55, -0.05, z, x1=1.6)
    lay(("lid", 0, 0), 5.0, 0.5, 0.16, z, x0=1.6)
    lay(("lid", 0, 1), 0.4, P + 0.5, 0.05, z, y1=0.35)
    # Front slats fall towards the camera, one split along the grain.
    lay(("side", -1, -1), -2.6, -7.0, 0.05, x1=2.1)
    lay(("side", -1, -1), 6.5, -7.3, -0.34, x0=2.1)
    lay(("side", -1, 0), 0.2, -9.2, -0.06, y1=0.2)
    lay(("side", -1, 0), 1.1, -10.9, 0.05, y0=0.2)
    lay(("side", 1, 1), 0.3, 7.4, -0.05)
    lay(("side", 1, 0), 0.9, 10.2, 0.08, x1=-0.5)
    # End panels tip outwards. Cleats still pin some boards together.
    lay(("end", -1, 0), -9.3, 1.1, 1.45)
    lay(("end", -1, 1), -12.6, 0.6, 1.72, x1=1.7)
    lay(("cleat", -1, -1), -10.4, -5.6, 0.55)
    lay(("end", 1, 0), 9.8, 1.4, 1.7)
    lay(("end", 1, -1), 12.9, 0.3, 1.45)
    lay(("cleat", 1, 1), 11.3, -5.9, -0.7, x0=-1.6)
    # Two pieces ride up on the pile.
    top = 2 * T + 0.2
    lay(("end", 1, 1), 1.2, -0.3, 0.75, top, x1=1.2)
    slivers(46, 11, 5)
    shot("broken", 1400, 1050, (0, -0.6, 0.3), 23, 0.78)
    clear()

if "splinter" in views:
    root.rotation_euler.z = 0
    lay(("lid", 0, 0), -3.7, 0.3, 0.1, x1=1.0)
    lay(("lid", 0, 0), 4.5, 0.75, -0.13, x0=1.0)
    lay(("side", -1, 0), 1.0, -3.0, 0.03, y1=0.1, x1=2.6)
    slivers(12, 3.4, 9)
    shot("splinter", 1400, 900, (0.55, -0.35, 0.15), 6.0, 0.66)
    clear()
