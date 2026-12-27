"""Bar of soap, 96 x 62 x 34 mm, at rest and in the states saved by soap_poses.mjs.

First run soap_stamp.mjs for the artwork and soap_poses.mjs for the crushed states. Dents, blocks and
flattened pieces come from the game's simulation. The torn relief, the raised lips and the loose crumbs
are drawn. VIEWS picks from: angle face side open, and dented pressed released after a head, as in
cylinder-pressed. Append -- --export to rebuild the game's model, shape and textures.
"""

import json
import os
import sys
from math import cos, pi, sin
from pathlib import Path
from random import Random

import numpy as np
from mathutils import Euler, Matrix, Quaternion, Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
os.environ.setdefault("MODEL", "soap-bar")
import bpy
import OpenImageIO as oiio
from masonry import S, bake, both, clear, export_model, noise, pose, rest_material, surface, write_texture
from studio import lathe, material, mesh, out, scene, shot

HALF = np.array([0.48, 0.17, 0.31])
FINE = float(os.getenv("STEP", "0.0034"))
TURN = -0.55
views = os.getenv("VIEWS", "angle face side open").split()
scene.view_settings.exposure = float(os.getenv("EXPOSURE", "-0.3"))
soap = rest_material("Soap", "soap.osl")
shader = soap.node_tree.nodes.get("Principled BSDF")
shader.inputs["Specular IOR Level"].default_value = 0.42
shader.inputs["Subsurface Weight"].default_value = 0.22
shader.inputs["Subsurface Radius"].default_value = (0.7, 1, 0.75)
shader.inputs["Subsurface Scale"].default_value = 0.22
steel, tone = material("Steel", (0.56, 0.58, 0.6), 0.2)
tone.inputs["Metallic"].default_value = 1
ghost, tone = material("See-through plate", (0.55, 0.62, 0.7), 1)
tone.inputs["Alpha"].default_value = 0.07
tone.inputs["Specular IOR Level"].default_value = 0

stamp = oiio.ImageBuf(str(out / "stamp.png")).get_pixels(oiio.FLOAT)[..., 0]
STAMP = np.array([0.80, 0.50])
SUNK = 0.0125
# Shared with src/rendering/soapPiece.ts: rounding of the corners and edges, how far the long, short and
# upright sides bow out, and how far the faces fall away towards their edges.
CORNER, EDGE, BOW, CROWN = 0.125, 0.075, (0.016, 0.014, 0.014), 0.004


def pressed_mark(p):
    """Depth of the stamp, 0 to 1, over the top face."""
    rows, cols = stamp.shape
    u, v = (p[:, 0] / STAMP[0] + 0.5) * cols - 0.5, (p[:, 2] / STAMP[1] + 0.5) * rows - 0.5
    i, j = np.clip(np.floor(v), 0, rows - 2).astype(int), np.clip(np.floor(u), 0, cols - 2).astype(int)
    a, b = np.clip(v - i, 0, 1), np.clip(u - j, 0, 1)
    return (stamp[i, j] * (1 - a) + stamp[i + 1, j] * a) * (1 - b) + (stamp[i, j + 1] * (1 - a) + stamp[i + 1, j + 1] * a) * b


def plain(p):
    """Distance outside the bar without its stamp, seam or grain, which the game draws."""
    x, y, z = np.abs(p[:, 0]), p[:, 1], np.abs(p[:, 2])
    u, v, w = x / HALF[0], np.abs(y) / HALF[1], z / HALF[2]
    ex = x - (HALF[0] - BOW[0] * w**2 - BOW[2] * v**2) + CORNER
    ez = z - (HALF[2] - BOW[1] * u**2 - BOW[2] * v**2) + CORNER
    side = np.hypot(np.maximum(ex, 0), np.maximum(ez, 0)) + np.minimum(np.maximum(ex, ez), 0) - CORNER
    face = np.abs(y) - (HALF[1] - CROWN * np.minimum(u**2 + w**2, 1.6))
    a, b = side + EDGE, face + EDGE
    return np.hypot(np.maximum(a, 0), np.maximum(b, 0)) + np.minimum(np.maximum(a, b), 0) - EDGE


def bar(p):
    """Distance outside the bar as it left the die."""
    d, y = plain(p), p[:, 1]
    # The two die halves meet in a thin raised line with a slight step.
    d -= 0.0022 * np.exp(-((y - 0.004 * noise(p, 5, 9)) / 0.0045) ** 2) + 0.0007 * np.tanh(y / 0.003)
    top = y > 0.1
    if top.any():
        d[top] += SUNK * pressed_mark(p[top])
    return d + 0.0006 * noise(p, 6, 3) + 0.00018 * noise(p, 34, 8)


SCALE = 0.75


