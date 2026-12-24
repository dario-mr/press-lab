"""Studio proposal for the rubber sphere: a solid moulded ball, 10 cm across.

Run ball_poses.mjs first: it draws the moulded mark and presses the ball in the
game. This file skins the same smooth surface onto those shapes. Views: studio
angle close section flat wedge cylinder point. Pass a subset in VIEWS.
SAMPLES=32 SCALE=100 /Applications/Blender.app/Contents/MacOS/Blender -b -t 8 \
  --factory-startup --python-exit-code 1 -P scripts/preview/ball.py
Append -- --export to bake the finish and write ball.glb to src/assets/models/.
"""

import json
import os
import sys
from math import pi, radians
from pathlib import Path

import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
os.environ["MODEL"] = "ball"
from studio import cam, material, mesh, out, scene, shot

views = os.getenv("VIEWS", "studio angle close section flat wedge cylinder point").split()
R = 5.0
UNIT = R / 0.3375  # catalogue radius
# The moulding axis leans so the parting line doesn't read as an equator.
lean, roll = radians(17), radians(-9)
c, s, cr, sr = np.cos(lean), np.sin(lean), np.cos(roll), np.sin(roll)
FRAME = np.array([[cr, 0, sr], [0, 1, 0], [-sr, 0, cr]]) @ np.array([[1, 0, 0], [0, c, -s], [0, s, c]])


def smooth_noise(x, seed):
    """Periodic 1D wobble along the parting line."""
    rand = np.random.default_rng(seed)
    return sum(np.sin(k * x + rand.uniform(0, 2 * pi)) / k**0.6 for k in range(3, 40, 4)) / 3


def relief():
    """Height in cm over longitude and latitude: parting line, trimmed gates and mark."""
    w, h = 8192, 4096
    lon = (np.arange(w) + 0.5) / w * 2 * pi - pi
    lat = (np.arange(h) + 0.5) / h * pi - pi / 2
    z = np.zeros((h, w), np.float32)
    y = lat[:, None] * R
    near = np.abs(y[:, 0]) < 0.4
    # Trimmed flash: a low, slightly uneven ridge with a tiny step between the halves.
    ridge = np.exp(-((y[near] - 0.008 * smooth_noise(lon, 2)) / 0.036) ** 2) * (0.021 + 0.005 * smooth_noise(lon, 5))
    z[near] += ridge + 0.007 * (y[near] > 0) * np.exp(-((y[near] / 0.16) ** 2))
    for at in (-0.62, 2.4):
        d = np.hypot((lon - at) * R, y[near])
        z[near] += 0.016 / (1 + np.exp((d - 0.15) / 0.012))
    # Moulded lettering, raised 0.35 mm, centred on the front of the upper half.
    image = bpy.data.images.load(str(out / "mark.png"))
    iw, ih = image.size
    mark = np.array(image.pixels[:], np.float32).reshape(ih, iw, 4)[..., 0]
    for step in (1, 2, 3, 4, 3, 2, 1):  # drafted sides
        for axis in (0, 1):
            mark = (2 * mark + np.roll(mark, step, axis) + np.roll(mark, -step, axis)) / 4
    width, middle = 5.6, radians(24)
    px = ((lon + pi / 2) * np.cos(middle) * R / width + 0.5) * iw
    py = ((lat - middle) * R / (width * ih / iw) + 0.5) * ih
    ix, iy = np.where((px >= 0) & (px < iw))[0], np.where((py >= 0) & (py < ih))[0]
    letters = np.zeros_like(z)
    letters[np.ix_(iy, ix)] = mark[np.ix_(py[iy].astype(int), px[ix].astype(int))]
    z += 0.035 * letters
    picture = bpy.data.images.new("Relief", w, h, float_buffer=True, is_data=True)
    rgba = np.ones((h, w, 4), np.float32)
    rgba[..., 0], rgba[..., 1], rgba[..., 2] = z, letters, 0
    picture.pixels.foreach_set(rgba.ravel())
    picture.pack()
    return picture


