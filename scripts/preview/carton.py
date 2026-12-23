"""Taped regular slotted carton in C-flute board, 38 x 27 x 31 cm.

Modelled at about 1:3 in the shared studio. Run carton_poses.mjs first: it
saves the game's print sheet and crushed shapes, and the crushed views bend
this model onto them. Views: studio angle corner open half flat point.
Pass a subset in VIEWS to render them in separate processes.
"""

import json
import os
import sys
from math import cos, pi, sin
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector, noise

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
os.environ.setdefault("MODEL", "carton")
from studio import material, out, scene, shot

views = os.getenv("VIEWS", "studio angle corner open half flat point").split()
UNIT = 12.5
# Game units throughout: X along the label wall, Y up, Z towards the label.
W, H, D = 0.94, 0.68, 0.76
T = 0.0105
R = 0.016  # Outer radius of a scored fold.
GAP = 0.002
TAPE = 0.0635
DROP = 0.16
CELL = 0.0125
OUT, IN, ENDS, SIDE, FILM, CUT = range(6)
scene.cycles.shading_system = True
scene.view_settings.exposure = float(os.getenv("EXPOSURE", "-0.3"))


def cardboard():
    m, shader = material("Carton", (1, 1, 1), 0.8)
    nodes, link = m.node_tree.nodes, m.node_tree.links.new
    script = nodes.new("ShaderNodeScript")
    script.script = bpy.data.texts.load(str(Path(__file__).with_suffix(".osl")))
    script.update()
    script.inputs["Sheet"].default_value = str(out / "print.png")
    for name in ("P0", "Stock", "Kind", "Damage"):
        attribute = nodes.new("ShaderNodeAttribute")
        attribute.attribute_name = name
        link(attribute.outputs["Vector" if name in ("P0", "Stock") else "Fac"], script.inputs[name])
    link(script.outputs["Col"], shader.inputs["Base Color"])
    link(script.outputs["Rough"], shader.inputs["Roughness"])
    link(script.outputs["Clear"], shader.inputs["Coat Weight"])
    shader.inputs["Coat Roughness"].default_value = 0.12
    shader.inputs["Specular IOR Level"].default_value = 0.3
    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Distance"].default_value = 0.006
    bump.inputs["Strength"].default_value = 0.55
    link(script.outputs["Height"], bump.inputs["Height"])
    link(bump.outputs["Normal"], shader.inputs["Normal"])
    return m


board = cardboard()


class Sheet:
    """A solid sheet: rows of outer points with inward normals and stock coordinates."""

    def __init__(self, name, rows, thick=T, film=False, closed=False):
        # rows[i][j] = (outer point, inward normal, across the flutes, along them)
        self.name = name
        n, m = len(rows), len(rows[0])
        rest, stock, faces, kinds, grid = [], [], [], [], {}

        def vertex(i, j, side, key):
            slot = i, j, side, key
            if slot not in grid:
                p, inward, a, b = rows[i][j]
                grid[slot] = len(rest)
                rest.append([p[k] + inward[k] * thick * side for k in range(3)])
                stock.append([a, b, T * side])
            return grid[slot]

        for i in range(n - 1):
            for j in range(m - 1):
                for side in (0, 1):
                    quad = [vertex(*at, side, "face") for at in ((i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j))]
                    faces.append(quad if side else quad[::-1])
                    kinds.append(FILM if film else IN if side else OUT)
        rims = [([(0, j) for j in range(m)], CUT if film else ENDS), ([(n - 1, j) for j in range(m)][::-1], CUT if film else ENDS)]
        if not closed:
            rims += [([(i, 0) for i in range(n)][::-1], CUT if film else SIDE), ([(i, m - 1) for i in range(n)], CUT if film else SIDE)]
        for r, (rim, kind) in enumerate(rims):
            for a, b in zip(rim, rim[1:]):
                faces.append([vertex(*a, 0, r), vertex(*b, 0, r), vertex(*b, 1, r), vertex(*a, 1, r)])
                kinds.append(kind)
        self.rest, self.stock = np.array(rest), np.array(stock)
        self.faces, self.kinds = faces, kinds


def steps(a, b, cell=CELL):
    count = max(1, round(abs(b - a) / cell))
    return [a + (b - a) * i / count for i in range(count + 1)]


