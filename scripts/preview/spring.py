"""The spring: a powder-coated suspension coil with a pigtail crown.

Run spring_poses.mjs first: it prints the mark and presses the game's coil.
Views: studio angle close crown side swatches flat cylinder wedge point, and flat-half or flat-release for the other
stages of a head. Pass a subset in VIEWS, a paint in PAINT.
SAMPLES=32 SCALE=100 /Applications/Blender.app/Contents/MacOS/Blender -b -t 8 \
  --factory-startup --python-exit-code 1 -P scripts/preview/spring.py
Append -- --export to bake the paint and write spring.glb to src/assets/models/.
"""

import json
import os
import sys
from math import pi
from pathlib import Path

import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
os.environ["MODEL"] = "spring"
from studio import material, mesh, out, scene, shot

views = os.getenv("VIEWS", "studio angle close crown side flat cylinder wedge point swatches").split()
data = json.loads((out / "poses.json").read_text())
UNIT = 14.8  # studio centimetres per scene unit
PER, TURNS, WIRE = data["perTurn"], data["turns"], data["wire"] / 2 * UNIT
BED = 0.008 * UNIT
paints = {
    "orange": (0.78, 0.115, 0.006),
    "blue": (0.006, 0.075, 0.42),
    "red": (0.5, 0.012, 0.01),
    "green": (0.012, 0.19, 0.05),
}
scene.cycles.shading_system = True


def studio(points):
    return np.array(points, float).reshape(-1, 3)[:, [0, 2, 1]] * (UNIT, -UNIT, UNIT)


def through(points, t):
    """Catmull-Rom through the simulated points, `t` in turns."""
    p = np.vstack([2 * points[0] - points[1], points, 2 * points[-1] - points[-2]])
    i = np.clip((t * PER).astype(int), 0, len(points) - 2)
    u = (t * PER - i)[:, None]
    a, b, c, d = p[i], p[i + 1], p[i + 2], p[i + 3]
    return b + 0.5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - d + u * (3 * (b - c) + d - a)))


def frames(line, t):
    """Outward and upward directions across the wire. The middle of the nearest full turn marks the inside."""
    tangent = np.gradient(line, t, axis=0)
    tangent /= np.linalg.norm(tangent, axis=1)[:, None]
    total = np.vstack([np.zeros(3), np.cumsum((line[1:] + line[:-1]) / 2 * np.diff(t)[:, None], axis=0)])
    start = np.clip(t - 0.5, 0, TURNS - 1)
    at = lambda s: np.stack([np.interp(s, t, total[:, k]) for k in range(3)], 1)
    outward = line - (at(start + 1) - at(start))
    outward -= (outward * tangent).sum(1)[:, None] * tangent
    outward /= np.linalg.norm(outward, axis=1)[:, None]
    return outward, np.cross(tangent, outward)


