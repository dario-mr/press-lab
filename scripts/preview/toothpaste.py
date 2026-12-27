"""Toothpaste studio study. Requires rsvg-convert. Units are centimetres. Append -- --export for the game asset.
100 ml laminate, 35 mm diameter by 150 mm:
https://www.mbk-verpackungen.de/en/cosmetics/tubes?file=files%2Fuserdata%2Fdownloads%2Fen%2FSize-chart-Laminatetubes.pdf
"""

import os
import subprocess
import sys
from math import cos, pi, sin, sqrt, tau
from pathlib import Path

import bpy
from mathutils import Vector

os.environ["MODEL"] = "toothpaste"
sys.path.insert(0, str(Path(__file__).parent))
from studio import aim, cam, material, mesh, out, scene, turn

# The print wraps under the tube. Keep the seal and the shoulder free of ink.
export = "--export" in sys.argv
art = """
<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="1100" viewBox="0 0 1500 1100">
<rect width="1500" height="1100" fill="#f3faff"/>
<defs>
 <linearGradient id="sea" x2="95%" y2="30%">
 <stop stop-color="#081e61"/><stop offset=".68" stop-color="#0744b3"/>
 <stop offset="1" stop-color="#019dc1"/></linearGradient>
</defs>
<path fill="url(#sea)" d="M92 0H1420V1100H92Z"/>
<path fill="#18dfc0" d="M92 500 Q400 679 929 472 T1420 305V0H92Z"/>
<path fill="white" d="M92 455 Q426 626 905 451 T1420 268V0H92Z"/>
<path fill="#16dec6" d="M92 1020 Q400 860 910 902 Q1240 944 1420 486V1100H92Z"/>
<path fill="white" d="M92 1032 Q400 864 910 923 Q1240 970 1420 579V1100H92Z"/>
<g font-family="Arial, sans-serif" font-weight="bold">
<g transform="translate(215 790) skewX(-12)">
<text font-size="254" letter-spacing="-13" fill="white">Brisk</text>
<path fill="#36ffce" d="M615 -115 Q624 -209 770 -227 Q742 -75 629 -97 L720 -191Z"/>
<path fill="white" d="M621 -79 Q720 -82 730 0 Q647 -3 621 -79"/>
</g>
<text x="313" y="855" font-size="37" letter-spacing="9" fill="#8affee">POLAR MINT</text>
<rect x="1080" y="590" width="270" height="66" rx="10" fill="#062451"/>
<text x="1215" y="641" font-size="46" text-anchor="middle" fill="#8affee">PRESS LAB</text>
<text x="1215" y="713" font-size="36" text-anchor="middle" fill="white">100 ml</text>
<text x="205" y="355" font-size="50" fill="#073b99">Brisk</text>
<text x="205" y="397" font-size="24" letter-spacing="4" fill="#073b99">POLAR MINT</text>
<path stroke="#08b99d" stroke-width="4" d="M470 330v80"/>
<text x="510" y="370" font-size="30" fill="#073b99">PRESS LAB</text>
<rect x="25" y="465" width="55" height="55" fill="#082459"/>
</g></svg>
"""
label = out / "print.png"
subprocess.run(["rsvg-convert", "-o", label], input=art.encode(), check=True)
film, shader = material("Printed laminate", (1, 1, 1), 0.32)
tex = film.node_tree.nodes.new("ShaderNodeTexImage")
tex.image = bpy.data.images.load(str(label))
film.node_tree.links.new(tex.outputs["Color"], shader.inputs["Base Color"])
white, _ = material("Polyethylene", (0.86, 0.91, 0.96), 0.31)
cream, _ = material("Paste", (0.91, 0.98, 1), 0.21)
gel, _ = material("Mint gel", (0.008, 0.65, 0.49), 0.18)
blue, _ = material("Blue gel", (0.008, 0.17, 0.76), 0.2)
height = 1.75
n = 40 if export else 128


def smooth(t):
    t = min(1, max(0, t))
    return t * t * (3 - 2 * t)


def section(x, a, pressed):
    # Approximate constant perimeter as the round section opens into the seam.
    t = smooth((x + 6.8) / 10)
    dent = pressed * smooth((x + 6.8) / 2) * smooth((7.5 - x) / 3.7)
    h = (0.055 + 1.695 * t) * (1 - 0.86 * dent)
    if x < -6.8:
        h += 0.012 * cos(20 * pi * x)
    w = sqrt(max(0, 4 * height**2 - 3 * h * h)) - height + h
    # Invert Ramanujan's ellipse circumference approximation numerically.
    for _ in range(5):
        w += (2 * height - (3 * (w + h) - sqrt((3 * w + h) * (w + 3 * h)))) * 0.76
    fold = dent * 0.085 * sin(6 * x + 4 * cos(a)) * cos(a) ** 4
    z = height - (height - h) * (0.88 + 0.12 * dent)
    return (x, -(w + fold) * cos(a), z + h * sin(a))


xs = [-7.5 + i * 0.01 for i in range(70)] + [-6.8 + i * 14.3 / 160 for i in range(161)]
if export:
    xs = [-7.5 + i * 0.025 for i in range(28)] + [
        -6.8 + i * 14.3 / 42 for i in range(43)
    ]
