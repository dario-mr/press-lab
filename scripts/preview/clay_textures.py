"""Seamless clay textures quilted from photographed bricks, without their mortar.

Download these CC0 maps from Poly Haven (4K JPG) into one folder:
red_brick_03_diff, red_brick_03_nor_gl, red_brick_diff, broken_brick_wall_diff.
Then run, with SOURCES set to that folder:
Blender -b --factory-startup --python-exit-code 1 -P scripts/preview/clay_textures.py
Writes clay-skin and clay-break, each with a normal map, to src/assets/textures/.
A tile is 250 mm wide. The blue channel of a normal map shades the pores.
"""

import os
import subprocess
from pathlib import Path

import numpy as np
import OpenImageIO as oiio

sources = Path(os.environ["SOURCES"])
textures = Path(__file__).resolve().parents[2] / "src/assets/textures"
SIZE = 1024
PATCH = 168
OVERLAP = 40
r = np.random.default_rng(5)


def load(name, linear=True):
    buf = oiio.ImageBuf(str(sources / f"{name}_4k.jpg"))
    a = buf.get_pixels(oiio.FLOAT)[..., :3]
    return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4) if linear else a


def blur(a, sigma):
    """Wrapping Gaussian blur. Every source tiles."""
    fy = np.fft.fftfreq(a.shape[0])[:, None]
    fx = np.fft.rfftfreq(a.shape[1])[None]
    k = np.exp(-2 * (np.pi * sigma) ** 2 * (fx**2 + fy**2))
    planes = np.atleast_3d(a)
    out = np.stack([np.fft.irfft2(np.fft.rfft2(planes[..., c]) * k, a.shape[:2]) for c in range(planes.shape[2])], -1)
    return out.reshape(a.shape).astype(np.float32)


def share(mask):
    """Share of each patch-sized window that the mask covers, by its corner."""
    s = np.pad(mask.astype(np.float64), ((1, 0), (1, 0))).cumsum(0).cumsum(1)
    return (s[PATCH:, PATCH:] - s[:-PATCH, PATCH:] - s[PATCH:, :-PATCH] + s[:-PATCH, :-PATCH]) / PATCH**2


def windows(edges, flakes, color, good, lo, hi, plain=1.0):
    """Clean windows whose grain is neither blurred nor coarse, so neighbours match.

    plain keeps that share of them with the fewest creases and joints.
    """
    clean = (share(edges) == 0) & (share(flakes) < 0.004)
    grey = color.mean(-1, keepdims=True)
    detail = ((grey / np.maximum(around(grey, good, 12), 1e-3) - 1) ** 2)[..., 0]
    detail = share(np.minimum(detail, 1))
    lo, hi = np.quantile(detail[clean], (lo, hi))
    marks = np.abs(blur(grey, 4) / np.maximum(around(grey, good, 16), 1e-3) - 1)[..., 0]
    marks = share(np.minimum(marks, 1) ** 2)
    clean &= (detail > lo) & (detail < hi)
    return np.argwhere(clean & (marks <= np.quantile(marks[clean], plain)))


def seam(error):
    """Cheapest top-to-bottom cut. True on the right-hand side of it."""
    cost = error.copy()
    for y in range(1, len(cost)):
        prior = np.pad(cost[y - 1], 1, constant_values=np.inf)
        cost[y] += np.minimum(np.minimum(prior[:-2], prior[1:-1]), prior[2:])
    keep = np.zeros(error.shape, bool)
    x = int(cost[-1].argmin())
    for y in range(len(cost) - 1, -1, -1):
        keep[y, x:] = True
        if y:
            lo = max(0, x - 1)
            x = lo + int(cost[y - 1, lo : x + 2].argmin())
    return keep