def tool(head, q):
    """Distance outside a head, from its lowest point, at the bar's normal size. Matches pressHeads.ts."""
    k = 1 / SCALE
    r, border = 0.138 * k, 0.01 * k
    x, y, z = q[:, 0], q[:, 1], q[:, 2]
    if head == "flat":
        return -y
    if head == "cylinder":
        a, b = np.hypot(x, z) - r + border, -y + border
        return np.hypot(np.maximum(a, 0), np.maximum(b, 0)) + np.minimum(np.maximum(a, b), 0) - border
    if head == "wedge":
        length, half = 0.38 * k, 0.225 * k
        n = np.array([length, r]) / np.hypot(length, r)
        flank = np.abs(x) * n[0] - (y - border) * n[1]
        a, b = flank, np.abs(z) - half + border
        return np.hypot(np.maximum(a, 0), np.maximum(b, 0)) + np.minimum(np.maximum(a, b), 0) - border
    length = 0.42 * k
    n = np.array([length, r]) / np.hypot(length, r)
    return np.hypot(x, z) * n[0] - (y - border) * n[1] - border


def dented(dents):
    """The bar with each tool pressed into it, and the soap it pushed up around the hole."""
    marks = []
    for dent in dents:
        turned = np.array(Quaternion((dent["rotation"][3], *dent["rotation"][:3])).to_matrix())
        marks.append((dent["head"], np.array(dent["tip"]), turned))

    def field(p):
        d = bar(p)
        for head, tip, turned in marks:
            away = tool(head, ((p - tip) @ turned).astype(np.float32))
            if head == "flat":
                d = both(d, -away, 0.012)
            else:
                d = d - 0.007 * np.exp(-((away - 0.012) / 0.022) ** 2) * np.clip((p[:, 1] - 0.09) / 0.05, 0, 1)
                d = both(d, -away, 0.005)
        return d
    return field


def warp(p, size=1.0, level=None):
    """How a crack wanders from its plane. Both sides of a crack share it. Level is the size up and down."""
    ridge = np.stack([np.abs(noise(p, 21, s)) - 0.25 for s in (4, 19, 33)], 1)
    broad = np.stack([noise(p, 6, s) for s in (21, 55, 80)], 1)
    small = np.stack([np.abs(noise(p, 58, s)) - 0.25 for s in (3, 14, 41)], 1)
    return np.array([size, size if level is None else level, size]) * (0.017 * broad + 0.009 * ridge + 0.0028 * small)


