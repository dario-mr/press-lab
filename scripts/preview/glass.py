"""Blender Cycles bottle study, in cm. VIEW=front,mouth,section,break selects shots."""

import os
from math import cos, sin, pi
from pathlib import Path
from random import Random

import bpy
import bmesh
from mathutils import Vector

out = Path(__file__).resolve().parents[2] / ".previews" / "glass"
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


glass, bsdf = material("Emerald container glass", (0.87, 0.995, 0.94), 0.064)
bsdf.inputs["Transmission Weight"].default_value = 1
bsdf.inputs["IOR"].default_value = 1.515
nodes, link = glass.node_tree.nodes, glass.node_tree.links.new
tint = nodes.new("ShaderNodeVolumeAbsorption")
tint.inputs["Color"].default_value = (0.014, 0.825, 0.51, 1)
tint.inputs["Density"].default_value = 5.45
link(tint.outputs[0], nodes.get("Material Output").inputs["Volume"])
# Low-amplitude mould waviness in physical coordinates across the whole bottle.
tex = nodes.new("ShaderNodeTexNoise")
tex.inputs["Scale"].default_value = 2.4
tex.inputs["Detail"].default_value = 3
link(nodes.new("ShaderNodeTexCoord").outputs["Object"], tex.inputs["Vector"])
bump = nodes.new("ShaderNodeBump")
bump.inputs["Distance"].default_value = 0.004
bump.inputs["Strength"].default_value = 0.38
link(tex.outputs["Fac"], bump.inputs["Height"])
link(bump.outputs[0], bsdf.inputs["Normal"])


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

# Outer path climbs from the push-up through the standing ring. Inner path
# descends from the mouth, leaving a 2.2 mm wall and a heavy heel.
base = [
    (0, 0.35),
    (1, 0.33),
    (2, 0.21),
    (2.65, 0.025),
    (2.78, 0),
    (2.94, 0),
    (3.04, 0.025),
    (3.15, 0.095),
    (3.24, 0.19),
    (3.31, 0.32),
    (3.34, 0.46),
    (3.35, 0.61),
    (3.35, 0.77),
    (3.35, 0.85),
    (3.35, 0.99),
    (3.345, 1.12),
    (3.32, 1.24),
    (3.31, 1.38),
]
floor = [
    (3.09, 1.32),
    (3.08, 1.1),
    (3.035, 0.92),
    (2.93, 0.77),
    (2.74, 0.65),
    (2.48, 0.61),
    (2.1, 0.65),
    (1.2, 0.78),
    (0, 0.84),
]
neck = [
    (3.31, 9.12),
    (3.30, 9.35),
    (3.26, 9.58),
    (3.18, 9.81),
    (3.05, 10.06),
    (2.86, 10.31),
    (2.55, 10.64),
    (2.14, 11.02),
    (1.75, 11.36),
    (1.53, 11.62),
    (1.39, 11.89),
    (1.31, 12.17),
    (1.28, 12.47),
    (1.23, 13.55),
    (1.21, 14.48),
    (1.23, 14.64),
    (1.30, 14.74),
    (1.46, 14.87),
    (1.495, 14.95),
    (1.49, 15.04),
    (1.45, 15.10),
    (1.30, 15.14),
    (1.26, 15.2),
    (1.26, 15.36),
    (1.32, 15.43),
    (1.47, 15.49),
    (1.5, 15.56),
    (1.49, 15.71),
    (1.45, 15.9),
    (1.39, 16.08),
    (1.33, 16.17),
    (1.26, 16.21),
    (1.04, 16.21),
    (0.98, 16.18),
    (0.94, 16.1),
    (0.94, 15.8),
    (0.96, 14.55),
    (1.01, 12.75),
    (1.05, 12.34),
    (1.12, 12.02),
    (1.23, 11.7),
    (1.42, 11.39),
    (1.66, 11.12),
    (2.1, 10.73),
    (2.52, 10.31),
    (2.82, 9.97),
    (2.975, 9.69),
    (3.06, 9.42),
    (3.09, 9.12),
]