angles = [tau * i / n - pi / 2 for i in range(n)]
faces = [
    (i * n + j, (i + 1) * n + j, (i + 1) * n + (j + 1) % n, i * n + (j + 1) % n)
    for i in range(len(xs) - 1)
    for j in range(n)
]
body = mesh(
    "Heat sealed sleeve", [section(x, a, 0) for x in xs for a in angles], faces, film
)
uv = body.data.uv_layers.new()
for p in body.data.polygons:
    i, j = divmod(p.index, n)
    for k, (u, v) in zip(
        p.loop_indices, [(i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1)]
    ):
        uv.data[k].uv = ((xs[u] + 7.5) / 15, v / n)
if not export:
    body.modifiers.new("Laminate", "SOLIDIFY").thickness = 0.023


def axial(name, profile, mat):
    obj = turn(name, lambda _: profile, mat, n=48 if export else 160)
    obj.rotation_euler.y = pi / 2
    obj.location.z = height
    return obj


axial(
    "Shoulder and bore",
    [
        (1.72, 7.44),
        (1.75, 7.5),
        (1.73, 7.56),
        (0.83, 7.94),
        (0.76, 8),
        (0.76, 8.07),
        (0.61, 8.08),
        (0.59, 8.12),
        (0.59, 9.12),
        (0.56, 9.16),
        (0.415, 9.16),
        (0.39, 9.13),
        (0.39, 7.5),
    ],
    white,
)
lip = axial(
    "Paste at lip",
    [(0.39, 8.15), (0.39, 9.07), (0.36, 9.11), (0.22, 9.135), (0, 9.14)],
    cream,
)
lip.data.materials.append(gel)
lip.data.materials.append(blue)
for p in lip.data.polygons:
    j = (p.index // 4) * 160 // (48 if export else 160) % 80
    if p.index % 4 != 3:
        p.material_index = 1 if j < 15 else 2 if 20 <= j < 29 else 0

thread = []
steps = 108 if export else 384
for i in range(steps + 1):
    a = tau * 3 * i / steps
    for dx, r in [(-0.08, 0.58), (-0.035, 0.681), (0.035, 0.681), (0.08, 0.58)]:
        thread.append((8.23 + 0.245 * a / tau + dx, r * cos(a), height + r * sin(a)))
mesh(
    "Screw thread",
    thread,
    [(j, j + 4, j + 5, j + 1) for j in range(len(thread) - 4) if j % 4 != 3],
    white,
)


if export:
    bpy.ops.object.select_all(action="DESELECT")
    for obj in scene.objects:
        if obj.type != "MESH" or obj.name == "Sweep":
            continue
        if not obj.data.uv_layers:
            obj.data.uv_layers.new()
        obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=str(out.parents[1] / "src/assets/models/toothpaste.glb"),
        use_selection=True,
        export_yup=True,
        export_format="GLB",
    )
    sys.exit(0)


def view(name, target, offset, width=1200, pixels=600):
    cam.location = Vector(target) + Vector(offset)
    aim(cam, target)
    cam.data.lens = 70
    scene.render.resolution_x, scene.render.resolution_y = width, pixels
    scene.render.filepath = str(out / (name + ".png"))
    bpy.ops.render.render(write_still=True)


view("hero", (0.6, 0, 1.65), (17, -30, 14))
view("profile", (0.8, 0, 1.75), (0, -38, 3))
view("nozzle", (8, 0, 1.75), (7, -5, 3), 900, 720)
# Expose the filling along the centre plane for the studio cutaway.
body.hide_render = True
half = mesh(
    "Section",
    [v.co for v in body.data.vertices],
    [f for i, f in enumerate(faces) if i % n >= n // 2],
    white,
)
half.modifiers.new("Cut edge", "SOLIDIFY").thickness = 0.045
core = mesh(
    "Filling",
    [
        (x, 0, section(x, a, 0)[2] + d)
        for x in xs[70:]
        for a, d in [(-pi / 2, 0.045), (pi / 2, -0.045)]
    ],
    [(i, i + 2, i + 3, i + 1) for i in range(0, 2 * (len(xs) - 71), 2)],
    cream,
)
view("section", (0.8, 0, 1.75), (9, -36, 8))
half.hide_render = core.hide_render = lip.hide_render = True
body.hide_render = False

# Illustrative stroke, independent of the runtime solver.
for i, v in enumerate(body.data.vertices):
    v.co = section(xs[i // n], angles[i % n], 1)


def path(t):
    return Vector(
        (
            8.94 + 5 * t,
            -3 * t * t + 0.48 * sin(tau * t) * smooth(t / 0.25),
            0.4 + 1.35 * (1 - smooth(t / 0.58)),
        )
    )


verts = []
for i in range(121):
    t = i / 120
    tangent = (path(t + 0.001) - path(t - 0.001)).normalized()
    side = Vector((0, 0, 1)).cross(tangent).normalized()
    up = tangent.cross(side)
    for a in angles:
        radius = (
            0.394 * (1 - 0.999 * smooth((t - 0.93) / 0.07)) * (1 + 0.035 * cos(6 * a))
        )
        b = a + 1.9 * t
        verts.append(path(t) + radius * (cos(b) * side + sin(b) * up))
ribbon = mesh("Striped extrusion", verts, [f[::-1] for f in faces[: 120 * n]], cream)
ribbon.data.materials.append(gel)
ribbon.data.materials.append(blue)
for p in ribbon.data.polygons:
    j = p.index % 64
    p.material_index = 1 if j < 12 else 2 if 16 <= j < 23 else 0
view("squeezed", (3.7, 0, 1), (12, -40, 25))
