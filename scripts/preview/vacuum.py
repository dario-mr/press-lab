"""The vacuum that clears the scene: the suction end of a vacuum excavator.

A worn steel nozzle bolted to a 254 mm bore rubber hose. Built in game units with
the middle of the mouth at the origin, Z up and the camera towards -Y.
Views: studio close mouth. Pass a subset in VIEWS.
SAMPLES=32 SCALE=100 /Applications/Blender.app/Contents/MacOS/Blender -b -t 8 \
  --factory-startup --python-exit-code 1 -P scripts/preview/vacuum.py
Append -- --export to write src/assets/models/vacuum.glb instead.
"""

import os
import sys
from math import cos, pi, radians, sin, tau
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).parent))
os.environ["MODEL"] = "vacuum"
from studio import cam, material, out, scene, shot

BORE = 0.35  # half of 254 mm, so one unit is 36 cm
PITCH = 0.105  # one turn of the steel helix
STEEL = 0.54  # height of the steel map
TURNS = 10  # helix turns in one repeat of the rubber texture
HOSE = 0.72  # where the corrugations leave the cuff


# --- Surfaces: seamless maps drawn from filtered noise ---------------------------------


def field(shape, size, seed, coarse, soft=1.4):
    """Tileable noise from 0 to 1 with features of `coarse` units and less. The lower `soft`, the more ragged."""
    h, w = shape
    fy, fx = np.fft.fftfreq(h, size[1] / h)[:, None], np.fft.fftfreq(w, size[0] / w)[None]
    f = np.hypot(fx, fy) * coarse
    keep = f / (1 + f**2) ** soft
    z = np.fft.ifft2(np.fft.fft2(np.random.default_rng(seed).standard_normal(shape)) * keep).real
    rank = np.empty(z.size, np.float32)
    rank[np.argsort(z, axis=None)] = np.linspace(0, 1, z.size, dtype=np.float32)
    return rank.reshape(shape)


def crystals(shape, size, seed, pitch):
    """The spangle of hot-dip zinc: a tone, and a tilt along U and V, for each ragged cell."""
    h, w = shape
    ny, nx = round(size[1] / pitch), round(size[0] / pitch)
    rng = np.random.default_rng(seed)
    at = rng.random((2, ny, nx), np.float32)
    y = (np.arange(h)[:, None] + 0.5) / h * ny + 0.9 * (field(shape, size, seed + 1, pitch, 1.1) - 0.5)
    x = (np.arange(w)[None] + 0.5) / w * nx + 0.9 * (field(shape, size, seed + 2, pitch, 1.1) - 0.5)
    iy, ix = np.floor(y).astype(int), np.floor(x).astype(int)
    near, cell = np.full(shape, 9, np.float32), np.zeros(shape, int)
    for j in (-1, 0, 1):
        for i in (-1, 0, 1):
            cy, cx = (iy + j) % ny, (ix + i) % nx
            d = np.hypot(iy + j + at[0, cy, cx] - y, ix + i + at[1, cy, cx] - x)
            closer = d < near
            near[closer], cell[closer] = d[closer], (cy * nx + cx)[closer]
    tone, u, v = rng.random((3, ny * nx), np.float32)
    return tone[cell], u[cell] - 0.5, v[cell] - 0.5


def scratches(shape, size, seed, count, longest):
    """Short scores in every direction, from 0 to 1."""
    h, w = shape
    rng = np.random.default_rng(seed)
    out = np.zeros(shape, np.float32)
    for _ in range(count):
        length = longest * rng.random() ** 2 + 0.004
        n = int(length * w / size[0] * 1.6) + 2
        t = np.linspace(0, 1, n)
        angle = rng.random() * tau + 0.5 * rng.normal() * t
        x = rng.random() * w + np.cumsum(np.cos(angle)) * 0.62
        y = rng.random() * h + np.cumsum(np.sin(angle)) * 0.62 * h / w * size[0] / size[1]
        weight = (0.35 + 0.65 * rng.random()) * np.sin(pi * t) ** 0.5
        for dy in (0, 1):
            for dx in (0, 1):
                cover = np.abs(1 - dx - x % 1) * np.abs(1 - dy - y % 1) * weight
                np.maximum.at(out, ((y.astype(int) + dy) % h, (x.astype(int) + dx) % w), cover.astype(np.float32))
    return np.clip(out * 1.6, 0, 1)


