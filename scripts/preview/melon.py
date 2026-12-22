"""Watermelon material and fracture study. Run with Blender in background mode.
VIEW=front,profile,split selects views. The diameter represents about 20 cm.
"""

import os
from pathlib import Path
from math import sin, cos, pi
import bpy
import numpy as np
from mathutils import Vector

out = Path(__file__).resolve().parents[2] / ".previews" / "melon"
out.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.samples = int(os.getenv("SAMPLES", "12"))
scene.cycles.use_denoising = True
scene.render.resolution_x = 1100
scene.render.resolution_y = 940
scene.render.resolution_percentage = int(os.getenv("SCALE", "100"))
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
scene.world = bpy.data.worlds.new("Studio")
scene.world.color = (0.28, 0.31, 0.37)
rng = np.random.default_rng(42)
lattice = rng.standard_normal((64, 64, 64))


def noise(x, y, z, scale):
    p = np.stack(np.broadcast_arrays(x, y, z)) * scale
    base = np.floor(p).astype(int)
    t = p - base
    t = t * t * (3 - 2 * t)
    value = 0
    for i, j, k in np.ndindex(2, 2, 2):
        idx = tuple((base[d] + a) % 64 for d, a in enumerate((i, j, k)))
        value += (
            lattice[idx]
            * (t[0] if i else 1 - t[0])
            * (t[1] if j else 1 - t[1])
            * (t[2] if k else 1 - t[2])
        )
    return value


def blend(a, b, t):
    w = np.clip(t, 0, 1)[..., None]
    return (1 - w) * a + w * b


