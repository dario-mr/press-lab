"""Wire-cut clay brick with three bores, 215 x 125 x 95 mm.

Modelled as a solid field in the game's units and frame. Run brick_poses.mjs
first: it saves the pieces and resting poses of a flat-head crush. Views:
studio angle corner split pile grit. Pass a subset in VIEWS. Append -- --export
to write brick.glb and brick.json to src/assets/models/ instead. The game
rebuilds broken pieces from the same field in src/rendering/brick.ts.
"""

import json
import os
import sys
from math import pi
from pathlib import Path
from random import Random

import bpy
import numpy as np
import openvdb
from mathutils import Euler, Matrix, Quaternion, Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
os.environ.setdefault("MODEL", "brick")
from studio import material, mesh, out, scene, shot

views = os.getenv("VIEWS", "studio angle corner split pile grit").split()
HALF = np.array([0.54, 0.24, 0.315])
BORES = (-0.27, 0.0, 0.27)
BORE = 0.084
EASE = 0.009
LIP = 0.012
# Collision sections end here, along the length, beside each bore.
WEBS = 1.08 * np.array([-0.315, -0.185, -0.065, 0.065, 0.185, 0.315])
S = 10
FINE = 0.0035
scene.cycles.shading_system = True
scene.view_settings.exposure = float(os.getenv("EXPOSURE", "-0.35"))


def clay():
    m, shader = material("Clay", (1, 1, 1), 0.9)
    shader.inputs["Specular IOR Level"].default_value = 0.22
    nodes, link = m.node_tree.nodes, m.node_tree.links.new
    script = nodes.new("ShaderNodeScript")
    script.script = bpy.data.texts.load(str(Path(__file__).with_suffix(".osl")))
    script.update()
    for name, socket in (("P0", "Vector"), ("Depth", "Fac")):
        attribute = nodes.new("ShaderNodeAttribute")
        attribute.attribute_name = name
        link(attribute.outputs[socket], script.inputs[name])
    link(script.outputs["Col"], shader.inputs["Base Color"])
    link(script.outputs["Rough"], shader.inputs["Roughness"])
    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Distance"].default_value = S
    bump.inputs["Strength"].default_value = 0.8
    link(script.outputs["Height"], bump.inputs["Height"])
    link(bump.outputs["Normal"], shader.inputs["Normal"])
    return m


fired = clay()


def lattice(i, j, k):
    n = i.astype(np.uint32) * np.uint32(73856093) ^ j.astype(np.uint32) * np.uint32(19349663) ^ k.astype(np.uint32) * np.uint32(83492791)
    n = (n ^ (n >> 13)) * np.uint32(1274126177)
    return ((n ^ (n >> 16)) / 2**31 - 1).astype(np.float32)


def noise(p, scale, shift=0.0):
    """Smooth value noise in -1..1, matching src/rendering/brick.ts."""
    q = p * scale + shift
    i = np.floor(q).astype(np.int32)
    f = (q - i).astype(np.float32)
    f = f * f * (3 - 2 * f)
    total = 0
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1):
                w = np.where(a, f[:, 0], 1 - f[:, 0]) * np.where(b, f[:, 1], 1 - f[:, 1]) * np.where(c, f[:, 2], 1 - f[:, 2])
                total = total + w * lattice(i[:, 0] + a, i[:, 1] + b, i[:, 2] + c)
    return total


def both(a, b, k):
    """Intersection with an eased edge k wide."""
    h = np.clip(0.5 + 0.5 * (a - b) / k, 0, 1)
    return b + (a - b) * h + k * h * (1 - h)


def skin(p):
    """Distance to the brick as it left the kiln, before any damage."""
    e = np.abs(p) - HALF + EASE
    box = np.linalg.norm(np.maximum(e, 0), axis=1) + np.minimum(e.max(1), 0) - EASE
    bore = np.max([BORE - np.hypot(p[:, 0] - x, p[:, 2]) for x in BORES], 0)
    return both(box, bore, LIP)


def knocks():
    """Chips along the arrises, a few of them large."""
    r = Random(8)
    found = [((-0.545, 0.245, 0.29), 0.055), ((0.31, 0.246, 0.322), 0.04), ((0.545, -0.12, 0.32), 0.036), ((-0.19, -0.243, 0.32), 0.03)]
    for _ in range(46):
        axis = r.choice((0, 0, 0, 1, 2))
        c = [r.choice((-1, 1)) * h for h in HALF]
        c[axis] = r.uniform(-1, 1) * HALF[axis]
        found.append((tuple(c), 0.007 + 0.016 * r.random() ** 3))
    for x in BORES:
        for _ in range(4):
            a = r.random() * 2 * pi
            found.append(((x + BORE * np.cos(a), 0.242, BORE * np.sin(a)), r.uniform(0.008, 0.015)))
    return found


CHIPS = knocks()


