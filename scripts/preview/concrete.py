"""Hollow two-core concrete stretcher block, 390 x 195 x 195 mm.

Modelled as a solid field in the game's units and frame. Run
"brick_poses.mjs concrete" first: it saves the pieces and resting poses of a
flat-head crush. Views: studio angle corner split pile grit. Pass a subset in VIEWS.
Append -- --export to write concrete.glb, concrete.json and the concrete textures to
src/assets/ instead. That needs cwebp. The game rebuilds broken pieces from the same
field in src/rendering/masonryPiece.ts.
"""

import json
import os
import subprocess
import sys
from math import pi
from pathlib import Path
from random import Random

import bpy
import numpy as np
import OpenImageIO as oiio
from mathutils import Euler, Matrix, Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
os.environ.setdefault("MODEL", "concrete")
from masonry import both, chipped, clear, cracked, debris, export_model, noise, pose, rest_material, rested, surface
from studio import cam, mesh, out, scene, shot

views = os.getenv("VIEWS", "studio angle corner split pile grit").split()
HALF = np.array([0.56, 0.28, 0.28])
# The collision sections in src/objects/brickCores.ts: core ends along the length, and half the core width.
CORES = 1.12 * np.array([[-0.412, -0.038], [0.035, 0.41]])
WALL = 0.56 * 0.375
# Cores narrow towards the top, as the mould needs to pull out.
TAPER = 0.016
ROUND = 0.05
EASE = 0.007
LIP = 0.008
# Recessed ends hold mortar between two flanges.
RECESS = 0.024
FLANGE = 0.135
FINE = 0.0035
scene.view_settings.exposure = float(os.getenv("EXPOSURE", "-0.35"))
cast = rest_material("Concrete", "concrete.osl")
nodes, link = cast.node_tree.nodes, cast.node_tree.links
script = next(n for n in nodes if n.type == "SCRIPT")
script.inputs["Photo"].default_value = str(Path(__file__).resolve().with_name("concrete-break.jpg"))
# Stones and voids are deep enough to need real relief.
nodes.remove(next(n for n in nodes if n.type == "BUMP"))
relief = nodes.new("ShaderNodeDisplacement")
relief.inputs["Midlevel"].default_value = 0.003
relief.inputs["Scale"].default_value = 1
link.new(script.outputs["Height"], relief.inputs["Height"])
link.new(relief.outputs["Displacement"], next(n for n in nodes if n.type == "OUTPUT_MATERIAL").inputs["Displacement"])
cast.displacement_method = "BOTH"


def skin(p):
    """Distance to the block as it left the mould, before any damage."""
    x, y, z = p.T
    e = np.abs(p) - HALF + EASE
    d = np.linalg.norm(np.maximum(e, 0), axis=1) + np.minimum(e.max(1), 0) - EASE
    inset = TAPER * np.clip(0.5 + y / (2 * HALF[1]), 0, 1)
    for left, right in CORES:
        q = np.stack([np.abs(x - (left + right) / 2) - (right - left) / 2, np.abs(z) - WALL], 1) + inset[:, None] + ROUND
        core = np.linalg.norm(np.maximum(q, 0), axis=1) + np.minimum(q.max(1), 0) - ROUND
        d = both(d, -core, LIP)
    into = np.abs(x) - HALF[0] + RECESS
    notch = np.minimum(into, (FLANGE + 0.5 * into - np.abs(z)) * 0.9)
    return both(d, notch, LIP)


def knocks():
    """Crumbled arrises, a few larger knocks, and nicks around the core mouths."""
    r = Random(11)
    found = [((0.562, 0.284, 0.283), 0.06), ((-0.24, 0.285, 0.285), 0.034), ((-0.562, -0.06, 0.283), 0.04), ((0.2, -0.284, 0.284), 0.035)]
    for _ in range(90):
        axis = r.choice((0, 0, 0, 1, 2))
        c = [r.choice((-1, 1)) * h for h in HALF]
        c[axis] = r.uniform(-1, 1) * HALF[axis]
        found.append((tuple(c), 0.007 + 0.017 * r.random() ** 3))
    for left, right in CORES:
        for _ in range(9):
            across = r.random() < 0.6
            x = r.uniform(left + 0.05, right - 0.05) if across else r.choice((left + TAPER, right - TAPER))
            z = r.choice((-1, 1)) * (WALL - TAPER) if across else r.uniform(-0.15, 0.15)
            found.append(((x, HALF[1], z), r.uniform(0.007, 0.016)))
    return found


CHIPS = knocks()


def block(p):
    rough = 0.0013 * (1 + noise(p, 9, 5)) + 0.0011 * noise(p, 42, 3) + 0.0009 * noise(p, 95, 13)
    return chipped(p, skin(p) + rough, CHIPS)


def torn(p):
    """Relief shared by both sides of a crack. It steps around the coarse stones."""
    ridge = 0.5 - np.abs(noise(p, 13, 4))
    return 0.013 * noise(p, 6, 21) + 0.011 * ridge + 0.011 * np.abs(noise(p, 30, 33)) + 0.006 * np.abs(noise(p, 70, 50)) - 0.006


