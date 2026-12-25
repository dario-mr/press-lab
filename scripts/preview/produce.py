"""Aluminium can and PET bottle studies. Set MODEL to can or bottle.

Run cola.mjs before the can. EXPORT=1 writes the game model to .previews/<MODEL>/ instead:
copy it into src/assets/models/, then run pnpm bake.
"""

import os
import sys
from math import atan2, cos, pi, sin
from pathlib import Path

import bpy

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

from studio import (
    lathe,
    material,
    mesh,
    model,
    out,
    shot,
    tau,
    tube,
    turn,
)

runtime = os.getenv("EXPORT") == "1"


def export_shell(filename):
    # Collapse the detail meshes to a single draw range per material.
    bpy.ops.object.select_all(action="DESELECT")
    for obj in bpy.context.scene.objects:
        if obj.type in ("MESH", "CURVE") and obj.name != "Sweep":
            if obj.type == "CURVE":
                obj.data.bevel_resolution = 1
            obj.select_set(True)
            bpy.context.view_layer.objects.active = obj
    bpy.ops.object.convert(target="MESH")
    for obj in bpy.context.selected_objects:
        if not obj.data.uv_layers:
            obj.data.uv_layers.new(do_init=False)
    bpy.ops.object.join()
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    obj = bpy.context.object
    obj.name = model
    bpy.ops.export_scene.gltf(
        filepath=str(out / filename),
        export_format="GLB",
        use_selection=True,
        export_texcoords=model == "can",
        export_animations=False,
        export_yup=True,
        export_image_format="JPEG",
        export_jpeg_quality=94,
    )


def sphere(name, pos, scale, mat):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=36, ring_count=18, location=pos)
    ob = bpy.context.object
    ob.name = name
    ob.scale = scale
    ob.data.materials.append(mat)
    bpy.ops.object.shade_smooth()
    return ob


def hide_models():
    for ob in bpy.context.scene.objects:
        if ob.type in ("MESH", "CURVE") and ob.name != "Sweep":
            ob.hide_render = True