def material(name, color, roughness, grain=0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes, link = mat.node_tree.nodes, mat.node_tree.links.new
    shader = nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = roughness
    if color:
        shader.inputs["Base Color"].default_value = (*color, 1)
    else:
        attr = nodes.new("ShaderNodeVertexColor")
        attr.layer_name = "Pigment"
        link(attr.outputs["Color"], shader.inputs["Base Color"])
    if grain:
        tex = nodes.new("ShaderNodeTexNoise")
        tex.inputs["Scale"].default_value = 205
        bump = nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = grain
        bump.inputs["Distance"].default_value = 0.003
        link(tex.outputs["Fac"], bump.inputs["Height"])
        link(bump.outputs["Normal"], shader.inputs["Normal"])
    return mat


skin = material("Wax bloom", None, 0.39, 0.24)
fruit = material("Fresh break", None, 0.25, 0.65)
pip = material("Mature seed", (0.016, 0.006, 0.003), 0.24)
ivory = material("Immature seed", (0.88, 0.61, 0.32), 0.35)
bpy.ops.mesh.primitive_plane_add(size=200, location=(0, 0, -1))
bpy.context.object.data.materials.append(material("Slate", (0.12, 0.15, 0.18), 0.52))


bpy.ops.mesh.primitive_plane_add(size=200, location=(0, 12, 0), rotation=(pi / 2, 0, 0))
bpy.context.object.data.materials.append(
    material("Backdrop", (0.065, 0.087, 0.11), 0.8)
)


def aim(obj, point=(0, 0, 0)):
    obj.rotation_euler = (
        (Vector(point) - obj.location).to_track_quat("-Z", "Y").to_euler()
    )


for loc, power, size in [
    ((-3, -4, 5), 540, 4),
    ((3, 2, 4), 660, 3),
    ((4, -3, 1), 140, 3),
]:
    bpy.ops.object.light_add(type="AREA", location=loc)
    light = bpy.context.object
    light.data.energy, light.data.size = power, size
    aim(light)
bpy.ops.object.camera_add(location=(0, -7.5, 0.72))
scene.camera = bpy.context.object
scene.camera.data.lens = 95
aim(scene.camera, (0, 0, -0.015))

# Shared circular boundary between the skin and the torn cross section.
count = 960
angles = np.arange(count) * 2 * pi / count
edge = (
    0.055 * np.sin(5 * angles)
    + 0.032 * np.sin(11 * angles)
    + 0.017 * noise(np.cos(angles), 0, np.sin(angles), 28)
)


def surface(name, x, y, z, colors, mat):
    rows = x.shape[0]
    a = np.arange((rows - 1) * count)
    b = a + 1 - count * ((a + 1) % count == 0)
    faces = np.stack((a, b, b + count, a + count), axis=1)
    if mat == fruit:
        faces = faces[:, ::-1]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(
        np.stack((x, y, z), axis=-1).reshape(-1, 3).tolist(), [], faces.tolist()
    )
    mesh.polygons.foreach_set("use_smooth", np.ones(len(faces), dtype=bool))
    attr = mesh.color_attributes.new(name="Pigment", type="FLOAT_COLOR", domain="POINT")
    rgba = np.ones((x.size, 4), dtype=np.float32)
    rgba[:, :3] = colors.reshape(-1, 3)
    attr.data.foreach_set("color", rgba.ravel())
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    mesh.materials.append(mat)
    return obj


def shell(half):
    u = np.linspace(0, 1, 241 if half else 481)[:, None]
    t = u * (pi / 2 - edge if half else pi)
    x, y, z = (
        np.sin(t) * np.cos(angles),
        np.cos(t) + 0 * angles,
        np.sin(t) * np.sin(angles),
    )
    # Tilt the stem axis so the stripes run uninterrupted around the fruit.
    v, h = 0.96 * z - 0.28 * x, 0.96 * x + 0.28 * z
    n = lambda s: noise(x, y, z, s)
    cloud, fleck, pores = n(8), n(42), n(118)
    phase = (
        10 * np.arctan2(h, -y)
        + 0.63 * cloud
        + 0.42 * n(19)
        + 0.29 * fleck
        + 0.19 * pores
    )
    bands = np.cos(phase) + 0.27 * np.sin(phase * 2 + 5 * v) + 0.36 * n(4)
    color = blend([0.014, 0.062, 0.015], [0.29, 0.50, 0.058], 0.52 + 0.99 * bands)
    color *= np.clip(
        1 + (0.20 * cloud + 0.19 * fleck + 0.13 * pores)[..., None], 0.35, 1.8
    )
    spot = (0.39 * x - 0.33 * y - 0.86 * z + 0.018 * cloud + 0.012 * fleck - 0.852) * 10
    color = blend(color, [0.82, 0.55, 0.13], spot)
    color = blend(color, [0.16, 0.069, 0.021], (abs(v) - 0.998) * 850)
    return surface("Rind", x, y, z, color, skin)


def tear(x, z):
    r = np.hypot(x, z)
    border = np.interp(np.arctan2(z, x), angles, np.sin(edge), period=2 * pi)
    n = lambda s: noise(x, 0, z, s)
    notch = np.exp(-abs(x - 0.18 * z - 0.13 - 0.05 * n(6)) * 36) * np.clip(2 * z, 0, 1)
    return border * r**4 + (1 - r**6) * (
        0.076 * n(4) + 0.026 * n(13) + 0.011 * n(40) + 0.006 * n(94) + 0.16 * notch
    )


def broken():
    r = np.linspace(0, 1, 321)[:, None] * np.cos(edge)
    x, z = r * np.cos(angles), r * np.sin(angles)
    y = tear(x, z)
    n = lambda s: noise(x, y, z, s)
    depth = np.sqrt(x * x + y * y + z * z) + 0.011 * n(12) + 0.005 * n(45)
    color = blend(
        [0.39, 0.005, 0.014],
        [0.99, 0.052, 0.061],
        0.50 + 0.24 * n(7) + 0.21 * n(33) + 0.22 * n(115),
    )
    color = blend(color, [0.99, 0.44, 0.33], (depth - 0.81) * 11)
    color = blend(color, [0.95, 0.92, 0.62], (depth - 0.864) * 22)
    color = blend(color, [0.34, 0.59, 0.13], (depth - 0.946) * 24)
    color = blend(color, [0.02, 0.11, 0.015], (depth - 0.979) * 44)
    face = surface("Torn flesh", x, y, z, color, fruit)
    for sector in range(6):
        for i in range(6):
            a = sector * pi / 3 + rng.normal(0, 0.14)
            radius = 0.32 + 0.072 * i + rng.uniform(-0.04, 0.04)
            x, z = radius * cos(a), radius * sin(a)
            bpy.ops.mesh.primitive_uv_sphere_add(
                segments=24, ring_count=12, location=(x, tear(x, z), z)
            )
            seed = bpy.context.object
            for vert in seed.data.vertices:
                vert.co.x *= 1 + 0.28 * vert.co.z
            seed.scale = (0.024, 0.017, 0.046) if i else (0.014, 0.01, 0.031)
            seed.rotation_euler[1] = pi / 2 - a + rng.normal(0, 0.42)
            seed.data.materials.append(pip if i else ivory)
            seed.parent = face
    return face


views = os.getenv("VIEW", "front,profile,split").split(",")
whole = shell(False)
for view in sorted(views, key=lambda v: v == "split"):
    if view == "split":
        whole.hide_render = True
        half = shell(True)
        face = broken()
        half.rotation_euler[2] = face.rotation_euler[2] = -0.65
        scene.camera.location.z = 2.45
        scene.camera.data.lens = 99
        aim(scene.camera)
    else:
        whole.rotation_euler[2] = pi / 2 if view == "profile" else 0
    scene.render.filepath = str(out / (view + ".png"))
    bpy.ops.render.render(write_still=True)