def step(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def blend(color, over, amount):
    return color + (np.array(over, np.float32) - color) * amount[..., None]


def picture(name, data, srgb=False):
    h, w, _ = data.shape
    image = bpy.data.images.new(name, w, h, is_data=not srgb)
    data = np.clip(data, 0, 1)
    if srgb:
        data = np.where(data < 0.0031308, data * 12.92, 1.055 * data ** (1 / 2.4) - 0.055)
    image.pixels.foreach_set(np.dstack([data, np.ones((h, w))]).astype(np.float32).ravel())
    image.pack()
    return image


def surface(name, size, color, rough, metal, height, tilt=(0, 0)):
    """A material from maps covering `size` units. Colour is linear, height in units, `tilt` a slope along U and V."""
    h, w = height.shape
    m, shader = material(name, (1, 1, 1), 1)
    nodes, link = m.node_tree.nodes, m.node_tree.links.new
    dv = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) * h / size[1] / 2
    du = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * w / size[0] / 2
    n = np.dstack([-du - tilt[0], -dv - tilt[1], np.ones_like(du)])
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    orm = np.dstack([np.ones_like(rough), rough, metal])
    maps = {
        "color": picture(name + " color", color, True),
        "orm": picture(name + " orm", orm.reshape(h // 2, 2, w // 2, 2, 3).mean((1, 3))),  # half size: it only has to follow the colour
        "normal": picture(name + " normal", n / 2 + 0.5),
    }
    tex = {}
    for key, image in maps.items():
        tex[key] = nodes.new("ShaderNodeTexImage")
        tex[key].image = image
    link(tex["color"].outputs[0], shader.inputs["Base Color"])
    split = nodes.new("ShaderNodeSeparateColor")
    link(tex["orm"].outputs[0], split.inputs[0])
    link(split.outputs[1], shader.inputs["Roughness"])
    link(split.outputs[2], shader.inputs["Metallic"])
    bump = nodes.new("ShaderNodeNormalMap")
    link(tex["normal"].outputs[0], bump.inputs["Color"])
    link(bump.outputs[0], shader.inputs["Normal"])
    m.use_backface_culling = True
    return m


def flat(name, color, rough, metal=0.0):
    m, shader = material(name, color, rough)
    shader.inputs["Metallic"].default_value = metal
    m.use_backface_culling = True
    return m


def rubber():
    size, shape = (tau * 0.4, TURNS * PITCH), (1024, 2048)
    z, a = np.meshgrid((np.arange(1024) + 0.5) / 1024 * TURNS, (np.arange(2048) + 0.5) / 2048, indexing="ij")
    crest = 0.5 + 0.5 * np.cos(tau * (z - a))
    blotch, patch = field(shape, size, 1, 0.5), field(shape, size, 2, 0.06, 1.0)
    grain, speck = field(shape, size, 3, 0.012, 1.1), field(shape, size, 4, 0.02, 1.15)
    scores = scratches(shape, size, 5, 1500, 0.05) * step(0.55, 0.9, crest)
    # Concrete dust packs the grooves and dries in flecks; the ridges are rubbed grey where they drag.
    dust = step(0.42, 0.62, 0.62 * (1 - crest) + 0.3 * patch + 0.16 * blotch - 0.02) * (0.55 + 0.45 * grain)
    fleck = step(0.982, 0.99, speck)  # evenly, or the splashes would repeat up the hose
    scuff = step(0.6, 0.95, crest) * step(0.45, 0.75, 0.6 * patch + 0.4 * grain)
    color = np.full((*shape, 3), (0.014, 0.0145, 0.015), np.float32) * (0.75 + 0.5 * grain)[..., None]
    color = blend(color, (0.042, 0.042, 0.041), scuff * 0.7)
    color = blend(color, (0.075, 0.074, 0.072), scores * 0.7)
    color = blend(color, (0.13, 0.118, 0.1), dust * 0.62)
    color = blend(color, (0.27, 0.25, 0.22), fleck * 0.8)
    rough = 0.58 + 0.3 * dust - 0.1 * scuff + 0.12 * (grain - 0.5) + 0.2 * fleck
    height = 0.0005 * grain + 0.0009 * patch * dust + 0.0006 * fleck - 0.0003 * scores
    return surface("Hose rubber", size, color, rough, np.zeros(shape), height)


def galvanized():
    """The nozzle wall, half way round. V runs `STEEL` units from the inner lip out and up to the flange."""
    size, shape = (pi * 0.41, STEEL), (1024, 2048)
    v = ((np.arange(1024) + 0.5) / 1024 * STEEL)[:, None] - 0.02 * STEEL
    u = ((np.arange(2048) + 0.5) / 2048 * size[0])[None]
    blotch, cloud = field(shape, size, 11, 0.4), field(shape, size, 12, 0.09, 1.0)
    grain, fine = field(shape, size, 13, 0.014, 1.0), field(shape, size, 14, 0.004, 1.0)
    tone, tu, tv = crystals(shape, size, 15, 0.034)
    small, su, sv = crystals(shape, size, 18, 0.014)
    tone = 0.68 * tone + 0.32 * small
    # Rubble strips the zinc off the mouth and off the shoulder of its wear ring.
    ragged = 0.55 * cloud + 0.3 * grain + 0.15 * blotch
    shoulder = 0.75 * np.exp(-(((v - 0.112) / 0.012) ** 2))
    bare = step(0.5, 0.56, ragged + 0.62 * (1 - step(0.02, 0.17, v)) + 0.5 * shoulder - 0.36)
    score = scratches(shape, size, 21, 2600, 0.07) * np.clip(1.25 - 2.3 * v, 0.12, 1)
    # Dust and grime collect under the flange, above the wear ring and round the handle welds.
    corner = 0.8 * step(0.4, 0.49, v) + 0.75 * np.exp(-(((v - 0.162) / 0.018) ** 2))
    for foot in (0.208, 0.428):
        away = np.hypot(u - size[0] * 158 / 180, v - foot)
        corner = np.maximum(corner, np.exp(-((np.maximum(away - 0.034, 0) / 0.02) ** 2)))
    grime = step(0.5, 0.85, 0.62 * corner + 0.4 * cloud + 0.18 * grain)
    dust = step(0.62, 0.9, 0.42 * corner + 0.42 * field(shape, size, 22, 0.05, 1.0) + 0.25 * blotch) * (0.5 + 0.5 * grain)
    fleck = step(0.95, 0.965, 0.8 * field(shape, size, 23, 0.022, 1.15) + 0.2 * step(0.7, 0.95, field(shape, size, 25, 0.16)))
    rust = step(0.9, 0.95, 0.75 * field(shape, size, 24, 0.022, 1.05) + 0.25 * bare * step(0.05, 0.3, v) + 0.1 * corner)
    color = np.full((*shape, 3), (0.27, 0.285, 0.295), np.float32) * (0.5 + 0.85 * tone + 0.12 * fine)[..., None]
    color = blend(color, (0.43, 0.425, 0.415), bare * (0.8 + 0.2 * fine))
    color = blend(color, (0.56, 0.555, 0.545), score * 0.7)
    color = blend(color, (0.075, 0.068, 0.058), grime * 0.7)
    color = blend(color, (0.33, 0.305, 0.265), dust * 0.6)
    color = blend(color, (0.42, 0.39, 0.34), fleck * 0.85)
    color = blend(color, (0.15, 0.062, 0.026), rust * 0.75)
    dirt = np.maximum.reduce([0.8 * grime, dust, fleck, rust])
    rough = 0.48 - 0.26 * (tone - 0.5) - 0.12 * bare + 0.14 * (cloud - 0.5) + 0.1 * (fine - 0.5) - 0.08 * score
    rough = rough + (0.88 - rough) * dirt
    metal = 0.95 * (1 - 0.9 * dirt)
    height = 0.0007 * dust * grain + 0.0006 * fleck + 0.0005 * rust * grain - 0.0002 * score - 0.00025 * bare
    facet = 0.11 * (1 - bare) * (1 - dirt)
    return surface("Galvanized steel", size, color, rough, metal, height, ((0.7 * tu + 0.5 * su) * facet, (0.7 * tv + 0.5 * sv) * facet))


def worn_paint():
    """The press's own yellow, chipped to primer and steel: half a flange, V from the lower bore over the edge."""
    size, shape = (pi * 0.505, 0.35), (512, 2048)
    v = ((np.arange(512) + 0.5) / 512 * size[1])[:, None]
    u = ((np.arange(2048) + 0.5) / 2048 * size[0])[None]
    broad, chips = field(shape, size, 31, 0.3), field(shape, size, 32, 0.05, 1.3)
    grain, fine = field(shape, size, 33, 0.012, 1.0), field(shape, size, 34, 0.004, 1.0)
    edge = np.maximum(np.exp(-(((v - 0.159) / 0.006) ** 2)), np.exp(-(((v - 0.19) / 0.006) ** 2)))
    # Five bolts, each on a washer that has turned in the paint.
    across = (u / size[0] * 5) % 1 - 0.5
    rim = np.minimum(np.abs(v - 0.117), np.abs(v - 0.233))
    washer = np.exp(-(((np.hypot(across * tau * 0.462 / 10, rim) - 0.031) / 0.005) ** 2))
    wear = 0.74 * chips + 0.18 * broad + 0.08 * grain + 0.16 * edge + 0.1 * washer
    chip = step(0.845, 0.86, wear)
    primer = step(0.815, 0.825, wear) - chip
    score = scratches(shape, size, 35, 700, 0.06)
    grime = np.maximum(step(0.55, 0.95, 0.7 * broad + 0.3 * grain), 0.8 * washer)
    dust = step(0.74, 0.95, 0.7 * field(shape, size, 36, 0.05, 1.0) + 0.3 * broad) * (0.5 + 0.5 * grain)
    color = np.full((*shape, 3), (0.52, 0.245, 0.028), np.float32) * (0.9 + 0.1 * grain + 0.08 * fine)[..., None]
    color = blend(color, (0.62, 0.36, 0.09), score * 0.55)
    color = blend(color, (0.12, 0.085, 0.05), grime * 0.45)
    color = blend(color, (0.36, 0.32, 0.26), dust * 0.45)
    color = blend(color, (0.21, 0.16, 0.12), primer * 0.85)
    color = np.where(chip[..., None] > 0.5, np.array((0.25, 0.25, 0.25), np.float32) * (0.6 + 0.6 * grain)[..., None], color)
    rough = 0.4 + 0.22 * grime + 0.35 * dust + 0.1 * (grain - 0.5) + 0.1 * chip
    return surface("Worn paint", size, color, rough, 0.85 * chip, 0.0014 * (1 - chip) + 0.0003 * (1 - primer) + 0.0002 * grain - 0.0002 * score)


def fitting(name, color, under, size, seed, rough, metal, wear):
    """A small plated or enamelled part, rubbed through to `under` where it is gripped."""
    shape = (256, 256)
    patch, grain, fine = field(shape, size, seed, 0.05, 1.25), field(shape, size, seed + 1, 0.01, 1.0), field(shape, size, seed + 2, 0.004, 1.0)
    worn = step(1 - wear, 1.02 - wear, 0.85 * patch + 0.15 * grain)
    score = scratches(shape, size, seed + 3, 140, 0.05)
    grime = step(0.4, 1.1, field(shape, size, seed + 4, 0.15))
    base = np.full((*shape, 3), color, np.float32) * (0.86 + 0.18 * grain + 0.1 * fine)[..., None]
    base = blend(blend(blend(base, under, worn), under, score * 0.6), (0.1, 0.09, 0.075), grime * 0.2)
    shine = rough + 0.12 * (patch - 0.5) + 0.08 * (grain - 0.5) + 0.12 * grime - 0.05 * worn
    return surface(name, size, base, shine, (metal + (0.9 - metal) * worn) * (1 - 0.2 * grime), 0.0003 * (1 - worn) - 0.0001 * score + 0.0001 * grain)


# --- Geometry ---------------------------------------------------------------------------


def build(name, rows, mat, uv, closed=True):
    """Skin rows of rings."""
    rows = np.asarray(rows, float)
    k, n, _ = rows.shape
    faces, coords = [], []
    for j in range(k - 1):
        for i in range(n if closed else n - 1):
            quad = [(j, i), (j, i + 1), (j + 1, i + 1), (j + 1, i)]
            faces.append([a * n + b % n for a, b in quad])
            coords += [uv(a, b) for a, b in quad]
    data = bpy.data.meshes.new(name)
    data.from_pydata(rows.reshape(-1, 3).tolist(), [], faces)
    data.materials.append(mat)
    data.uv_layers.new(name="UVMap").data.foreach_set("uv", np.array(coords, np.float32).ravel())
    data.shade_smooth()
    data.set_sharp_from_angle(angle=radians(38))
    ob = bpy.data.objects.new(name, data)
    scene.collection.objects.link(ob)
    return ob


def ring(profile, mat, name, n=64, scale=(1.0, 1.0), v=None, wobble=None):
    """A lathe through (radius, height), listed anticlockwise in section so its faces point out."""
    p = np.array(profile, float)
    a = np.arange(n) / n * tau
    r, z = np.repeat(p[:, :1], n, 1), np.repeat(p[:, 1:], n, 1)
    if wobble:
        r, z = wobble(r, z, a)
    along = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(p, axis=0).T))]) if v is None else np.array(v)
    return build(name, np.stack([r * np.cos(a), r * np.sin(a), z], -1), mat, lambda j, i: (i / n * scale[0], along[j] * scale[1]))


