"""Ripe apple: streaked skin with lenticels, and flesh with a real core.

Uses the game's units and frame, scaled so the fruit is 1 wide. The outline follows
profiles.apple in src/objects/catalogueSolids.ts. Run apple_poses.mjs first for the pile.
Views: front crown cut core pile. Pass a subset in VIEWS. Pass -- --export to write the
game's model, measurements and textures instead.
"""

import json
import os
import sys
import tempfile
from math import cos, pi, sin
from pathlib import Path

import bmesh
import bpy
import numpy as np
import OpenImageIO as oiio
from mathutils import Euler, Matrix, Quaternion, Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
os.environ.setdefault("MODEL", "apple")
from masonry import ASSETS, noise, planes_of, srgb, write_texture
from studio import material, out, scene, shot

views = os.getenv("VIEWS", "front crown cut core pile").split()
(out / "study").mkdir(exist_ok=True)
maps = Path(os.getenv("MAPS") or tempfile.mkdtemp())
scene.view_settings.exposure = float(os.getenv("EXPOSURE", "-0.35"))
S = 7.6
UP = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
TALL = 0.78 / 0.76
SEGMENTS, LEVELS = 144, 150
SIZE = 2048, 1024

# Height and radius from the calyx to the stem. The first five hollow the base, which the
# fracture cells in the game leave flat.
PROFILE = [
    (-0.405, 0.0), (-0.41, 0.035), (-0.437, 0.10), (-0.474, 0.20), (-0.495, 0.29),
    (-0.5, 0.37), (-0.46, 0.57), (-0.42, 0.65), (-0.36, 0.74), (-0.26, 0.87), (-0.14, 0.962), (-0.02, 1),
    (0.083, 0.995), (0.17, 0.943), (0.245, 0.85), (0.30, 0.72), (0.343, 0.559), (0.356, 0.42), (0.35, 0.32),
    (0.334, 0.17), (0.319, 0.09), (0.303, 0.03), (0.30, 0.0),
]


def outline(count):
    """Resample the profile evenly by length along a smooth curve."""
    k = np.array(PROFILE)
    k = np.vstack([k[0] * [1, -1] + [0, 0.07], k, k[-1] * [1, -1] + [0, -0.06]])
    t = np.linspace(0, 1, 24, endpoint=False)[:, None]
    parts = []
    for a, b, c, d in zip(k, k[1:], k[2:], k[3:]):
        parts.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t**2 + (3 * b - a - 3 * c + d) * t**3))
    path = np.vstack([*parts, k[-2]])
    path[:, 1] = np.maximum(path[:, 1], 0)
    # Knots cut by hand leave faint corners.
    for _ in range(60):
        path[1:-1] = (path[:-2] + 2 * path[1:-1] + path[2:]) / 4
    steps = np.hypot(np.diff(path[:, 0]) * TALL, np.diff(path[:, 1]) / 2)
    s = np.concatenate([[0], np.cumsum(steps)])
    at = np.linspace(0, s[-1], count)
    return np.stack([np.interp(at, s, path[:, i]) for i in (0, 1)], 1), s[-1]


def place(y, radius, a):
    """The five-lobed surface of appleRings."""
    lobe = np.cos(5 * a + y)
    r = radius * (1 + 0.014 * lobe) / 2
    shoulder = np.where(y > 0.17, 0.009 * np.sin(radius * pi), 0) * np.clip((y - 0.17) / 0.1, 0, 1)
    inset = np.where(y > 0.3, np.maximum(0, 0.32 - radius) * 0.13, 0)
    return np.stack([r * np.cos(a) - inset, TALL * (y + shoulder * lobe), r * np.sin(a)], -1)


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def save(name, a, kind="float"):
    path = str(maps / name)
    image = oiio.ImageOutput.create(path)
    a = np.atleast_3d(a).astype(np.float32)
    image.open(path, oiio.ImageSpec(a.shape[1], a.shape[0], a.shape[2], oiio.UINT8 if kind == "byte" else oiio.FLOAT))
    image.write_image(np.clip(a, 0, 1) if kind == "byte" else a)
    image.close()
    return path


