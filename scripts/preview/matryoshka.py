"""Blender studio proofs for a set of five nesting dolls. Requires rsvg-convert. Append -- --export for game assets."""
import os
import sys
import json
import subprocess
from math import cos, sin, tau, pi
from pathlib import Path

import bpy
from mathutils import Vector

export = '--export' in sys.argv
out = Path(__file__).resolve().parents[2] / '.previews' / 'matryoshka'
out.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = int(os.getenv('SAMPLES', '24'))
scene.cycles.use_denoising = True
scene.world = bpy.data.worlds.new('Studio')
scene.world.color = (.24, .26, .32)
scene.view_settings.look = 'AgX - Medium High Contrast'
scene.render.resolution_percentage = int(os.getenv('SCALE', '100'))

# Kerchief, dress, flower, hair and iris pigment, from largest to smallest.
palette = [
    ('bb1427', '103c43', 'd52c32', '6a301d', '23676a'),
    ('007872', '862033', 'd85223', '492021', '714219'),
    ('df7210', '274169', 'be2140', '8d4220', '355985'),
    ('364d9d', '882344', 'd94053', '502426', '286156'),
    ('ce345a', '126154', 'ce3c22', '974318', '633121'),
]
gold, ivory, ink = 'ffcb60', 'ffedbc', '361821'