def band(inner, outer, low, high, mat, name, edge=0.005, n=64, scale=(6, 2.5)):
    """A closed ring of rectangular section with eased edges."""
    e = edge
    return ring([(inner, low), (outer - e, low), (outer, low + e), (outer, high - e), (outer - e, high), (inner, high)], mat, name, n, scale)


def rod(points, radius, mat, name, n=12):
    """A round bar along a path, bent to a radius at each corner."""
    path = [Vector(points[0])]
    for a, b, c in zip(points, points[1:], points[2:]):
        a, b, c = map(Vector, (a, b, c))
        start, end = b + (a - b).normalized() * 0.06, b + (c - b).normalized() * 0.06
        path += [start.lerp(b, t).lerp(b.lerp(end, t), t) for t in np.linspace(0, 1, 7)]
    path.append(Vector(points[-1]))
    rows, along = [], [0.0]
    side = (path[1] - path[0]).orthogonal().normalized()
    for i, p in enumerate(path):
        way = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
        side = (side - way * side.dot(way)).normalized()
        up = way.cross(side)
        rows.append([p + radius * (side * cos(tau * j / n) + up * sin(tau * j / n)) for j in range(n)])
        if i:
            along.append(along[-1] + (p - path[i - 1]).length)
    return build(name, rows, mat, lambda j, i: (i / n, along[j] / 0.4))