def rubber():
    m, shader = material("Red rubber", (0.3, 0.02, 0.014), 0.5)
    nodes, link = m.node_tree.nodes, m.node_tree.links.new

    def node(kind, **values):
        n = nodes.new("ShaderNode" + kind)
        for key, value in values.items():
            n.inputs[key].default_value = value
        return n

    def noise(scale, detail=3.0, stretch=(1, 1, 1)):
        n, move = node("TexNoise", Scale=scale, Detail=detail), node("Mapping", Scale=stretch)
        link(rest.outputs["Vector"], move.inputs[0])
        link(move.outputs[0], n.inputs["Vector"])
        return n.outputs[0]

    def ramp(value, a, b, lo=0.0, hi=1.0):
        n = node("MapRange", **{"From Min": a, "From Max": b, "To Min": lo, "To Max": hi})
        n.interpolation_type = "SMOOTHSTEP"
        link(value, n.inputs[0])
        return n.outputs[0]

    def math(op, a, b):
        n = nodes.new("ShaderNodeMath")
        n.operation = op
        for socket, v in zip(n.inputs, (a, b)):
            if isinstance(v, (int, float)):
                socket.default_value = v
            else:
                link(v, socket)
        return n.outputs[0]

    def mix(factor, a, b):
        n = nodes.new("ShaderNodeMix")
        n.data_type = "RGBA"
        link(factor, n.inputs[0])
        for socket, v in ((n.inputs[6], a), (n.inputs[7], b)):
            if isinstance(v, tuple):
                socket.default_value = (*v, 1)
            else:
                link(v, socket)
        return n.outputs[2]

    # Everything samples the undeformed ball, so the surface stretches with it.
    rest = nodes.new("ShaderNodeAttribute")
    rest.attribute_name = "rest"
    picture = nodes.new("ShaderNodeTexImage")
    picture.image, picture.interpolation = relief_map, "Cubic"
    split = nodes.new("ShaderNodeSeparateColor")
    link(picture.outputs[0], split.inputs[0])

    # Rubber blooms: a faint chalky film, thinner where hands have rubbed it.
    film = math("MULTIPLY", ramp(noise(0.33, 4), 0.38, 0.68), ramp(noise(2.6, 5), 0.25, 0.75, 0.55, 1))
    scuffs = math("MULTIPLY", ramp(noise(1.5, 6, (0.35, 1, 3.4)), 0.58, 0.74), ramp(noise(0.5, 2), 0.46, 0.64))
    color = mix(math("MULTIPLY", film, 0.24), (0.31, 0.017, 0.012), (0.47, 0.15, 0.12))
    color = mix(math("MULTIPLY", scuffs, 0.13), color, (0.5, 0.21, 0.17))
    color = mix(math("MULTIPLY", split.outputs[1], 0.12), color, (0.2, 0.012, 0.01))
    link(color, shader.inputs["Base Color"])
    rough = math("ADD", math("MULTIPLY", film, 0.13), math("MULTIPLY", scuffs, 0.12))
    link(math("ADD", rough, 0.49), shader.inputs["Roughness"])
    shader.inputs["Specular IOR Level"].default_value = 0.42

    # Fine satin grain from the mould wall.
    grain = math("ADD", math("MULTIPLY", noise(21, 2), 0.0062), math("MULTIPLY", noise(5, 2), 0.004))
    bump = node("Bump", Strength=1.0, Distance=1.0)
    link(math("ADD", split.outputs[0], grain), bump.inputs["Height"])
    link(bump.outputs[0], shader.inputs["Normal"])
    return m


def core_material():
    m, shader = material("Cut rubber", (0.42, 0.06, 0.042), 0.7)
    nodes, link = m.node_tree.nodes, m.node_tree.links.new
    where, grain = nodes.new("ShaderNodeTexCoord"), nodes.new("ShaderNodeTexNoise")
    grain.inputs["Scale"].default_value, grain.inputs["Detail"].default_value = 7, 5
    drag = nodes.new("ShaderNodeMapping")  # knife strokes
    drag.inputs["Scale"].default_value = (0.7, 0.7, 1.6)
    link(where.outputs["Object"], drag.inputs[0])
    link(drag.outputs[0], grain.inputs["Vector"])
    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Distance"].default_value = 0.012
    link(grain.outputs[0], bump.inputs["Height"])
    link(bump.outputs[0], shader.inputs["Normal"])
    return m