def paint_skin():
    """Colour, roughness and height, around the fruit and from calyx to stem."""
    w, h = SIZE
    path, length = outline(h)
    a = (np.arange(w) + 0.5) / w * 2 * pi
    angle = np.tile(a, h)
    y, radius = np.repeat(path[:, 0], w), np.repeat(path[:, 1], w)
    s = np.repeat(np.linspace(0, 1, h), w)
    p = place(y, radius, angle).astype(np.float32)

    def field(k, shift=0.0):
        return noise(p, k, shift) * 0.5 + 0.5

    def streak(around, along, shift):
        # Meridional: narrow around the fruit, long from pole to pole, so they converge at the stem.
        wander = 0.05 * noise(p, 5, 9 + shift) + 0.012 * noise(p, 21, shift)
        q = np.stack([np.cos(angle + wander) * around, np.sin(angle + wander) * around, s * along], -1)
        return noise(q.astype(np.float32), 1, shift) * 0.5 + 0.5

    cloud, mid, fine, dust = field(2.6, 3), field(9, 8), field(48, 1), field(150, 5)
    broad, medium, thin, hair = streak(5, 2.2, 20), streak(16, 5, 40), streak(44, 13, 60), streak(105, 34, 80)
    flame = 0.22 * broad + 0.23 * medium + 0.28 * thin + 0.27 * hair

    # The side that faced the sun coloured first. Shade under leaves and stem stays yellow.
    sun = 0.5 + 0.5 * np.cos(angle - 1.9)
    stem, calyx = smooth(0.80, 0.97, s), smooth(0.13, 0.02, s)
    ripe = 0.60 + 0.52 * sun + 0.55 * (cloud - 0.5) - 0.95 * stem - 0.5 * calyx
    dye = ripe + 2.3 * (flame - 0.5)
    # Colour sits in single cells, so a pale border breaks into stipple.
    partial = np.exp(-(((dye - 0.35) / 0.35) ** 2))
    dye += partial * (0.9 * (fine - 0.5) + 1.1 * (dust - 0.5))
    dye = np.where(dye > 0, dye, 0) ** 1.15 * 1.75
    dye = 3.3 * (1 - np.exp(-dye / 2.3))
    dye *= 0.80 + 0.16 * mid + 0.16 * fine + 0.12 * dust

    def mix(a, b, t):
        return a + (np.asarray(b, np.float32) - a) * t[:, None]

    ground = np.tile(np.array([0.76, 0.50, 0.10], np.float32), (w * h, 1))
    ground = mix(ground, (0.55, 0.50, 0.095), np.clip(0.95 * smooth(0.84, 0.99, s) + 0.6 * calyx + 0.5 * (cloud - 0.5), 0, 1))
    ground *= (0.92 + 0.16 * thin)[:, None]
    # Red pigment absorbs green first: thin washes read orange, deep ones crimson.
    color = ground * np.exp(-dye[:, None] * np.array([0.42, 1.75, 1.05], np.float32))

    height = 0.00030 * field(26, 14) + 0.00016 * fine + 0.00006 * dust + 0.00010 * thin
    rough = 0.27 + 0.10 * (mid - 0.5) + 0.07 * (fine - 0.5) + 0.05 * (hair - 0.5)

    # Russet: corky tan net spreading from the stalk along the ribs.
    net = smooth(0.40, 0.62, 0.5 * streak(26, 7, 7) + 0.5 * field(30, 77))
    cork = smooth(0.905, 0.985, s + 0.05 * (medium - 0.5)) * (0.25 + 0.75 * net)
    color = mix(color, (0.33, 0.215, 0.075), 0.75 * cork)
    rough += 0.32 * cork
    height += 0.0005 * cork * fine

    # Dried calyx at the bottom of the basin.
    dry = smooth(0.052, 0.026, s + 0.012 * np.cos(5 * angle + 0.6) + 0.008 * (thin - 0.5))
    color = mix(color, (0.085, 0.050, 0.022), dry * (0.75 + 0.25 * thin))
    rough += 0.4 * dry
    height += 0.0022 * dry * thin

    # Lenticels: round, few and large on the shoulder, many and small towards the calyx.
    r = np.random.default_rng(12)
    dots, tries = [], 0
    spot = path[:, 1] / path[:, 1].sum()
    while len(dots) < 1100 and tries < 40000:
        tries += 1
        i = r.choice(h, p=spot)
        t = i / h
        if t < 0.05 or t > 0.955:
            continue
        ang = r.random() * 2 * pi
        c = place(np.array(path[i, 0]), np.array(path[i, 1]), np.array(ang))
        gap = 0.019 + 0.040 * smooth(0.12, 0.72, np.array(t))
        if any((c - d[0]) @ (c - d[0]) < (gap * (0.45 + 0.9 * d[4])) ** 2 for d in dots):
            continue
        size = (0.0021 + 0.0022 * smooth(0.1, 0.7, t)) * (0.6 + 1.1 * r.random() ** 2.5)
        dots.append((c, size, i, ang, r.random()))
    grid = p.reshape(h, w, 3)
    color, height, rough = color.reshape(h, w, 3), height.reshape(h, w), rough.reshape(h, w)
    shade = dye.reshape(h, w)
    for c, size, i, ang, luck in dots:
        rows = int(np.ceil(size * 3 / length * h))
        cols = int(np.ceil(size * 3 / (max(path[i, 1], 0.05) / 2 * 2 * pi) * w)) + 1
        rr = np.arange(max(0, i - rows), min(h, i + rows + 1))[:, None]
        cc = (np.arange(-cols, cols + 1) + int(ang / 2 / pi * w)) % w
        v = grid[rr, cc] - c
        d = np.sqrt((v * v).sum(-1)) / size
        d = d * (1 + 0.16 * noise(grid[rr, cc].reshape(-1, 3), 130, luck * 50).reshape(d.shape))
        red = np.clip(shade[rr, cc] / 1.2, 0, 1)[..., None]
        # A pale halo around a small corky pore. On yellow skin only the pore shows.
        halo = np.clip(1.25 - d, 0, 1)[..., None] ** 0.8 * (0.22 + 0.55 * luck)
        pale = np.array([0.66, 0.36, 0.13]) * red + np.array([0.50, 0.40, 0.10]) * (1 - red)
        color[rr, cc] = color[rr, cc] * (1 - halo) + pale * halo
        pore = np.clip(1.6 - 3.6 * d, 0, 1)[..., None] * (0.8 if luck > 0.45 else 0.15)
        color[rr, cc] = color[rr, cc] * (1 - pore) + np.array([0.24, 0.12, 0.04]) * pore
        height[rr, cc] += 0.00045 * np.exp(-1.6 * d * d) - 0.0004 * pore[..., 0]
        rough[rr, cc] += 0.16 * halo[..., 0]

    # A few rubs from the branch.
    for ang, t, long in ((1.15, 0.56, 0.05), (2.55, 0.40, 0.035), (4.3, 0.62, 0.06)):
        i = int(t * h)
        c = place(np.array(path[i, 0]), np.array(path[i, 1]), np.array(ang))
        v = grid - c
        side = np.array([-sin(ang), 0, cos(ang)])
        u = v @ side
        d = np.hypot(u / long, (v[..., 1] - 0.35 * u) / 0.004)
        scar = smooth(1, 0.2, d) * smooth(0.35, 0.6, field(60, 90)).reshape(h, w)
        color = color + (np.array([0.40, 0.21, 0.085]) - color) * (0.6 * scar)[..., None]
        rough = rough + 0.25 * scar

    # Slopes of the relief along the surface. Rows run from calyx to stem.
    girth = np.maximum(path[:, 1], 0.03)[:, None] * pi
    across = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * w / 2 / girth
    up = np.gradient(height, axis=0) * h / length
    facing = np.stack([-across, -up, np.ones_like(up)], -1)
    facing /= np.linalg.norm(facing, axis=-1, keepdims=True)
    save("skin-normal.png", facing[::-1] * 0.5 + 0.5, "byte")

    # Images start at the top row, v at the bottom.
    return (
        save("skin.png", srgb(color)[::-1], "byte"),
        save("skin-rough.png", rough[::-1], "byte"),
        save("skin-height.exr", height[::-1]),
    )


