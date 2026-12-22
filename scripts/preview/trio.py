"""Studio studies in cm. Set MODEL to egg, bulb or mug. See remaster tracker."""

import os
from math import cos, pi, sin
from pathlib import Path
from random import Random

import bpy
from mathutils import Vector

model = os.environ["MODEL"]
out = Path(__file__).resolve().parents[2] / ".previews" / model
out.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.scale_length = 0.01
scene.render.engine = "CYCLES"
scene.cycles.samples = int(os.getenv("SAMPLES", "40"))
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 18
scene.cycles.transmission_bounces = 16
scene.cycles.glossy_bounces = 8
scene.cycles.sample_clamp_indirect = 6
scene.render.resolution_percentage = int(os.getenv("SCALE", "100"))
scene.view_settings.look = "AgX - Medium High Contrast"
scene.world = bpy.data.worlds.new("Studio")
scene.world.color = (0.19, 0.23, 0.27)


def material(name, color, rough):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    shader = m.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*color, 1)
    shader.inputs["Roughness"].default_value = rough
    return m, shader


def mesh(name, verts, faces, mat, smooth=True):
    data = bpy.data.meshes.new(name)
    data.from_pydata(verts, [], faces)
    data.materials.append(mat)
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    for poly in data.polygons:
        poly.use_smooth = smooth
    return obj


def aim(obj, point):
    obj.rotation_euler = (
        (Vector(point) - obj.location).to_track_quat("-Z", "Y").to_euler()
    )


# A curved sweep and strip lights give the transparent wall shapes to refract.
sweep = (
    [(-100, 0), (12, 0)]
    + [(12 + 9 * sin(i * pi / 40), 9 - 9 * cos(i * pi / 40)) for i in range(1, 21)]
    + [(21, 90)]
)
slate, _ = material("Blue-grey sweep", (0.19, 0.235, 0.274), 0.42)
mesh(
    "Sweep",
    [(x, y, z) for y, z in sweep for x in (-100, 100)],
    [(i, i + 1, i + 3, i + 2) for i in range(0, len(sweep) * 2 - 2, 2)],
    slate,
)
for loc, power, w, h, color, target in [
    ((-12, -9, 12), 3100, 3.8, 20, (1, 0.97, 0.88), (0, 0, 8)),
    ((10, -4, 12), 1600, 1.3, 17, (0.8, 0.93, 1), (0, 0, 8)),
    ((-7, 7, 10), 2500, 2, 18, (0.84, 1, 1), (0, 0, 7)),
    ((2, 1, 24), 2900, 10, 7, (1, 1, 1), (0, 0, 4)),
    ((1, 9, 9), 4900, 12, 8, (0.78, 0.9, 1), (0, 21, 6)),
]:
    bpy.ops.object.light_add(type="AREA", location=loc)
    ob = bpy.context.object
    ob.data.shape = "RECTANGLE"
    ob.data.size, ob.data.size_y, ob.data.energy, ob.data.color = w, h, power, color
    aim(ob, target)
bpy.ops.object.camera_add()
cam = scene.camera = bpy.context.object

rng = Random(72)
tau = 2 * pi


def shot(name, width, height, target, span, angle):
    cam.location = Vector(target) + Vector((0, -cos(angle), sin(angle))) * (span * 2.7)
    aim(cam, target)
    cam.data.lens = 97
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.filepath = str(out / (name + ".png"))
    bpy.ops.render.render(write_still=True)


def ground(obj, x, y, ry=0, rz=0):
    obj.rotation_euler = (0, ry, rz)
    rot = obj.rotation_euler.to_matrix()
    obj.location = (x, y, -min((rot @ v.co).z for v in obj.data.vertices))
    return obj


def turn(name, profile, m, n=160):
    rows = [profile(tau * i / n) for i in range(n)]
    k = len(rows[0])
    verts = [
        (r * sin(tau * i / n), -r * cos(tau * i / n), z)
        for i, row in enumerate(rows)
        for r, z in row
    ]
    faces = [
        (i * k + j, b + j, b + j + 1, i * k + j + 1)
        for i in range(n)
        for b in [((i + 1) % n) * k]
        for j in range(k - 1)
    ]
    return mesh(name, verts, faces, m)


def wall(obj, d, inside, edge):
    obj.data.materials.append(inside)
    obj.data.materials.append(edge)
    mod = obj.modifiers.new("Wall", "SOLIDIFY")
    mod.thickness = d
    mod.material_offset = 1
    mod.material_offset_rim = 2
    return obj


