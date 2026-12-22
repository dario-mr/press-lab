"""Common centimetre-scale Cycles sweep, lights and modelling helpers."""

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