def paint(index):
    scarf, dress, petals, hair, iris = palette[index]
    art = ['<svg xmlns="http://www.w3.org/2000/svg" width="3200" height="2000" viewBox="-1600 0 3200 2000">']

    def oval(x, y, w, h, color, angle=0):
        art.append(f'<ellipse transform="translate({x} {y}) rotate({angle})" rx="{w}" ry="{h}" fill="#{color}"/>')

    def path(d, color, width=0):
        style = f'fill="none" stroke="#{color}" stroke-width="{width}" stroke-linecap="round"' if width else f'fill="#{color}"'
        art.append(f'<path d="{d}" {style}/>')

    def flower(x, y, r, color, n=7, angle=0):
        art.append(f'<g transform="translate({x} {y}) rotate({angle}) scale({r/100})">')
        for k in range(n):
            art.append(f'<g transform="rotate({360*k/n})">')
            path('M0 0 C-77 -67 -28 -115 0 -95 C34 -116 66 -55 0 0', color)
            path('M-16 -75 Q-29 -57 -10 -32', ivory if color != ivory else gold, 6)
            path('M3 -24 L11 -55', gold, 4)
            art.append('</g>')
        oval(0, 0, 27, 27, ink)
        for k in range(10):
            oval(21*cos(tau*k/10), 21*sin(tau*k/10), 4, 4, gold)
        oval(0, 0, 10, 10, gold)
        art.append('</g>')

    def leaf(x, y, angle, scale, color):
        art.append(f'<g transform="translate({x} {y}) rotate({angle}) scale({scale})">')
        path('M0 0 Q-88 -77 0 -170 Q73 -92 0 0', color)
        path('M0 -6 Q-9 -71 0 -135', gold, 5)
        art.append('</g>')

    path('M-1600 0 H1600 V2000 H-1600Z', dress)
    # The apron and bouquet sit below the joint, leaving a continuous belt.
    oval(0, 1390, 608, 442, gold)
    oval(0, 1390, 590, 426, '8e3d25')
    oval(0, 1390, 578, 416, ivory)
    for k in range(43):
        t = k*pi/42
        oval(540*cos(t), 1390+386*sin(t), 9, 9, 'c78135')
    for s in (-1, 1):
        art.append(f'<g transform="scale({s} 1)">')
        path('M30 1700 Q363 1430 317 1152 M60 1690 Q174 1530 483 1420 M110 1640 Q20 1350 187 1185', '21553b', 14)
        for j, (x, y, a, scale) in enumerate([(113, 1660, 78, .96), (223, 1570, 86, .86),
                  (324, 1470, 56, .94), (325, 1350, 48, 1), (301, 1270, -25, .79),
                  (112, 1345, 16, 1.15), (76, 1580, 50, 1.05), (401, 1390, 39, .66)]):
            leaf(x, y, a, scale, '165345' if j % 2 else '4a823b')
        for x,y in [(239, 1671), (430, 1496), (406, 1532), (408, 1216), (186, 1293)]:
            oval(x, y, 18, 19, 'c52428')
            oval(x-6, y-6, 5, 5, ivory)
        flower(287, 1356, 105, dress, 6, 25)
        flower(344, 1172, 58, petals, 5)
        flower(153, 1580, 69, 'df7c13', 6)
        art.append('</g>')
    flower(0, 1410, 188, petals, 7+index%2, index*17)
    flower(0, 1664, 66, dress, 5)
    for x in range(-1440, 1500, 320):
        if abs(x) > 600:
            flower(x, 1435, 105, gold, 6)
            leaf(x, 1580, -147, .87, '83aa57')
            leaf(x, 1600, 140, .86, '83aa57')
            flower(x+80, 1750, 48, ivory, 5)
    path('M-1600 960 H1600 V1045 H-1600Z', dress)
    for y, w, col in [(1857, 17, gold), (1912, 68, scarf), (1960, 14, gold),
                      (1090, 120, dress), (1054, 12, gold), (1124, 12, gold)]:
        path(f'M-1600 {y} H1600', col, w)
    for x in range(-1560, 1600, 80):
        oval(x, 1912, 13, 13, ivory)
        oval(x, 1074, 7, 7, gold)
    # Scarf drapes around the back, tied below the portrait.
    edge = 'M-1600 1000 Q-1060 1045 -690 908 T0 860 Q340 772 690 908 Q1060 1045 1600 1000'
    path(edge+' V0 H-1600 Z', scarf)
    path(edge, gold, 16)
    for s in (-1, 1):
        art.append(f'<g transform="scale({s} 1)">')
        for j in range(5):
            x = 592 + j*216
            y = 505 + (j%2)*120
            flower(x, y, 76 if j%2 else 55, ivory, 6)
            leaf(x, y+80, 155, .58, gold)
            leaf(x+15, y+84, -135, .55, gold)
            oval(x+45, y-140, 17, 15, gold)
            oval(x+125, y-222, 11, 10, ivory)
        path('M0 853 Q190 746 267 853 Q228 935 62 889 L173 1009 L34 986 L0 879Z', gold)
        path('M15 857 Q170 775 239 853 Q179 907 15 857 M23 875 L140 989 L51 968Z', scarf)
        path('M30 864 Q104 833 153 844', ivory, 7)
        art.append('</g>')
    oval(0, 866, 53, 47, gold)
    oval(0, 866, 35, 29, scarf)
    # Portrait with a painted fringe, lashes, blush and a different expression per size.
    for w,h,col in [(480,358, gold), (462,345,ink), (450,336,hair), (412,306,'ffdbab')]:
        oval(0, 451, w, h, col)
    for j in range(44):
        t = j*tau/44
        oval(470*cos(t), 451+352*sin(t), 7, 6, ivory)
    part = [-65, 73, 0, -90, 50][index]
    art.append(f'<g transform="translate({part} 0)">')
    for s in (-1, 1):
        art.append(f'<g transform="scale({s} 1)">')
        w = 421-s*part
        path(f'M-3 141 Q{w*.72} 109 {w} 374 Q{w+13} 484 {w-22} 514 Q{w-53} 372 {w*.58} 349 Q43 332 -3 231Z', hair)
        for k in range(3):
            path(f'M34 {216-27*k} Q103 {313-39*k} {w*.66} {326-22*k}', 'cc7935', 9-2*k)
        art.append('</g>')
    art.append('</g>')
    for s in (-1, 1):
        art.append(f'<g transform="scale({s} 1)">')
        oval(269, 563, 86, 51, 'f58c74', -10)
        oval(264, 562, 65, 38, 'ee7062', -10)
        for k in range(3):
            oval(231+30*k, 558-5*k, 6, 6, ivory)
        path('M89 408 Q155 368 218 402 Q153 389 89 417', hair)
        if index == 4 or (index == 2 and s == 1):
            path('M104 484 Q163 429 221 484', ink, 15)
        else:
            oval(161, 471, 56, 49, 'fff7d9')
            oval(154, 469, 39, 50, ink)
            oval(154, 472, 32, 42, iris)
            oval(153, 464, 23, 36, ink)
            oval(140, 449, 12, 12, 'ffffff')
            oval(168, 485, 6, 6, ivory)
            path('M92 462 Q144 381 217 447 Q236 450 250 424 Q236 466 212 459 Q160 402 92 462', ink)
            path('M201 443 Q222 441 227 420', ink, 7)
        art.append('</g>')
    path('M-20 534 Q0 552 20 534', 'be603f', 6)
    path('M-88 597 Q-43 605 -22 594 Q-8 590 0 602 Q13 585 34 598 Q50 605 88 597 Q0 699 -88 597', 'c92132')
    path('M-85 599 Q0 631 85 599', '76212b', 5)
    path('M-19 629 Q0 635 15 629', 'ffad92', 5)
    flower(-324 if index%2 else 324, 305, 83, ivory, 6, 17)
    art.append('</svg>')
    svg = out / f'paint-{index}.svg'
    svg.write_text('\n'.join(art))
    png = svg.with_suffix('.png')
    size = ['1536', '1152', '896', '640', '512'][index] if export else '3200'
    subprocess.run(['rsvg-convert', '-w', size, str(svg), '-o', str(png)], check=True)
    return png