def bolt(at, angle, mat):
    """Head, washer and nut clamping both flanges."""
    parts = []
    for low, high, r, sides in [(-0.024, -0.005, 0.021, 6), (-0.005, 0, 0.027, 14), (0.0745, 0.0795, 0.027, 14), (0.0795, 0.1, 0.021, 6), (0.1, 0.112, 0.011, 8)]:
        e = 0.003
        ob = ring([(0, low), (r - e, low), (r, low + e), (r, high - e), (r - e, high), (0, high)], mat, "Bolt", sides, (0.33, 2.5))
        ob.data.transform(Matrix.Translation((at[0], at[1], at[2])) @ Matrix.Rotation(angle, 4, "Z"))
        parts.append(ob)
    return parts


def clamp(z, radius, turn, mat):
    """A worm-drive band with its screw housing."""
    band(radius - 0.01, radius + 0.007, z - 0.021, z + 0.021, mat, "Clamp", 0.002)
    place = Matrix.Rotation(turn, 4, "Z") @ Matrix.Translation((radius + 0.006, 0, z))
    house = ring([(0, -0.036), (0.017, -0.036), (0.019, -0.033), (0.019, 0.033), (0.017, 0.036), (0, 0.036)], mat, "Housing", 10, (0.33, 2.5))
    screw = ring([(0, 0.036), (0.012, 0.036), (0.012, 0.055), (0.01, 0.058), (0, 0.058)], mat, "Screw", 6, (0.2, 2.5))
    for ob in (house, screw):
        ob.data.transform(place @ Matrix.Rotation(pi / 2, 4, "X") @ Matrix.Diagonal((0.8, 1.2, 1, 1)))