def coil(pose=None, detail=(180, 56)):
    steps, sides = round(TURNS * detail[0]), detail[1]
    # Extra rings round off the sheared ends.
    lip = np.array([0, 0.0005, 0.0015, 0.003])
    t = np.unique(np.concatenate([np.linspace(0, TURNS, steps + 1), lip, TURNS - lip]))
    curve = studio(data["curve"])
    rest = np.stack([np.interp(t * 96, np.arange(len(curve)), curve[:, k]) for k in range(3)], 1)
    line = rest + (0, 0, BED) if pose is None else through(studio(pose), t)
    left = np.minimum(t, TURNS - t)
    round_off = np.interp(left, lip, [0.9, 0.955, 0.985, 1])
    around = np.arange(sides) / sides * 2 * pi
    level = lambda a, b, x: np.clip((x - a) / (b - a), 0, 1) ** 2 * (3 - 2 * np.clip((x - a) / (b - a), 0, 1))
    across = np.cos(around)[None] * WIRE * round_off[:, None]
    upward = np.sin(around)[None] * WIRE * round_off[:, None]
    # The seats have ground a narrow flat on the crown and the foot.
    crown, foot = level(TURNS - 0.7, TURNS - 0.5, t), 1 - level(0.5, 0.68, t)
    upward = np.minimum(upward, WIRE * (1 - 0.045 * crown[:, None]))
    upward = np.maximum(upward, -WIRE * (1 - 0.045 * foot[:, None]))

    def sweep(path):
        out_, up = frames(path, t)
        return (path[:, None] + across[..., None] * out_[:, None] + upward[..., None] * up[:, None]).reshape(-1, 3)

    points, still = sweep(line), sweep(rest)
    points = np.vstack([points, line[0], line[-1]])
    still = np.vstack([still, rest[0], rest[-1]])
    wire = np.stack([np.repeat(t, sides), np.tile(np.cos(around), len(t)), np.tile(np.sin(around), len(t))], 1)
    k = (np.arange(len(t) - 1)[:, None] * sides + np.arange(sides)).ravel()
    j = (np.arange(len(t) - 1)[:, None] * sides + (np.arange(sides) + 1) % sides).ravel()
    faces = np.stack([k, j, j + sides, k + sides], 1).tolist()
    # Caps get their own vertices, so their bare steel does not bleed into the coat.
    first = len(points)
    ends = [np.arange(sides), np.arange(sides) + (len(t) - 1) * sides]
    points, still = (np.vstack([a, a[ends[0]], a[ends[1]]]) for a in (points, still))
    wire = np.vstack([wire, [[0, 0, 0], [TURNS, 0, 0]], wire[ends[0]], wire[ends[1]]])
    cut = np.arange(len(points)) >= len(t) * sides
    for end in (0, 1):
        ring = first + end * sides + np.arange(sides)
        centre = len(t) * sides + end
        for a, b in zip(ring, np.roll(ring, -1)):
            faces.append([centre, int(a), int(b)] if end else [centre, int(b), int(a)])
    obj = mesh("Coil", points.tolist(), faces, coat)
    for name, values in (("rest", still), ("wire", wire)):
        obj.data.attributes.new(name, "FLOAT_VECTOR", "POINT").data.foreach_set("vector", values.astype(np.float32).ravel())
    obj.data.attributes.new("cut", "FLOAT", "POINT").data.foreach_set("value", cut.astype(np.float32))
    obj.data.update()
    return obj


STRIPS, ATLAS = 4, (2048, 1024)


def unwrap(obj, detail):
    """Lay the wire out in strips, split along the inside of the coil, with the two sheared ends beside them."""
    sides = detail[1]
    wire = np.empty(len(obj.data.vertices) * 3, np.float32)
    obj.data.attributes["wire"].data.foreach_get("vector", wire)
    wire = wire.reshape(-1, 3)
    rings = (len(wire) - 2 - 2 * sides) // sides
    uv = np.empty((len(obj.data.loops), 2), np.float32)
    span, pad, gutter = TURNS / STRIPS, 8, 96
    for face in obj.data.polygons:
        corners = np.array(face.vertices)
        t = wire[corners, 0]
        if len(corners) == 4:
            strip = min(STRIPS - 1, int(t.mean() / span))
            side = (corners % sides / sides + 0.5) % 1
            if np.ptp(side) > 0.5:
                side[side < 0.5] += 1
            x = pad + (t / span - strip) * (ATLAS[0] - gutter - 2 * pad)
            y = strip * ATLAS[1] / STRIPS + pad + side * (ATLAS[1] / STRIPS - 2 * pad)
        else:
            end = int(corners[0]) - rings * sides
            offset = np.where(corners[:, None] >= rings * sides + 2, wire[corners, 1:], 0) * 38
            x = ATLAS[0] - gutter / 2 + offset[:, 0]
            y = 64 + end * 128 + offset[:, 1]
        uv[face.loop_start : face.loop_start + len(corners)] = np.stack([x / ATLAS[0], y / ATLAS[1]], 1)
    obj.data.uv_layers.new(name="Atlas").data.foreach_set("uv", uv.ravel())


