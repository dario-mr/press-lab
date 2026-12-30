"""Paint tubes studio studies. Requires rsvg-convert. One Blender unit is 1 cm.

Three 40 ml aluminium tubes of oil paint, 28 mm across, with original labels. Their proportions were measured on:
https://commons.wikimedia.org/wiki/File:Black_and_white_oil_paint_tubes_2.jpg (body 3.4 diameters long, crimp 1.45 wide)
https://commons.wikimedia.org/wiki/File:Dioxazine_PV23_Oil_Colour.jpg (nozzle .42 of the body, shoulder .21 deep)
and the resting pose, the bare metal, the folded end and the way the paint lies on:
https://commons.wikimedia.org/wiki/File:Black_and_white_oil_paint_tubes_1.jpg
https://commons.wikimedia.org/wiki/File:Cadmium_red_pale_oil_paint_1.jpg
https://commons.wikimedia.org/wiki/File:Farbtube_mit_Farbe_(15595404648).jpg
No photograph, brand or texture from them is used here.

It renders to .previews/paint-tubes/. Set SAMPLES and SCALE for quick proofs, and VIEW to a few of the names at the bottom.
Append `-- --export` to rebuild the one tube that the game uses for all three colours, with their labels side by side in its texture.
"""
import os
import subprocess
import sys
from math import cos, pi, radians, sin, tau
from pathlib import Path

import bmesh
import bpy
import numpy as np
import openvdb
from mathutils import Matrix, Vector

os.environ['MODEL'] = 'paint-tubes'
sys.path.insert(0, str(Path(__file__).parent))
from nodes import Nodes
from studio import aim, cam, lathe, mesh, out, scene

views = os.getenv('VIEW', '').split()

# ---- The tube as a grid of points: rows from the crimp to the mouth, columns around from the top -------------------------

RADIUS, LENGTH = 1.4, 9.6
SHOULDER, MOUTH, NECK, BORE = .62, 1.0, .53, .41
AROUND, BODY, CONE, SPOUT = 96, 81, 8, 9
ROWS = BODY + CONE + SPOUT
FOLD = .5
# The game's cylinder head, at the toothpaste tube's scale of .09 units to the centimetre.
PUNCH = .138 / .09


def smooth(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def ring(half_height):
    """An ellipse with the perimeter of the round tube, as equal steps of (across, up) from the top."""
    a = np.linspace(0, tau, 2881)
    low, high = 0, 2.3
    for _ in range(40):
        width = (low + high) / 2
        line = np.stack([width * np.sin(a), half_height * np.cos(a)], 1)
        run = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))])
        low, high = (width, high) if run[-1] < tau * RADIUS else (low, width)
    at = np.linspace(0, run[-1], AROUND, endpoint=False)
    return np.stack([np.interp(at, run, line[:, k]) for k in (0, 1)], 1)


def whole_tube():
    """It lies on a flat side, so the shoulder leans back a little and the mouth points up."""
    grid = np.zeros((ROWS, AROUND, 3))
    turn = np.arange(AROUND) * tau / AROUND
    for i in range(ROWS):
        lean = radians(5)
        if i < BODY:
            t = i / (BODY - 1)
            half = RADIUS * (.03 + .97 * (1 - (1 - t) ** 1.5))
            section, along = ring(half), 0
            lean *= t * t
            x = -LENGTH * (1 - t)
        else:
            k = i - BODY + 1
            if k <= CONE:
                t = k / CONE
                r, along = RADIUS + (NECK - RADIUS) * t, SHOULDER * t
            else:
                r, along = NECK, SHOULDER + MOUTH * (k - CONE) / SPOUT
            section, half, x = np.stack([r * np.sin(turn), r * np.cos(turn)], 1), RADIUS, 0
        up = section[:, 1] + half
        grid[i] = np.stack([x + along * cos(lean) - up * sin(lean), section[:, 0], up * cos(lean) + along * sin(lean)], 1)
    grid[..., 2] += .02
    return grid


# ---- Folding the foil ----------------------------------------------------------------------------------------------------


def area_vectors(p):
    along = np.empty_like(p)
    along[1:-1], along[0], along[-1] = (p[2:] - p[:-2]) / 2, (p[1] - p[0]) / 2, (p[-1] - p[-2]) / 2
    return np.cross(along, (np.roll(p, -1, 1) - np.roll(p, 1, 1)) / 2)


def volume(p):
    return float((p * area_vectors(p)).sum() / 3)