def hose_section(mat):
    """One repeat of the helix, starting inside the cuff. The game stacks copies of it up to the roof."""
    n, k = 36, 8
    phase = np.arange(TURNS * k + 1)[:, None] / k
    a = np.arange(n + 1) / n
    wave = np.cos(tau * phase)  # grooves at whole turns, squared off like the wrapped cover
    r = 0.385 - 0.02 * np.tanh(2 * wave) / np.tanh(2)
    slope = 0.02 * tau * np.sin(tau * phase) * 2 / np.cosh(2 * wave) ** 2 / np.tanh(2) / PITCH
    z = HOSE + PITCH * (phase + a - 1)
    around = np.stack(np.broadcast_arrays(np.cos(tau * a), np.sin(tau * a)), -1)
    rows = np.concatenate([r[..., None] * around, z[..., None]], -1)
    ob = build("Hose", rows, mat, lambda j, i: (i / n, (j / k + i / n + 0.5) / TURNS), closed=False)
    # Shared by both sides of each join, so neither the seam nor the stacked copies show.
    normal = np.concatenate([np.broadcast_to(around, rows[..., :2].shape), np.broadcast_to(-slope, z.shape)[..., None]], -1)
    normal /= np.linalg.norm(normal, axis=-1, keepdims=True)
    ob.data.normals_split_custom_set_from_vertices(normal.reshape(-1, 3).tolist())