def brick(p):
    lo, hi = p.min(0), p.max(0)
    d = skin(p) + 0.0014 * (1 + noise(p, 11, 5)) + 0.0006 * noise(p, 46, 3)
    for c, radius in CHIPS:
        if (lo > np.array(c) + 2 * radius).any() or (hi < np.array(c) - 2 * radius).any():
            continue
        v = p - np.array(c, dtype=np.float32)
        near = np.flatnonzero((np.abs(v) < radius * 1.9).all(1))
        if len(near):
            q = p[near]
            ball = np.linalg.norm(v[near] * (0.72, 1.15, 1), axis=1) - radius * (1 + 0.38 * noise(q, 0.9 / radius, 7) + 0.16 * noise(q, 2.6 / radius, 2))
            d[near] = np.maximum(d[near], -ball)
    return d


def torn(p):
    """Relief shared by both sides of a crack."""
    ridge = 0.5 - np.abs(noise(p, 15, 4))
    return 0.012 * noise(p, 7, 21) + 0.012 * ridge + 0.008 * np.abs(noise(p, 37, 33)) + 0.0045 * np.abs(noise(p, 88, 50)) - 0.004


def planes_of(vertices, indices, center):
    v = np.array(vertices).reshape(-1, 3) + center
    found = []
    for a, b, c in v[np.array(indices).reshape(-1, 3)]:
        n = np.cross(b - a, c - a)
        size = np.linalg.norm(n)
        if size < 1e-12:
            continue
        n /= size
        k = n @ a
        if any(np.linalg.norm(n - m) < 1e-4 and abs(k - j) < 1e-5 for m, j in found):
            continue
        axis = int(np.abs(n).argmax())
        if abs(n[axis]) > 1 - 1e-6 and abs(k - HALF[axis]) < 1e-5:
            continue  # The original skin
        if axis == 0 and abs(n[0]) > 1 - 1e-6 and np.abs(WEBS - n[0] * k).min() < 1e-5:
            k += 0.03  # Beside a bore: keep its curved wall
        found.append((n, k))
    return v, found


def piece(p, planes, rough):
    # Leave out points well beyond a crack; only the zero level matters.
    d = np.max([p @ n - k for n, k in planes], 0).astype(np.float32)
    near = np.flatnonzero(d < 0.045)
    q = p[near]
    d[near] = cracked(q, brick(q), planes, torn(q) * rough)
    return d


def cracked(p, d, planes, relief):
    for n, k in planes:
        sign = np.sign(n[np.abs(n) > 1e-6][0])
        d = both(d, p @ n - k + sign * relief, 0.0035)
    return d


def surface(field, lo, hi, step, name="Clay"):
    """Mesh the zero level of a field, keeping rest positions for the shader."""
    axes = [np.arange(a - 2 * step, b + 3 * step, step, dtype=np.float32) for a, b in zip(lo, hi)]
    shape = [len(a) for a in axes]
    values = np.empty(shape, np.float32)
    slab = max(1, 300_000 // (shape[1] * shape[2]))
    for i in range(0, shape[0], slab):
        p = np.stack(np.meshgrid(axes[0][i : i + slab], axes[1], axes[2], indexing="ij"), -1)
        values[i : i + slab] = field(p.reshape(-1, 3)).reshape(p.shape[:3])
    grid = openvdb.FloatGrid(1.0)
    grid.copyFromArray(values)
    points, _, quads = grid.convertToPolygons(0.0)
    rest = points * step + np.array([a[0] for a in axes])
    a, b, c, d = (rest[quads[:, i]] for i in range(4))
    if np.einsum("ij,ij->", a, np.cross(b, c) + np.cross(c, d)) < 0:
        quads = quads[:, ::-1]
    ob = mesh(name, rest.tolist(), [tuple(map(int, q)) for q in quads], fired)
    data = ob.data
    data.attributes.new("P0", "FLOAT_VECTOR", "POINT").data.foreach_set("vector", rest.astype(np.float32).ravel())
    data.attributes.new("Depth", "FLOAT", "POINT").data.foreach_set("value", -skin(rest.astype(np.float32)))
    return ob


# Game Y up to Blender Z up.
UP = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))


def pose(ob, m=Matrix(), turn=0.0):
    ob.matrix_world = Matrix.Rotation(turn, 4, "Z") @ Matrix.Scale(S, 4) @ UP @ m
    return ob


def rested(rot, x, z):
    """Stand a turned part on the bed at x, z."""
    def place(ob, turn):
        m = rot.to_matrix().to_4x4()
        low = min((m @ v.co).y for v in ob.data.vertices)
        m.translation = (x, -low, z)
        return pose(ob, m, turn)
    return place


def clear():
    for ob in [o for o in scene.objects if o.name.startswith("Clay")]:
        bpy.data.objects.remove(ob, do_unlink=True)


