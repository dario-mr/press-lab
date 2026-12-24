"""Hand-painted tin-glazed wall tile, 125 x 125 x 13 mm.

Modelled as a solid field in the game's units and frame. Run tile_poses.mjs first: it
saves the shards and resting poses of a crush under each press head. Views: art studio
angle corner back split flat shards cylinder. Pass a subset in VIEWS.
Append -- --export to write tile.glb, tile.json and the tile textures to src/assets/
instead. That needs cwebp. The game rebuilds broken pieces from the same field in
src/rendering/masonryPiece.ts.
"""

import os
import sys
from math import pi
from pathlib import Path
from random import Random

import numpy as np
import OpenImageIO as oiio
from mathutils import Euler, Matrix, Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
os.environ.setdefault("MODEL", "tile")
from masonry import bake, both, chipped, clear, cracked, debris, export_model, noise, pose, rest_material, rested, srgb, surface, write_texture
from studio import out, scene, shot

views = os.getenv("VIEWS", "art studio angle corner back split flat shards cylinder").split()
HALF = np.array([0.48, 0.05, 0.48])
# In-plane corner radius, how far the sides lean in per unit down, and the width of the pillowed edge.
ROUND, SLOPE, PILLOW = 0.02, 0.13, 0.026
FINE = float(os.getenv("FINE", "0.003"))
scene.view_settings.exposure = float(os.getenv("EXPOSURE", "-0.35"))


