"""Wire-cut clay brick with three bores, 215 x 125 x 95 mm.

Modelled as a solid field in the game's units and frame. Run brick_poses.mjs
first: it saves the pieces and resting poses of a flat-head crush. Views:
studio angle corner split pile grit. Pass a subset in VIEWS. Append -- --export
to write brick.glb and brick.json to src/assets/models/ instead. The game
rebuilds broken pieces from the same field in src/rendering/masonryPiece.ts.
"""

import os
import sys
from math import pi
from pathlib import Path
from random import Random

import numpy as np
from mathutils import Euler, Matrix, Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
os.environ.setdefault("MODEL", "brick")
from masonry import both, chipped, clear, cracked, debris, export_model, noise, pose, rest_material, rested, surface
from studio import scene, shot

views = os.getenv("VIEWS", "studio angle corner split pile grit").split()
HALF = np.array([0.54, 0.24, 0.315])
BORES = (-0.27, 0.0, 0.27)
BORE = 0.084
EASE = 0.009
LIP = 0.012
# Collision sections end here, along the length, beside each bore.
WEBS = 1.08 * np.array([-0.315, -0.185, -0.065, 0.065, 0.185, 0.315])
FINE = 0.0035
scene.view_settings.exposure = float(os.getenv("EXPOSURE", "-0.35"))
fired = rest_material("Clay", "brick.osl")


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
    return chipped(p, skin(p) + 0.0014 * (1 + noise(p, 11, 5)) + 0.0006 * noise(p, 46, 3), CHIPS)


def torn(p):
    """Relief shared by both sides of a crack."""
    ridge = 0.5 - np.abs(noise(p, 15, 4))
    return 0.012 * noise(p, 7, 21) + 0.012 * ridge + 0.008 * np.abs(noise(p, 37, 33)) + 0.0045 * np.abs(noise(p, 88, 50)) - 0.004


def piece(planes, rough):
    return cracked(brick, torn, planes, rough)


def reach(n, k):
    beside = abs(n[0]) > 1 - 1e-6 and np.abs(WEBS - n[0] * k).min() < 1e-5
    return k + 0.03 if beside else k  # Keep the curved wall of a bore


if "--export" in sys.argv:
    export_model("brick", "Fired clay", surface(brick, -HALF, HALF, 0.005, skin, fired, "Brick"), 9000, HALF, CHIPS, dict(bores=BORES, bore=BORE, ease=EASE, lip=LIP))
    sys.exit()

if {"studio", "angle", "corner"} & set(views):
    whole = surface(brick, -HALF, HALF, FINE, skin, fired)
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
        half = surface(piece(cut, 1.5), lo, hi, FINE, skin, fired)
        if side > 0:
            pose(half, Matrix.Translation((0, HALF[1], -0.12)), -0.16)
        else:
            rested(Euler((pi / 2, 0.24, 0), "YXZ"), 0.1, 0.42)(half, -0.16)
    shot("split", 1400, 1000, (0.2, -1.2, 1.5), 16.5, 0.66)
    clear()

if {"pile", "grit"} & set(views):
    debris(piece, reach, HALF, 0.2, FINE, skin, fired, -0.62)
    if "pile" in views:
        shot("pile", 1400, 1050, (0, -0.3, 0.3), 18, 0.86)
    if "grit" in views:
        shot("grit", 1400, 950, (0.4, -2.6, 0.9), 6.4, 0.62)
    clear()