def export():
    """Bake the coat from a fine coil and hang it on a light one that knows its place along the wire."""
    fine, light = (192, 96), (64, 24)
    source = coil(detail=fine)
    unwrap(source, fine)
    nodes, link = coat.node_tree.nodes, coat.node_tree.links.new
    script = next(n for n in nodes if n.type == "SCRIPT")
    # The workshop's lamps wash the studio orange out, so the game's coat is deeper.
    script.inputs["Paint"].default_value = (0.37, 0.041, 0.001, 1)
    surface, glow = nodes["Material Output"].inputs["Surface"], nodes.new("ShaderNodeEmission")
    principled, target = nodes["Principled BSDF"], nodes.new("ShaderNodeTexImage")
    pack = nodes.new("ShaderNodeCombineColor")
    pack.inputs[0].default_value = 1
    link(script.outputs["Roughness"], pack.inputs[1])
    link(script.outputs["Metallic"], pack.inputs[2])
    nodes.active = target
    bpy.ops.object.select_all(action="DESELECT")
    source.select_set(True)
    bpy.context.view_layer.objects.active = source
    scene.cycles.samples = 16
    maps = {}
    for name, output in (("Paint", script.outputs["Color"]), ("Surface", pack.outputs[0]), ("Relief", None)):
        image = target.image = bpy.data.images.new(name, *ATLAS, is_data=name != "Paint")
        if output:
            link(output, glow.inputs["Color"])
        link(glow.outputs[0] if output else principled.outputs[0], surface)
        bpy.ops.object.bake(type="EMIT" if output else "NORMAL", margin=8, margin_type="EXTEND")
        image.pack()
        maps[name] = image
    bpy.data.objects.remove(source)

    baked, shader = material("Powder coat, baked", (1, 1, 1), 1)
    nodes, link = baked.node_tree.nodes, baked.node_tree.links.new
    textures = {}
    for name, image in maps.items():
        textures[name] = nodes.new("ShaderNodeTexImage")
        textures[name].image = image
    link(textures["Paint"].outputs[0], shader.inputs["Base Color"])
    split = nodes.new("ShaderNodeSeparateColor")
    link(textures["Surface"].outputs[0], split.inputs[0])
    link(split.outputs[1], shader.inputs["Roughness"])
    link(split.outputs[2], shader.inputs["Metallic"])
    normal = nodes.new("ShaderNodeNormalMap")
    link(textures["Relief"].outputs[0], normal.inputs["Color"])
    link(normal.outputs[0], shader.inputs["Normal"])
    baked.use_backface_culling = True

    ob = coil(detail=light)
    unwrap(ob, light)
    ob.data.materials[0] = baked
    points, wire = (np.empty(len(ob.data.vertices) * 3, np.float32) for _ in range(2))
    ob.data.vertices.foreach_get("co", points)
    ob.data.vertices.foreach_set("co", points / UNIT)
    ob.data.attributes["wire"].data.foreach_get("vector", wire)
    # The exporter keeps attributes whose names start with an underscore.
    ob.data.attributes.new("_turn", "FLOAT", "POINT").data.foreach_set("value", wire[::3])
    ob.data.update()
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    path = Path(__file__).resolve().parents[2] / "src/assets/models/spring.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(path), use_selection=True, export_attributes=True, export_image_format="WEBP", export_image_quality=90
    )
    print("Exported", path.stat().st_size, "bytes")


def powder(paint):
    m, shader = material("Powder coat", paint, 0.3)
    nodes, link = m.node_tree.nodes, m.node_tree.links.new
    script = nodes.new("ShaderNodeScript")
    script.script = bpy.data.texts.load(str(Path(__file__).with_suffix(".osl")))
    script.update()
    script.inputs["Paint"].default_value = (*paint, 1)
    script.inputs["Turns"].default_value = TURNS
    script.inputs["Mark"].default_value = str(out / "mark.png")
    for name in ("rest", "wire", "cut"):
        field = nodes.new("ShaderNodeAttribute")
        field.attribute_name = name
        link(field.outputs["Fac" if name == "cut" else "Vector"], script.inputs[name.title()])
    for name, socket in (("Color", "Base Color"), ("Roughness", "Roughness"), ("Metallic", "Metallic"), ("Coat", "Coat Weight")):
        link(script.outputs[name], shader.inputs[socket])
    shader.inputs["Coat Roughness"].default_value = 0.12
    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = bump.inputs["Distance"].default_value = 1
    link(script.outputs["Height"], bump.inputs["Height"])
    link(bump.outputs[0], shader.inputs["Normal"])
    return m


