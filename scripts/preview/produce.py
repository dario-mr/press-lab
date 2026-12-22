"""Apple study. Set MODEL to apple."""

import os
import sys
from math import atan2, cos, exp, pi, sin
from pathlib import Path

import bpy

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

from studio import (
    ground,
    lathe,
    material,
    mesh,
    model,
    out,
    rng,
    shot,
    speckle,
    tau,
    tube,
    turn,
)

def sphere(name, pos, scale, mat):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=36, ring_count=18, location=pos)
    ob = bpy.context.object
    ob.name = name
    ob.scale = scale
    ob.data.materials.append(mat)
    bpy.ops.object.shade_smooth()
    return ob


def apple():
    skin, s = material("Carmine blush", (0.39, 0.012, 0.008), 0.318)
    s.inputs["Coat Weight"].default_value = 0.22
    s.inputs["Coat Roughness"].default_value = 0.26
    nodes = skin.node_tree.nodes
    link = skin.node_tree.links.new

    def noise(scale, freq):
        v = nodes.new("ShaderNodeVectorMath")
        v.operation = "MULTIPLY"
        link(nodes.new("ShaderNodeTexCoord").outputs["Object"], v.inputs[0])
        v.inputs[1].default_value = scale
        n = nodes.new("ShaderNodeTexNoise")
        n.inputs["Scale"].default_value = freq
        n.inputs["Detail"].default_value = 3.6
        link(v.outputs[0], n.inputs[0])
        return n.outputs[0]

    def blend(a, b, f):
        m = nodes.new("ShaderNodeMixRGB")
        for src, target in zip((f, a, b), m.inputs):
            if isinstance(src, float):
                target.default_value = src
            elif isinstance(src, tuple):
                target.default_value = (*src, 1)
            else:
                link(src, target)
        return m.outputs[0]

    def ramp(src, entries):
        node = nodes.new("ShaderNodeValToRGB")
        link(src, node.inputs[0])
        cr = node.color_ramp
        cr.elements.remove(cr.elements[1])
        for i, (pos, c) in enumerate(entries):
            el = cr.elements.new(pos) if i else cr.elements[0]
            el.position = pos
            el.color = (*c, 1)
        return node.outputs[0]

    blush = noise((1, 1, 0.48), 0.58)
    stripe = noise((1, 1, 0.145), 3.7)
    pores = noise((1, 1, 1), 20)
    color = ramp(
        blend(blush, stripe, 0.41),
        [
            (0.29, (0.115, 0.002, 0.006)),
            (0.47, (0.39, 0.006, 0.009)),
            (0.56, (0.64, 0.019, 0.008)),
            (0.61, (0.77, 0.112, 0.009)),
            (0.72, (0.91, 0.54, 0.07)),
        ],
    )
    dots = ramp(pores, [(0.664, (0, 0, 0)), (0.73, (0.83, 0.83, 0.83))])
    link(blend(color, (0.95, 0.61, 0.29), dots), s.inputs[0])
    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Distance"].default_value = 0.008
    bump.inputs["Strength"].default_value = 0.29
    link(pores, bump.inputs["Height"])
    link(bump.outputs[0], s.inputs["Normal"])
    flesh, fs = material("Fresh apple", (0.88, 0.77, 0.44), 0.36)
    fs.inputs["Subsurface Weight"].default_value = 0.078
    speckle(flesh, (0.87, 0.765, 0.482), (0.78, 0.63, 0.39), 12, 0.51)
    heart, _ = material("Core", (0.76, 0.625, 0.36), 0.46)
    cavity, _ = material("Carpel", (0.26, 0.133, 0.046), 0.44)
    seed, _ = material("Pip", (0.052, 0.012, 0.004), 0.21)
    bark, _ = material("Woody stalk", (0.12, 0.044, 0.009), 0.66)
    speckle(bark, (0.165, 0.063, 0.014), (0.045, 0.018, 0.006), 7, 0.47)

    def profile(a):
        row = []
        for j in range(97):
            t = pi * (j / 96 - 0.5)
            u = sin(t)
            r = 3.83 * cos(t) * (1 + 0.123 * u + 0.123 * u * u)
            lobe = cos(5 * a + 0.11 * u) + 0.33 * sin(3 * a + 0.25)
            z = (
                3.17
                + 3.68 * u
                + (0.98 if u < 0 else -1.32) * exp(-((r / 1.16) ** 2))
                + lobe * (0.04 + 0.115 * u**4) * min(1, r)
            )
            r *= 1 + 0.017 * lobe + 0.014 * sin(a + 0.7) * u
            row.append((r, z))
        return row

    def stalk(x, y):
        tube(
            "Stem",
            [
                (x, y, 5.46),
                (x - 0.08, y, 6.1),
                (x - 0.37, y + 0.05, 6.96),
                (x - 0.57, y + 0.09, 7.44),
            ],
            0.112,
            bark,
            True,
        )
        sphere("Stem tip", (x - 0.57, y + 0.09, 7.44), (0.128, 0.128, 0.088), bark)

    ground(turn("Orchard apple", profile, skin, 192), 0, 0)
    stalk(0, 0)
    shot("studio", 960, 860, (0, 0, 3.54), 10.18, 0.185)
    for o in list(bpy.context.scene.objects):
        if o.name.startswith(("Orchard", "Stem")):
            o.hide_render = True

    # Keep both halves planar. Surface variation comes from the fine
    # Cartesian noise in the flesh material, never from radial mesh edges.
    def split(x, y, spin, arc):
        obs = set(bpy.context.scene.objects)
        n = 96
        rows = [profile(pi / 2 + arc * i / n) for i in range(n + 1)]
        k = len(rows[0])
        vertices = [
            (r * cos(arc * i / n), r * sin(arc * i / n), z)
            for i, row in enumerate(rows)
            for r, z in row
        ]
        faces = [
            (i * k + j, (i + 1) * k + j, (i + 1) * k + j + 1, i * k + j + 1)
            for i in range(n)
            for j in range(k - 1)
        ]
        mesh("Peel", vertices, faces, skin)
        for side in [0, 1]:
            a = side * arc
            # Three nested outlines describe peel, flesh and the soft core.
            vs = []
            faces = []
            for band in range(3):
                for j, (r, z) in enumerate(rows[n * side]):
                    if band == 1:
                        r *= 0.981
                        z = 3.15 + (z - 3.15) * 0.979
                    elif band == 2:
                        t = pi * j / (k - 1)
                        r = 1.14 * sin(t) ** 2 * (1 + 0.057 * sin(7 * t))
                        z = 3.03 - 2.4 * cos(t)
                    vs.append((r * cos(a), r * sin(a), z))
                    if band and j:
                        i = band * k + j
                        q = (i - k - 1, i - k, i, i - 1)
                        faces.append(q if side else q[::-1])
            core = tuple(range(2 * k, 3 * k))
            faces.append(core if side else core[::-1])
            cap = mesh("Broken flesh", vs, faces, flesh, False)
            cap.data.materials.append(skin)
            cap.data.materials.append(heart)
            for polygon in cap.data.polygons[: k - 1]:
                polygon.material_index = 1
            cap.data.polygons[-1].material_index = 2
        for sign in (-1, 1):
            if arc < 3 and sign < 0:
                continue
            socket = sphere(
                "Seed chamber", (sign * 0.62, -0.062, 3.25), (0.31, 0.094, 0.72), cavity
            )
            socket.rotation_euler.y = sign * 0.23
            pip = sphere(
                "Pip", (sign * 0.65, -0.162, 3.16), (0.208, 0.127, 0.445), seed
            )
            for v in pip.data.vertices:
                v.co.x *= 1 - 0.4 * v.co.z
            pip.rotation_euler.y = sign * 0.35
        if arc > 3:
            stalk(0, 0.15)
        root = bpy.data.objects.new("Section", None)
        for ob in set(bpy.context.scene.objects) - obs:
            ob.parent = root
        bpy.context.scene.collection.objects.link(root)
        root.rotation_euler = (-0.2, 0, spin)
        root.location = (x, y, 0.18 if arc > 3 else 0.05)

    split(-2.51, 0.1, 0.34, pi)
    split(3.69, -1.23, 0.89, 2.88)
    for i in range(3):
        sphere(
            "Loose seed",
            (-2.10 + i * 0.91, -2.99 - 0.50 * sin(i * 2), 0.12),
            (0.18, 0.37, 0.12),
            seed,
        ).rotation_euler.z = i * 1.41 - 0.8
    juice, js = material("Juice", (0.97, 0.83, 0.44), 0.089)
    js.inputs["Transmission Weight"].default_value = 0.86
    js.inputs["IOR"].default_value = 1.35
    for i in range(24):
        r = rng.uniform(0.034, 0.15)
        sphere(
            "Bead",
            (rng.uniform(-5.3, 0.81), rng.uniform(-3.78, -1.89), 0.016),
            (r, r * 0.87, r * 0.49),
            juice,
        )
    shot("broken", 1240, 880, (0, 0, 3.15), 16.7, 0.37)


if model == "apple":
    apple()