def cut_planes(piece):
    """The broken sides of a convex piece, leaving out the bar's own skin and its flattened top."""
    v = np.array(piece["vertices"]).reshape(-1, 3) + piece["center"]
    found = []
    for a, b, c in v[np.array(piece["indices"]).reshape(-1, 3)[piece.get("skin", 0) // 3:]]:
        n = np.cross(b - a, c - a)
        size = np.linalg.norm(n)
        if size < 1e-9:
            continue
        n /= size
        if abs(n[1]) > 0.9999 or any(np.linalg.norm(n - m) < 2e-3 and abs(n @ a - k) < 1e-3 for m, k in found):
            continue
        found.append((n, n @ a))
    return v, found


def broken(piece, body):
    v, planes = cut_planes(piece)
    spans = [np.ptp(v @ n) for n, _ in planes] + [np.ptp(v[:, 1])]
    level = min(1, min(spans) / 0.12)
    # Squashed soap tears into ragged, leafy edges.
    size = level if piece["share"] > 0.99 else 2.1 * min(1, min(np.ptp(v[:, 0]), np.ptp(v[:, 2])) / 0.22)
    squash = piece["squash"]
    linear = np.array(squash["linear"]).reshape(3, 3).T if squash else np.eye(3)
    shift = np.array(squash["shift"]) if squash else np.zeros(3)
    thin = piece["share"]

    def rest(p):
        return (p @ linear.T + shift).astype(np.float32)

    def field(p):
        d = np.max([p @ n - k for n, k in planes], 0) if planes else np.full(len(p), -1.0)
        near = np.flatnonzero(d < 0.05)
        d = d.astype(np.float32)
        if len(near):
            q = p[near]
            bent = q + warp(q, size, level)
            cracks = np.max([bent @ n - k for n, k in planes], 0) if planes else np.full(len(q), -1.0)
            skin = body(rest(q)) * thin
            if thin < 0.99:
                skin = skin + 0.0035 * np.abs(noise(q, 17, 90)) + 0.002 * np.abs(noise(q, 41, 95))
            d[near] = both(skin, cracks, 0.003 if thin > 0.99 else 0.009)
        return d

    margin = 0.05 + 0.03 * (thin > 0.99)
    lo, hi = v.min(0) - margin, v.max(0) + margin
    fine = max(0.0026, min(FINE * 1.15, min(hi - lo) / 22))
    ob = surface(field, lo, hi, fine, lambda p: body(rest(p)), soap)
    # Colour and scuffs follow the soap, not the place it was squeezed to.
    flat = np.empty(len(ob.data.vertices) * 3, np.float32)
    ob.data.vertices.foreach_get("co", flat)
    ob.data.attributes["P0"].data.foreach_set("vector", rest(flat.reshape(-1, 3)).ravel())
    return ob


def placed(state):
    transform = Matrix.Translation(state["position"]) @ Quaternion(state["rotation"]).to_matrix().to_4x4()
    if "compression" in state:
        transform @= Matrix(np.array(state["compression"]).reshape(4, 4).T)
    return transform


def splitting(state):
    """The dented bar with cracks opening from the bottom where it is about to split."""
    body = dented(state["dented"]["dents"])
    cells = [cut_planes({**c, "skin": 0})[1] for c in state["cracks"]]
    high = {"flat": 0.8, "cylinder": 0.75, "wedge": 0.6, "point": 0.5}[state["head"]]
    side = [0 if state["head"] != "wedge" else 1 if c["center"][0] > 0 else -1 for c in state["cracks"]]

    def field(p):
        d = body(p)
        near = np.flatnonzero(d < 0.01)
        if len(near) and len(cells) > 1:
            q = p[near]
            bent = q + warp(q, 0.9)
            far = np.array([np.max([bent @ n - k for n, k in planes], 0) for planes in cells])
            if any(side):
                # Before the wedge pries slabs off, there is only the crack below its edge.
                far = np.array([np.min([f for f, g in zip(far, side) if g == s], 0) for s in (-1, 1)])
            far = np.sort(far, 0)
            beside = (far[1] - far[0]) / 2
            rise = (q[:, 1] + HALF[1]) / (2 * HALF[1]) + 0.12 * noise(q, 5, 60)
            width = 0.0034 * np.clip((high - rise) / high, 0, 1) ** 0.35 - 0.0006
            d[near] = np.maximum(d[near], np.minimum(width - beside, 0.02))
        return d
    return surface(field, -HALF - 0.02, HALF + 0.02, FINE, body, soap)


def crumbs(count, reach, seed, inner=0.0, size=1.0, hollow=None):
    """Loose waxy flakes, standing in for the game's chip particles."""
    r = Random(seed)
    stock = []
    for i in range(10):
        c = np.array([r.uniform(-0.3, 0.3), r.uniform(-0.07, 0.07), r.uniform(-0.15, 0.15)])
        planes = []
        for _ in range(8):
            a = r.random() * 2 * pi
            n = np.array([cos(a), r.gauss(0, 0.35), sin(a)])
            n /= np.linalg.norm(n)
            planes.append((n, n @ c + r.uniform(0.009, 0.026)))
        for sign in (1, -1):
            n = np.array([r.gauss(0, 0.12), sign, r.gauss(0, 0.12)])
            n /= np.linalg.norm(n)
            planes.append((n, n @ c + r.uniform(0.0025, 0.006)))
        field = lambda p, planes=planes: np.max([(p + warp(p, 0.35)) @ n - k for n, k in planes], 0).astype(np.float32)
        stock.append((surface(field, c - 0.035, c + 0.035, 0.0016, lambda p: np.full(len(p), -0.05, np.float32), soap), c))
    for _ in range(count):
        source, c = r.choice(stock)
        ob = source.copy()
        scene.collection.objects.link(ob)
        a, q = r.random() * 2 * pi, inner + (reach - inner) * r.random() ** 0.75
        big = size * (0.18 + 0.95 * r.random() ** 3)
        turn = Euler((r.gauss(0, 0.3), r.random() * 6, r.gauss(0, 0.3))).to_matrix().to_4x4()
        m = Matrix.Translation((q * cos(a) * 1.15, 0.0055 * big, q * sin(a) * 0.9)) @ turn
        pose(ob, m @ Matrix.Scale(big, 4) @ Matrix.Translation(-Vector(c)), TURN)
    for source, _ in stock:
        source.location.z = -60


def press_head(head, gap):
    k = 10 / SCALE
    z = gap * 10
    ram = 0.138 * k
    if head == "flat":
        w, t = 1.0 * k, 0.2 * k
        corners = [(x, y, h) for h in (z, z + t) for x, y in ((-w, -w), (w, -w), (w, w), (-w, w))]
        ob = mesh("Piece tool", corners, [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], ghost, False)
    elif head == "wedge":
        w, l, t = ram, 0.225 * k, 0.38 * k
        e = 0.012 * k
        pts = [(x, y, h) for y in (-l, l) for x, h in ((-e / 2, z), (e / 2, z), (w, z + t), (-w, z + t))]
        ob = mesh("Piece tool", pts, [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)], steel, False)
        lathe("Piece ram", [(0, z + t), (ram, z + t), (ram, 60)], steel).rotation_euler.z = 0
    elif head == "point":
        t, e = 0.42 * k, 0.01 * k
        ob = lathe("Piece tool", [(0, z), (e * 0.7, z + 0.1), (e, z + 0.35), (ram, z + t), (ram, 60)], steel)
    else:
        e = 0.01 * k
        ob = lathe("Piece tool", [(0, z), (ram - e, z), (ram - 0.3 * e, z + 0.3 * e), (ram, z + e), (ram, 60)], steel)
    ob.rotation_euler.z = TURN
    ob.data.materials[0] = ghost if head == "flat" else steel


if "--export" in sys.argv:
    # An even grid, because the game presses its dents into these vertices.
    grid = 0.013
    whole = surface(plain, -HALF, HALF, grid, plain, soap, "Whole")
    shape = dict(grid=grid, corner=CORNER, edge=EDGE, bow=BOW, crown=CROWN, stamp=STAMP.tolist())
    export_model("soap", "Bar of soap", whole, 2 * len(whole.data.polygons), HALF, [], shape)
    next(n for n in soap.node_tree.nodes if n.type == "SCRIPT").inputs["Layers"].default_value = 0
    bake("soap", soap, {"break": 1.0}, lambda x, y: (x, 0.3, y), 2.2)
    # The slope of the stamp along X and Z, and in blue how deep it lies.
    high, wide = 640, 1024
    x, z = np.meshgrid((np.arange(wide) + 0.5) / wide - 0.5, (np.arange(high) + 0.5) / high - 0.5)
    mark = pressed_mark(np.stack([x.ravel() * STAMP[0], np.zeros(x.size), z.ravel() * STAMP[1]], 1)).reshape(high, wide)
    down, across = np.gradient(-SUNK * mark, STAMP[1] / high, STAMP[0] / wide)
    write_texture("soap-stamp", np.stack([across / 8 + 0.5, down / 8 + 0.5, mark], -1), 88, "-sharp_yuv")
    sys.exit()


def rest_views():
    whole = surface(bar, -HALF - 0.01, HALF + 0.01, FINE, bar, soap)
    stand = Matrix.Translation((0, HALF[1], 0))
    if "angle" in views:
        pose(whole, stand, TURN)
        shot("angle", 1200, 900, (0, 0, 1.6), 13.2, 0.5)
    if "face" in views:
        pose(whole, stand, 0)
        shot("face", 1200, 900, (0, 0, 1.7), 12.2, 1.22)
    if "side" in views:
        pose(whole, stand, 0)
        shot("side", 1200, 900, (0, 0, 1.75), 12.2, 0.07)
    clear()


if {"angle", "face", "side"} & set(views):
    rest_views()
if "open" in views:
    # One block of the bar as the cylinder splits it.
    state = json.loads((out / "wedge.json").read_text())
    piece = max((p for p in state["released"]["pieces"]), key=lambda p: p["volume"])
    body = dented([])
    ob = broken({**piece, "squash": None, "share": 1}, body)
    side = 1 if piece["center"][0] < 0 else -1
    pose(ob, Matrix.Translation((-piece["center"][0], HALF[1], 0)), -0.95 if side > 0 else pi - 0.95)
    shot("open", 1200, 900, (0, 0, 1.6), 11, 0.42)
    clear()

SPAN = {"dented": 13.2, "pressed": 17, "released": 17}
for view in views:
    if "-" not in view:
        continue
    head, stage = view.split("-")
    state = json.loads((out / f"{head}.json").read_text())
    if stage == "dented":
        now = state["dented"]
        pose(splitting(state), placed(now), TURN)
        gap = now["gap"]
    else:
        now = state[stage]
        body = dented(state["dents"])
        for piece in now["pieces"]:
            pose(broken(piece, body), placed(piece) @ Matrix.Translation(-Vector(piece["center"])), TURN)
        gap = now["gap"]
        if head == "flat":
            crumbs(130, 1.0, 5, 0.62, 2.6)
            crumbs(420, 1.05, 9, 0.4, 1.1)
        elif head == "cylinder":
            crumbs(110, 0.55, 6, 0.05, 1.1)
            crumbs(60, 0.5, 16, 0.22, 2.3)
        elif head == "wedge":
            crumbs(100, 0.5, 7, 0.02, 1)
            crumbs(26, 0.42, 17, 0.12, 2.1)
        else:
            crumbs(45, 0.4, 8, 0.02, 0.6)
    if stage != "released" and not (stage == "dented" and head == "flat" and os.getenv("BARE")):
        press_head(head, gap)
    span = 24 if head == "flat" and stage != "dented" else SPAN[stage]
    shot(view, 1200, 900, (0, 0, 1.2 if stage == "dented" else 0.7), span, 0.5 if stage == "dented" else 0.62)
    clear()