def material(name, color, roughness, image=None, grain=True):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    link = mat.node_tree.links.new
    shader = nodes.get('Principled BSDF').inputs
    shader['Roughness'].default_value = roughness
    shader['Base Color'].default_value = color
    if export and image:
        ink = nodes.new('ShaderNodeTexImage')
        ink.image = bpy.data.images.load(str(image))
        link(ink.outputs['Color'], shader['Base Color'])
        return mat
    if not grain or export:
        return mat
    coord = nodes.new('ShaderNodeTexCoord')
    mapping = nodes.new('ShaderNodeMapping')
    mapping.inputs['Scale'].default_value = (28, 29, 2.4)
    link(coord.outputs['Object'], mapping.inputs['Vector'])
    tex = nodes.new('ShaderNodeTexNoise')
    tex.inputs['Scale'].default_value = 4
    tex.inputs['Detail'].default_value = 3
    link(mapping.outputs[0], tex.inputs['Vector'])
    tint = nodes.new('ShaderNodeMixRGB')
    link(tex.outputs['Fac'], tint.inputs['Fac'])
    tint.inputs[1].default_value = color
    tint.inputs[2].default_value = (.31, .12, .028, 1)
    if image:
        ink = nodes.new('ShaderNodeTexImage')
        ink.image = bpy.data.images.load(str(image))
        ink.extension = 'EXTEND'
        link(ink.outputs['Color'], tint.inputs[1])
        tint.blend_type = 'MULTIPLY'
        tint.inputs[2].default_value = (.82,.75,.66,1)
        shader['Coat Weight'].default_value = .38
        shader['Coat Roughness'].default_value = .21
    link(tint.outputs[0], shader['Base Color'])
    bump = nodes.new('ShaderNodeBump')
    bump.inputs['Distance'].default_value = .00055 if image else .002
    link(tex.outputs['Fac'], bump.inputs['Height'])
    link(bump.outputs[0], shader['Normal'])
    return mat


wood = material('Linden', (.72,.43,.19,1) if export else (.99, .68, .34, 1), .51)
# Profile points (radius, height). The two shells meet at the waist.
lower = [(.345, 0), (.366, .009), (.38, .036), (.387, .07), (.467, .219),
         (.515, .40), (.524, .55), (.511, .705), (.471, .87), (.46, .91)]