def walls():
    """One scored strip around the box, lapped at the glued corner behind the right end."""
    hx, hz = W / 2, D / 2
    r = R
    path = []
    # Start just past the back right corner and run clockwise seen from above.
    corners = [(hx, hz), (-hx, hz), (-hx, -hz), (hx, -hz)]
    start = (hx, -hz + 0.004)
    at = start
    length = 0
    directions = [(0, 1), (-1, 0), (0, -1), (1, 0)]
    for k, (dx, dz) in enumerate(directions):
        cx, cz = corners[k]
        goal = (cx - dx * r, cz - dz * r) if k < 3 else (cx - 0.001, cz)
        span = abs(goal[0] - at[0]) + abs(goal[1] - at[1])
        for s in steps(0, span):
            path.append((at[0] + dx * s, at[1] + dz * s, (-dz, dx), length + s))
        length += span
        if k == 3:
            break
        ex, ez = directions[k + 1]
        pivot = (cx - dx * r + ex * r, cz - dz * r + ez * r)
        for i in range(1, 5):
            f = pi / 2 * i / 5
            nx, nz = -ex * cos(f) + dx * sin(f), -ez * cos(f) + dz * sin(f)
            path.append((pivot[0] + nx * r, pivot[1] + nz * r, (-nx, -nz), length + f * r))
        length += pi / 2 * r
        at = (pivot[0] + dx * r, pivot[1] + dz * r)
    rows = []
    for f in steps(0, 1, CELL / H):
        row = []
        for x, z, (nx, nz), a in path:
            # End walls stop lower, tucked under the long flaps.
            side = min(1, max(0, (hz - abs(z)) / R)) if abs(x) > hx - R * 1.01 else 0
            low = R + side * (T + GAP)
            y = low + (H - 2 * low) * f
            row.append(((x, y, z), (nx, 0, nz), a, y))
        rows.append(row)
    return Sheet("Walls", rows)


def flap(axis, sign, top, wide, long, inset):
    """Fold over the score at the top of a wall, then lie flat to the free edge."""
    half = (D if axis == "z" else W) / 2
    path = [(half - R + R * cos(pi / 2 * i / 5), H - inset - R + R * sin(pi / 2 * i / 5), pi / 2 * i / 5) for i in range(6)]
    path += [(half - R - s, H - inset, pi / 2) for s in steps(0, long - R)[1:]]
    rows = []
    travel = 0
    for i, (o, y, f) in enumerate(path):
        if i:
            travel += abs(o - path[i - 1][0]) + abs(y - path[i - 1][1])
        row = []
        for a in steps(-wide / 2, wide / 2):
            # Flaps never lie perfectly flat or square.
            lift = 0.0016 * sin(a * 7 + sign * 2 + top) * min(1, travel / 0.2)
            yy = y - (lift + 0.0016 if inset == 0 else 0) * (f > 1.5)
            yy = yy if top else H - yy
            n = (-cos(f), -sin(f) if top else sin(f))
            if axis == "z":
                row.append(((a, yy, sign * o), (0, n[1], sign * n[0]), a, H + travel))
            else:
                row.append(((sign * o, yy, a), (sign * n[0], n[1], 0), a, H + travel))
        rows.append(row if (axis == "z") == (sign > 0) == bool(top) else row[::-1])
    return Sheet(f"Flap {axis}{sign} {top}", rows)


def tape(top):
    """One strip along the seam, pulled down over both ends and torn on the cutter."""
    hx = W / 2 + 0.001
    lift = 0.001
    path = [(-hx, H - DROP + s, (1, 0), 0) for s in steps(0, DROP - R)]
    path += [(-hx + R - R * cos(pi / 2 * i / 5), H - R + R * sin(pi / 2 * i / 5) + lift, (cos(pi / 2 * i / 5), -sin(pi / 2 * i / 5)), 0) for i in range(1, 5)]
    path += [(x, H + lift, (0, -1), 0) for x in steps(-hx + R, hx - R)]
    path += [(-x, y, (-nx, ny), 0) for x, y, (nx, ny), _ in path[: len(steps(0, DROP - R)) + 4][::-1]]
    rows = []
    n = len(path)
    for j in range(25):
        z = (j / 12 - 1) * TAPE
        row = []
        for i, (x, y, (nx, ny), _) in enumerate(path):
            yy = y
            if i in (0, n - 1):
                yy += 0.0045 * (j % 2)
            drift = 0.003 * sin(x * 3 + 1)
            yy = yy if top else H - yy
            row.append(((x, yy, z + drift), (nx, ny if top else -ny, 0), x, z))
        rows.append(row if top else row[::-1])
    return Sheet(f"Tape {top}", rows, thick=0.0008, film=True)