def paint(size):
    """Brush the pattern in tile coordinates, -1..1. Rows run along z, from the back."""
    line = (np.arange(size, dtype=np.float32) + 0.5) / size * 2 - 1
    v, u = (g.ravel() for g in np.meshgrid(line, line, indexing="ij"))
    flat = np.stack([u, v, np.zeros_like(u)], 1)
    # An unsteady hand: the four quarters repeat, but never exactly.
    x = u + 0.011 * noise(flat, 2.6, 3) + 0.0045 * noise(flat, 13, 9)
    y = v + 0.011 * noise(flat, 2.6, 31) + 0.0045 * noise(flat, 13, 57)
    a, b = np.maximum(np.abs(x), np.abs(y)), np.minimum(np.abs(x), np.abs(y))
    s, t = (a + b) * 0.7071, (a - b) * 0.7071
    pool = 0.5 + 0.5 * noise(flat, 5, 14)
    drag = 0.5 + 0.35 * noise(flat * (1, 5, 1), 9, 2) + 0.15 * noise(flat * (1, 6, 1), 40, 6)

    def lens(along, across, start, end, wide, lean=0.0):
        """Signed distance, roughly, to a leaf between two points on its axis."""
        q = np.clip((along - start) / (end - start), 0, 1)
        belly = wide * np.maximum(np.sin(pi * q ** (1 + lean)), 0) ** 0.8
        return np.maximum(np.abs(across) - belly, np.maximum(start - along, along - end))

    color = np.empty((u.size, 3), np.float32)
    color[:] = np.array((0.76, 0.735, 0.66)) * (0.97 + 0.05 * pool)[:, None]
    BLUE, SKY, OCHRE = (0.012, 0.035, 0.2), (0.17, 0.3, 0.56), (0.62, 0.27, 0.025)

    def brush(d, ink, strength=1.0, uneven=0.2):
        """Lay down pigment inside a shape. It gathers at the edge of a wet stroke."""
        cover = np.clip(0.5 - d / 0.007, 0, 1)
        rim = np.exp(-np.abs(d + 0.008) / 0.008)
        k = np.clip(cover * strength * (1 - uneven * drag * (1 - 0.8 * rim)), 0, 1)[:, None]
        # Mix in log space, as pigment thins into the white.
        color[:] = np.exp(np.log(color) * (1 - k) + np.log(np.array(ink)) * k)

    def reserve(d, tint=(0.76, 0.735, 0.66)):
        k = np.clip(0.5 - d / 0.007, 0, 1)[:, None]
        color[:] = color * (1 - k) + np.array(tint) * k

    ring = lambda d, half: np.abs(d) - half
    lobes = np.minimum(np.hypot(a - 0.47, b) - 0.36, np.hypot(a, b) - 0.4)
    corner = np.hypot(1.02 - a, 1.02 - b)
    # Cobalt ground around the quatrefoil, with the corner rosettes left white.
    brush(np.maximum(0.105 - lobes, 0.45 - corner), BLUE, 0.97, 0.36)
    brush(ring(lobes - 0.035, 0.024), BLUE, 1, 0.2)
    reserve(lens(s, t, 0.61, 0.935, 0.062, 0.3))
    brush(lens(s, t, 0.66, 0.9, 0.027, 0.3), OCHRE)
    for q, w, r in ((0.79, 0.135, 0.021), (0.865, 0.15, 0.016)):
        reserve(np.hypot(s - q, t - w) - r)
    # Corner rosettes: four tiles would complete each one.
    turn = np.arctan2(1.02 - b, 1.02 - a)
    petal = (turn / (pi / 6)) % 1 - 0.5
    brush(ring(corner - 0.405, 0.008), BLUE)
    brush(lens(corner, petal * corner * pi / 6, 0.17, 0.375, 0.052, -0.25), SKY, 0.9, 0.45)
    brush(ring(lens(corner, petal * corner * pi / 6, 0.17, 0.375, 0.052, -0.25), 0.006), BLUE, 0.95)
    brush(corner - 0.115, OCHRE)
    brush(ring(corner - 0.14, 0.013), BLUE)
    # Eight-petalled flower with a sprig in each lobe.
    long = lens(a, b, 0.13, 0.71, 0.088, 0.25)
    brush(long, SKY, 0.95, 0.5)
    brush(ring(long, 0.0085), BLUE)
    brush(lens(a, b, 0.2, 0.62, 0.013), BLUE)
    brush(lens(s, t, 0.13, 0.45, 0.07, -0.2), BLUE, 1, 0.3)
    c, d = np.cos(0.62), np.sin(0.62)
    p, q = a - 0.4, b - 0.115
    brush(lens(c * p + d * q, c * q - d * p, 0, 0.225, 0.034), BLUE, 0.95, 0.3)
    p, q = a - 0.56, b - 0.095
    brush(lens(c * p + d * q, c * q - d * p, 0, 0.15, 0.026), BLUE, 0.95, 0.3)
    brush(np.hypot(a - 0.755, b - 0.075) - 0.02, OCHRE)
    brush(np.hypot(a, b) - 0.105, OCHRE)
    brush(ring(np.hypot(a, b) - 0.128, 0.013), BLUE)
    brush(np.hypot(a - 0.045, b - 0.0) - 0.013, BLUE, 0.7)

    # Crazing: hairlines between cells of a jittered grid.
    for scale, dark in ((9, 0.2), (23, 0.09)):
        g = flat[:, :2] * scale + 0.25 * noise(flat, scale / 2, 8)[:, None]
        cell = np.floor(g)
        near = np.full((2, u.size), 9, np.float32)
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                k = cell + (i, j)
                jitter = np.stack([np.modf(np.abs(np.sin(k @ w) * 43758.5))[0] for w in ((12.99, 78.23), (39.35, 11.13))], 1)
                away = np.linalg.norm(k + jitter - g, axis=1)
                near[1] = np.minimum(near[1], np.maximum(away, near[0]))
                near[0] = np.minimum(near[0], away)
        color *= 1 - dark * np.clip(1 - (near[1] - near[0]) / scale / 0.0022, 0, 1)[:, None]
    # Iron specks and pinholes in the glaze.
    r = Random(5)
    for _ in range(70):
        i, j, radius = r.randrange(size), r.randrange(size), size * (0.0008 + 0.0022 * r.random() ** 3)
        rows, columns = (slice(max(0, int(k - radius - 2)), int(k + radius + 3)) for k in (i, j))
        spot = color.reshape(size, size, 3)[rows, columns]
        g = np.mgrid[rows, columns][:, : spot.shape[0], : spot.shape[1]]
        k = 0.75 * np.clip(radius + 0.5 - np.hypot(g[0] - i, g[1] - j), 0, 1)[..., None]
        spot[:] = spot * (1 - k) + np.array((0.16, 0.075, 0.035)) * k
    image = color.reshape(size, size, 3)
    path = str(out / "art.png")
    file = oiio.ImageOutput.create(path)
    spec = oiio.ImageSpec(size, size, 3, oiio.UINT8)
    spec.attribute("oiio:ColorSpace", "sRGB")
    file.open(path, spec)
    file.write_image((np.clip(srgb(image), 0, 1) * 255 + 0.5).astype(np.uint8))
    file.close()
    return image


if "art" in views:
    paint(2048)
    if views == ["art"]:
        sys.exit()

glazed = rest_material("Tile", "tile.osl")
nodes, link = glazed.node_tree.nodes, glazed.node_tree.links
script = next(n for n in nodes if n.type == "SCRIPT")
script.inputs["Art"].default_value = str(out / "art.png")
link.new(script.outputs["Gloss"], nodes.get("Principled BSDF").inputs["Specular IOR Level"])


def skin(p):
    """A pillowed face, sides cut back towards the bed, and mortar grooves underneath."""
    x, y, z = p.T
    e = np.abs(p[:, [0, 2]]) - HALF[0] + ROUND
    side = np.linalg.norm(np.maximum(e, 0), axis=1) + np.minimum(e.max(1), 0) - ROUND + SLOPE * (HALF[1] - y)
    d = both(side, y - HALF[1], PILLOW)
    d = both(d, -HALF[1] - y, 0.008)
    strip = np.abs((z / 0.137) % 1 - 0.5) * 0.137 - 0.046
    groove = np.max([y + HALF[1] - 0.013, np.abs(x) - 0.4, np.abs(z) - 0.411, strip], 0)
    return both(d, -groove, 0.007)