def paint_depth():
    """Distance below the skin by radius and height, for the peel at the edge of a cut."""
    n = 512
    path, _ = outline(1600)
    line = np.stack([path[:, 1] / 2, path[:, 0] * TALL], 1)
    r, y = np.meshgrid((np.arange(n) + 0.5) / n * 0.52, (np.arange(n) + 0.5) / n * 1.06 - 0.53)
    q = np.stack([r, y], -1).reshape(-1, 1, 2)
    d = np.concatenate([np.sqrt(((part - line) ** 2).sum(-1).min(1)) for part in np.array_split(q, 128)]).reshape(n, n)
    return save("depth.exr", d[::-1])


def skin_material():
    m, shader = material("Peel", (1, 1, 1), 0.3)
    nodes, link = m.node_tree.nodes, m.node_tree.links.new
    coords = nodes.new("ShaderNodeUVMap").outputs["UV"]

    def picture(path, data=False):
        node = nodes.new("ShaderNodeTexImage")
        node.image = bpy.data.images.load(path)
        if data:
            node.image.colorspace_settings.name = "Non-Color"
        link(coords, node.inputs["Vector"])
        return node.outputs["Color"]

    kept = [str(maps / f) for f in ("skin.png", "skin-rough.png", "skin-height.exr")]
    color, rough, height = kept if Path(kept[-1]).exists() else paint_skin()
    link(picture(color), shader.inputs["Base Color"])
    link(picture(rough, True), shader.inputs["Roughness"])
    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Distance"].default_value = S
    bump.inputs["Strength"].default_value = 1
    link(picture(height, True), bump.inputs["Height"])
    link(bump.outputs["Normal"], shader.inputs["Normal"])
    return m