def piece(planes, rough):
    return cracked(block, torn, planes, rough * 0.6)  # The walls are thin


def reach(n, k):
    """Let pieces beside a core keep its rounded, tapered wall."""
    along, across = np.abs(n[[0, 2]]) > 1 - 1e-6
    if along and np.abs(CORES - n[0] * k).min() < 1e-5 or across and abs(k + WALL) < 1e-5:
        return k + 0.035
    return k


def bake():
    """Render one flat tile of the shader, 1 unit wide, for each side of a crack."""
    nodes.remove(relief)
    glow = nodes.new("ShaderNodeEmission")
    link.new(glow.outputs[0], next(n for n in nodes if n.type == "OUTPUT_MATERIAL").inputs["Surface"])
    for ob in list(scene.objects):
        if ob != cam:
            bpy.data.objects.remove(ob, do_unlink=True)
    cam.data.type, cam.data.ortho_scale = "ORTHO", 1
    cam.location, cam.rotation_euler = (0.5, 0.5, 5), (0, 0, 0)
    # Wider than the view, which starts at the origin.
    corners = [(x, y, 0.137) for x, y in ((-0.1, -0.1), (1.1, -0.1), (1.1, 1.1), (-0.1, 1.1))]
    tile = mesh("Tile", corners, [(0, 1, 2, 3)], cast)
    tile.data.attributes.new("P0", "FLOAT_VECTOR", "POINT").data.foreach_set("vector", np.ravel(corners))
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

    def write(name, a, quality, *flags):
        png = str(out / f"{name}.png")
        image = oiio.ImageOutput.create(png)
        image.open(png, oiio.ImageSpec(size, size, 3, oiio.UINT8))
        image.write_image((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8))
        image.close()
        subprocess.run(["cwebp", "-quiet", "-m", "6", "-q", str(quality), *flags, png, "-o", str(ASSETS / "textures" / f"{name}.webp")], check=True)

    for name, below in (("skin", -1.0), ("break", 1.0)):
        depth.data.foreach_set("value", [below] * 4)
        tile.data.update()
        color, height = render("Col"), render("Height")[..., 0]
        # Rows run down the image, v runs up.
        across = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * size / 2
        up = (np.roll(height, 1, 0) - np.roll(height, -1, 0)) * size / 2
        near = sum(np.roll(height, (i, j), (0, 1)) for i in range(-9, 10, 3) for j in range(-9, 10, 3)) / 49
        open_to_light = 0.5 + (height - near) / 0.008
        write(f"concrete-{name}", np.where(color <= 0.0031308, color * 12.92, 1.055 * np.maximum(color, 0) ** (1 / 2.4) - 0.055), 84, "-sharp_yuv")
        # Slopes up to 2, and in blue how far a point stands above its surroundings.
        write(f"concrete-{name}-normal", np.stack([across / 4 + 0.5, up / 4 + 0.5, open_to_light], -1), 86)


ASSETS = Path(__file__).resolve().parents[2] / "src/assets"
if "--export" in sys.argv:
    shape = dict(cores=CORES.round(5).tolist(), wall=WALL, taper=TAPER, round=ROUND, ease=EASE, lip=LIP, recess=RECESS, flange=FLANGE)
    export_model("concrete", "Concrete cast", surface(block, -HALF, HALF, 0.005, skin, cast, "Block"), 12000, HALF, CHIPS, shape)
    bake()
    sys.exit()

if {"studio", "angle", "corner"} & set(views):
    whole = surface(block, -HALF, HALF, FINE, skin, cast)
    stand = Matrix.Translation((0, HALF[1], 0))
    if "studio" in views:
        pose(whole, stand)
        shot("studio", 1200, 900, (0, 0, 2.5), 15, 0.36)
    pose(whole, stand, -0.62)
    if "angle" in views:
        shot("angle", 1200, 900, (0, 0, 2.5), 16.5, 0.72)
    if "corner" in views:
        shot("corner", 1200, 900, Matrix.Rotation(-0.62, 3, "Z") @ Vector((4.2, -2.2, 4.7)), 6.2, 0.68)
    clear()

if "split" in views:
    # A crack across one core, with the smaller part turned to show the wall section.
    for side in (1, -1):
        cut = [(np.array([side, 0, 0], float), side * 0.24)]
        lo, hi = -HALF.copy(), HALF.copy()
        (hi if side > 0 else lo)[0] = 0.24 + 0.035 * side
        part = surface(piece(cut, 2.2), lo, hi, FINE, skin, cast)
        if side > 0:
            pose(part, Matrix.Translation((-0.1, HALF[1], -0.1)), -0.5)
        else:
            rested(Euler((0, 0.95, 0), "YXZ"), 0.36, 0.42)(part, -0.5)
    shot("split", 1400, 1000, (0.4, -0.8, 1.9), 19, 0.6)
    clear()

if {"pile", "grit"} & set(views):
    debris(piece, reach, HALF, 0.245, FINE, skin, cast, -0.62)
    if "pile" in views:
        shot("pile", 1400, 1050, (0, -0.3, 0.3), 17, 0.86)
    if "grit" in views:
        shot("grit", 1400, 950, (0.4, -2.6, 0.9), 6.4, 0.62)
    clear()
