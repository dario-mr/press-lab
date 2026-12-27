"""Solid-field masonry shared by brick.py and concrete.py, in the game's units and frame.

Set MODEL before importing. Fields return the distance outside the material.
"""

import json
import subprocess
from math import pi
from pathlib import Path
from random import Random

import bpy
import numpy as np
import OpenImageIO as oiio
import openvdb
from mathutils import Euler, Matrix, Quaternion, Vector

from studio import cam, material, mesh, out, scene

S = 10
scene.cycles.shading_system = True
ASSETS = Path(__file__).resolve().parents[2] / "src/assets"


def rest_material(name, osl):
    """Shade from rest positions, so the surface stays put when the object breaks."""
    m, shader = material(name, (1, 1, 1), 0.9)
    shader.inputs["Specular IOR Level"].default_value = 0.22
    nodes, link = m.node_tree.nodes, m.node_tree.links.new
    script = nodes.new("ShaderNodeScript")
    script.script = bpy.data.texts.load(str(Path(__file__).with_name(osl)))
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


def lattice(i, j, k):
    n = i.astype(np.uint32) * np.uint32(73856093) ^ j.astype(np.uint32) * np.uint32(19349663) ^ k.astype(np.uint32) * np.uint32(83492791)
    n = (n ^ (n >> 13)) * np.uint32(1274126177)
    return ((n ^ (n >> 16)) / 2**31 - 1).astype(np.float32)


def noise(p, scale, shift=0.0):
    """Smooth value noise in -1..1, matching src/rendering/masonryPiece.ts."""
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


def chipped(p, d, chips):
    """Knock lumps out of a field. Each chip is a centre and a radius."""
    lo, hi = p.min(0), p.max(0)
    for c, radius in chips:
        if (lo > np.array(c) + 2 * radius).any() or (hi < np.array(c) - 2 * radius).any():
            continue
        v = p - np.array(c, dtype=np.float32)
        near = np.flatnonzero((np.abs(v) < radius * 1.9).all(1))
        if len(near):
            q = p[near]
            ball = np.linalg.norm(v[near] * (0.72, 1.15, 1), axis=1) - radius * (1 + 0.38 * noise(q, 0.9 / radius, 7) + 0.16 * noise(q, 2.6 / radius, 2))
            d[near] = np.maximum(d[near], -ball)
    return d


def cracked(body, torn, planes, rough):
    """Field of the part of a body behind some crack planes, with torn relief on them."""
    def field(p):
        # Leave out points well beyond a crack; only the zero level matters.
        d = np.max([p @ n - k for n, k in planes], 0).astype(np.float32)
        near = np.flatnonzero(d < 0.045)
        if not len(near):
            return d
        q = p[near]
        inside, relief = body(q), torn(q) * rough
        for n, k in planes:
            sign = np.sign(n[np.abs(n) > 1e-6][0])
            inside = both(inside, q @ n - k + sign * relief, 0.0035)
        d[near] = inside
        return d
    return field


def planes_of(vertices, indices, center, half, reach):
    """Crack planes of a convex piece. reach moves those that stop short of a curved wall."""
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
        if abs(n[axis]) > 1 - 1e-6 and abs(k - half[axis]) < 1e-5:
            continue  # The original skin
        found.append((n, k))
    return v, [(n, reach(n, k)) for n, k in found]


def surface(field, lo, hi, step, skin, mat, name="Piece"):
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
    ob = mesh(name, rest.tolist(), [tuple(map(int, q)) for q in quads], mat)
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
    for ob in [o for o in scene.objects if o.name.startswith("Piece")]:
        bpy.data.objects.remove(ob, do_unlink=True)


def debris(piece, reach, half, solid, step, skin, mat, turned, pile="pile", tall=0.15, grit=330):
    """Pose the pieces saved by brick_poses.mjs. Grit comes from solid deep inside the long walls, tall up and down."""
    data = json.loads((out / f"{pile}.json").read_text())
    for item in data["pieces"]:
        center = np.array(item["center"])
        v, planes = planes_of(item["vertices"], item["indices"], center, half, reach)
        # As in masonryPiece.ts: full relief would eat holes through a thin slab.
        thickness = min(np.ptp(v @ n) for n, _ in planes)
        rough = min(1, max(0, thickness - 0.02) / 0.09)
        swell = 0.003 + max(0, 0.036 - thickness) / 2
        planes = [(n, k + swell) for n, k in planes]
        lo, hi = np.maximum(v.min(0) - 0.035, -half - 0.01), np.minimum(v.max(0) + 0.035, half + 0.01)
        ob = surface(piece(planes, rough), lo, hi, step, skin, mat)
        m = Matrix.Translation(item["position"]) @ Quaternion(item["rotation"]).to_matrix().to_4x4()
        pose(ob, m @ Matrix.Translation(-Vector(center)), turned)
    # Loose grit stands in for the chip and dust particles.
    r = Random(4)
    stock = []
    for i in range(9):
        c = np.array([r.uniform(-0.4, 0.4), r.uniform(-tall, tall), r.choice((-solid, solid))])
        cuts = []
        for _ in range(9):
            n = np.array([r.gauss(0, 1) for _ in range(3)])
            n /= np.linalg.norm(n)
            cuts.append((n, n @ c + r.uniform(0.012, 0.022)))
        stock.append((surface(piece(cuts, 0.25), c - 0.035, c + 0.035, 0.0025, skin, mat), c))
    for i in range(grit):
        source, c = r.choice(stock)
        ob = source.copy()
        scene.collection.objects.link(ob)
        a, q = r.random() * 2 * pi, 0.62 * r.random() ** 0.6
        size = 0.12 + 0.75 * r.random() ** 4
        turn = Euler([r.random() * 6 for _ in range(3)]).to_matrix().to_4x4()
        m = Matrix.Translation((q * np.cos(a) * 1.3, 0.011 * size, q * np.sin(a))) @ turn
        pose(ob, m @ Matrix.Scale(size, 4) @ Matrix.Translation(-Vector(c)), turned)
    for source, _ in stock:
        source.location.z = -50