def flesh_material(torn):
    m, shader = material("Flesh", (1, 1, 1), 0.4)
    nodes, link = m.node_tree.nodes, m.node_tree.links.new
    script = nodes.new("ShaderNodeScript")
    script.script = bpy.data.texts.load(str(Path(__file__).with_name("apple.osl")))
    script.update()
    script.inputs["Depth"].default_value = DEPTH
    script.inputs["Torn"].default_value = torn
    link(script.outputs["Col"], shader.inputs["Base Color"])
    link(script.outputs["Rough"], shader.inputs["Roughness"])
    # Light carries a millimetre or two through wet flesh.
    shader.inputs["Subsurface Weight"].default_value = 0.3
    shader.inputs["Subsurface Radius"].default_value = (1, 0.7, 0.3)
    shader.inputs["Subsurface Scale"].default_value = 0.16
    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Distance"].default_value = S
    bump.inputs["Strength"].default_value = 1
    link(script.outputs["Height"], bump.inputs["Height"])
    link(script.outputs["Nrm"], bump.inputs["Normal"])
    link(bump.outputs["Normal"], shader.inputs["Normal"])
    return m


def stalk_material():
    m, shader = material("Stalk", (1, 1, 1), 0.6)
    nodes, link = m.node_tree.nodes, m.node_tree.links.new
    coord = nodes.new("ShaderNodeTexCoord").outputs["Object"]
    split = nodes.new("ShaderNodeSeparateXYZ")
    link(coord, split.inputs[0])
    span = nodes.new("ShaderNodeMapRange")
    span.inputs["From Min"].default_value, span.inputs["From Max"].default_value = 0.32, 0.52
    link(split.outputs["Y"], span.inputs["Value"])
    stretch = nodes.new("ShaderNodeVectorMath")
    stretch.operation = "MULTIPLY"
    stretch.inputs[1].default_value = (120, 14, 120)
    link(coord, stretch.inputs[0])
    grain = nodes.new("ShaderNodeTexNoise")
    grain.inputs["Scale"].default_value, grain.inputs["Detail"].default_value = 1, 4
    link(stretch.outputs[0], grain.inputs["Vector"])
    total = nodes.new("ShaderNodeMath")
    total.operation = "MULTIPLY_ADD"
    link(grain.outputs[0], total.inputs[0])
    total.inputs[1].default_value = 0.75
    link(span.outputs[0], total.inputs[2])
    ramp = nodes.new("ShaderNodeValToRGB")
    stops = [(0.25, (0.20, 0.15, 0.035)), (0.62, (0.17, 0.085, 0.028)), (1.0, (0.075, 0.032, 0.013))]
    ramp.color_ramp.elements.new(0.6)
    for el, (pos, c) in zip(ramp.color_ramp.elements, stops):
        el.position, el.color = pos, (*c, 1)
    half = nodes.new("ShaderNodeMath")
    half.operation = "MULTIPLY"
    half.inputs[1].default_value = 0.62
    link(total.outputs[0], half.inputs[0])
    link(half.outputs[0], ramp.inputs[0])
    link(ramp.outputs[0], shader.inputs["Base Color"])
    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Distance"].default_value = 0.004 * S
    bump.inputs["Strength"].default_value = 0.8
    link(grain.outputs[0], bump.inputs["Height"])
    link(bump.outputs[0], shader.inputs["Normal"])
    return m