def skin(points, cage, pose):
    """The game's bindRubberToy: a local affine fit to nearby contact vertices."""
    size = np.ptp(cage[:, 2]) * 0.17
    result = np.empty_like(points)
    for i in range(0, len(points), 4000):
        d = np.ones((len(points[i : i + 4000]), len(cage), 4))
        d[..., :3] = (cage[None] - points[i : i + 4000, None]) / size
        w = np.exp(1 - (d**2).sum(-1))
        w[w < 1e-6] = 0
        inverse = np.linalg.inv(np.einsum("ij,ija,ijb->iab", w, d, d))
        result[i : i + 4000] = np.einsum("ij,ija,ia,jb->ib", w, d, inverse[:, 3], pose)
    return result


def ball(pose=None, wedge=0.0, detail=(512, 256)):
    """A ball in its simulated shape. `wedge` leaves out that much longitude at the front right and caps the cut."""
    m, n = detail
    # The seam sits behind the ball, or on the cut.
    start = radians(-58) + wedge / 2 if wedge else pi / 2
    lon = np.linspace(start, start + 2 * pi - wedge, m + 1)
    lat = np.linspace(-pi / 2, pi / 2, n + 1)
    a, b = np.meshgrid(lon, lat)
    local = np.stack([np.cos(b) * np.cos(a), np.cos(b) * np.sin(a), np.sin(b)], -1).reshape(-1, 3) * R
    rest = local @ FRAME.T
    k = np.arange(n * (m + 1)).reshape(n, m + 1)[:, :-1].ravel()
    faces = np.stack([k, k + 1, k + m + 2, k + m + 1], 1).tolist()
    faces = [f[:1] + f[2:] if i < m else f[:3] if i >= (n - 1) * m else f for i, f in enumerate(faces)]
    points = rest
    if pose:
        head, name = pose
        data = json.loads((out / f"pose-{head}.json").read_text())
        load = lambda flat: np.array(flat).reshape(-1, 3)[:, [0, 2, 1]] * (UNIT, -UNIT, UNIT)
        points = skin(rest, load(data["rest"]), load(data["poses"][name]))
        points[:, 2] = np.maximum(points[:, 2], 0.012 * UNIT)
        if head == "flat":
            points[:, 2] = np.minimum(points[:, 2], data["gaps"][name] * UNIT)
        points[:, 2] -= 0.012 * UNIT
    else:
        points = rest + (0, 0, R)
    obj = mesh("Ball", points.tolist(), faces, skin_material)
    obj.data.attributes.new("rest", "FLOAT_VECTOR", "POINT").data.foreach_set("vector", rest.astype(np.float32).ravel())
    u = (a.ravel() + pi) / (2 * pi)
    corners = np.concatenate(faces)
    # The studio map repeats around the ball. The baked one starts at the seam.
    for name, shift in (("Studio", 0), ("Baked", u.min())):
        uv = np.stack([u - shift, b.ravel() / pi + 0.5], -1)
        obj.data.uv_layers.new(name=name).data.foreach_set("uv", uv[corners].astype(np.float32).ravel())
    if wedge:
        for column in (0, m):
            ring = np.arange(n + 1) * (m + 1) + column
            cap = [(0, 0, R), *points[ring].tolist()]
            tris = [(0, i + 1, i + 2) if column else (0, i + 2, i + 1) for i in range(n)]
            mesh("Cut", cap, tris, cut_material, smooth=False)
    return obj


def steel():
    m, shader = material("Ground steel", (0.5, 0.52, 0.54), 0.27)
    shader.inputs["Metallic"].default_value = 1
    return m


def tool(head, name):
    """The press head at its simulated height."""
    gap = (json.loads((out / f"pose-{head}.json").read_text())["gaps"][name] - 0.012) * UNIT
    m, ram = steel(), 0.138 * UNIT
    if head == "flat":
        bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, gap + 0.9))
        bpy.context.object.scale = (14, 8.5, 1.8)
    elif head == "wedge":
        high, half = 0.38 * UNIT, 0.225 * UNIT
        verts = [(x, y, z + gap) for y in (-half, half) for x, z in ((0, 0), (ram, high), (-ram, high))]
        mesh("Wedge", verts, [(0, 1, 2), (5, 4, 3), (0, 3, 4, 1), (1, 4, 5, 2), (2, 5, 3, 0)], m, smooth=False)
        bpy.ops.mesh.primitive_cylinder_add(vertices=96, radius=ram, depth=8, location=(0, 0, gap + high + 4))
    elif head == "point":
        high = 0.42 * UNIT
        bpy.ops.mesh.primitive_cone_add(vertices=96, radius1=0, radius2=ram, depth=high, location=(0, 0, gap + high / 2))
        bpy.context.object.data.materials.append(m)
        bpy.ops.object.shade_smooth_by_angle()
        bpy.ops.mesh.primitive_cylinder_add(vertices=96, radius=ram, depth=8, location=(0, 0, gap + high + 4))
    else:
        bpy.ops.mesh.primitive_cylinder_add(vertices=96, radius=ram, depth=12, location=(0, 0, gap + 6))
    ob = bpy.context.object
    ob.data.materials.append(m)
    if head != "flat":
        bpy.ops.object.shade_smooth_by_angle()
    bevel = ob.modifiers.new("Edge", "BEVEL")
    bevel.width, bevel.segments = 0.05, 3