def knocks():
    """A few old chips along the edges, through the glaze into the clay."""
    r = Random(8)
    found = [((0.474, 0.05, 0.47), 0.034), ((-0.17, 0.052, 0.482), 0.021), ((-0.482, 0.052, -0.12), 0.02), ((0.484, 0.05, -0.28), 0.016)]
    for _ in range(26):
        c = [r.uniform(-0.47, 0.47), r.choice((-0.05, 0.051, 0.051)), r.choice((-1, 1)) * 0.482]
        if r.random() < 0.5:
            c.reverse()
            c = [c[0], c[1], c[2]]
        found.append((tuple(c), 0.005 + 0.007 * r.random() ** 2))
    return found


CHIPS = knocks()


def tile(p):
    rough = np.where(p[:, 1] < -0.012, 0.0009 * (1 + noise(p, 40, 3)) + 0.0006 * noise(p, 90, 13), 0)
    return chipped(p, skin(p) + rough.astype(np.float32), CHIPS)


def torn(p):
    """Earthenware snaps cleanly: broad ripples with a fine, sugary grain."""
    return 0.0065 * noise(p, 8, 21) + 0.004 * noise(p, 22, 4) + 0.0026 * np.abs(noise(p, 60, 33)) - 0.001


def piece(planes, rough):
    clean = cracked(tile, torn, planes, rough)

    def field(p):
        # The brittle glaze flakes back from the crack on both sides.
        away = np.max([p @ n - k for n, k in planes], 0)
        flake = 0.013 * np.clip(noise(p, 17, 6) + 0.25, 0, 1) + 0.004 * np.clip(noise(p, 55, 9), 0, 1)
        return np.maximum(clean(p), away + flake * np.clip((p[:, 1] - 0.037) / 0.011, 0, 1) - 0.004).astype(np.float32)
    return field


if "--export" in sys.argv:
    shape = dict(round=ROUND, slope=SLOPE, pillow=PILLOW)
    export_model("tile", "Glazed tile", surface(tile, -HALF, HALF, 0.004, skin, glazed, "Whole"), 9000, HALF, CHIPS, shape)
    image = paint(2048)
    bake("tile", glazed, {"break": 1.0}, lambda x, y: (x, 0.3, y), 5)
    write_texture("tile-skin", srgb(image), 82, "-sharp_yuv")
    sys.exit()


def pile(head):
    debris(piece, lambda n, k: k, HALF, 0.2, FINE, skin, glazed, -0.62, f"pile-{head}", 0.02, 120)


if {"studio", "angle", "corner", "back"} & set(views):
    whole = surface(tile, -HALF, HALF, FINE, skin, glazed)
    stand = Matrix.Translation((0, HALF[1], 0))
    if "studio" in views:
        pose(whole, stand)
        shot("studio", 1200, 900, (0, 0, 0.4), 13, 0.42)
    pose(whole, stand, -0.62)
    if "angle" in views:
        shot("angle", 1200, 900, (0, 0, 0.3), 14.5, 0.78)
    if "corner" in views:
        shot("corner", 1200, 900, Matrix.Rotation(-0.62, 3, "Z") @ Vector((3.9, -3.9, 0.6)), 4.2, 0.55)
    if "back" in views:
        rested(Euler((-1.22, 0.35, 0), "YXZ"), 0, 0)(whole, 0)
        shot("back", 1200, 900, (0, 0, 4.6), 17.5, 0.25)
    clear()

if "split" in views:
    # The wedge's single crack, with one half turned up to show the layers.
    for side in (1, -1):
        cut = [(np.array([side, 0, 0], float), 0.0)]
        lo, hi = -HALF.copy(), HALF.copy()
        (hi if side > 0 else lo)[0] = 0.03 * side
        part = surface(piece(cut, 1), lo, hi, FINE * 0.8, skin, glazed)
        if side > 0:
            pose(part, Matrix.Translation((-0.1, HALF[1], -0.02)), 0.95)
        else:
            rested(Euler((0.0, 0.25, 0.0), "YXZ"), 0.2, 0.12)(part, 0.95)
    shot("split", 1400, 1000, (0.4, -0.2, 0.4), 13, 0.5)
    clear()

if {"flat", "shards"} & set(views):
    pile("flat")
    if "flat" in views:
        shot("flat", 1400, 1050, (0, 0, 0.2), 16, 0.86)
    if "shards" in views:
        shot("shards", 1400, 950, (0.6, -4.4, 0.5), 5.4, 0.6)
    clear()

if "cylinder" in views:
    pile("cylinder")
    shot("cylinder", 1400, 1050, (0, 0.6, 0.2), 30, 0.86)
    clear()
