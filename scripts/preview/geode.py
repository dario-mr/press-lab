"""Render a matching amethyst geode pair. Run with Blender in background mode."""
import os
import sys
import json
from math import acos, cos, sin, tau, sqrt
from pathlib import Path
from random import Random

import bpy
from mathutils import Vector, Euler, noise

preview = Path(__file__).resolve().parents[2] / '.previews' / 'geode'
preview.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = int(os.getenv('SAMPLES', '28'))
scene.cycles.use_denoising = True
scene.world = bpy.data.worlds.new('Studio')
scene.world.color = (.19, .21, .29)
scene.view_settings.look = 'AgX - Medium High Contrast'
export = '--export' in sys.argv
rng = Random(934)


def rgb(code):
    return tuple((v / 255)**2.2 for v in bytes.fromhex(code)) + (1,)


def mineral(name, color, roughness, flecks=None, grain=0, glass=0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    link = mat.node_tree.links.new
    shader = nodes.get('Principled BSDF').inputs
    shader['Base Color'].default_value = rgb(color)
    shader['Roughness'].default_value = roughness
    shader['Transmission Weight'].default_value = glass
    shader['IOR'].default_value = 1.55
    if grain:
        coord = nodes.new('ShaderNodeTexCoord').outputs['Object']
        def texture(scale):
            tex = nodes.new('ShaderNodeTexNoise')
            tex.inputs['Scale'].default_value = scale
            tex.inputs['Detail'].default_value = 6
            tex.inputs['Roughness'].default_value = .73
            link(coord, tex.inputs['Vector'])
            return tex.outputs['Fac']
        ramp = nodes.new('ShaderNodeValToRGB')
        for stop, value, tint in zip(ramp.color_ramp.elements, (.33, .68), (color, flecks)):
            stop.position, stop.color = value, rgb(tint)
        link(texture(6), ramp.inputs['Fac'])
        link(ramp.outputs['Color'], shader['Base Color'])
        bump = nodes.new('ShaderNodeBump')
        bump.inputs['Distance'].default_value = grain
        link(texture(68), bump.inputs['Height'])
        link(bump.outputs['Normal'], shader['Normal'])
    return mat


bands = [
    mineral('Basalt', '25222a', .86, '96816b', .048),
    mineral('Weathered rind', '625142', .76, 'd4b28e', .033),
    mineral('Chalcedony', '544d5b', .44, 'c1b2a1', .013),
    mineral('Silica', 'c5b6b2', .41, 'fff5df', .009),
    mineral('Grey agate', '645e72', .42, 'c3b9c9', .01),
    mineral('Quartz', 'b8a7ba', .32, 'fffaff', .008),
    mineral('Violet matrix', '49266c', .34, 'c89ee0', .01),
]
for i, color in enumerate(('331163', '542198', '7333bd', '9952dc', 'b67dea', 'd5b8fa')):
    bands.append(mineral(f'Amethyst {i}', color, .068, glass=.64))


def field(p, scale):
    return noise.noise(p * scale, noise_basis='PERLIN_NEW')


# Both shells sample the same uneven fracture surface and outer contour.
def fracture(p):
    q = Vector((0, p.y, p.z))
    return .075*field(q, 3) + .023*field(q, 14) + .009*field(q, 44)


def surface(d, radius):
    p = Vector((1.12*d.x, .98*d.y, .87*d.z))
    bulge = .145*field(d, 1.7) + .063*field(d, 5) + .025*field(d, 13)
    grit = .016*field(d, 32) + .009*field(d, 65)
    # Vary band thickness around the rim, preserving the common contour.
    radius += (1-radius)*(.15*field(d, 4) + .11*field(d, 10))
    p *= radius * (1 + bulge + grit)
    p.x += fracture(p)
    p.z = max(-.735, p.z)
    return p


def half(sign):
    verts, faces, materials = [], [], []

    def face(indices, mat):
        faces.append(indices if sign > 0 else indices[::-1])
        materials.append(mat)

    count = 96 if export else 192
    owners = []
    steps = count // 4
    rings_by_angle = {}
    # From the outside pole across the fracture bands and back into the cavity.
    rings = [(i*tau/count, 1., 0) for i in range(steps+1)]
    strata = [
        (.972, 1), (.925, 2), (.917, 3), (.895, 4), (.883, 3), (.871, 4),
        (.862, 3), (.852, 4), (.805, 5), (.762, 6)]
    rings.extend((tau/4, r, m) for r, m in strata)
    rings.extend((i*tau/count, .762, 6) for i in reversed(range(steps)))
    previous = []
    for angle, radius, mat in rings:
        ring = []
        for j in range(count if angle else 1):
            t = j*tau/count
            d = Vector((sign*cos(angle), sin(angle)*cos(t), sin(angle)*sin(t)))
            ring.append(len(verts))
            verts.append(surface(d, radius))
        if export:
            rings_by_angle[round(angle*count/tau), radius] = ring
            belt = int(min(angle, previous_angle if previous else angle) >= tau/8)
        if previous:
            for j in range(count):
                quad = (previous[j % len(previous)], ring[j % len(ring)],
                        ring[(j+1) % len(ring)], previous[(j+1) % len(previous)])
                face(tuple(dict.fromkeys(quad)), mat)
                if export:
                    owners.append(2*(j*8//count) + belt)
        previous = ring
        previous_angle = angle

    # Close each sector along radial cuts. Winding follows the directed edge
    # of the outer surface, reversed on the adjoining sector.
    if export:
        # Follow the same mineral layers from the equator to each pole.
        # Reuse the equatorial vertices so corners meet without a seam.
        columns = {}
        def column(i, j):
            j = j % count if i else 0
            if (i, j) not in columns:
                angle, t = i*tau/count, j*tau/count
                d = Vector((sign*cos(angle), sin(angle)*cos(t), sin(angle)*sin(t)))
                indices = [rings_by_angle[i, 1][j]]
                for radius, _ in strata:
                    if (i, radius) in rings_by_angle:
                        indices.append(rings_by_angle[i, radius][j])
                    else:
                        indices.append(len(verts))
                        verts.append(surface(d, radius))
                columns[i, j] = indices
            return columns[i, j]

        # Keep a single quad for mass and collision calculations. Only the
        # display mesh needs individual bands across the thickness of a cut.
        layers_by_face = {}

        def cap(owner, a, b):
            left, right = column(*a), column(*b)
            face((right[0], left[0], left[-1], right[-1]), -1)
            owners.append(owner)
            if sign < 0:
                left, right = right, left
            layers_by_face[faces[-1]] = [
                ((right[k], left[k], left[k+1], right[k+1]), mat)
                for k, (_, mat) in enumerate(strata)
            ]

        for sector in range(8):
            lo, hi = sector*count//8, (sector+1)*count//8
            for i in range(steps):
                owner = sector*2 + int(i >= steps//2)
                cap(owner, (i, lo), (i+1, lo))
                cap(owner, (i+1, hi), (i, hi))
            for j in range(lo, hi):
                a, b = (steps//2, j), (steps//2, j+1)
                cap(sector*2, a, b)
                cap(sector*2+1, b, a)


    # A spiral distributes roots over equal areas. Larger points grow deeper
    # in the hollow, with a fringe of small, pale crystals around the opening.
    points = 420 if export else 850
    for i in range(points):
        x = .055 + .945*((i + .5)/points)**1.25
        t = i*2.399963 + rng.uniform(-.041, .041)
        r = sqrt(1-x*x)
        d = Vector((sign*x, r*cos(t), r*sin(t)))
        root = surface(d, .802)
        axis = (-d + Vector([rng.uniform(-.24, .24) for _ in range(3)])).normalized()
        rotation = axis.to_track_quat('Z', 'Y')
        width = rng.uniform(.031, .073) * min(1, .28+3*x)
        if export:
            width *= 1.3
        height = width*rng.uniform(1.45, 3.5) + .049
        tint = round(2.6 + 2.5*max(0, 1-4*x) + field(d, 3)*2 + rng.uniform(-1, 1))
        tint = max(1, min(5, tint))
        phase = rng.random()*tau
        start = len(verts)
        for k in range(6):
            a = phase + k*tau/6
            offset = rotation @ Vector((cos(a), sin(a), 0)) * width
            verts.extend([root + offset, root + offset*.93 + axis*(height-width*rng.uniform(.65, 1.1))])
        tip = len(verts)
        verts.append(root + axis*height)
        # Keep each crystal on its side of the irregular split.
        if x < .33:
            for v in verts[start:]:
                v.x = sign*max(sign*v.x, sign*fracture(v)+.012)
        for k in range(6):
            a, b = start+2*k, start+2*((k+1)%6)
            faces.extend([(a, b, b+1, a+1), (a+1, b+1, tip)])
            materials.extend([7+tint, 6+tint])
        faces.append(tuple(range(start+10, start-1, -2)))
        materials.append(6)
        if export:
            owner = 2*int((t % tau)*8/tau) + int(acos(x) >= tau/8)
            owners.extend([owner]*13)
    if export:
        chunks = [[] for _ in range(16)]
        for owner, polygon, mat in zip(owners, faces, materials, strict=True):
            chunks[owner].append((polygon, mat))
        return [(verts, chunk, layers_by_face) for chunk in chunks]
    mesh = bpy.data.meshes.new('Geode')
    mesh.from_pydata(verts, [], faces)
    for mat in bands:
        mesh.materials.append(mat)
    mesh.polygons.foreach_set('material_index', materials)
    obj = bpy.data.objects.new('Left' if sign < 0 else 'Right', mesh)
    scene.collection.objects.link(obj)
    return obj


def export_game(chunks):
    import bmesh

    folder = Path(__file__).resolve().parents[2] / 'src/assets/models'
    # Bake mineral variation into corner colours, sharing three PBR materials.
    layers = [mineral(name, 'ffffff', rough) for name, rough in
              [('Rock', .86), ('Agate', .37), ('Amethyst points', .14)]]
    colors = [rgb(c) for c in ('776655', 'a38770', '827582', 'f6e8d9', '928498',
                               'e2d9ec', '854fb1', '38115f', '53218d', '7233b6',
                               '9650ce', 'ac72e0', 'ceb0f1')]
    bounds = [Vector(f(v[k] for verts in (chunks[0][0], chunks[-1][0]) for v in verts)
                     for k in range(3)) for f in (min, max)]
    center = sum(bounds, Vector()) / 2
    scale = .96 / (bounds[1].x-bounds[0].x)

    def game(v):
        return Vector((v.x, v.z, -v.y))

    def rounded(v):
        return [round(x, 6) for x in v]

    directions = [Vector((x,y,z)) for x in (-1,0,1) for y in (-1,0,1)
                  for z in (-1,0,1) if x or y or z]
    data = dict(size=rounded(map(abs, game((bounds[1]-bounds[0])*scale))), cells=[])
    # Compute the skin normals before separating the pieces. Shared positions
    # across cuts must have the same shading while the rock is still intact.
    normals = {}
    def key(p):
        return tuple(rounded(p))

    for verts, chunk, _ in chunks:
        for face, mat in chunk:
            if mat != 0:
                continue
            points = [verts[i] for i in face]
            n = sum((p.cross(q) for p, q in zip(points, points[1:]+points[:1])), Vector())
            for p in points:
                k = key(p)
                normals[k] = normals.get(k, Vector()) + n

    def sector_mesh(verts, chunk):
        ids = dict.fromkeys(i for face, _ in chunk for i in face)
        lookup = {i: j for j, i in enumerate(ids)}
        positions = [verts[i] for i in ids]
        mesh = bpy.data.meshes.new('Sector')
        mesh.from_pydata([(v-center)*scale for v in positions], [],
                         [tuple(lookup[i] for i in face) for face, _ in chunk])
        return mesh, positions

    for index, (verts, chunk, layers_by_face) in enumerate(chunks):
        mesh, _ = sector_mesh(verts, chunk)
        bm = bmesh.new()
        bm.from_mesh(mesh)
        volume = bm.calc_volume()
        bm.free()
        rock = {i for f, (_, mat) in zip(mesh.polygons, chunk) if mat in (0, 6) for i in f.vertices}
        pts = [game(mesh.vertices[i].co) for i in rock]
        proxy = list(dict.fromkeys(tuple(max(pts, key=d.dot)) for d in directions))
        origin = sum(map(Vector, proxy), Vector()) / len(proxy)
        assert volume > 0 and len(proxy) >= 4
        data['cells'].append(dict(center=rounded(origin), volume=round(volume, 8),
                                  vertices=[v for p in proxy for v in rounded(Vector(p)-origin)]))
        bpy.data.meshes.remove(mesh)

        display = []
        for face, mat in chunk:
            if mat == -1:
                display.extend(layers_by_face[face])
            else:
                display.append((face, mat))
        mesh, positions = sector_mesh(verts, display)
        for layer in layers:
            mesh.materials.append(layer)
        attr = mesh.color_attributes.new(name='Color', type='BYTE_COLOR', domain='CORNER')
        corner_normals = []
        for polygon, (_, mat) in zip(mesh.polygons, display):
            polygon.material_index = 0 if mat == 0 else 1 if mat < 7 else 2
            for loop in polygon.loop_indices:
                p = positions[mesh.loops[loop].vertex_index]
                corner_normals.append(normals[key(p)].normalized() if mat == 0 else polygon.normal)
                if mat == 0:
                    value = .83 + .86*field(p, 6) + .58*field(p, 25) + .43*field(p, 78)
                    color = tuple(c*max(.13, value) for c in colors[mat][:3]) + (1,)
                else:
                    color = colors[mat]
                attr.data[loop].color = color
        mesh.normals_split_custom_set(corner_normals)
        obj = bpy.data.objects.new(f'Sector{index}', mesh)
        scene.collection.objects.link(obj)
        obj['piece'] = index
    (folder/'geode.json').write_text(json.dumps(data, separators=(',', ':'))+'\n')
    bpy.ops.export_scene.gltf(filepath=str(folder/'geode.glb'), export_extras=True,
                              export_vertex_color='ACTIVE', export_texcoords=False, export_format='GLB')


pair = [half(-1), half(1)]
if export:
    export_game(pair[0]+pair[1])
    raise SystemExit(0)
bpy.ops.mesh.primitive_plane_add(size=200, location=(0, 0, -.735))
bpy.context.object.data.materials.append(mineral('Slate', '283645', .81))
for pos, power, size, tint in [
    ((-3, -4, 5), 620, 3, (1, .89, .78)), ((2, 3, 4), 840, 2, (.75, .85, 1)),
    ((4, -2, 2), 280, 1, (1, .83, .91)), ((-2, 1, 2), 110, .35, (.86, .9, 1))]:
    bpy.ops.object.light_add(type='AREA', location=pos)
    lamp = bpy.context.object
    lamp.data.energy, lamp.data.size, lamp.data.color = power, size, tint
    lamp.rotation_euler = (-Vector(pos)).to_track_quat('-Z', 'Y').to_euler()
bpy.ops.object.camera_add()
cam = scene.camera = bpy.context.object
cam.data.lens = 60
scene.render.resolution_x, scene.render.resolution_y = 1500, 1050
scene.render.resolution_percentage = int(os.getenv('SCALE', '100'))


def render(name, pos, target):
    cam.location = pos
    cam.rotation_euler = (Vector(target)-Vector(pos)).to_track_quat('-Z', 'Y').to_euler()
    scene.render.filepath = str(preview / (name+'.png'))
    bpy.ops.render.render(write_still=True)


render('whole', (2.1, -4.7, 2.1), (0, 0, 0))
for sign, obj in zip((-1, 1), pair):
    obj.rotation_euler = Euler((0, sign*.78, sign*1.13))
    low = min((obj.rotation_euler.to_matrix() @ v.co).z for v in obj.data.vertices)
    obj.location = (sign*1.09, sign*.19, -.735-low)
render('split', (.3, -6.5, 5.3), (0, 0, -.02))
pair[1].hide_render = True
render('profile', (-4.15, -3.7, 2.95), (-1.09, -.09, 0))
render('detail', (-.24, -2.05, 1.37), (-1.1, -.4, .14))