def speckle(m, base, dot, scale, threshold):
    nodes, link = m.node_tree.nodes, m.node_tree.links.new
    s = nodes.get("Principled BSDF")
    tex = nodes.new("ShaderNodeTexNoise")
    tex.inputs["Scale"].default_value = scale
    tex.inputs["Detail"].default_value = 2.5
    link(nodes.new("ShaderNodeTexCoord").outputs["Object"], tex.inputs[0])
    ramp = nodes.new("ShaderNodeValToRGB")
    for el, c, pos in zip(
        ramp.color_ramp.elements, [base, dot], [threshold, threshold + 0.09]
    ):
        el.position = pos
        el.color = (*c, 1)
    link(tex.outputs[0], ramp.inputs[0])
    link(ramp.outputs[0], s.inputs[0])
    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Distance"].default_value = 0.006
    bump.inputs["Strength"].default_value = 0.32
    link(tex.outputs[0], bump.inputs["Height"])
    link(bump.outputs[0], s.inputs["Normal"])


def chips(count, extent, m, inside, edge, d, size):
    for i in range(count):
        a = tau * (i + rng.random()) / count
        r = rng.uniform(0.53, 0.96)
        w = size * rng.uniform(0.15, 1)
        if model == "bulb":
            r = rng.uniform(0.31, 0.91)
        if model == "mug":
            if 0.56 < a < 2.32:
                continue
            r = max(
                r, (4.15 + w) / (extent * (sin(a) ** 2 + (0.63 * cos(a)) ** 2) ** 0.5)
            )
        ring = []
        n = rng.randint(3, 7)
        for j in range(n):
            t = tau * (j + rng.random() * 0.55) / n
            x, y = w * cos(t), w * sin(t) * 0.67
            ring.append((x, y, 0.15 * x * x + 0.06 * y * y))
        ob = mesh(
            "Flake",
            [(0, 0, 0)] + ring,
            [(0, j + 1, (j + 1) % n + 1) for j in range(n)],
            m,
        )
        wall(ob, d, inside, edge)
        ground(
            ob,
            extent * r * sin(a),
            extent * 0.63 * r * cos(a),
            pi if i % 3 else 0,
            a + 0.8,
        )
        if i % 3:
            ob.location.z += d


def egg():
    shell, _ = material("Brown shell", (0.54, 0.29, 0.12), 0.47)
    speckle(shell, (0.65, 0.365, 0.189), (0.18, 0.059, 0.014), 9, 0.642)
    lining, _ = material("Membrane", (0.91, 0.82, 0.69), 0.38)
    edge, _ = material("Chalk", (0.95, 0.83, 0.62), 0.65)

    def half(side):
        def path(a):
            crack = (
                0.15 * sin(4 * a)
                + 0.06 * cos(12 * a)
                + 0.04 * sin(25 * a)
                + rng.uniform(-0.077, 0.077)
            )
            lo = crack if side == 1 else -pi / 2
            hi = crack if side == -1 else pi / 2
            return [
                (2.08 * cos(t) * (1 - 0.16 * sin(t)), 2.86 * sin(t))
                for j in range(81)
                for t in [lo + (hi - lo) * j / 80]
            ]

        return wall(turn("Egg", path, shell), 0.038, lining, lining)

    whole = ground(half(0), 0, 0, -1.72, 0.1)
    shot("studio", 960, 840, (0, 0, 2.1), 7.65, 0.19)
    whole.hide_render = True
    white, s = material("Albumen", (0.94, 0.99, 0.83), 0.065)
    s.inputs["Transmission Weight"].default_value = 0.97
    s.inputs["IOR"].default_value = 1.34

    def pool(a):
        r = 1 + 0.09 * sin(3 * a) + 0.039 * cos(8 * a) + 0.045 * sin(5 * a)
        return [
            (0, 0.012),
            (5.5 * r, 0.014),
            (5.58 * r, 0.06),
            (5.5 * r, 0.104),
            (5.25 * r, 0.12),
            (3.1 * r, 0.2),
            (1, 0.34),
            (0, 0.35),
        ]

    turn("White", pool, white).scale.y = 0.74
    yolk, s = material("Yolk", (1, 0.285, 0.003), 0.18)
    s.inputs["Subsurface Weight"].default_value = 0.12
    s.inputs["Coat Weight"].default_value = 0.48
    bpy.ops.mesh.primitive_uv_sphere_add(
        segments=100, ring_count=48, location=(-0.18, -1.1, 0.19)
    )
    bpy.context.object.scale = (1.87, 1.77, 1.16)
    bpy.context.object.data.materials.append(yolk)
    bpy.ops.object.shade_smooth()
    ground(half(-1), -2.67, 1.45, 0.95, -0.96).location.z += 0.175
    ground(half(1), 2.84, 0.85, 2.23, 0.93).location.z += 0.175
    chips(22, 6.6, shell, lining, edge, 0.035, 0.61)
    shot("broken", 1200, 820, (0, 0, 1.34), 14.7, 0.58)


if model == "egg":
    egg()