def turn(name, path, start=0, arc=2 * pi, steps=384):
    verts, faces = [], []
    closed = arc == 2 * pi
    for i in range(steps + int(not closed)):
        a = start + arc * i / steps
        ring = path(a)
        n = len(ring)
        for j, (r, z) in enumerate(ring):
            # Rounded, closely spaced vertical flutes in the heel.
            if r >= 3.3 and 0.46 <= z <= 1.12:
                r += (
                    0.034 * (0.5 + 0.5 * cos(96 * a)) ** 2 * sin(pi * (z - 0.46) / 0.66)
                )
            verts.append((r * cos(a), r * sin(a), z))
            if i < steps:
                b = (i + 1) % steps if closed else i + 1
                k = (j + 1) % n
                if r == 0 and ring[k][0] == 0:
                    continue
                faces.append((i * n + j, b * n + j, b * n + k, i * n + k))
    if not closed:
        faces.extend([tuple(range(n)), tuple(range(steps * n, steps * n + n))[::-1]])
    ob = mesh(name, verts, faces, glass)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=0.0001)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    for edge in bm.edges:
        if edge.calc_face_angle(0) > 0.59:
            edge.smooth = False
    assert all(e.is_manifold for e in bm.edges), name
    bm.to_mesh(ob.data)
    bm.free()
    bevel = ob.modifiers.new("Catch light at fracture edges", "BEVEL")
    bevel.width = 0.012
    bevel.segments = 2
    bevel.limit_method = "ANGLE"
    bevel.angle_limit = 0.62
    return ob


def render(view, loc, target, lens, w, h):
    cam.location = loc
    cam.data.lens = lens
    aim(cam, target)
    scene.render.resolution_x = w
    scene.render.resolution_y = h
    scene.render.filepath = str(out / (view + ".png"))
    bpy.ops.render.render(write_still=True)


views = os.getenv("VIEW", "front,mouth,section,break").split(",")
whole = turn("Stubby", lambda a: base + neck + floor)
if "front" in views:
    render("front", (0, -58, 15.2), (0, 0, 8.1), 103, 900, 1200)
if "mouth" in views:
    render("mouth", (0, -17, 24.5), (0, 0, 14.8), 111, 1100, 840)
whole.hide_render = True
if "section" in views:
    section = turn("Longitudinal section", lambda a: base + neck + floor, 0, pi)
    render("section", (28, -45, 28), (0, 0, 8), 103, 900, 1200)
    section.hide_render = True
if "break" in views:

    def crack(t, values):
        u = (t % 1) * len(values)
        i = int(u)
        return (
            values[i]
            + (values[(i + 1) % len(values)] - values[i]) * (u - i)
            + 0.037 * sin(44 * pi * t)
            + 0.028 * sin(82 * pi * t)
        )

    def jagged(a):
        z = crack(
            a / (2 * pi),
            [
                4,
                5.1,
                4.9,
                7.6,
                6.1,
                5.4,
                8.7,
                6,
                6.3,
                3.8,
                4.4,
                3.1,
                3.3,
                2.4,
                3.9,
                4.6,
                3.7,
                5.8,
            ],
        )
        return (
            base
            + [(3.31, z), (3.19, z - 0.07 + 0.09 * sin(8 * a)), (3.09, z + 0.045)]
            + floor
        )

    heel = turn("Broken heel", jagged, steps=432)
    heel.location.x = -4.25

    def top(a):
        z = crack(
            a / (2 * pi), [8.3, 7.9, 8.2, 6.6, 8.6, 7.4, 7.9, 8.5, 8, 7.3, 8.8, 8.3]
        )
        return [(3.31, z)] + neck + [(3.09, z + 0.08), (3.2, z - 0.04)]

    shoulder = turn("Detached shoulder", top)
    shoulder.rotation_euler = (0, 1.86, -0.79)

    def ground(obj, x, y):
        rot = obj.rotation_euler.to_matrix()
        pts = [rot @ v.co for v in obj.data.vertices]
        obj.location = (x, y, -min(p.z for p in pts) + 0.01)

    ground(shoulder, -1.6, 6.8)
    random = Random(72)
    for i, (x, y, span) in enumerate(
        [
            (-2, -5, 0.82),
            (2, -4, 0.71),
            (5, -4, 0.42),
            (-5, -4, 0.38),
            (0, -2.7, 0.49),
            (1, -5.7, 0.32),
        ]
    ):

        def patch(a):
            f = a / span
            high = 0.17 + span * (1.9 - abs(f - 0.31) * 2.1) + 0.06 * sin(17 * f)
            low = min(high - 0.025, -span * 0.43 * sin(f * pi))
            return [
                (3.31, low),
                (3.31, high),
                (3.18, high + 0.026),
                (3.09, high),
                (3.09, low),
            ]

        shard = turn("Spall", patch, 0, span, 32)
        shard.rotation_euler = (0, pi / 2, random.uniform(-1.3, 1.3))
        ground(shard, x, y)
    render("break", (9, -35, 20), (0.65, 0, 3.4), 57, 1360, 868)