upper = [(.46, .91), (.427, 1.01), (.376, 1.116), (.349, 1.203),
         (.372, 1.31), (.403, 1.446), (.402, 1.585), (.365, 1.737),
         (.297, 1.851), (.207, 1.936), (.109, 1.982), (0, 2)]
ratio = .715
seat = .063


def curve(points):
    samples = []
    for i, (a, b) in enumerate(zip(points, points[1:])):
        p = points[max(0, i-1)]
        q = points[min(len(points)-1, i+2)]
        steps = 3 if export else 8
        for j in range(steps):
            t = j/steps
            samples.append(tuple(x + t*.5*((y-u) + t*((2*u-5*x+4*y-v) +
                                 t*(3*x-3*y+v-u))) for u,x,y,v in zip(p,a,b,q)))
    return samples+[points[-1]]


def lathe(name, profile, paint_range, finish):
    verts, faces, uvs, slots = [], [], [], []
    if export:
        export_shell(profile, paint_range, finish)
        return
    count = 128
    previous = []
    for i, (radius, z) in enumerate(profile):
        ring = []
        for j in range(count if radius else 1):
            t = tau*(j/count-.5)
            ring.append(len(verts))
            verts.append((radius*sin(t), -radius*cos(t), z))
        if previous:
            for j in range(count):
                corners = [(previous[j%len(previous)], j, profile[i-1][1]),
                           (previous[(j+1)%len(previous)], j+1, profile[i-1][1]),
                           (ring[(j+1)%len(ring)], j+1, z), (ring[j%len(ring)], j, z)]
                face = {}
                for k, u, v in corners:
                    face[k] = (u/count, v/2)
                faces.append(tuple(face))
                uvs.extend(face.values())
                slots.append(0 if i in paint_range else 1)
        previous = ring
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.materials.append(finish)
    mesh.materials.append(wood)
    mesh.polygons.foreach_set('material_index', slots)
    mesh.polygons.foreach_set('use_smooth', [True]*len(faces))
    uv = mesh.uv_layers.new()
    uv.data.foreach_set('uv', [x for point in uvs for x in point])
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    return obj


def doll(i):
    finish = material(f'Lacquer {i}', (1,1,1,1), .34, paint(i))
    bottom = curve(lower)
    top = curve(upper)
    if i == 4:
        return [lathe('Solid baby', [(0,0)]+bottom+top[1:], range(2, len(bottom)+len(top)), finish)]
    # Male shoulder on the base, matching socket in the cap.
    base = [(0,0), (.335,0)]+bottom[:-1]+[(.46,.905),(.456,.909),
            (.445,.909),(.422,.909),(.42,.913),(.405,.971),(.4,.977),(.388,.977),
            (.383,.971),(.383,.908),(.388,.892)]
    inner = curve([(.312,seat),(.34,seat),(.354,.082),(.433,.241),(.479,.405),
                   (.486,.55),(.476,.705),(.44,.846),(.388,.892)])
    base.extend(inner[-2::-1]+[(0,seat)])
    cap = [(.427,.911),(.451,.911),(.457,.912),(.459,.915)]+top[1:]
    inside = curve([(.426,.914),(.408,.986),(.398,.995),(.389,1.008),
                    (.342,1.113),(.316,1.203),(.339,1.317),(.368,1.446),
                    (.368,1.585),(.332,1.724),(.264,1.83),(.182,1.905),(.1,1.946),(0,1.96)])
    cap.extend(inside[::-1]+[cap[0]])
    # The entire child must pass through the lip. Check its seated profile
    # against both inner walls as well, including the narrow neck.
    assert ratio*max(r for r,z in bottom+top) < .383
    cavity = inner + [(.383,.908),(.383,.977)] + inside[1:]
    for r, z in bottom+top:
        h = seat+ratio*z
        if h <= seat:
            continue
        wall = next(a+(b-a)*(h-u)/(v-u) for (a,u),(b,v) in zip(cavity, cavity[1:]) if u<h<=v)
        assert r*ratio < wall, (h, r*ratio, wall)
    return [lathe(f'Bowl {i}',base,range(3,len(bottom)+4),finish),
            lathe(f'Hood {i}',cap,range(2,len(top)+3),finish)]