def knocked(r, z, a):
    """One old knock at the mouth, round the front left."""
    dent = 0.006 * np.exp(-((z / 0.1) ** 2) - (((a - 4.15) / 0.13) ** 2))
    return r - dent, z + dent


def vacuum():
    before = set(scene.objects)
    steel, paint, hose = galvanized(), worn_paint(), rubber()
    zinc = fitting("Zinc plate", (0.3, 0.305, 0.305), (0.5, 0.5, 0.49), (0.4, 0.4), 41, 0.36, 0.95, 0.04)
    liner = flat("Wear liner", (0.16, 0.03, 0.02), 0.7)
    grip = fitting("Handle enamel", (0.016, 0.017, 0.018), (0.26, 0.26, 0.26), (0.2, 0.4), 51, 0.4, 0.0, 0.11)
    gasket = flat("Gasket", (0.012, 0.012, 0.012), 0.85)

    # Wall and wear ring. The map runs both ways from the inner lip, at true scale.
    outside = [(0.434, 0), (0.442, 0.006), (0.4425, 0.03), (0.442, 0.06), (0.438, 0.071), (0.43, 0.08), (0.419, 0.088), (0.411, 0.097),
               (0.41, 0.13), (0.41, 0.2), (0.41, 0.28), (0.41, 0.36), (0.41, 0.41), (0.415, 0.422), (0.425, 0.43)]
    inside = [(0.35, 0.43), (0.36, 0.3), (0.368, 0.16), (0.374, 0.06), (0.382, 0.012), (0.392, 0)]
    wall = np.array(inside + outside)
    along = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(wall, axis=0).T))])
    ring(wall, steel, "Nozzle", 96, (2, 1), v=0.02 + np.abs(along - along[len(inside) - 1]) / STEEL, wobble=knocked)

    band(0.345, 0.505, 0.43, 0.464, paint, "Lower flange", scale=(2, 1 / 0.35))
    band(0.4, 0.497, 0.464, 0.4705, gasket, "Gasket", 0.001)
    band(0.345, 0.505, 0.4705, 0.5045, paint, "Upper flange", scale=(2, 1 / 0.35))
    for i in range(10):
        a = tau * (i + 0.5) / 10
        bolt((0.462 * cos(a), 0.462 * sin(a), 0.43), a * 3.3, zinc)
    ring([(0.392, 0.5045), (0.386, 0.516), (0.384, 0.6)], steel, "Spigot", 64, (2, 1), v=[0.6, 0.63, 0.78])

    # Smooth cuff, then the helix.
    cuff = [(0.386, 0.552), (0.401, 0.552), (0.407, 0.558), (0.407, 0.7), (0.405, 0.735), (0.397, 0.75), (0.37, 0.752)]
    ring(cuff, hose, "Cuff", 64, (1, 1 / (TURNS * PITCH)))
    clamp(0.594, 0.407, radians(238), zinc)
    clamp(0.658, 0.407, radians(262), zinc)
    hose_section(hose)
    ring([(BORE, 3), (BORE, 0.43)], liner, "Liner", 40)

    for turn in (radians(-22), radians(158)):
        at = lambda r, z: (r * cos(turn), r * sin(turn), z)
        rod([at(0.4, 0.15), at(0.575, 0.15), at(0.575, 0.37), at(0.4, 0.37)], 0.021, grip, "Handle")
        for z in (0.15, 0.37):
            foot = ring([(0.036, 0), (0.034, 0.008), (0.022, 0.018)], steel, "Weld", 14, (0.17, 1), v=[0.7, 0.75, 0.8])
            foot.data.transform(Matrix.Rotation(turn, 4, "Z") @ Matrix.Translation((0.406, 0, z)) @ Matrix.Rotation(pi / 2, 4, "Y"))

    return [ob for ob in scene.objects if ob not in before]