DEPTH = str(maps / "depth.exr") if (maps / "depth.exr").exists() else paint_depth()
PEEL, STALK = skin_material(), stalk_material()
CUT, TORN = flesh_material(0.12), flesh_material(1)


def fruit():
    """Closed skin. UVs run around the fruit and from calyx to stem."""
    path, _ = outline(LEVELS + 1)
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new()
    a = np.arange(SEGMENTS) / SEGMENTS * 2 * pi
    rings = []
    for i, (y, radius) in enumerate(path):
        ring = place(np.full(SEGMENTS, y), np.full(SEGMENTS, radius), a)
        rings.append([bm.verts.new(ring[0])] * SEGMENTS if i in (0, LEVELS) else [bm.verts.new(v) for v in ring])
    for i in range(LEVELS):
        for j in range(SEGMENTS):
            k = (j + 1) % SEGMENTS
            corners = [(rings[i][j], j, i), (rings[i + 1][j], j, i + 1), (rings[i + 1][k], j + 1, i + 1), (rings[i][k], j + 1, i)]
            if i == 0:
                corners.pop(3)
            elif i == LEVELS - 1:
                corners.pop(2)
            face = bm.faces.new([c[0] for c in corners])
            face.smooth = True
            for loop, (_, u, v) in zip(face.loops, corners):
                loop[uv].uv = u / SEGMENTS, v / LEVELS
    return bm


def tear(bm):
    """Crack relief from one field, so opposite faces match. It fades out at the peel."""
    faces = [f for f in bm.faces if f.material_index]
    bmesh.ops.triangulate(bm, faces=faces)
    peel = {v for f in bm.faces if not f.material_index for v in f.verts}
    for _ in range(9):
        long = [e for e in {e for f in bm.faces if f.material_index for e in f.edges} if e.calc_length() > 0.013 and not any(not f.material_index for f in e.link_faces)]
        if not long:
            break
        bmesh.ops.subdivide_edges(bm, edges=long, cuts=1, use_grid_fill=False)
        bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if f.material_index and len(f.verts) > 3])
    verts = list({v for f in bm.faces if f.material_index for v in f.verts} - peel)
    if not verts:
        return
    p = np.array([v.co for v in verts], np.float32)
    path, _ = outline(400)
    line = np.stack([path[:, 1] / 2, path[:, 0] * TALL], 1)
    q = np.stack([np.hypot(p[:, 0], p[:, 2]), p[:, 1]], 1)
    into = np.sqrt(((q[:, None] - line) ** 2).sum(-1).min(1))
    move = 0
    for scale, size in ((6, 0.020), (14, 0.0085), (36, 0.0028)):
        bend = np.stack([noise(p, scale, shift) for shift in (3, 31, 77)], 1)
        # Folded noise leaves the crisp ridges of a snapped fruit.
        move = move + size * (np.abs(bend) * 2 - 0.6)
    move = move * smooth(0.0, 0.06, into)[:, None]
    for v, d in zip(verts, move):
        v.co += Vector(d)
    for f in bm.faces:
        f.smooth = True


def sliced(bm, n, k, **sides):
    geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
    return bmesh.ops.bisect_plane(bm, geom=geom, plane_co=Vector(n) * k, plane_no=n, dist=1e-6, **sides)["geom_cut"]