def quilt(source, corners, tries=400):
    """Lay patches that fit their neighbours, never reusing a spot nearby."""
    used = []
    step = PATCH - OVERLAP
    count = SIZE // step
    assert count * step == SIZE
    out = np.zeros((SIZE, SIZE, source.shape[2]), np.float32)
    done = np.zeros((SIZE, SIZE), bool)
    for j in range(count):
        for i in range(count):
            at = np.ix_((np.arange(PATCH) + j * step) % SIZE, (np.arange(PATCH) + i * step) % SIZE)
            here, filled = out[at], done[at]
            fits = []
            for y, x in corners[r.integers(len(corners), size=tries)]:
                if any(abs(y - v) < PATCH * 0.7 and abs(x - u) < PATCH * 0.7 for v, u in used):
                    continue
                patch = source[y : y + PATCH, x : x + PATCH]
                fits.append((((patch - here)[filled][:, :3] ** 2).sum(), y, x))
            fits.sort()
            _, y, x = fits[r.integers(min(6, len(fits)))]
            used.append((y, x))
            chosen = source[y : y + PATCH, x : x + PATCH]
            error = ((chosen - here)[..., :3] ** 2).sum(-1) + 1e-9
            use = np.ones((PATCH, PATCH), bool)
            if filled[PATCH // 2, 0]:
                use[:, :OVERLAP] &= seam(error[:, :OVERLAP])
            if filled[PATCH // 2, -1]:
                use[:, -OVERLAP:] &= seam(error[:, ::-1][:, :OVERLAP])[:, ::-1]
            if filled[0, PATCH // 2]:
                use[:OVERLAP] &= seam(error[:OVERLAP].T).T
            if filled[-1, PATCH // 2]:
                use[-OVERLAP:] &= seam(error[::-1][:OVERLAP].T).T[::-1]
            use |= ~filled
            # A narrow feather hides the cut without softening the grain.
            soft = np.pad(use.astype(np.float32), 1, mode="edge")
            soft = sum(soft[1 + a : PATCH + 1 + a, 1 + b : PATCH + 1 + b] for a in (-1, 0, 1) for b in (-1, 0, 1)) / 9
            soft = np.where(filled, soft, 1)[..., None]
            out[at] = here * (1 - soft) + chosen * soft
            done[at] = True
    return out


def write(name, a, quality, srgb=True):
    a = np.clip(a, 0, 1)
    if srgb:
        a = np.where(a <= 0.0031308, a * 12.92, 1.055 * a ** (1 / 2.4) - 0.055)
    png = str(sources / f"{name}.png")
    out = oiio.ImageOutput.create(png)
    out.open(png, oiio.ImageSpec(SIZE, SIZE, 3, oiio.UINT8))
    out.write_image((a * 255 + 0.5).astype(np.uint8))
    out.close()
    subprocess.run(["cwebp", "-quiet", "-m", "6", "-q", str(quality), *([] if srgb else ["-sharp_yuv"]), png, "-o", str(textures / f"{name}.webp")], check=True)


def around(a, good, sigma):
    """Blur that ignores mortar and flakes."""
    weight = good[..., None].astype(np.float32)
    return blur(a * weight, sigma) / np.maximum(blur(weight, sigma), 1e-3)


def level(color, good, sigma):
    """Flatten the uneven firing across the wall. The game adds its own."""
    return np.clip(color / np.maximum(around(color, good, sigma), 1e-3), 0, 4) * color[good].mean(0)


def tint(a, target):
    return a * (np.array(target) / a.reshape(-1, 3).mean(0))


def grown(bad, sigma, limit):
    return blur(bad.astype(np.float32), sigma) > limit


wall = load("red_brick_03_diff")
normal = load("red_brick_03_nor_gl", False) * 2 - 1
soft = blur(wall, 7)
mortar = grown(soft[..., 0] / soft.sum(-1) < 0.43, 5, 0.12)
near = blur(wall, 1.6)
light = near.mean(-1) / around(near.mean(-1, keepdims=True), ~mortar, 25)[..., 0]
moss = near[..., 1] / near[..., 2]
flakes = (light > 2.4) | (moss > 2.2)
flakes = grown(flakes, 2, 0.12)
good = ~(mortar | flakes)
corners = windows(mortar, flakes, wall, good, 0.35, 0.8, 0.8)
print("Skin windows:", len(corners))
slope = -normal[..., :2] / np.maximum(normal[..., 2:], 0.2)
slope -= around(slope, good, 30)
grey = wall.mean(-1, keepdims=True)
pores = np.clip(grey / np.maximum(around(grey, good, 9), 1e-3), 0, 2) / 2
clay = np.concatenate([level(wall, good, 34), slope, pores], -1).astype(np.float32)
skin = quilt(clay, corners)
grit = quilt(clay, windows(mortar, flakes, wall, good, 0.45, 0.95, 0.3))

# Body of the broken bricks. Coarser photo, so the skin's grain sharpens it.
wall = load("broken_brick_wall_diff")
wide = blur(wall, 24)
good = (wide[..., 0] / wide.sum(-1) > 0.55) & (wide.mean(-1) > 0.09)
near = blur(wall, 1.6)
light = near.mean(-1) / around(near.mean(-1, keepdims=True), good, 20)[..., 0]
flakes = grown((light > 2) | (light < 0.3), 3, 0.2)
corners = windows(~good, flakes, wall, good, 0.2, 0.9, 0.12)
print("Break windows:", len(corners))
body = quilt(level(wall, good, 22), corners)

target = load("red_brick_diff")
warm = target[(target[..., 0] / target.sum(-1)) > 0.6].mean(0)
print("Mean fired clay:", warm)
write("clay-skin", tint(skin[..., :3], warm), 84)
write("clay-break", tint(tint(body, warm) ** 0.5 * tint(grit[..., :3], warm) ** 0.5, warm * 1.12), 84)
for name, tile in (("skin", skin), ("break", grit)):
    write(f"clay-{name}-normal", np.concatenate([tile[..., 3:5] * 0.5 + 0.5, tile[..., 5:6]], -1), 86, False)