# The collision and rendering files share one index per splinter. Coordinates
# are relative to the centre of the largest doll, with Y up in the game.
def game(v):
    return Vector((v.x, v.z, -v.y))


def rounded(v):
    return [round(x, 6) for x in v]


def export_shell(profile, paint_range, finish):
    import bmesh
    # Cut the closed lathe along the grain. Vary the edge with height, keeping
    # adjacent sectors on the same boundary and the artwork in register.
    if profile[-1] == profile[0]:
        profile = profile[:-1]
    sectors = 4 if level == 4 else 8
    steps = [10, 8, 6, 5, 8][level]
    n = steps*sectors
    for sector in range(sectors):
        verts, faces, uvs, slots, normals = [], [], [], [], []
        rings = []
        for i, (radius, z) in enumerate(profile):
            ring = []
            for j in range(steps+1 if radius else 1):
                u = (steps*sector+j)/n
                t = tau*(u-.5)
                t += (.028*sin(18*z+level) + .014*sin(39*z) + .06*sin(4*z))*sin(t*.5+pi/2)
                ring.append((len(verts), t/tau+.5))
                verts.append(Vector((radius*sin(t), -radius*cos(t), z))*scale + origin)
            rings.append(ring)

        def side(i, j):
            ring = rings[i]
            k,u = ring[j%len(ring)]
            r,z = profile[i]
            a,b = profile[i-1], profile[(i+1)%len(profile)]
            t = (u-.5)*tau
            normal = Vector(((b[1]-a[1])*sin(t), -(b[1]-a[1])*cos(t), a[0]-b[0])).normalized()
            if r == 0:
                normal = Vector((0,0,1 if a[0]>b[0] else -1))
            return k, (u,z/2), normal

        for i in range(len(profile)):
            if not i and not profile[0][0]:
                continue
            for j in range(steps):
                corners = [side(i-1,j), side(i-1,j+1), side(i,j+1), side(i,j)]
                unique = {k:(uv,normal) for k,uv,normal in corners}
                faces.append(tuple(unique))
                slots.append(0 if i in paint_range else 1)
                for uv,normal in unique.values():
                    uvs.extend(uv)
                    normals.append(normal)
        for j in (0,-1):
            edge = [ring[j][0] for ring in rings]
            faces.append(edge if j==0 else edge[::-1])
            slots.append(1)
            uvs.extend([0,0]*len(edge))
            normals.extend([(0,0,0)]*len(edge))

        mesh = bpy.data.meshes.new('Splinter')
        mesh.from_pydata(verts, [], faces)
        mesh.materials.append(finish)
        mesh.materials.append(wood)
        mesh.polygons.foreach_set('material_index', slots)
        mesh.uv_layers.new().data.foreach_set('uv', uvs)
        mesh.normals_split_custom_set(normals)
        obj = bpy.data.objects.new(f'Piece{len(cells)}', mesh)
        scene.collection.objects.link(obj)
        obj['piece'] = len(cells)

        bm = bmesh.new()
        bm.from_mesh(mesh)
        volume = bm.calc_volume()
        bm.free()
        # Omit the thin floor under the next child's feet from the convex
        # proxy so it can land on the bed while the petals slide apart.
        pts = [game(v) for v in verts if level == 4 or
               (v.xy.length > .30*scale or v.z-origin.z > 1.6*scale)]
        proxy = list(dict.fromkeys(tuple(max(pts, key=d.dot)) for d in directions))
        center = sum(map(Vector, proxy), Vector())/len(proxy)
        assert volume > 0 and len(proxy) >= 4
        cells.append(dict(center=rounded(center), volume=round(volume,9),
                          vertices=[v for p in proxy for v in rounded(Vector(p)-center)]))