def tube(name, points, r, m, smooth=False):
    data = bpy.data.curves.new(name, "CURVE")
    data.dimensions = "3D"
    data.bevel_depth = r
    data.bevel_resolution = 6
    data.use_fill_caps = True
    line = data.splines.new("BEZIER" if smooth else "POLY")
    pts = line.bezier_points if smooth else line.points
    pts.add(len(points) - 1)
    for p, v in zip(pts, points):
        if smooth:
            p.co = v
            p.handle_left_type = p.handle_right_type = "AUTO"
        else:
            p.co = (*v, 1)
    ob = bpy.data.objects.new(name, data)
    scene.collection.objects.link(ob)
    data.materials.append(m)
    return ob


def lathe(name, path, m):
    return turn(name, lambda a: path, m)


def bulb():
    metal, s = material("Nickel", (0.56, 0.51, 0.42), 0.27)
    s.inputs["Metallic"].default_value = 1
    black, _ = material("Insulator", (0.016, 0.016, 0.018), 0.21)
    wire, s = material("Tungsten", (0.09, 0.052, 0.026), 0.32)
    s.inputs["Metallic"].default_value = 0.82
    glass, s = material("Stem glass", (0.89, 0.97, 1), 0.087)
    s.inputs["Transmission Weight"].default_value = 0.95
    frost, s = material("Frosted envelope", (0.78, 0.81, 0.82), 0.32)
    s.inputs["Transmission Weight"].default_value = 0.34
    lathe("Button", [(0, 0), (0.46, 0), (0.52, 0.08), (0.52, 0.17), (0, 0.17)], metal)
    lathe(
        "Insulator",
        [(0, 0.11), (0.54, 0.11), (0.67, 0.15), (0.98, 0.44), (1.05, 0.59), (0, 0.6)],
        black,
    )

    def screw(a):
        return (
            [(0, 0.45), (0.96, 0.45)]
            + [
                (
                    1.225
                    - 0.116
                    * cos(tau * (z - 0.48) / 0.363 - a)
                    * min(1, (z - 0.48) * 6, (2.27 - z) * 6),
                    z,
                )
                for i in range(161)
                for z in [0.48 + 1.79 * i / 160]
            ]
            + [
                (1.32, 2.29),
                (1.347, 2.34),
                (1.343, 2.48),
                (1.29, 2.53),
                (1.11, 2.53),
                (1.11, 2.26),
                (0, 2.26),
            ]
        )

    turn("E27", screw, metal)

    def globe(a):
        cut = 4.32 + 0.54 * sin(3 * a) + 0.24 * cos(7 * a) + rng.uniform(-0.32, 0.32)
        neck = [
            (1.24, 2.36),
            (1.27, 2.58),
            (1.32, 2.74),
            (1.35, 3.55),
            (1.48, 4.35),
            (1.94, 5.08),
            (2.62, 5.92),
        ]
        dome = [
            (3 * cos(t), 7.42 + 3 * sin(t))
            for i in range(31)
            for t in [-0.48 + (pi / 2 + 0.48) * i / 30]
        ]
        return neck + dome, cut

    full = turn("A60", lambda a: globe(a)[0], frost)
    full.modifiers.new("Blown curve", "SUBSURF").levels = 2
    wall(full, 0.043, frost, glass)
    shot("studio", 960, 840, (0, 0, 5.19), 14.45, 0.17)
    full.hide_render = True

    def remains(a):
        _, cut = globe(a)
        return [(1.24, 2.36), (1.29, 2.66)] + [
            (1.33 + 0.36 * max(0, z - 3.57) ** 2, z)
            for i in range(13)
            for z in [2.83 + (cut - 2.83) * i / 12]
        ]

    wall(turn("Broken skirt", remains, frost, 120), 0.043, frost, glass)
    lathe(
        "Stem",
        [
            (0, 2.41),
            (1, 2.41),
            (0.45, 3),
            (0.4, 4.86),
            (0.45, 5.23),
            (0.39, 5.47),
            (0.14, 5.53),
            (0.12, 6.51),
            (0.2, 6.62),
            (0.16, 6.78),
            (0, 6.81),
        ],
        glass,
    )
    for sign in (-1, 1):
        tube(
            "Lead",
            [
                (sign * x, 0, z)
                for x, z in [
                    (0.2, 3),
                    (0.24, 5.47),
                    (0.52, 5.96),
                    (1.49, 6.5),
                    (1.52, 7.44),
                    (1.43, 7.48),
                ]
            ],
            0.039,
            wire,
        )
        tube(
            "Hook",
            [(0, 0, 6.7), (sign * 0.58, 0, 7.35), (sign * 0.62, 0, 7.42)],
            0.018,
            wire,
        )
    tube(
        "Coil",
        [
            (
                1.48 * t,
                0.061 * sin(52 * pi * t),
                7.37 + 0.1 * t * t + 0.061 * cos(52 * pi * t),
            )
            for i in range(801)
            for t in [i / 400 - 1]
        ],
        0.017,
        wire,
    )
    chips(32, 6.92, frost, frost, glass, 0.045, 1.58)
    shot("broken", 1200, 820, (0, 0, 3.22), 15, 0.32)