def build():
    parts = [walls()]
    for top in (1, 0):
        for sign in (1, -1):
            # The seam stays a hair open, and never quite parallel.
            parts.append(flap("z", sign, top, W - 0.004, D / 2 - 0.0022, 0))
            parts.append(flap("x", sign, top, D - 2 * R - 0.006, D / 2, T + GAP))
        parts.append(tape(top))
    return parts


class Cage:
    """Bend the box with the coarse surface the game simulates."""

    def __init__(self, head, pose):
        data = json.loads((out / f"pose-{head}.json").read_text())
        rest = np.array(data["rest"]).reshape(-1, 3)
        moved = np.array(data["poses"][pose]).reshape(-1, 3)
        scale = W / np.ptp(rest[:, 0])
        rest, moved = rest * scale, moved * scale
        rest[:, 1] -= rest[:, 1].min()
        moved[:, 1] -= moved[:, 1].min()
        self.rest, self.moved, self.faces = rest, moved, np.array(data["faces"]).reshape(-1, 3)
        self.frames = [self.basis(p) for p in (rest, moved)]

    def basis(self, points):
        a, b, c = (points[self.faces[:, k]] for k in range(3))
        t = b - a
        t /= np.linalg.norm(t, axis=1)[:, None]
        n = np.cross(b - a, c - a)
        n /= np.linalg.norm(n, axis=1)[:, None]
        return a, b, c, np.stack([t, np.cross(n, t), n], axis=1)

    def hinges(self):
        edges = {}
        for f, face in enumerate(self.faces):
            for k in range(3):
                edges.setdefault(tuple(sorted((face[k], face[(k + 1) % 3]))), []).append(f)
        r, m = self.frames[0][3][:, 2], self.frames[1][3][:, 2]
        found = []
        for (a, b), pair in edges.items():
            if len(pair) == 2:
                bend = r[pair[0]] @ r[pair[1]] - m[pair[0]] @ m[pair[1]]
                if bend > 0.12:
                    found.append((self.rest[a], self.rest[b], min(1.2, bend)))
        return found

    def bend(self, points, radius=0.02):
        ra, rb, rc, frame = self.frames[0]
        ma, mb, mc, turned = self.frames[1]
        result = np.empty_like(points)
        for i in range(0, len(points), 4000):
            p = points[i : i + 4000, None]
            bary = closest(p, ra[None], rb[None], rc[None])
            on = bary[..., :1] * ra + bary[..., 1:2] * rb + bary[..., 2:] * rc
            d = ((p - on) ** 2).sum(-1)
            delta = d - d.min(1)[:, None]
            weight = np.clip(1 - delta / radius**2, 0, None) ** 3
            weight /= weight.sum(1)[:, None]
            local = np.einsum("fkj,pfj->pfk", frame, p - on)
            to = bary[..., :1] * ma + bary[..., 1:2] * mb + bary[..., 2:] * mc
            to += np.einsum("fkj,pfk->pfj", turned, local)
            result[i : i + 4000] = (weight[..., None] * to).sum(1)
        return result

    def damage(self, points):
        worst = np.zeros(len(points))
        for a, b, bend in self.hinges():
            ab = b - a
            t = np.clip((points - a) @ ab / (ab @ ab), 0, 1)
            d = np.linalg.norm(points - a - t[:, None] * ab, axis=1)
            worst = np.maximum(worst, bend * np.exp(-((d / 0.014) ** 2)))
        return worst


def closest(p, a, b, c):
    """Barycentric coordinates of the closest point on each triangle."""
    ab, ac, ap = b - a, c - a, p - a
    d00, d01, d11 = (ab * ab).sum(-1), (ab * ac).sum(-1), (ac * ac).sum(-1)
    d20, d21 = (ap * ab).sum(-1), (ap * ac).sum(-1)
    area = d00 * d11 - d01 * d01
    v, w = (d11 * d20 - d01 * d21) / area, (d00 * d21 - d01 * d20) / area
    best = np.stack([1 - v - w, v, w], -1)
    inside = (best >= 0).all(-1)
    options = []
    for e, (o, q) in enumerate(((a, b), (b, c), (c, a))):
        oq = q - o
        t = np.clip(((p - o) * oq).sum(-1) / (oq * oq).sum(-1), 0, 1)
        near = o + t[..., None] * oq
        bary = np.zeros(best.shape)
        bary[..., e], bary[..., (e + 1) % 3] = 1 - t, t
        options.append((((p - near) ** 2).sum(-1), bary))
    distance = np.stack([o[0] for o in options], -1)
    pick = distance.argmin(-1)
    edges = np.take_along_axis(np.stack([o[1] for o in options], -2), pick[..., None, None], -2)[..., 0, :]
    return np.where(inside[..., None], best, edges)