def tool(head, gap):
    """The press head at its simulated height."""
    m, shader = material("Ground steel", (0.5, 0.52, 0.54), 0.27)
    shader.inputs["Metallic"].default_value = 1
    ram, gap = 0.138 * UNIT, gap * UNIT
    add = bpy.ops.mesh
    if head == "flat":
        add.primitive_cube_add(size=1, location=(0, 0, gap + 0.9))
        bpy.context.object.scale = (14, 8.5, 1.8)
    elif head == "wedge":
        high, half = 0.38 * UNIT, 0.225 * UNIT
        verts = [(x, y, z + gap) for y in (-half, half) for x, z in ((0, 0), (ram, high), (-ram, high))]
        mesh("Wedge", verts, [(0, 1, 2), (5, 4, 3), (0, 3, 4, 1), (1, 4, 5, 2), (2, 5, 3, 0)], m, smooth=False)
        add.primitive_cylinder_add(vertices=96, radius=ram, depth=12, location=(0, 0, gap + high + 6))
    elif head == "point":
        high = 0.42 * UNIT
        add.primitive_cone_add(vertices=96, radius1=0, radius2=ram, depth=high, location=(0, 0, gap + high / 2))
        bpy.context.object.data.materials.append(m)
        bpy.ops.object.shade_smooth_by_angle()
        add.primitive_cylinder_add(vertices=96, radius=ram, depth=12, location=(0, 0, gap + high + 6))
    else:
        add.primitive_cylinder_add(vertices=96, radius=ram, depth=16, location=(0, 0, gap + 8))
    ob = bpy.context.object
    ob.data.materials.append(m)
    if head != "flat":
        bpy.ops.object.shade_smooth_by_angle()
    bevel = ob.modifiers.new("Edge", "BEVEL")
    bevel.width, bevel.segments = 0.05, 3


coat = powder(paints[os.getenv("PAINT", "orange")])
fixed = set(scene.objects)


def clear():
    for ob in set(scene.objects) - fixed:
        bpy.data.objects.remove(ob)


if "--export" in sys.argv:
    export()
    sys.exit()

middle = 0.5 * 0.825 * UNIT
if {"studio", "angle", "close", "crown", "side"} & set(views):
    coil()
    for name, target, span, tilt in (
        ("studio", (0, 0, middle), 18.5, 0.3), ("angle", (0, 0, middle), 18.5, 0.72),
        ("close", (0, -3, 5.7), 6.2, 0.2), ("crown", (0, 0, 11.4), 8, 0.62), ("side", (0, 0, middle), 18.5, 0.05),
    ):
        if name in views:
            shot(name, 1200, 900, target, span, tilt)
    clear()
if "swatches" in views:
    for name, paint in paints.items():
        coat = powder(paint)
        coil()
        shot("paint-" + name, 700, 900, (0, 0, middle), 18.5, 0.3)
        clear()
    coat = powder(paints[os.getenv("PAINT", "orange")])
for head in ("flat", "cylinder", "wedge", "point"):
    for stage in ("full", "half", "release"):
        name = head if stage == "full" else f"{head}-{stage}"
        if name not in views:
            continue
        pose = data["heads"][head][stage]
        coil(pose["points"])
        if stage != "release":
            tool(head, pose["gap"])
        shot(name, 1200, 900, (0, 0, 4 if stage == "full" else middle), 17, 0.16 if head == "flat" else 0.3)
        clear()