def export_model(name, title, ob, triangles, half, chips, shape):
    """Write the slimmed model and the measurements that the game cuts its pieces from."""
    ob.data.transform(UP)
    slim = ob.modifiers.new("Slim", "DECIMATE")
    slim.ratio = triangles / (2 * len(ob.data.polygons))
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    bpy.ops.object.modifier_apply(modifier=slim.name)
    for attribute in ("P0", "Depth"):
        ob.data.attributes.remove(ob.data.attributes[attribute])
    ob.data.set_sharp_from_angle(angle=0.9)
    plain, _ = material(title, (1, 1, 1), 0.9)
    ob.data.materials.clear()
    ob.data.materials.append(plain)
    models = ASSETS / "models"
    bpy.ops.export_scene.gltf(filepath=str(models / f"{name}.glb"), use_selection=True, export_texcoords=False)
    chips = [[round(float(v), 5) for v in (*c, radius)] for c, radius in chips]
    shape = dict(half=half.tolist(), **shape, **(dict(chips=chips) if chips else {}))
    (models / f"{name}.json").write_text(json.dumps(shape, separators=(",", ":")) + "\n")
    print("Exported", len(ob.data.polygons), "triangles")


def write_texture(name, a, quality, *flags):
    """Save values from 0 to 1 as a lossy texture of the game."""
    png = str(out / f"{name}.png")
    image = oiio.ImageOutput.create(png)
    image.open(png, oiio.ImageSpec(a.shape[1], a.shape[0], 3, oiio.UINT8))
    image.write_image((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8))
    image.close()
    subprocess.run(["cwebp", "-quiet", "-m", "6", "-q", str(quality), *flags, png, "-o", str(ASSETS / "textures" / f"{name}.webp")], check=True)


def srgb(color):
    return np.where(color <= 0.0031308, color * 12.92, 1.055 * np.maximum(color, 0) ** (1 / 2.4) - 0.055)


def bake(name, mat, sides, at, gain=1):
    """Render one flat tile of the shader, 1 unit wide. sides gives the depth below the skin for each
    side of a crack, at the rest position of a point on the tile, and gain magnifies its relief."""
    nodes, link = mat.node_tree.nodes, mat.node_tree.links
    script = next(n for n in nodes if n.type == "SCRIPT")
    glow = nodes.new("ShaderNodeEmission")
    link.new(glow.outputs[0], next(n for n in nodes if n.type == "OUTPUT_MATERIAL").inputs["Surface"])
    for ob in list(scene.objects):
        if ob != cam:
            bpy.data.objects.remove(ob, do_unlink=True)
    cam.data.type, cam.data.ortho_scale = "ORTHO", 1
    cam.location, cam.rotation_euler = (0.5, 0.5, 5), (0, 0, 0)
    # Wider than the view, which starts at the origin.
    corners = [(x, y) for x, y in ((-0.1, -0.1), (1.1, -0.1), (1.1, 1.1), (-0.1, 1.1))]
    tile = mesh("Tile", [(x, y, 0.137) for x, y in corners], [(0, 1, 2, 3)], mat)
    tile.data.attributes.new("P0", "FLOAT_VECTOR", "POINT").data.foreach_set("vector", np.ravel([at(x, y) for x, y in corners]))
    depth = tile.data.attributes.new("Depth", "FLOAT", "POINT")
    size = scene.render.resolution_x = scene.render.resolution_y = 1024
    scene.render.resolution_percentage = 100
    scene.cycles.samples, scene.cycles.use_denoising = 16, False
    scene.view_settings.view_transform, scene.view_settings.look, scene.view_settings.exposure = "Raw", "None", 0
    scene.render.image_settings.file_format, scene.render.image_settings.color_depth = "OPEN_EXR", "32"

    def render(output):
        link.new(script.outputs[output], glow.inputs["Color"])
        scene.render.filepath = str(out / "tile.exr")
        bpy.ops.render.render(write_still=True)
        return oiio.ImageBuf(scene.render.filepath).get_pixels(oiio.FLOAT)[..., :3]

    for side, below in sides.items():
        depth.data.foreach_set("value", [below] * 4)
        tile.data.update()
        color, height = render("Col"), render("Height")[..., 0] * gain
        # Rows run down the image, v runs up.
        across = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * size / 2
        up = (np.roll(height, 1, 0) - np.roll(height, -1, 0)) * size / 2
        near = sum(np.roll(height, (i, j), (0, 1)) for i in range(-9, 10, 3) for j in range(-9, 10, 3)) / 49
        open_to_light = 0.5 + (height - near) / 0.008
        write_texture(f"{name}-{side}", srgb(color), 84, "-sharp_yuv")
        # Slopes up to 2, and in blue how far a point stands above its surroundings.
        write_texture(f"{name}-{side}-normal", np.stack([across / 4 + 0.5, up / 4 + 0.5, open_to_light], -1), 86)