if model == "bulb":
    bulb()


def mug():
    dark = (0.022, 0.042, 0.058)
    glaze, s = material("Petrol glaze", dark, 0.246)
    s.inputs["Coat Weight"].default_value = 0.31
    printmat = glaze.copy()
    nodes, link = printmat.node_tree.nodes, printmat.node_tree.links.new
    mark = nodes.new("ShaderNodeTexImage")
    mark.image = bpy.data.images.load(str(out / "mark.png"))
    mark.extension = "CLIP"
    mix = nodes.new("ShaderNodeMixRGB")
    link(mark.outputs["Alpha"], mix.inputs[0])
    mix.inputs[1].default_value = (*dark, 1)
    link(mark.outputs[0], mix.inputs[2])
    link(mix.outputs[0], nodes.get("Principled BSDF").inputs[0])
    ivory, _ = material("Oat glaze", (0.86, 0.79, 0.64), 0.19)
    body, _ = material("Stoneware", (0.54, 0.36, 0.225), 0.79)

    def cup(broken):
        def path(a):
            level = 8.77
            if broken:
                delta = abs((a - 1.11 + pi) % tau - pi)
                level -= max(
                    0,
                    6.6
                    - 4.95 * delta
                    + 0.42 * sin(11 * a)
                    + rng.uniform(-0.134, 0.134)
                    + 0.49 * sin(6 * a),
                )
            return [
                (0, 0.24),
                (2.93, 0.24),
                (3.04, 0.2),
                (3.09, 0.04),
                (3.15, 0),
                (3.43, 0),
                (3.49, 0.07),
                (3.49, 0.235),
                (3.64, 0.29),
                (3.74, 0.4),
                (3.8, 0.58),
                (3.82, 0.81),
                (3.835, 1.3),
                (3.836, 1.365),
                (3.84, 1.45),
                (3.99, level - 0.12),
                (4, level),
                (3.96, level + 0.13),
                (3.88, level + 0.19),
                (3.77, level + 0.208),
                (3.66, level + 0.166),
                (3.61, level + 0.08),
                (3.60, level),
                (3.45, 1.32),
                (3.41, 1.07),
                (3.27, 0.91),
                (3.08, 0.87),
                (0, 0.87),
            ]

        n = 200
        cup = turn("Thrown mug", path, glaze, n)
        for m in [printmat, ivory, body]:
            cup.data.materials.append(m)
        uv = cup.data.uv_layers.new()
        for p in cup.data.polygons:
            i, j = divmod(p.index, 27)
            a = tau * (i + 0.5) / n
            p.material_index = (
                3 if 2 <= j <= 6 else 2 if j == 12 or j >= 18 else 1 if j == 14 else 0
            )
            if (
                broken
                and 16 <= j < 22
                and min(cup.data.vertices[v].co.z for v in p.vertices) < 8.755
            ):
                p.material_index = 3
                p.use_smooth = False
            for l in p.loop_indices:
                idx = cup.data.loops[l].vertex_index
                angle = tau * (idx // 28) / n
                if angle - a < -pi:
                    angle += tau
                if a > pi:
                    angle -= tau
                uv.data[l].uv = (
                    0.5 + angle / 1.94,
                    0.5 + (cup.data.vertices[idx].co.z - 4.43) / 3.83,
                )
        return cup

    whole = cup(False)
    handle = tube(
        "Pulled handle",
        [
            (x, 0, z)
            for x, z in [
                (3.68, 7.22),
                (5.38, 7.12),
                (6.35, 6.22),
                (6.47, 5.08),
                (5.97, 3.54),
                (4.78, 2.4),
                (3.63, 2.26),
            ]
        ],
        0.54,
        glaze,
        True,
    )
    for p, r in zip(
        handle.data.splines[0].bezier_points, [1.55, 1.04, 1, 1, 1, 1.04, 1.37]
    ):
        p.radius = r
    shot("studio", 960, 840, (1.28, 0, 4.41), 14.66, 0.196)
    whole.hide_render = True
    cup(True)
    handle.rotation_euler = (pi / 2, 0, -0.43)
    handle.location = (4.34, 5.84, 0.83)
    chips(23, 9.42, glaze, ivory, body, 0.365, 1.44)
    shot("broken", 1200, 820, (0.75, 0, 3.65), 21, 0.53)


if model == "mug":
    mug()