if "--export" in sys.argv:
    ob = surface(brick, -HALF, HALF, 0.005, "Brick")
    ob.data.transform(UP)
    slim = ob.modifiers.new("Slim", "DECIMATE")
    slim.ratio = 9000 / (2 * len(ob.data.polygons))
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    bpy.ops.object.modifier_apply(modifier=slim.name)
    for name in ("P0", "Depth"):
        ob.data.attributes.remove(ob.data.attributes[name])
    ob.data.set_sharp_from_angle(angle=0.9)
    plain, _ = material("Fired clay", (1, 1, 1), 0.9)
    ob.data.materials.clear()
    ob.data.materials.append(plain)
    models = Path(__file__).resolve().parents[2] / "src/assets/models"
    bpy.ops.export_scene.gltf(filepath=str(models / "brick.glb"), use_selection=True, export_texcoords=False)
    chips = [[round(float(v), 5) for v in (*c, radius)] for c, radius in CHIPS]
    shape = dict(half=HALF.tolist(), bores=BORES, bore=BORE, ease=EASE, lip=LIP, chips=chips)
    (models / "brick.json").write_text(json.dumps(shape, separators=(",", ":")) + "\n")
    print("Exported", len(ob.data.polygons), "triangles")
    sys.exit()

if {"studio", "angle", "corner"} & set(views):
    whole = surface(brick, -HALF, HALF, FINE)
    stand = Matrix.Translation((0, HALF[1], 0))
    if "studio" in views:
        shot_at = pose(whole, stand)
        shot("studio", 1200, 900, (0, 0, 2.0), 14.4, 0.3)
    pose(whole, stand, -0.62)
    if "angle" in views:
        shot("angle", 1200, 900, (0, 0, 2.2), 15.5, 0.72)
    if "corner" in views:
        pose(whole, stand, 0.75)
        shot("corner", 1200, 900, Matrix.Rotation(0.75, 3, "Z") @ Vector((-4.4, -2.6, 3.7)), 5.6, 0.62)
    clear()

if "split" in views:
    # A through-crack along the bores, as a wedge drives it.
    for side in (1, -1):
        cut = [(np.array([0, 0, side], float), 0.0)]
        lo, hi = -HALF.copy(), HALF.copy()
        (hi if side > 0 else lo)[2] = 0.03 * side
        half = surface(lambda p: piece(p, cut, 1.5), lo, hi, FINE)
        if side > 0:
            pose(half, Matrix.Translation((0, HALF[1], -0.12)), -0.16)
        else:
            rested(Euler((pi / 2, 0.24, 0), "YXZ"), 0.1, 0.42)(half, -0.16)
    shot("split", 1400, 1000, (0.2, -1.2, 1.5), 16.5, 0.66)
    clear()


def debris():
    data = json.loads((out / "pile.json").read_text())
    for item in data["pieces"]:
        center = np.array(item["center"])
        v, planes = planes_of(item["vertices"], item["indices"], center)
        span = v.max(0) - v.min(0)
        rough = min(1, span.min() / 0.13)
        lo, hi = np.maximum(v.min(0) - 0.035, -HALF - 0.01), np.minimum(v.max(0) + 0.035, HALF + 0.01)
        ob = surface(lambda p: piece(p, planes, rough), lo, hi, FINE)
        m = Matrix.Translation(item["position"]) @ Quaternion(item["rotation"]).to_matrix().to_4x4()
        pose(ob, m @ Matrix.Translation(-Vector(center)), PILE_TURN)
    # Loose grit stands in for the chip and dust particles.
    r = Random(4)
    stock = []
    for i in range(9):
        c = np.array([r.uniform(-0.4, 0.4), r.uniform(-0.15, 0.15), r.choice((-0.2, 0.2))])
        cuts = []
        for _ in range(9):
            n = np.array([r.gauss(0, 1) for _ in range(3)])
            n /= np.linalg.norm(n)
            cuts.append((n, n @ c + r.uniform(0.012, 0.022)))
        stock.append((surface(lambda p: piece(p, cuts, 0.25), c - 0.035, c + 0.035, 0.0025), c))
    for i in range(330):
        source, c = r.choice(stock)
        ob = source.copy()
        scene.collection.objects.link(ob)
        a, q = r.random() * 2 * pi, 0.62 * r.random() ** 0.6
        size = 0.12 + 0.75 * r.random() ** 4
        turn = Euler([r.random() * 6 for _ in range(3)]).to_matrix().to_4x4()
        m = Matrix.Translation((q * np.cos(a) * 1.3, 0.011 * size, q * np.sin(a))) @ turn
        pose(ob, m @ Matrix.Scale(size, 4) @ Matrix.Translation(-Vector(c)), PILE_TURN)
    for source, _ in stock:
        source.location.z = -50


PILE_TURN = -0.62
if {"pile", "grit"} & set(views):
    debris()
    if "pile" in views:
        shot("pile", 1400, 1050, (0, -0.3, 0.3), 18, 0.86)
    if "grit" in views:
        shot("grit", 1400, 950, (0.4, -2.6, 0.9), 6.4, 0.62)
    clear()