def crush(rest, tool, steps, expelled, seed, passes=26):
    """Presses the foil in small steps. It hardly stretches, keeps its creases and is propped up by the paint left inside.

    tool(points, progress) gives how deep each point is in the tool and which way is out.
    """
    rng = np.random.default_rng(seed)
    ids = np.arange(ROWS * AROUND).reshape(ROWS, AROUND)
    links = []

    def link(a, b, stiffness, bends=False):
        a, b = a.ravel(), b.ravel()
        if len(a):
            links.append([a, b, np.linalg.norm(flat[a] - flat[b], axis=1), stiffness, bends])

    p = rest.copy()
    p[1:BODY - 1] += rng.normal(0, .004, p[1:BODY - 1].shape)
    flat = rest.reshape(-1, 3)
    around = np.roll(ids, -1, 1)
    two = np.roll(ids, -2, 1)
    for start in (0, 1):
        link(ids[start:-1:2], ids[start + 1::2], 1)
        link(ids[:, start::2], around[:, start::2], 1)
        link(ids[start:-1:2], around[start + 1::2], .5)
        link(around[start:-1:2], ids[start + 1::2], .5)
        rows = [i for i in range(ROWS - 2) if i % 4 // 2 == start]
        link(ids[rows], ids[[i + 2 for i in rows]], .35, True)
        columns = [j for j in range(AROUND) if j % 4 // 2 == start]
        link(ids[:, columns], two[:, columns], .35, True)
    # The mouth is thick, so it holds its shape until the tool is right on it.
    half = AROUND // 2
    link(ids[BODY + CONE - 1:, :half], ids[BODY + CONE - 1:, half:], .5, True)
    top = np.r_[1:AROUND // 4, AROUND - AROUND // 4 + 1:AROUND]
    under = (half - top) % AROUND
    link(ids[0, 1:AROUND // 4], ids[0, half - 1:AROUND // 4:-1], 1)
    link(ids[0, AROUND - AROUND // 4 + 1:], ids[0, 3 * AROUND // 4 - 1:half:-1], 1)

    full, before = volume(rest), p.copy()
    for step in range(steps + 30):
        progress = min(1, (step + 1) / steps)
        p, before = p + .6 * (p - before), p
        flat = p.reshape(-1, 3)
        target = full * (1 - expelled * progress)
        for _ in range(passes):
            for a, b, length, stiffness, _ in links:
                d = flat[b] - flat[a]
                now = np.sqrt((d * d).sum(1)) + 1e-9
                d *= (stiffness * .5 * (1 - length / now))[:, None]
                flat[a] += d
                flat[b] -= d
            normals = area_vectors(p)
            short = target - (p * normals).sum() / 3
            if short > 0:
                p += normals * (.5 * short / (normals ** 2).sum())
            gap = p[:, top, 2] - p[:, under, 2]
            push = np.maximum(.04 - gap, 0) / 2
            p[:, top, 2] += push
            p[:, under, 2] -= push
            depth, out_of = tool(flat, progress)
            flat += np.maximum(depth, 0)[:, None] * out_of
            low = flat[:, 2] < .02
            flat[low, 2] = .02
            # The bed grips what it touches.
            flat[low, :2] += .5 * (before.reshape(-1, 3)[low, :2] - flat[low, :2])
        for item in links:
            a, b, length, _, bends = item
            if bends:
                now = np.linalg.norm(flat[a] - flat[b], axis=1)
                yielded = np.abs(now / length - 1) > .025
                item[2] = np.where(yielded, length + .3 * (now - length), length)
    print(f'crushed: {full:.1f} to {volume(p):.1f} ml')
    return p


def plate(gap):
    def tool(points, progress):
        height = 2.95 + (gap - 2.95) * progress
        return points[:, 2] - height, np.array([0, 0, -1.0])
    return tool


def rounded_punch(at, start, end, radius=PUNCH, edge=.11):
    """A flat-ended cylinder with a small round on its edge."""
    def tool(points, progress):
        tip = start + (end - start) * smooth(progress)
        off = points[:, :2] - np.array(at)
        reach = np.linalg.norm(off, axis=1) + 1e-9
        side, down = reach - (radius - edge), tip + edge - points[:, 2]
        away, below = np.maximum(side, 0), np.maximum(down, 0)
        corner = np.hypot(away, below)
        distance = np.where((side > 0) | (down > 0), corner, np.maximum(side, down)) - edge
        inner = (side <= 0) & (down <= 0)
        sideways = np.where(inner, (side > down).astype(float), away / (corner + 1e-9))
        downwards = np.where(inner, (side <= down).astype(float), below / (corner + 1e-9))
        return -distance, np.stack([off[:, 0] / reach * sideways, off[:, 1] / reach * sideways, -downwards], 1)
    return tool


def handled(seed):
    """A few shallow dents from fingers, mostly where the round body flattens towards the crimp."""
    rng = np.random.default_rng(seed)
    touches = [(-rng.uniform(5.2, 7.6), rng.uniform(-.9, .9), rng.uniform(.05, .12)) for _ in range(3)]
    p = whole_tube()
    heights = [p[int((x + LENGTH) / LENGTH * (BODY - 1)), 0, 2] for x, _, _ in touches]

    def tool(points, progress):
        depth, way = np.full(len(points), -1.0), np.tile([0, 0, -1.0], (len(points), 1))
        press = sin(pi * progress)
        for (x, y, sink), z in zip(touches, heights):
            away = points - np.array([x, y, z + 1.1 - sink * press])
            reach = np.linalg.norm(away, axis=1) + 1e-9
            deeper = 1.1 - reach > depth
            depth[deeper] = (1.1 - reach)[deeper]
            way[deeper] = (away / reach[:, None])[deeper]
        return depth, way
    return crush(p, tool, 24, .01, seed, 14)


# ---- Materials -----------------------------------------------------------------------------------------------------------

# Yellow meets blue on one side and red on the other, so the seams turn green and orange. All three meet in violet-brown.
PAINTS = [
    ('BLUE', 'PB 15', '512', (.006, .13, .56), '#0a63b8'),
    ('YELLOW', 'PY 74', '207', (1, .61, .001), '#ffc800'),
    ('RED', 'PR 254', '318', (.74, .012, .022), '#d3202a'),
]
# Deeper inks for the game, whose lamps wash them out.
GAME_INKS = ['#095299', '#f5ab00', '#bb151e']
PIGMENT = np.array([paint[3] for paint in PAINTS])


def label(name, pigment, number, ink, place='', frame=None):
    """The print, laid flat with the crimp at the top. Metal shows wherever it is transparent."""
    wide, tall = tau * RADIUS * 100, LENGTH * 100
    place = place or f'width="{wide * 3:.0f}" height="{tall * 3:.0f}"'
    frame = frame or f'0 0 {wide:.1f} {tall:.1f}'
    mid = wide / 2
    dark = '#1d1d20'
    return f'''<svg xmlns="http://www.w3.org/2000/svg" {place} viewBox="{frame}">
<path fill="#f4f0e6" d="M0 150H{wide}V952H0Z"/>
<path fill="{ink}" d="M0 716H{wide}V952H0Z"/>
<path stroke="{dark}" stroke-width="5" d="M0 716H{wide}M0 150H{wide}"/>
<g text-anchor="middle" fill="{dark}" font-family="Georgia, serif">
<text x="{mid}" y="262" font-size="56" letter-spacing="3" font-weight="bold">PRESS LAB</text>
<path stroke="{dark}" stroke-width="2.5" d="M{mid - 185} 288H{mid + 185}"/>
<text x="{mid}" y="326" font-size="26" letter-spacing="4.5">ARTISTS’ OIL COLOUR</text>
<path fill="{ink}" d="M{mid - 118} 440 Q{mid - 96} 372 {mid - 20} 380 T{mid + 126} 366 Q{mid + 112} 398 {mid + 131} 420 Q{mid + 98} 432 {mid + 118} 462 Q{mid + 20} 452 {mid - 40} 470 T{mid - 126} 474 Q{mid - 104} 456 {mid - 118} 440Z"/>
<text x="{mid}" y="572" font-size="74" font-weight="bold" letter-spacing="2">{name}</text>
<text x="{mid}" y="612" font-size="25" font-style="italic">permanent · opaque</text>
<g font-family="Helvetica, Arial, sans-serif" font-size="23">
<text x="{mid - 168}" y="684" text-anchor="start">{number}</text><text x="{mid}" y="684">{pigment}</text>
<text x="{mid + 168}" y="684" text-anchor="end">40 ml ℮</text></g>
<g font-family="Helvetica, Arial, sans-serif" font-size="17" text-anchor="start">
''' + ''.join(f'<text x="{x}" y="{y}">{line}</text>' for x in (28, wide - 218) for y, line in zip(range(250, 480, 27), [
        'Pigment in linseed oil.', 'Squeeze from the end.', 'Thin with turpentine.', 'Keep the cap clean.', '', 'Made for the press.'])) + '''
</g></g></svg>'''


def drawn(name, svg):
    path = out / f'{name}.png'
    subprocess.run(['rsvg-convert', '-o', path], input=svg.encode(), check=True)
    return bpy.data.images.load(str(path))


def foil(name, image=None):
    """Drawn aluminium, with fine lines along the tube that carry on over the shoulder. The print sits on top in a satin coat."""
    n = Nodes(name, .3, 1)
    uv = n.add('UVMap').outputs[0]
    lines = n.add('TexNoise', {'Vector': n.add('VectorMath', {0: uv, 1: (190, 5, 1)}, operation='MULTIPLY').outputs[0], 'Scale': 1, 'Detail': 4}).outputs[0]
    smudge = n.noise(1.3)
    metal = n.mix((.8, .81, .82), (.66, .67, .69), n.step(.35, .7, lines))
    rough = n.math('ADD', .2, n.math('ADD', n.math('MULTIPLY', lines, .14), n.math('MULTIPLY', smudge, .1)))
    if not image:
        return n.done(metal, rough, 1, lines, .0025)
    print_ = n.add('TexImage', {'Vector': uv}, image=image, extension='EXTEND')
    covered = print_.outputs['Alpha']
    return n.done(
        n.mix(metal, print_.outputs['Color'], covered),
        n.add('Mix', {0: covered, 2: rough, 3: n.math('ADD', .3, n.math('MULTIPLY', smudge, .14))}).outputs[0],
        n.math('SUBTRACT', 1, covered), n.math('MULTIPLY', lines, n.math('SUBTRACT', 1, covered)), .0025)


def oil(name, rgb=None):
    """Thick oil paint. It keeps fine streaks from the mouth it came out of."""
    n = Nodes(name, .2)
    color = rgb or n.add('Attribute', attribute_name='paint').outputs['Color']
    n.shader.inputs['Subsurface Weight'].default_value = .12
    n.shader.inputs['Subsurface Radius'].default_value = (.6, .3, .15)
    n.shader.inputs['Subsurface Scale'].default_value = .12
    n.shader.inputs['Coat Weight'].default_value = .35
    n.shader.inputs['Coat Roughness'].default_value = .12
    grain = n.noise(5, 3)
    return n.done(color, n.math('ADD', .17, n.math('MULTIPLY', grain, .14)), 0, grain, .013)


bare = foil('Bare aluminium')
cut_metal = Nodes('Cut metal', .5).done((.62, .63, .65))
steel = Nodes('Tool steel', .3, 1)
steel = steel.done((.5, .51, .53), steel.math('ADD', .2, steel.math('MULTIPLY', steel.noise(3, 5, (1, 1, 12)), .22)))

# ---- Meshes that follow the foil -----------------------------------------------------------------------------------------


def surface(p, i, j, lift=0.0):
    """Points on the folded foil at row i and column j, both fractional, raised along its normal."""
    normals = area_vectors(p)
    normals /= np.linalg.norm(normals, axis=2, keepdims=True) + 1e-12
    i = np.clip(i, 0, ROWS - 1.0001)
    r, c = np.floor(i).astype(int), np.floor(j).astype(int)
    fr, fc = (i - r)[..., None], (j - c)[..., None]

    def read(grid):
        a, b = grid[r, c % AROUND], grid[r, (c + 1) % AROUND]
        d, e = grid[r + 1, c % AROUND], grid[r + 1, (c + 1) % AROUND]
        return (a * (1 - fc) + b * fc) * (1 - fr) + (d * (1 - fc) + e * fc) * fr
    return read(p) + read(normals) * np.asarray(lift)[..., None]


def wrap(name, rows, mat, uvs=None, closed=True):
    """A skin over rows of points around the tube."""
    k, n = rows.shape[:2]
    faces = [(i * n + j, (i + 1) * n + j, (i + 1) * n + (j + 1) % n, i * n + (j + 1) % n)
             for i in range(k - 1) for j in range(n if closed else n - 1)]
    obj = mesh(name, rows.reshape(-1, 3).tolist(), faces, mat)
    if uvs is not None:
        layer = obj.data.uv_layers.new()
        flat = []
        for i in range(k - 1):
            for j in range(n if closed else n - 1):
                flat += [j / n, uvs[i], j / n, uvs[i + 1], (j + 1) / n, uvs[i + 1], (j + 1) / n, uvs[i]]
        layer.data.foreach_set('uv', flat)
    return obj


def spout(p, mat, n=192, steps=90):
    """The thread is a ridge that climbs around the neck, then the wall turns over the lip into the bore."""
    start = BODY + CONE - 1
    j = np.arange(n) * AROUND / n
    rows, marks = [], []
    for s in np.linspace(0, 1, steps):
        climb = (s * MOUTH / .235 - j / AROUND) % 1
        ridge = smooth((.36 - np.abs(climb - .5)) / .2) * smooth((s - .1) / .1) * smooth((.97 - s) / .07)
        rows.append(surface(p, np.full(n, start + s * SPOUT), j, .075 * ridge))
        marks.append(.02 * s)
    for a in np.linspace(0, pi, 9):
        rows.append(surface(p, np.full(n, start + SPOUT), j, np.full(n, -.06 * (1 - cos(a)))) + .05 * sin(a) * axis(p))
        marks.append(.02)
    for s in np.linspace(1, 0, 14):
        rows.append(surface(p, np.full(n, start + s * SPOUT), j, np.full(n, BORE - NECK)))
        marks.append(.02 * s)
    rows.append(rows[0])
    marks.append(0)
    return wrap('Threaded mouth', np.array(rows), mat, marks)


def axis(p):
    along = p[-1].mean(0) - p[-4].mean(0)
    return along / np.linalg.norm(along)


def bore_paint(p, mat, bulge, n=96, steps=26):
    """Paint standing in the mouth, drawn out to a small peak."""
    rim = surface(p, np.full(n, ROWS - 1.2), np.arange(n) * AROUND / n, np.full(n, BORE - NECK + .01))
    middle, way = rim.mean(0), axis(p)
    rows = [middle + (rim - middle) * r + way * (bulge * (1 - r ** 2) ** 1.3 + .1 * bulge / .2 * np.exp(-(r / .16) ** 2)) + np.array([0, .06, .03]) * np.exp(-(r / .2) ** 2)
            for r in np.linspace(1, .001, steps)]
    return wrap('Paint in the mouth', np.array(rows), mat)


def crimp(p, mat, steps=5, every=1):
    """The end is folded over twice, so its side shows the layers rolled up."""
    line = [(.0, .0)]
    x, z, r = -FOLD, 0, .038
    for turn, (stop, way) in enumerate([(-FOLD, 1), (-.03, -1), (-FOLD + .06, 1)]):
        line.append((stop, z))
        if turn < 2:
            side = -1 if way == 1 else 1
            line += [(stop + side * r * sin(a), z + r - r * cos(a)) for a in np.linspace(0, pi, 9)[1:]]
            z += 2 * r
    line = np.array(line)
    fine = np.concatenate([np.linspace(a, b, steps)[:-1] for a, b in zip(line, line[1:])] + [line[-1:]])
    way = np.gradient(fine, axis=0)
    way /= np.linalg.norm(way, axis=1, keepdims=True)
    side = np.stack([-way[:, 1], way[:, 0]], 1) * .031
    profile = np.concatenate([fine + side, (fine - side)[::-1]])

    # Follow the end of the foil from one side to the other, but as stiffly as four layers would.
    quarter = AROUND // 4
    left = [(p[0, (-k) % AROUND] + p[0, (AROUND // 2 + k) % AROUND]) / 2 for k in range(quarter, 0, -1)]
    right = [(p[0, k] + p[0, AROUND // 2 - k]) / 2 for k in range(quarter + 1)]
    spine = np.array(left + right)
    for _ in range(14):
        spine[1:-1] = (spine[:-2] + 2 * spine[1:-1] + spine[2:]) / 4
    across = spine[-1] - spine[0]
    across /= np.linalg.norm(across)
    back = p[10, AROUND // 2] - p[0, AROUND // 2]
    back -= across * (back @ across)
    back /= np.linalg.norm(back)
    up = np.cross(back, across)
    up = up if up[2] > 0 else -up
    spine[0] -= across * .03
    spine[-1] += across * .03
    spine = spine[::every]
    rows = np.array([spine + x * back + z * up for x, z in profile])
    k, n = rows.shape[:2]
    faces = [(i * n + j, i * n + j + 1, (i + 1) % k * n + j + 1, (i + 1) % k * n + j) for i in range(k) for j in range(n - 1)]
    faces += [tuple(range(0, k * n, n)), tuple(range(n - 1, k * n, n))[::-1]]
    lift = max(0, .02 - rows[..., 2].min())
    obj = mesh('Folded end', (rows + [0, 0, lift]).reshape(-1, 3).tolist(), faces, mat)
    for face in obj.data.polygons:
        face.use_smooth = len(face.vertices) == 4
    layer = obj.data.uv_layers.new()
    layer.data.foreach_set('uv', [c for loop in obj.data.loops for c in (loop.vertex_index // n / k * .1, loop.vertex_index % n / n * .3)])
    return obj


tilt = radians(27)
MEET, REACH = Vector((0, -5.6, 0)), 6.3


def place(index, spread=0.0):
    """Fans the tubes out with their mouths pointing at one spot in front of them. They push each other apart as they widen."""
    turn = (index - 1) * tilt
    return Matrix.Translation(MEET) @ Matrix.Rotation(turn - pi / 2, 4, 'Z') @ Matrix.Translation((-REACH, (1 - index) * spread, 0))


def tube(index, p, bulge=.16, where=None):
    name, pigment, number, rgb, ink = PAINTS[index]
    if name not in prints:
        prints[name] = foil(name.title() + ' tube', drawn(f'label-{name.lower()}', label(name, pigment, number, ink))), oil(name.title() + ' oil', rgb)
    printed, paint = prints[name]
    marks = [1 - i / (BODY - 1) for i in range(BODY)] + [0] * CONE
    # Roll the seam of the print to the underside: column 0 is the top, in the middle of the label.
    rows = np.roll(p[:BODY + CONE], AROUND // 2, 1)
    body = wrap('Printed foil', rows, printed, marks)
    body.data.materials.append(bare)
    for face in body.data.polygons:
        face.material_index = int(face.index // AROUND >= BODY - 1)
    # The shoulder has a clean edge, unlike the folds.
    crease = body.data.attributes.new('crease_edge', 'FLOAT', 'EDGE')
    rim = range((BODY - 1) * AROUND, BODY * AROUND)
    crease.data.foreach_set('value', [.75 if edge.vertices[0] in rim and edge.vertices[1] in rim else 0 for edge in body.data.edges])
    finer = body.modifiers.new('Finer', 'SUBSURF')
    finer.levels = finer.render_levels = 2
    parts = [body, spout(p, bare), crimp(p, bare)]
    if bulge:
        parts.append(bore_paint(p, paint, bulge))
    for part in parts:
        part.matrix_world = where if where is not None else place(index)
    return parts


prints = {}
devices = bpy.context.preferences.addons['cycles'].preferences
devices.compute_device_type = 'METAL'
devices.get_devices()
for device in devices.devices:
    device.use = device.type == 'METAL'
scene.cycles.device = 'GPU'
scene.view_settings.look, scene.view_settings.exposure = 'AgX - Punchy', .45

# ---- Paint on the bed ----------------------------------------------------------------------------------------------------


BEAD, REST = .42, .3
CELL = .045


def trail(p, where, forward, folds, swing=.8):
    """The path of the paint: out of the mouth, down to the bed, then folding from side to side as more pushes it ahead."""
    where = np.array(where)
    at, way = where[:3, :3] @ p[-1].mean(0) + where[:3, 3], where[:3, :3] @ axis(p)
    ahead = np.array([way[0], way[1], 0]) / np.hypot(way[0], way[1])
    side = np.array([-ahead[1], ahead[0], 0])
    drop = [at - way * .25 + ahead * 1.1 * t - np.array([0, 0, (at[2] - REST) * t ** 2.2]) for t in np.linspace(0, 1, 14)[:-1]]
    lies = []
    for t in np.linspace(0, 1, round(40 * folds)):
        # Each fold is a little different, and the last one trails off.
        turn = tau * folds * t + .7 * sin(5 * t + folds)
        lies.append(drop[-1] * [1, 1, 0] + [0, 0, REST + .1 * (1 - cos(turn)) * smooth(t * 4)] + ahead * (.1 + forward * t + .12 * sin(2 * turn))
                    + side * swing * smooth(t * folds * 2) * (1 + .25 * sin(7 * t + 1)) * sin(turn))
    return np.array(drop + lies)


def distance(points, line, radius=BEAD):
    """How far points are from a trail. It slumps a little, thins out at the tail and is never quite even."""
    points, line = points * [1, 1, 1.25], line * [1, 1, 1.25]
    best = np.full(len(points), 1e9)
    count = len(line) - 1
    for k, (a, b) in enumerate(zip(line, line[1:])):
        lo, hi = np.minimum(a, b) - 1, np.maximum(a, b) + 1
        near = np.flatnonzero(((points > lo) & (points < hi)).all(1))
        away = points[near] - a
        t = np.clip(away @ (b - a) / ((b - a) @ (b - a)), 0, 1)
        r = radius * (1 + .05 * sin(.9 * k) + .04 * sin(.37 * k)) * (1 - .55 * smooth((k - count + 9) / 9))
        best[near] = np.minimum(best[near], np.linalg.norm(away - t[:, None] * (b - a), axis=1) - r)
    return best


def skin(field, axes):
    """Turns a field that is negative inside the paint into a mesh."""
    grid = openvdb.FloatGrid(1.0)
    grid.copyFromArray(field.astype(np.float32))
    points, triangles, quads = grid.convertToPolygons(0.0)
    points = points * [a[1] - a[0] for a in axes] + [a[0] for a in axes]
    obj = mesh('Paint', points.tolist(), [tuple(int(v) for v in f)[::-1] for f in (*quads, *triangles)], oil('Mixed oil'))
    relax = obj.modifiers.new('Relax', 'SMOOTH')
    relax.factor, relax.iterations = .5, 4
    return obj, points


def tint(obj, amounts):
    """Pigments darken each other, so blue and yellow make green."""
    share = amounts / amounts.sum(0)
    color = np.exp(np.einsum('kn,kc->nc', share, np.log(PIGMENT + .004)))
    layer = obj.data.color_attributes.new('paint', 'FLOAT_COLOR', 'POINT')
    layer.data.foreach_set('color', np.concatenate([color, np.ones((len(color), 1))], 1).ravel())


def dragged(points, much=1.0):
    """Shifts points along wandering streaks, so a seam between two colours looks dragged, not blurred."""
    x, y = points[:, 0].copy(), points[:, 1].copy()
    for size, reach in ((.7, .2), (1.6, .16), (3.1, .1), (6.7, .05), (13, .025)):
        x, y = x + much * reach * np.sin(size * 2.1 * y + size * .8 * x + 5 * size), y + much * reach * np.sin(size * 1.7 * x - size * .9 * y + 2 * size)
    return x, y


def piped(trails):
    """Trails as they come out. trails holds a path for each colour."""
    line = np.concatenate(list(trails.values()))
    axes = [np.arange(lo - .8, hi + .8, CELL) for lo, hi in zip(line.min(0), line.max(0))]
    axes[2] = np.arange(-.09, line[:, 2].max() + .7, CELL)
    points = np.stack(np.meshgrid(*axes, indexing='ij'), -1).reshape(-1, 3)
    field = np.full(len(points), 1e9)
    for path in trails.values():
        near = distance(points, path)
        blend = np.maximum(.1 - np.abs(np.clip(field, -9, 9) - np.clip(near, -9, 9)), 0) / .1
        field = np.minimum(field, near) - blend ** 2 * .025
    field = np.clip(np.maximum(field, -points[:, 2]), -1, 1)
    obj, at = skin(field.reshape([len(a) for a in axes]), axes)
    x, y = dragged(at, .45)
    at = np.stack([x, y, at[:, 2]], 1)
    amounts = np.full((3, len(at)), 1e-9)
    for index, path in trails.items():
        amounts[index] = np.exp(-np.clip(distance(at, path), -1, 1.2) / .06)
    tint(obj, amounts)


def pressed(trails, ml, gap, tubes, cell=.1):
    """The same trails once the plate has pushed them out to the sides, as a height and three amounts of colour for each spot."""
    axes = [np.arange(-8, 8, cell), np.arange(MEET.y - 5.6, MEET.y + 6.4, cell)]
    at = np.stack(np.meshgrid(*axes, indexing='ij'), -1)
    paint = np.zeros((3, *at.shape[:2]))
    for index, path in trails.items():
        for spot in path[13:]:
            stamp = np.sqrt(np.maximum(1 - ((at - spot[:2]) ** 2).sum(-1) / .55 ** 2, 0))
            paint[index] += stamp
        paint[index] *= ml / (paint[index].sum() * cell ** 2)
    # It flows around the tubes.
    wall = np.zeros(at.shape[:2], bool)
    for points in tubes:
        i, j = ((points[:, 0] - axes[0][0]) / cell).round().astype(int), ((points[:, 1] - axes[1][0]) / cell).round().astype(int)
        inside = (i >= 0) & (i < wall.shape[0]) & (j >= 0) & (j < wall.shape[1])
        wall[i[inside], j[inside]] = True
    for shift, ax in ((1, 0), (-1, 0), (1, 1), (-1, 1)):
        wall |= np.roll(wall, shift, ax)
    for step in range(6000):
        total = paint.sum(0)
        over = np.maximum(total - gap, 0)
        if over.max() < .04:
            break
        share, change = paint / (total + 1e-9), np.zeros_like(paint)
        for shift, ax in ((1, 0), (-1, 0), (1, 1), (-1, 1)):
            moved = .24 * np.maximum(over - np.roll(over, shift, ax), 0) * ~np.roll(wall, shift, ax)
            change += np.roll(share * moved, -shift, ax + 1) - share * moved
        paint += change
    print(f'pressed in {step} steps, {paint.sum() * cell ** 2:.1f} ml')

    # Colours reach a little past the edge, so its sides have one too.
    grown = paint.copy()
    for k in range(20):
        around = sum(np.roll(grown, s, a) for s, a in ((1, 1), (-1, 1), (1, 2), (-1, 2))) / 4
        empty = grown.sum(0) < .02
        grown[:, empty] = around[:, empty]
        if k > 7:
            # Where two colours meet, the plate has worked them into each other.
            grown = (grown + around) / 2

    def read(grid, x, y):
        i, j = [np.clip((v - a[0]) / cell, 0, len(a) - 1.001) for v, a in zip((x, y), axes)]
        r, c = i.astype(int), j.astype(int)
        fr, fc = i - r, j - c
        return (grid[..., r, c] * (1 - fr) + grid[..., r + 1, c] * fr) * (1 - fc) + (grid[..., r, c + 1] * (1 - fr) + grid[..., r + 1, c + 1] * fr) * fc

    fine = [np.arange(a[0], a[-1], CELL) for a in axes] + [np.arange(-.09, gap * 2.2, CELL)]
    x, y = np.meshgrid(*fine[:2], indexing='ij')
    full = np.minimum(read(paint.sum(0), x, y) / gap, 1)
    for _ in range(6):
        full = (full + np.roll(full, 1, 0) + np.roll(full, -1, 0) + np.roll(full, 1, 1) + np.roll(full, -1, 1)) / 5
    # Paint clings to the plate as it lifts, which draws up soft ridges that branch and fade.
    rng = np.random.default_rng(4)
    seeds = np.stack([rng.uniform(-7.5, 7.5, 90), rng.uniform(MEET.y - 5.5, MEET.y + 5.5, 90)], 1)
    sx, sy = x + .3 * np.sin(1.9 * y) + .1 * np.sin(4.7 * y + x), y + .3 * np.sin(1.7 * x + 1) + .1 * np.sin(4.3 * x - y)
    away = np.partition(np.stack([np.hypot(sx - u, sy - v) for u, v in seeds]), 1, 0)
    drawn = smooth(.5 + .9 * np.sin(1.4 * x + 1.1 * y) * np.sin(1.2 * y - .8 * x + 2))
    height = gap * (.72 + .42 * np.exp(-((away[1] - away[0]) / .42) ** 2) * drawn * smooth((full - .6) / .4))
    for _ in range(8):
        height = (height + np.roll(height, 1, 0) + np.roll(height, -1, 0) + np.roll(height, 1, 1) + np.roll(height, -1, 1)) / 5
    edge = (full - .5) * .55
    top = height * np.sqrt(np.clip(1 - (1 - np.clip(edge / .22, 0, 1)) ** 2, 0, 1))
    slope = np.sqrt(1 + np.minimum(np.gradient(top, CELL, axis=0) ** 2 + np.gradient(top, CELL, axis=1) ** 2, 9))
    z = fine[2]
    field = np.maximum((z - top[..., None]) / slope[..., None], np.broadcast_to(np.maximum(-edge[..., None], -z), (*top.shape, len(z))))
    obj, points = skin(np.clip(field, -1, 1), fine)
    amounts = read(grown, *dragged(points, 1.7)) + 1e-6
    tint(obj, amounts)


# ---- Views ---------------------------------------------------------------------------------------------------------------


def clear():
    for obj in list(scene.collection.objects):
        if obj.type == 'MESH' and obj.name != 'Sweep':
            bpy.data.objects.remove(obj, do_unlink=True)


def shoot(name, target, offset, width=1400, height=900, lens=70):
    if views and name not in views:
        return
    cam.location = Vector(target) + Vector(offset)
    aim(cam, target)
    cam.data.lens = lens
    scene.render.resolution_x, scene.render.resolution_y = width, height
    scene.render.filepath = str(out / (name + '.png'))
    bpy.ops.render.render(write_still=True)


def wanted(*names):
    return not views or any(name in views for name in names)


def main():
    rest = {index: handled(11 + index) for index in range(3)}
    if wanted('hero', 'above', 'mouths'):
        for index in range(3):
            tube(index, rest[index])
        shoot('hero', (.4, 2.1, .5), (6, -31, 22))
        shoot('above', (0, 1.6, 0), (0, -9, 52), 1400, 1200)
        shoot('mouths', (0, -.4, 1.2), (5, -17, 6.5), lens=62)
        clear()
    if wanted('crimp'):
        tube(0, rest[0], where=Matrix.Rotation(radians(62), 4, 'Z') @ Matrix.Translation((LENGTH - 1.5, 0, 0)))
        shoot('crimp', (0, .4, .5), (3, -15, 8), lens=62)
        clear()
    if wanted('profile'):
        tube(1, rest[1], where=Matrix.Translation((4, 0, 0)))
        shoot('profile', (0, 0, 1.2), (0, -40, 3.4), 1400, 600)
        clear()
    if wanted('section'):
        section(rest[1])
        shoot('section', (0, 0, 1.2), (7, -36, 10), 1400, 640)
        clear()
    if wanted('punched'):
        punched()
        clear()
    if wanted('squeezed', 'settled', 'mix'):
        flattened(rest)


def halve(obj):
    """Keeps the far half."""
    bpy.context.view_layer.update()
    bm = bmesh.new()
    bm.from_object(obj, bpy.context.evaluated_depsgraph_get())
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, 0), plane_no=(0, 1, 0), clear_inner=True)
    obj.modifiers.clear()
    bm.to_mesh(obj.data)
    bm.free()


def section(p):
    """Cut along the middle to show the thin wall and the paint behind it."""
    where = Matrix.Translation((4, 0, 0))
    body, neck, end = tube(1, p, 0, Matrix())
    body.modifiers.new('Wall', 'SOLIDIFY').thickness = .06
    low, high = p[:, AROUND // 2], p[:, 0]
    tall = np.linalg.norm(high - low, axis=1, keepdims=True)
    inset = np.minimum(np.array([.06] * (BODY + CONE - 1) + [.12] * (SPOUT + 1))[:, None], tall * .45) / (tall + 1e-9)
    rows = low[:, None] + (high - low)[:, None] * (inset + (1 - 2 * inset) * np.linspace(0, 1, 24))[..., None]
    rows[..., 1] = .01
    filling = wrap('Paint inside', rows, prints['YELLOW'][1], None, False)
    # The wall is drawn a few times too thick, or it would be a hairline.
    way = (high - low) / (tall + 1e-9)
    walls = [np.concatenate([line, (line + way * inset * tall * side)[::-1]]) for line, side in ((low, 1), (high, -1))]
    corners = [np.array([v.co for v in part.data.vertices]) for part in (neck, end)]
    walls = [np.concatenate([wall[:BODY + CONE], wall[-BODY - CONE:]]) for wall in walls]
    walls += [corners[0][column::192] for column in (0, 96)]
    across = AROUND // 4 * 2 + 1
    walls.append(corners[1][across // 2::across])
    faces = [mesh('Cut face', (wall * [1, 0, 1] - [0, .004 * k + .004, 0]).tolist(), [tuple(range(len(wall)))], cut_metal, False) for k, wall in enumerate(walls)]
    for part in (body, neck, end):
        halve(part)
    for part in (body, neck, end, filling, *faces):
        part.matrix_world = where


def punched():
    """The cylinder folds one tube around itself, seen from the side."""
    p = crush(whole_tube(), rounded_punch((-4.6, 0), 2.7, .42), 150, .4, 5)
    where = Matrix.Translation((2.2, 0, 0))
    tube(1, p, 0, where)
    piped({1: trail(p, where, 5, 3.6)})
    r = PUNCH - .02
    tool = lathe('Cylinder head', [(0, .44), (r - .1, .44), (r - .03, .47), (r, .54), (r, 14)], steel)
    tool.location = (-2.4, 0, 0)
    shoot('punched', (.6, 0, 1.3), (6, -34, 14), 1400, 800)


def flattened(rest):
    """All three under the plate, first part of the way down, then after it has gone all the way and lifted."""
    for names, gap, steps, expelled, spread in [(('squeezed',), 1.55, 110, .3, .8), (('settled', 'mix'), .62, 170, .62, 1.8)]:
        if not wanted(*names):
            continue
        shapes = {index: crush(rest[index], plate(gap), steps, expelled, index) for index in range(3)}
        places = {index: place(index, spread) for index in range(3)}
        for index in range(3):
            tube(index, shapes[index], 0, places[index])
        foils = [shapes[i][:BODY + CONE].reshape(-1, 3) @ np.array(places[i])[:3, :3].T + np.array(places[i])[:3, 3] for i in range(3)]
        spots = [{tuple(spot) for spot in (foil_[:, :2] / .15).round().astype(int)} for foil_ in foils]
        print('crushed tubes overlap by', [round(len(a & b) * .15 ** 2, 2) for a, b in zip(spots, spots[1:])], 'square cm')
        trails = {index: trail(shapes[index], places[index], 3.1 if index == 1 else 2.8, 2.5) for index in range(3)}
        if 'squeezed' in names:
            piped(trails)
        else:
            pressed(trails, 11, .6, foils)
        shoot(names[0], (.5, -.6, .4), (6, -35, 27))
        if 'mix' in names:
            shoot('mix', (0, -5.2, .3), (3, -15, 11), lens=55)
        clear()


# ---- The game model ------------------------------------------------------------------------------------------------------

# Three labels side by side, each a third of the width, over a strip of drawn metal.
SHEET, PRINT, STRIP = (3000, 1200), (0, 911), (925, 1195)


def sheet():
    wide, height = SHEET
    rng = np.random.default_rng(3)
    lines = ''.join(f'<rect x="{x:.1f}" y="{STRIP[0] - 14}" width="{w:.1f}" height="300" fill="rgb({g},{g + 1},{g + 3})"/>'
                    for x, w, g in zip(rng.uniform(0, wide, 1500), rng.uniform(1, 9, 1500), rng.integers(208, 232, 1500)))
    labels = ''.join(label(*paint[:3], GAME_INKS[i], f'x="{i * wide / 3}" y="0" width="{wide / 3}" height="{PRINT[1]}" preserveAspectRatio="none"', f'0 150 {tau * RADIUS * 100:.1f} 802')
                     for i, paint in enumerate(PAINTS))
    return drawn('sheet', f'<svg xmlns="http://www.w3.org/2000/svg" width="{wide}" height="{height}"><rect width="100%" height="100%" fill="#dcdddf"/>{lines}{labels}</svg>')


def export():
    """The blue tube. The game moves to the next label for the other two."""
    image = sheet()

    def finish(name, rough, metal):
        n = Nodes(name, .3, metal)
        return n.done(n.add('TexImage', {'Vector': n.add('UVMap').outputs[0]}, image=image).outputs['Color'], rough, metal)
    printed, metal = finish('Print', .34, 0), finish('Foil', .27, 1)

    def on_sheet(u, v, area):
        """u runs around the tube and v along it, both from 0 to 1."""
        return (.004 + .992 * u) / 3, 1 - (area[0] + (area[1] - area[0]) * v) / SHEET[1]

    p, n = handled(12), 56
    # Rows meet the ends of the print, 1.5 cm and 9.52 cm from the crimp.
    first, last = [(BODY - 1) * x / LENGTH for x in (1.5, 9.52)]
    rows = np.concatenate([np.linspace(0, first, 6)[:-1], np.linspace(first, last, 30), [BODY - 1, BODY + 1, BODY + 3, BODY + 5, BODY + CONE - 1]])
    j = np.arange(n) * AROUND / n + AROUND // 2
    body = wrap('Printed foil', np.array([surface(p, np.full(n, i), j) for i in rows]), printed, rows)
    body.data.materials.append(metal)
    uv = body.data.uv_layers[0].data
    for face in body.data.polygons:
        k = face.index // n
        bare_row = not first <= (rows[k] + rows[k + 1]) / 2 <= last
        face.material_index = int(bare_row)
        for loop in face.loop_indices:
            u, i = uv[loop].uv
            uv[loop].uv = on_sheet(u, i / (ROWS - 1), STRIP) if bare_row else on_sheet(u, (i - first) / (last - first), (PRINT[0] + 1, PRINT[1] - 1))
    rim = int(np.flatnonzero(rows == BODY - 1)[0])
    for edge in body.data.edges:
        edge.use_edge_sharp = all(v // n == rim for v in edge.vertices)

    spare = [spout(p, metal, 56, 34), crimp(p, metal, 2, 4)]
    for obj in spare:
        for item in obj.data.uv_layers[0].data:
            item.uv = on_sheet(item.uv[0] % 1.0001, item.uv[1] % 1, STRIP)
    paint = bore_paint(p, printed, .16, 28, 8)
    layer = paint.data.uv_layers.new()
    for item in layer.data:
        item.uv = on_sheet(.5, .86, PRINT)

    bpy.ops.object.select_all(action='DESELECT')
    for obj in (body, *spare, paint):
        obj.select_set(True)
        obj.data.validate()
        print(obj.name, len(obj.data.vertices), 'points')
    bpy.ops.export_scene.gltf(filepath=str(out.parents[1] / 'src/assets/models/paint-tube.glb'), use_selection=True, export_yup=True,
                              export_format='GLB', export_image_format='JPEG', export_jpeg_quality=88)


export() if '--export' in sys.argv else main()