def part(cuts=(), flesh=None):
    """The fruit behind some planes, with flesh over every cut."""
    whole = bpy.data.meshes.new("Whole")
    source = fruit()
    source.to_mesh(whole)
    source.free()
    bm = bmesh.new()
    bm.from_mesh(whole)
    for n, k in cuts:
        sliced(bm, n, k, clear_outer=True)
    # Trim each full cross-section by the other planes. Filling the trimmed rims instead leaves gaps.
    for i, (n, k) in enumerate(cuts):
        cap = bmesh.new()
        cap.from_mesh(whole)
        rim = [e for e in sliced(cap, n, k, clear_outer=True, clear_inner=True) if isinstance(e, bmesh.types.BMEdge)]
        bmesh.ops.triangle_fill(cap, edges=rim, use_beauty=True, normal=n)
        for j, (m, l) in enumerate(cuts):
            if j != i:
                sliced(cap, m, l, clear_outer=True)
        for face in cap.faces:
            face.material_index, face.smooth = 1, False
            face.normal_update()
            if face.normal.dot(Vector(n)) < 0:
                face.normal_flip()
        data = bpy.data.meshes.new("Cap")
        cap.to_mesh(data)
        cap.free()
        bm.from_mesh(data)
        bpy.data.meshes.remove(data)
    bpy.data.meshes.remove(whole)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    bmesh.ops.remove_doubles(bm, verts=[v for v in bm.verts if any(e.is_boundary for e in v.link_edges)], dist=1e-4)
    bmesh.ops.delete(bm, geom=[e for e in bm.edges if e.is_wire], context="EDGES")
    if flesh:
        tear(bm)
    data = bpy.data.meshes.new("Apple")
    bm.to_mesh(data)
    bm.free()
    # Creases belong at the cuts only.
    ob = bpy.data.objects.new("Apple", data)
    scene.collection.objects.link(ob)
    data.materials.append(PEEL)
    data.materials.append(flesh or CUT)
    edges = {}
    for f in data.polygons:
        for key in f.edge_keys:
            edges.setdefault(key, set()).add(f.material_index)
    # Breaks meet at an edge, but stay soft within one.
    bend = {}
    for f in data.polygons:
        for key in f.edge_keys:
            bend.setdefault(key, []).append(f.normal)
    sharp = data.attributes.new("sharp_edge", "BOOLEAN", "EDGE")
    sharp.data.foreach_set("value", [len(edges[e.key]) > 1 or (1 in edges[e.key] and len(bend[e.key]) == 2 and bend[e.key][0].dot(bend[e.key][1]) < 0.75) for e in data.edges])
    return ob