def can():
    metal, s = material("Drawn aluminium", (0.66, 0.68, 0.71), 0.243)
    s.inputs["Metallic"].default_value = 0.94
    cut, _ = material("Scored seam", (0.057, 0.048, 0.045), 0.31)
    ink, s = material("Baked enamel", (0.6, 0.01, 0.01), 0.266)
    s.inputs["Metallic"].default_value = 0.32
    s.inputs["Coat Weight"].default_value = 0.32
    tex = ink.node_tree.nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(str(out / "wrap.png"))
    ink.node_tree.links.new(tex.outputs[0], s.inputs[0])

    def oval(name, x, y, z, w, h, d, m):
        pts = [
            (x + w * cos(tau * i / 96), y + h * sin(tau * i / 96), z) for i in range(97)
        ]
        return tube(name, pts, d, m)

    def end(z, fold):
        initial = set(bpy.context.scene.objects)
        lathe(
            "Double seam",
            [
                (2.68, -0.238),
                (2.764, -0.18),
                (2.793, -0.128),
                (2.796, -0.04),
                (2.763, 0),
                (2.68, 0),
                (2.646, -0.035),
                (2.618, -0.18),
                (2.53, -0.328),
                (2.447, -0.341),
                (2.338, -0.226),
                # Support the stamped detail during bending. A single fan
                # from rim to centre cuts through the score and pull tab.
                *[(2.21 * i / 10, -0.19) for i in range(10, 0, -1)],
                (0, -0.19),
            ],
            metal,
        )
        oval("Counter sink", 0, 0, -0.195, 2.489, 2.489, 0.021, cut).location.z = -0.143
        oval("Scored opening", 0, 1.005, -0.186, 1.078, 0.839, 0.021, cut)
        oval("Raised panel", 0, 0.995, -0.18, 0.957, 0.723, 0.033, metal)
        oval("Finger well", 0, -1.024, -0.193, 1.02, 0.919, 0.024, metal)
        # Solid tab with a rolled aperture and flattened nose.
        verts = []
        for i in range(96):
            a = tau * i / 96

            def signed(v):
                return (1 if v > 0 else -1) * abs(v) ** 0.71

            for w, h, center in [(0.842, 1.43, -0.391), (0.602, 0.548, -1.014)]:
                verts.append((w * signed(cos(a)), center + h * signed(sin(a)), -0.061))
        # Sample across the wide nose too, so it follows the lid under
        # the rivet instead of bridging across a dent.
        strips = 8 if runtime else 1
        rows = [
            tuple(a + (b - a) * j / strips for a, b in zip(outer, inner))
            for outer, inner in zip(verts[::2], verts[1::2])
            for j in range(strips + 1)
        ]
        tab = mesh(
            "Stay-on tab",
            rows,
            [
                (i + j, k + j, k + j + 1, i + j + 1)
                for i in range(0, len(rows), strips + 1)
                for k in [(i + strips + 1) % len(rows)]
                for j in range(strips)
            ],
            metal,
            False,
        )
        tab.modifiers.new("Thickness", "SOLIDIFY").thickness = 0.087
        bevel = tab.modifiers.new("Rounded tab", "BEVEL")
        bevel.width = 0.035
        bevel.segments = 4
        for offset in (0, 1):
            tube("Rolled tab", verts[offset::2] + [verts[offset]], 0.032, metal)
        sphere("Rivet", (0, 0, -0.053), (0.21, 0.21, 0.057), metal)
        oval("Rivet seam", 0, 0, -0.064, 0.23, 0.23, 0.021, cut)
        for obj in set(bpy.context.scene.objects) - initial:
            obj.location.z += z
            if fold:
                obj.rotation_euler.y = 0.025
                obj.location.x += 0.035
                obj.location.y += 0.035

    def body(fold):
        z = 3.09 if fold else 11.84
        lathe(
            "Recessed heel",
            [
                (0, 0.325),
                (1.72, 0.21),
                (2.09, 0.098),
                (2.23, 0.02),
                (2.34, 0),
                (2.409, 0.049),
                (2.46, 0.17),
                (2.51, 0.27),
                (2.68, 0.37),
                (2.85, 0.424),
            ],
            metal,
        )
        n = 72 if runtime else 168

        def path(a):
            p = [
                (2.839, 0.418),
                (3.036, 0.538),
                (3.17, 0.73),
                (3.27, 0.89),
                (3.3, 1.091),
            ]
            steps = 42 if runtime else 145
            for i in range(1, steps):
                t = i / steps
                r = 3.30
                h = 1.091 + t * 9.39
                if fold:
                    phase = (
                        t * 5.4
                        + 0.161 * cos(3 * a + 5 * t)
                        + 0.087 * sin(7 * a - 3 * t)
                    )
                    edge = 2 * abs(2 * (phase % 1) - 1) - 1
                    env = min(1, (1 - t) * 7, t * 7)
                    r += env * (
                        0.73 * edge
                        + 0.39 * cos(5 * a + 2.6 * t)
                        + 0.112 * sin(11 * a + phase)
                        + 0.187 * sin(3 * a - 8 * t)
                    )
                    h = (
                        0.69
                        + t * 1.72
                        + env
                        * (
                            0.17 * sin(3 * a + 4 * t)
                            + 0.12 * sin(2 * a - 14 * t)
                            + 0.075 * cos(7 * a + 4 * t)
                            - 0.096 * sin(phase * tau)
                        )
                    )
                p.append((r, h))
            if fold:
                for i in [2, 3, 4]:
                    p[i] = (p[i][0], 0.49 + 0.046 * i)
            p.extend(
                [
                    (3.291, z - 0.59 if fold else z - 1.305),
                    (3.248, z - 0.541 if fold else z - 1.209),
                    (3.19, z - 0.48 if fold else z - 1.066),
                    (2.823, z - 0.36 if fold else z - 0.538),
                    (2.724, z - 0.301 if fold else z - 0.38),
                    (2.697, z - 0.196),
                ]
            )
            return p

        can = turn("Printed wall", path, ink, n)
        layer = can.data.uv_layers.new()
        k = len(path(0))
        rings = path(0) if not fold else intact
        for poly in can.data.polygons:
            for l in poly.loop_indices:
                idx = can.data.loops[l].vertex_index
                u = idx // k / n
                if u > 0.5 or (u == 0.5 and poly.index // (k - 1) >= n // 2):
                    u -= 1
                layer.data[l].uv = (u + 0.5, (rings[idx % k][1] - 0.418) / 11.226)
        end(z, fold)
        return rings

    if runtime:
        tex.image.scale(2048, 1024)
        s.inputs["Coat Weight"].default_value = 0
    intact = body(False)
    if runtime:
        return export_shell("cola-can.glb")
    shot("studio", 860, 1100, (0, 0, 5.87), 14.45, 0.138)
    shot("detail", 1050, 760, (0, 0, 10.48), 8.36, 0.74)
    hide_models()
    body(True)
    shot("broken", 1100, 770, (0, 0, 1.51), 11.37, 0.49)


if model == "can":
    can()


def bottle():
    pet, s = material("Clear PET", (0.84, 0.966, 1), 0.072)
    s.inputs["Transmission Weight"].default_value = 0.97
    s.inputs["IOR"].default_value = 1.57
    blue, b = material("Aqua closure", (0.009, 0.34, 0.51), 0.31)
    b.inputs["Coat Weight"].default_value = 0.13
    neck, _ = material("Tamper ring", (0.013, 0.211, 0.339), 0.36)

    def closure(fold):
        z = 3.72 if fold else 7.35
        start = set(bpy.context.scene.objects)
        # Neck, tamper band and thread finish move together.
        lathe(
            "Transfer bead",
            [
                (0.55, -0.182),
                (0.74, -0.133),
                (0.763, -0.09),
                (0.754, -0.05),
                (0.58, -0.032),
                (0.58, 0.42),
                (0.51, 0.42),
                (0.51, -0.175),
            ],
            pet,
        )
        lathe(
            "Seal ring",
            [
                (0.565, 0.045),
                (0.654, 0.045),
                (0.672, 0.065),
                (0.676, 0.164),
                (0.666, 0.188),
                (0.57, 0.188),
            ],
            blue if runtime else neck,
        )

        def cap(a):
            r = 0.674 + 0.011 * cos(72 * a)
            return [
                (0.54, 0.214),
                (0.664, 0.214),
                (0.682, 0.233),
                (r, 0.266),
                (r, 0.724),
                (0.673, 0.753),
                (0.637, 0.792),
                (0.598, 0.801),
                (0.57, 0.791),
                (0.537, 0.787),
                (0, 0.787),
            ]

        turn("Knurled cap", cap, blue, 216 if runtime else 432)
        if fold:
            # Off-axis crush bends the shoulder. Keep neck and cap circular.
            angle = 0.62
            for ob in set(bpy.context.scene.objects) - start:
                ob.rotation_euler.y = angle
        for ob in set(bpy.context.scene.objects) - start:
            ob.location = (1.34 if fold else 0, 0, z)

    def section(a):
        # A short, broad 500 ml body. Six shallow grip ribs leave the wall upright
        # and the shoulder meets the unchanged neck finish.
        foot = (0.5 + 0.5 * cos(5 * a)) ** 1.55
        p = [
            (0, 0.39),
            (0.23, 0.35),
            (0.34, 0.32),
            (0.47, 0.35),
            (0.69, 0.406 - 0.19 * foot),
            (1.016, 0.375 - 0.354 * foot),
            (1.142, 0.374 - 0.374 * foot),
            (1.263, 0.391 - 0.366 * foot),
            (1.366, 0.444 - 0.334 * foot),
            (1.461, 0.498 - 0.283 * foot),
            (1.509, 0.584 - 0.176 * foot),
            (1.531, 0.694 - 0.112 * foot),
            (1.537, 0.803 - 0.032 * foot),
            (1.53, 0.877),
        ]
        for i in range(6):
            for dz, r in [
                (0.008, 1.529),
                (0.085, 1.514),
                (0.169, 1.462),
                (0.206, 1.452),
                (0.246, 1.462),
                (0.324, 1.511),
                (0.4, 1.53),
                (0.495, 1.542),
                (0.64, 1.544),
                (0.711, 1.537),
            ]:
                h = 0.879 + i * 0.68 + dz * 0.925
                wave = 0.05 * sin(3 * a + 0.48 * i) * sin(pi * (h - 0.88) / 4.08)
                p.append((r, h + wave))
        p.extend(
            (r, 4.97 + (h - 8.243) * 0.938)
            for r, h in [
                (1.511, 8.243),
                (1.436, 8.314),
                (1.429, 8.367),
                (1.516, 8.455),
                (1.55, 8.531),
                (1.55, 8.713),
                (1.527, 8.949),
                (1.448, 9.182),
                (1.346, 9.354),
                (1.206, 9.544),
                (0.94, 9.809),
                (0.752, 10.031),
                (0.61, 10.28),
                (0.564, 10.415),
                (0.559, 10.63),
            ]
        )
        return [(r + 0.111 * max(0, r - 0.56), h) for r, h in p]

    def shell(fold):
        ob = turn("Stretch blow moulding", section, pet, 80 if runtime else 160)
        if fold:
            for v in ob.data.vertices:
                x, y, h = v.co
                a = atan2(y, x)
                t = max(0, (h - 0.66) / 6.55)
                if t <= 0:
                    continue
                roof = max(0, (t - 0.73) / 0.27)
                envelope = min(1, t * 8, (1 - t) * 6)
                phase = (
                    t * 4.2 + 0.175 * cos(3 * a - 3 * t) + 0.18 * sin(2 * a + 6 * t)
                )
                ridge = 2 * abs(2 * (phase % 1) - 1) - 1
                width = 1 + envelope * (
                    0.241 * ridge
                    + 0.19 * cos(4 * a + 11 * t)
                    + 0.116 * sin(3 * a + 17 * t)
                    + 0.099 * cos(8 * a + phase)
                )
                shift = 1.34 * t**4 - 0.69 * sin(t * pi)
                v.co = (
                    shift + x * width * (1 - 0.19 * roof),
                    y * width,
                    0.66
                    + t * 2.94
                    - 0.58 * x * roof
                    + envelope
                    * (
                        0.185 * sin(3 * a + 11 * t)
                        + 0.096 * sin(phase * tau)
                        + 0.122 * cos(5 * a + 7 * t)
                    ),
                )
        if runtime:
            closure(False)
            return
        sub = ob.modifiers.new("Mould radii", "SUBSURF")
        sub.render_levels = 1
        ob.modifiers.new("Wall", "SOLIDIFY").thickness = 0.021
        closure(fold)

    if runtime:
        b.inputs["Coat Weight"].default_value = 0
        s.inputs["Transmission Weight"].default_value = 0.86
    shell(False)
    if runtime:
        return export_shell("plastic-bottle.glb")
    shot("studio", 730, 1000, (0, 0, 4.05), 10.4, 0.13)
    shot("detail", 940, 780, (0, 0, 6.42), 5.18, 0.24)
    hide_models()
    shell(True)
    shot("broken", 1010, 920, (0, 0, 2.1), 7.28, 0.49)


if model == "bottle":
    bottle()