relief_map = relief()
skin_material = rubber()
cut_material = core_material()
fixed = set(scene.objects)


def clear():
    for ob in set(scene.objects) - fixed:
        bpy.data.objects.remove(ob)


def export():
    """Bake colour, relief and roughness onto the ball's own longitude and latitude."""
    ob = ball(detail=(64, 32))
    ob.location.z = -R
    layers = ob.data.uv_layers
    layers.active = layers["Baked"]
    baked, shader = material("Moulded rubber", (1, 1, 1), 1)
    nodes, link = baked.node_tree.nodes, baked.node_tree.links.new
    target = skin_material.node_tree.nodes.new("ShaderNodeTexImage")
    skin_material.node_tree.nodes.active = target
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    scene.cycles.samples = 1
    maps = {}
    for kind, width in (("DIFFUSE", 2048), ("NORMAL", 4096), ("ROUGHNESS", 1024)):
        image = bpy.data.images.new(kind.title(), width, width // 2, is_data=kind != "DIFFUSE")
        target.image = image
        bpy.ops.object.bake(type=kind, pass_filter={"COLOR"} if kind == "DIFFUSE" else set(), margin=48, margin_type="EXTEND")
        image.pack()
        node = maps[kind] = nodes.new("ShaderNodeTexImage")
        node.image = image
    # The workshop lamps are far brighter than the studio's.
    shade = nodes.new("ShaderNodeMix")
    shade.data_type, shade.blend_type = "RGBA", "MULTIPLY"
    shade.inputs[0].default_value = 1
    shade.inputs[7].default_value = (0.46, 0.48, 0.38, 1)
    link(maps["DIFFUSE"].outputs[0], shade.inputs[6])
    link(shade.outputs[2], shader.inputs["Base Color"])
    split = nodes.new("ShaderNodeSeparateColor")
    link(maps["ROUGHNESS"].outputs[0], split.inputs[0])
    link(split.outputs[1], shader.inputs["Roughness"])
    normal = nodes.new("ShaderNodeNormalMap")
    link(maps["NORMAL"].outputs[0], normal.inputs["Color"])
    link(normal.outputs[0], shader.inputs["Normal"])
    baked.use_backface_culling = True
    ob.data.materials[0] = baked
    layers.remove(layers["Studio"])
    ob.data.attributes.remove(ob.data.attributes["rest"])
    path = Path(__file__).resolve().parents[2] / "src/assets/models/ball.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(path), use_selection=True, export_image_format="WEBP", export_image_quality=82
    )
    print("Exported", path.stat().st_size, "bytes")


if "--export" in sys.argv:
    export()
    sys.exit()

if {"studio", "angle", "close"} & set(views):
    ball()
    if "studio" in views:
        shot("studio", 1200, 900, (0, 0, 4.9), 14.6, 0.3)
    if "angle" in views:
        shot("angle", 1200, 900, (0, 0, 4.7), 14.6, 0.72)
    if "close" in views:
        shot("close", 1200, 900, (0.25, -4.4, 5.9), 6.4, 0.32)
    clear()
if "section" in views:
    ball(wedge=pi)
    shot("section", 1200, 900, (0, 0, 4.9), 14.6, 0.36)
    clear()
for head in ("flat", "wedge", "cylinder", "point"):
    if head in views:
        ball((head, "full"))
        tool(head, "full")
        shot(head, 1200, 900, (0, 0, 3.6), 15.6, 0.16 if head == "flat" else 0.42)
        clear()