root = bpy.data.objects.new("Carton", None)
scene.collection.objects.link(root)
root.scale = (UNIT * 0.78,) * 3


def place(cage=None, lift=None):
    """Create the box, optionally bent on a cage or with its flaps lifted."""
    for ob in list(root.children):
        bpy.data.objects.remove(ob, do_unlink=True)
    for part in build():
        if lift and part.name == "Tape 1":
            continue
        points, faces, kinds = part.rest.copy(), part.faces, part.kinds
        rest = part.rest
        damage = np.zeros(len(points))
        if cage:
            damage = cage.damage(rest)
            points = cage.bend(points)
            # Fine secondary folds break out around each crease.
            crumple = np.array([abs(noise.noise(Vector(p) * 21)) + 0.5 * abs(noise.noise(Vector(p) * 47)) for p in rest])
            points[:, 1] -= 0.011 * crumple * np.clip(damage + 0.08, 0, 1)
            points[:, 1] = np.maximum(points[:, 1], 0.0006)
        if lift:
            points = lift(part, points)
        data = bpy.data.meshes.new(part.name)
        data.from_pydata([(x, -z, y) for x, y, z in points], [], faces)
        data.materials.append(board)
        for poly in data.polygons:
            poly.use_smooth = True
        data.set_sharp_from_angle(angle=0.9)
        for name, values in (("P0", rest), ("Stock", part.stock)):
            data.attributes.new(name, "FLOAT_VECTOR", "POINT").data.foreach_set("vector", values.ravel())
        data.attributes.new("Damage", "FLOAT", "POINT").data.foreach_set("value", damage)
        data.attributes.new("Kind", "FLOAT", "FACE").data.foreach_set("value", kinds)
        ob = bpy.data.objects.new(part.name, data)
        scene.collection.objects.link(ob)
        ob.parent = root


def spot(x, y, z):
    return root.rotation_euler.to_matrix() @ Vector((x, -z, y)) * root.scale.x


if {"studio", "angle", "corner"} & set(views):
    place()
    if "studio" in views:
        shot("studio", 1200, 900, (0, 0, 3.25), 12.9, 0.3)
    root.rotation_euler.z = -0.6
    if "angle" in views:
        shot("angle", 1200, 900, (0, 0, 2.9), 17.2, 0.62)
    if "corner" in views:
        root.rotation_euler.z = -0.95
        shot("corner", 1200, 900, spot(W / 2, H * 0.94, D * 0.27), 4.2, 0.42)

if "open" in views:
    root.rotation_euler.z = -0.6

    def unfold(part, points):
        if not part.name.endswith(" 1"):
            return points
        axis, sign = part.name[5], int(part.name[6:-2])
        k = 2 if axis == "z" else 0
        angle = (2.2 if sign > 0 else 1.75) if axis == "z" else (1.1 if sign > 0 else 0.3)
        pivot = np.array([0.0, H - R, 0.0])
        pivot[k] = sign * ((D if axis == "z" else W) / 2 - R / 2)
        q = points - pivot
        turned = q.copy()
        c, s = cos(angle), sin(angle)
        across = -sign * q[:, k]
        # Hold the score still and swing the rest of the flap.
        blend = np.clip(across / 0.02, 0, 1)
        turned[:, k] = -sign * (across * c - q[:, 1] * s)
        turned[:, 1] = across * s + q[:, 1] * c
        return pivot + q + (turned - q) * blend[:, None]

    place(lift=unfold)
    shot("open", 1200, 900, (0, 0, 4.6), 20, 0.66)

if "half" in views:
    root.rotation_euler.z = -0.42
    place(Cage("flat", "half"))
    shot("half", 1200, 900, (0, 0, 1.6), 14.5, 0.42)

if "flat" in views:
    root.rotation_euler.z = -0.6
    place(Cage("flat", "release"))
    shot("flat", 1200, 900, (0, 0, 0.5), 15.5, 0.72)

if "point" in views:
    root.rotation_euler.z = -0.6
    place(Cage("point", "release"))
    shot("point", 1200, 900, (0, 0, 2.9), 17.2, 0.72)