if export:
    folder = Path(__file__).resolve().parents[2] / 'src/assets/models'
    directions = [Vector((x,y,z)) for x in (-1,0,1) for y in (-1,0,1)
                  for z in (-1,0,1) if x or y or z]
    cells, shells = [], []
    scale = .60
    origin = Vector((0,0,-scale))
    for level in range(5):
        start = len(cells)
        doll(level)
        shells.append(dict(start=start, height=round(2*scale,6), y=round(origin.z+scale,6)))
        origin.z += seat*scale
        scale *= ratio
    data = dict(cells=cells, shells=shells)
    (folder/'dolls.json').write_text(json.dumps(data, separators=(',',':'))+'\n')
    bpy.ops.export_scene.gltf(filepath=str(folder/'dolls.glb'), export_extras=True, export_format='GLB')
    raise SystemExit(0)


dolls = [doll(i) for i in range(5)]
bpy.ops.mesh.primitive_plane_add(size=2000)
bpy.context.object.data.materials.append(material('Blue slate', (.042,.077,.097,1), .82, grain=False))
for pos, power, size, tint in [
    ((-3.8,-4,5), 620, 3.4, (1,.87,.74)), ((3.4,-2.2,3.8), 345, 2.7, (.85,.93,1)),
    ((-1,3,4), 690, 2.5, (1,.91,.77))]:
    bpy.ops.object.light_add(type='AREA', location=pos)
    lamp = bpy.context.object
    lamp.data.energy, lamp.data.size, lamp.data.color = power, size, tint
    lamp.rotation_euler = (Vector((0,0,1))-Vector(pos)).to_track_quat('-Z','Y').to_euler()
bpy.ops.object.camera_add()
cam = scene.camera = bpy.context.object
cam.data.lens = 68


def place(i, x, y, z=0, angle=0):
    for part in dolls[i]:
        part.hide_render = False
        part.scale = (ratio**i,)*3
        part.location = (x,y,z)
        part.rotation_euler = (0,0,angle)


def render(name, camera, target, width=1600, height=1160):
    if not os.getenv('VIEW') or name in os.environ['VIEW'].split():
        scene.render.resolution_x, scene.render.resolution_y = width, height
        cam.location = camera
        cam.rotation_euler = (Vector(target)-Vector(camera)).to_track_quat('-Z','Y').to_euler()
        scene.render.filepath = str(out/(name+'.png'))
        bpy.ops.render.render(write_still=True)
    for parts in dolls:
        for obj in parts:
            obj.hide_render = True


for i, (x,y,turn) in enumerate([(-1.13,.33,.32),(-.18,0,.19),(.52,-.15,-.06),
                                (1.05,-.27,-.15),(1.46,-.39,-.27)]):
    place(i,x,y,angle=turn)
render('family', (0,-7.82,2.72), (0,0,.966), 1800, 1100)
place(0,0,0,angle=.08)
render('portrait', (.21,-3.28,2.24), (0,0,1.29), 1320, 1250)
place(0,-.57,0)
place(1,-.57,0,seat,.18)
hood = dolls[0][1]
hood.rotation_euler = (-1.68,0,.89)
hood.rotation_euler.rotate_axis("Z", -1.26)
hood.location = (1.65,-.79,.0)
hood.location.z = -min((hood.rotation_euler.to_matrix() @ v.co).z for v in hood.data.vertices)
render('open', (.17,-5.36,3.19), (0,0,.72))
for i in range(5):
    place(i, [-1.13,-.18,.52,1.05,1.46][i], 0, angle=.13)
    if i < 4:
        dolls[i][1].location.z += .41
render('shells', (0,-8.25,4.27), (0,0,1.11))
place(0,-.46,0,angle=.97)
place(1,.51,0,angle=2.61)
render('profile', (0,-5.72,2.51), (0,0,1.0), 1350, 1300)