def stem():
    # appleRings' stalk, with a flared, broken end.
    rows = [(0.29, -0.021, 0.0135), (0.35, -0.042, 0.012), (0.42, -0.061, 0.0118), (0.47, -0.077, 0.0135), (0.492, -0.086, 0.0185), (0.503, -0.091, 0.0195), (0.508, -0.093, 0.0165), (0.504, -0.092, 0.0)]
    k = np.array(rows)
    t = np.linspace(0, len(rows) - 1, 16 if "--export" in sys.argv else 50)
    path = np.stack([np.interp(t, range(len(rows)), k[:, i]) for i in range(3)], 1)
    for _ in range(1 if "--export" in sys.argv else 8):
        path[1:-1] = (path[:-2] + 2 * path[1:-1] + path[2:]) / 4
    n = 16 if "--export" in sys.argv else 28
    verts, faces = [], []
    for y, x, r in path:
        for j in range(n):
            a = 2 * pi * j / n
            rr = r * (1 + 0.07 * cos(3 * a + 1) + 0.05 * sin(5 * a + 9 * y))
            verts.append((x + rr * cos(a), y * TALL, rr * sin(a)))
    for i in range(len(path) - 1):
        for j in range(n):
            faces.append((i * n + j, (i + 1) * n + j, (i + 1) * n + (j + 1) % n, i * n + (j + 1) % n))
    data = bpy.data.meshes.new("Stalk")
    data.from_pydata(verts, [], faces)
    around = [(0, 0), (0, 1), (1, 1), (1, 0)]
    uvs = [((f % n + du) / n, (f // n + dv) / (len(path) - 1)) for f in range(len(faces)) for du, dv in around]
    data.uv_layers.new().data.foreach_set("uv", np.ravel(uvs))
    data.materials.append(STALK)
    data.polygons.foreach_set("use_smooth", [True] * len(faces))
    ob = bpy.data.objects.new("Stalk", data)
    scene.collection.objects.link(ob)
    return ob


def put(obs, m, turn=0.0):
    """Rest a group on the bed after turning it by m, at m's x and z."""
    low = min((m @ v.co).y for ob in obs for v in ob.data.vertices)
    lift = Matrix.Translation((0, -low, 0))
    for ob in obs:
        ob.matrix_world = Matrix.Rotation(turn, 4, "Z") @ Matrix.Scale(S, 4) @ UP @ lift @ m


def clear():
    for ob in list(scene.objects):
        if ob.name.startswith(("Apple", "Stalk")):
            bpy.data.objects.remove(ob, do_unlink=True)


def picture_material(name, color, relief=None, rough=0.6):
    """Plain image maps, as the glTF exporter expects them."""
    m, shader = material(name, (1, 1, 1), rough)
    nodes, link = m.node_tree.nodes, m.node_tree.links.new

    def picture(path, data=True):
        node = nodes.new("ShaderNodeTexImage")
        node.image = bpy.data.images.load(str(maps / path))
        if data:
            node.image.colorspace_settings.name = "Non-Color"
        return node.outputs["Color"]

    link(picture(color, False), shader.inputs["Base Color"])
    if relief:
        split = nodes.new("ShaderNodeSeparateColor")
        link(picture("skin-surface.png"), split.inputs[0])
        link(split.outputs[1], shader.inputs["Roughness"])
        normal = nodes.new("ShaderNodeNormalMap")
        link(picture(relief), normal.inputs["Color"])
        link(normal.outputs[0], shader.inputs["Normal"])
    m.use_backface_culling = True
    return m


def paint_stalk():
    """Green where it leaves the fruit, brown and corky at the broken end."""
    w, h = 128, 256
    u, v = np.meshgrid((np.arange(w) + 0.5) / w * 2 * pi, (np.arange(h) + 0.5) / h)
    p = np.stack([np.cos(u) * 2.4, v * 5, np.sin(u) * 2.4], -1).reshape(-1, 3).astype(np.float32)
    grain = (noise(p, 1, 3) * 0.6 + noise(p, 3, 8) * 0.4).reshape(h, w)
    t = np.clip(v + 0.7 * grain, 0, 1)
    stops = np.array([(0.20, 0.15, 0.035), (0.17, 0.085, 0.028), (0.075, 0.032, 0.013)])
    color = np.stack([np.interp(t, (0.1, 0.55, 1), stops[:, i]) for i in range(3)], -1)
    save("stalk.png", srgb(color * (0.85 + 0.5 * grain[..., None]))[::-1], "byte")


def paint_flesh():
    """Seamless juice cells: slopes in red and green, tone in blue with the few wet glints brightest."""
    n, count = 512, 60
    r = np.random.default_rng(4)
    seat, tilt, tone = r.random((count, count, 2)), r.random((count, count, 2)) - 0.5, r.random((count, count))
    y, x = np.meshgrid(*[(np.arange(n) + 0.5) / n * count] * 2, indexing="ij")
    # Pull the borders out of line. Whole waves keep the tile seamless.
    turn = 2 * pi / count
    x, y = x + 0.3 * np.sin(9 * turn * y + 2 * np.sin(4 * turn * x)), y + 0.3 * np.sin(11 * turn * x + 2 * np.sin(5 * turn * y))
    a, b, lean, wet = np.full((n, n), 9.0), np.full((n, n), 9.0), np.zeros((n, n, 2)), np.zeros((n, n))
    for i in (-1, 0, 1):
        for j in (-1, 0, 1):
            row, col = np.floor(y).astype(int) + i, np.floor(x).astype(int) + j
            at = row % count, col % count
            d = np.hypot(col + seat[at][..., 0] - x, row + seat[at][..., 1] - y)
            near = d < a
            b = np.where(near, a, np.minimum(b, d))
            a = np.where(near, d, a)
            lean, wet = np.where(near[..., None], tilt[at], lean), np.where(near, tone[at], wet)
    gap = smooth(0, 0.35, b - a)
    glint = wet > 0.93
    # Each cell stands proud of the juice around it.
    dy, dx = ((np.roll(gap, -1, k) - np.roll(gap, 1, k)) / 2 for k in (0, 1))
    slope = np.stack([dx, dy], -1) * 0.9 + lean * (0.35 + 1.1 * glint)[..., None]
    shade = 0.34 + 0.12 * gap + 0.09 * (wet - 0.5)
    write_texture("apple-flesh", np.concatenate([slope * 0.5 + 0.5, np.where(glint, 0.95, shade)[..., None]], -1)[::-1], 84)


def export():
    global SEGMENTS, LEVELS
    SEGMENTS, LEVELS = 80, 48
    if not (maps / "skin-normal.png").exists():
        paint_skin()
    paint_stalk()
    paint_flesh()
    rough = oiio.ImageBuf(str(maps / "skin-rough.png")).get_pixels(oiio.FLOAT)[..., :1]
    # The workshop lamps are brighter than the studio and wash the red out to coral.
    vivid = oiio.ImageBuf(str(maps / "skin.png")).get_pixels(oiio.FLOAT)[..., :3] ** 1.32 * 0.93
    save("skin-game.png", vivid, "byte")
    save("skin-surface.png", np.concatenate([np.ones_like(rough), rough, np.zeros_like(rough)], -1), "byte")
    skin = part()
    skin.data.materials.clear()
    skin.data.materials.append(picture_material("Peel", "skin-game.png", "skin-normal.png"))
    stalk = stem()
    stalk.data.materials[0] = picture_material("Stalk", "stalk.png")
    points = np.array([v.co for ob in (skin, stalk) for v in ob.data.vertices])
    low, high = points.min(0), points.max(0)
    for ob in (skin, stalk):
        ob.data.transform(UP)
        ob.select_set(True)
    models = ASSETS / "models"
    bpy.ops.export_scene.gltf(filepath=str(models / "apple.glb"), use_selection=True, export_image_format="WEBP", export_image_quality=93)
    # The game sizes the model to its bounds, so it needs them to find the peel again.
    low, high = low.astype(float), high.astype(float)
    shape = dict(size=(high - low).round(5).tolist(), center=((high + low) / 2).round(5).tolist(),
                 tall=round(TALL, 5), outline=outline(LEVELS + 1)[0].round(5).tolist())
    (models / "apple.json").write_text(json.dumps(shape, separators=(",", ":")) + "\n")
    print("Exported", (models / "apple.glb").stat().st_size, "bytes")


if "--export" in sys.argv:
    export()
    sys.exit()

if {"front", "crown", "skin"} & set(views):
    put([part(), stem()], Euler((0, float(os.getenv("SPIN", "0")), 0)).to_matrix().to_4x4())
    if "front" in views:
        shot("study/front", 1200, 1000, (0, 0, 4.1), 11, 0.17)
    if "crown" in views:
        shot("study/crown", 1200, 1000, (0, 0, 4.0), 11, 0.78)
    if "skin" in views:
        shot("study/skin", 1200, 900, (0.3, -3, 4.4), 4.6, 0.25)
    clear()

if {"cut", "core"} & set(views):
    n = np.array([0.0, 0.0, 1.0])
    left, right = part([(n, 0)]), part([(-n, 0)])
    lean = 0.42

    def lay(obs, side, x, spin):
        # Cut face up, propped towards the camera by the round of the fruit.
        m = Matrix.Translation((x, 0, 0)) @ Matrix.Rotation(lean, 4, "X") @ Matrix.Rotation(spin, 4, "Y") @ Matrix.Rotation(-side * pi / 2, 4, "X")
        put(obs, m)

    lay([left, stem()], 1, -0.62, 1.25)
    lay([right], -1, 0.62, 1.9)
    if "cut" in views:
        shot("study/cut", 1500, 900, (0, 0, 2.2), 21, 0.72)
    if "core" in views:
        shot("study/core", 1200, 900, (4.7, 0, 3.2), 6.4, 0.95)
    clear()

if "pile" in views:
    for item in json.loads((out / "pile.json").read_text())["pieces"]:
        center = np.array(item["center"])
        _, planes = planes_of(item["vertices"], item["cuts"], center, np.full(3, 9.0), lambda n, k: k)
        # A concave rim leaves a few reversed slivers in the saved cuts. Keep planes with the piece behind them.
        points = np.array(item["vertices"]).reshape(-1, 3) + center
        ob = part([(n, k) for n, k in planes if (points @ n).max() < k + 0.01], TORN)
        ob.matrix_world = Matrix.Scale(S, 4) @ UP @ Matrix.Translation(item["position"]) @ Quaternion(item["rotation"]).to_matrix().to_4x4() @ Matrix.Translation(-Vector(center))
    shot("study/pile", 1500, 1000, (0.4, -0.5, 1.4), 15.5, 0.72)
    clear()