parts = vacuum()

if "--export" in sys.argv:
    bpy.ops.object.select_all(action="DESELECT")
    for ob in parts:
        ob.select_set(ob.name != "Hose")
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    bpy.data.objects["Hose"].select_set(True)
    path = Path(__file__).resolve().parents[2] / "src/assets/models/vacuum.glb"
    bpy.ops.export_scene.gltf(filepath=str(path), use_selection=True, export_image_format="WEBP", export_image_quality=80)
    print("Exported", path.stat().st_size, "bytes")
    sys.exit()

# The studio is lit for objects some 15 units tall.
views = os.getenv("VIEWS", "studio close mouth").split()
stand = bpy.data.objects.new("Stand", None)
scene.collection.objects.link(stand)
for i in range(1, 4):
    copy = bpy.data.objects["Hose"].copy()
    copy.location.z = i * TURNS * PITCH
    scene.collection.objects.link(copy)
    parts.append(copy)
for ob in parts:
    ob.parent = stand
stand.scale = (9,) * 3
stand.location.z = 2.5
if "studio" in views:
    shot("studio", 1200, 1000, (0, 0, 7), 19, 0.1)
if "close" in views:
    shot("close", 1200, 1000, (0, -3, 5.6), 7.4, 0.2)
if "mouth" in views:
    stand.rotation_euler = (radians(-62), 0, radians(24))
    stand.location = (0, -2, 7)
    shot("mouth", 1200, 1000, (0.6, 0, 7.8), 13, 0.12)
