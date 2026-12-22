"""Studio studies of a 20 cm disco ball with ~10 mm mirror facets.
Append -- --export for the game GLB and collision JSON. One unit is 1 cm. VIEW selects space-separated shots, SCALE and SAMPLES control proofs.
"""
import os
import sys
from math import atan2, cos, sin, pi, tau
from pathlib import Path
from random import Random

import bpy
from mathutils import Matrix, Vector

output = Path(__file__).resolve().parents[2] / '.previews' / 'disco-ball'
output.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'
scene.unit_settings.scale_length = .01
scene.render.engine = 'CYCLES'
scene.cycles.samples = int(os.getenv('SAMPLES', '24'))
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 5
scene.cycles.sample_clamp_indirect = 6
scene.view_settings.look = 'AgX - Medium High Contrast'
scene.render.resolution_percentage = int(os.getenv('SCALE', '100'))
scene.render.resolution_x, scene.render.resolution_y = 1500, 1250
scene.world = bpy.data.worlds.new('Studio')
scene.world.use_nodes = True
world = scene.world.node_tree
env = world.nodes.new('ShaderNodeTexEnvironment')
env.image = bpy.data.images.load(str(Path(bpy.utils.system_resource('DATAFILES')) / 'studiolights/world/interior.exr'))
neutral = world.nodes.new('ShaderNodeHueSaturation')
neutral.inputs['Saturation'].default_value = .07
world.links.new(env.outputs[0], neutral.inputs['Color'])
world.links.new(neutral.outputs[0], world.nodes['Background'].inputs[0])
world.nodes['Background'].inputs[1].default_value = .46


def finish(name, color, metallic, roughness):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes['Principled BSDF'].inputs
    shader['Base Color'].default_value = (*color, 1)
    shader['Metallic'].default_value = metallic
    shader['Roughness'].default_value = roughness
    return mat


silver = finish('Silver mirror', (.83, .91, .98), 1, .055)
edge = finish('Cut edge', (.24, .38, .39), .65, .21)
back = finish('Backing paint', (.052, .085, .087), .38, .51)
steel = finish('Chrome', (.52, .56, .61), 1, .19)
shell = finish('Graphite plastic', (.035, .042, .055), .09, .49)
origin = Vector((0, 0, 10))
bpy.ops.mesh.primitive_uv_sphere_add(radius=9.82, segments=128, ring_count=64, location=origin)
bpy.context.object.name = 'Core'
bpy.context.object.data.materials.append(shell)
bpy.ops.object.shade_smooth()


def cap(name, z, radius, depth, material):
    bpy.ops.mesh.primitive_cylinder_add(vertices=64, radius=radius, depth=depth, location=(0, 0, z))
    obj = bpy.context.object
    obj.name = name
    obj.data.materials.append(material)
    bevel = obj.modifiers.new('Rolled rim', 'BEVEL')
    bevel.width, bevel.segments = .034, 3


cap('Foot', .08, .95, .16, steel)
cap('Mount', 19.91, .97, .16, steel)
cap('Washer', 20.02, .63, .09, shell)
cap('Eyelet stem', 20.17, .26, .29, steel)
bpy.ops.mesh.primitive_torus_add(major_radius=.74, minor_radius=.135, major_segments=64,
                                minor_segments=16, location=(0, 0, 20.96), rotation=(pi/2, 0, .28))
bpy.context.object.name = 'Hanging eye'
bpy.context.object.data.materials.append(steel)
bpy.ops.object.shade_smooth()

# Fit planar trapezoids between parallels. Change the tile count at each
# latitude to keep the width near 1 cm without narrowing the polar rows.
rng = Random(31)
groups = {}
bands = 31
for row in range(1, bands-1):
    latitude = (row + .5) * pi / bands - pi/2
    count = round(tau * 9.95 * cos(latitude))
    phase = rng.uniform(-.45, .45)
    for column in range(count):
        angle = tau * ((column + phase) / count - .25)
        normal = Vector((cos(latitude)*cos(angle), cos(latitude)*sin(angle), sin(latitude)))
        east = Vector((-sin(angle), cos(angle), 0))
        north = normal.cross(east)
        center = origin + normal * 9.91
        # Slight hand-set variation breaks up the reflected softboxes.
        turn, tilt = rng.uniform(-.018, .018), rng.uniform(-.018, .018)
        key = (row, column // 3)
        verts, faces = groups.setdefault(key, ([], []))
        start = len(verts)
        for depth in (-.091, .09):
            for x, y in ((-1,-1), (1,-1), (1,1), (-1,1)):
                u = x * (9.82 * cos(latitude + y*pi/(2*bands)) * sin(pi/count) - .019)
                v = y * .48
                verts.append(center + east*u + north*v + normal*(depth + turn*u + tilt*v))
        for face in ((4,5,6,7), (3,2,1,0), (0,1,5,4), (1,2,6,5), (2,3,7,6), (3,0,4,7)):
            faces.append([start+i for i in face])

tiles = {}
for key, (verts, faces) in groups.items():
    mesh = bpy.data.meshes.new('Glass')
    mesh.from_pydata(verts, [], faces)
    for material in (silver, back, edge):
        mesh.materials.append(material)
    for poly in mesh.polygons:
        poly.material_index = (0, 1, 2, 2, 2, 2)[poly.index % 6]
    obj = bpy.data.objects.new('Strip %02d-%02d' % key, mesh)
    scene.collection.objects.link(obj)
    bevel = obj.modifiers.new('Ground edge', 'BEVEL')
    bevel.width, bevel.segments, bevel.material = .018, 2, 0
    tiles[key] = obj

def export_game():
    """Export leaves in crush order. The game groups the unbroken rows."""
    import json
    from math import floor

    folder = Path(__file__).resolve().parents[2] / 'src/assets/models'
    scene.unit_settings.scale_length = 1
    scale = .04
    midpoint = Vector((0, 0, 10.9175))
    data = dict(size=[.8, .8734, .8], cells=[], bands=[])
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.update()
    hardware = {o.name: o for o in scene.objects if o.name not in ('Core',) and o not in tiles.values()}

    def coords(v):
        return [round(t*scale, 6) for t in (v.x, v.z, -v.y)]

    def piece(kind, verts, faces, materials, hull, volume):
        center = sum(hull, Vector()) / len(hull)
        index = len(data['cells'])
        data['cells'].append(dict(kind=kind, center=coords(center-midpoint), volume=round(volume*scale**3, 8),
                                  vertices=[v for p in hull for v in coords(p-center)]))
        mesh = bpy.data.meshes.new('Panel')
        mesh.from_pydata([(v-midpoint)*scale for v in verts], [], faces)
        for mat in dict.fromkeys(materials):
            mesh.materials.append(mat)
        for poly, mat in zip(mesh.polygons, materials):
            poly.material_index = mesh.materials.find(mat.name)
        obj = bpy.data.objects.new(f'Panel{index}', mesh)
        scene.collection.objects.link(obj)
        obj['piece'] = index
        obj.select_set(True)

    def fittings(names, verts, faces, mats):
        for name in names:
            obj = hardware[name]
            start = len(verts)
            verts.extend(obj.matrix_world @ v.co for v in obj.data.vertices)
            for poly in obj.data.polygons:
                faces.append([start+i for i in poly.vertices])
                mats.append(obj.data.materials[0])

    verts, faces, mats = [], [], []
    fittings(['Hanging eye', 'Eyelet stem', 'Washer', 'Mount'], verts, faces, mats)
    piece('eye', verts, faces, mats, [Vector((x,y,z)) for x in (-.81,.81)
                              for y in (-.2,.2) for z in (20,21.8)], 6)
    # Match the studio facets. One chamfer per face keeps the normal change
    # at each rim without the dense rounded bevels used in the close-up.
    mirrors = []
    for obj in tiles.values():
        for i in range(0, len(obj.data.vertices), 8):
            corners = [obj.data.vertices[i+j].co.copy() for j in range(8)]
            mirrors.append((sum(corners, Vector())/8, corners))

    def point(row, sector, radius):
        lat = pi * (row/bands - .5)
        az = tau * sector
        return origin + radius * Vector((cos(lat)*cos(az), cos(lat)*sin(az), sin(lat)))

    for low, high, count in [(26,31,6), (21,26,10), (16,21,12), (11,16,12), (6,11,10), (0,6,6)]:
        data['bands'].append(len(data['cells']))
        panels = [[] for _ in range(count)]
        for center, corners in mirrors:
            row = (1 - (center-origin).angle(Vector((0,0,1)))/pi)*bands
            if low <= row < high:
                az = atan2(center.y, center.x) / tau % 1
                panels[floor(az*count)].append((floor(row), corners))
        for k, panel in enumerate(panels):
            # A curved black backing with a finished inside and fracture edges.
            verts, faces, mats = [], [], []
            def quad(a,b,c,d):
                faces.append((a,b,c,d))
                mats.append(shell)
            for r in range(low, high+1):
                for j in range(5):
                    for radius in (9.22, 9.82):
                        verts.append(point(r, (k+j/4)/count, radius))
                    i = len(verts)-2
                    if r > low and j:
                        quad(i-11,i-9,i+1,i-1)
                        quad(i-12,i-2,i,i-10)
                    if j and r == low:
                        quad(i-2,i,i+1,i-1)
                    if j and r == high:
                        quad(i-2,i-1,i+1,i)
                    if r > low and j == 0:
                        quad(i-10,i-9,i+1,i)
                    if r > low and j == 4:
                        quad(i-10,i,i+1,i-9)
            if low == k == 0:
                fittings(['Foot'], verts, faces, mats)
            # Inscribed collision proxies leave clearance between glass and
            # backing so detachment doesn't fire tiles out of the press.
            def proxy(inner, outer, bottom, top):
                return [point(r, (k+j)/count, radius)
                        for r in (bottom+.1, (bottom+top)/2, top-.1)
                        for j in (.06,.5,.94) for radius in (inner,outer)]
            piece('plastic', verts, faces, mats, proxy(8.98,9.34,low,high), len(panel)*.43)
            # Alternate the single-row strip between neighbouring panels.
            start, end = max(1, low), min(30, high)
            cuts = [start, start+2, end] if end-start == 4 else [start, start+1+k%2, start+3, end]
            for bottom, top in zip(cuts, cuts[1:]):
                strip = [corners for row, corners in panel if bottom <= row < top]
                assert strip
                verts, faces, mats = [], [], []
                for corners in strip:
                    start = len(verts)
                    front = sum(corners[4:], Vector())/4
                    verts.extend(corners[:4])
                    verts.extend(a.lerp(b, .88) for a,b in zip(corners, corners[4:]))
                    verts.extend(v.lerp(front, .05) for v in corners[4:])
                    for face, mat in [((3,2,1,0), back), ((8,9,10,11), silver)]:
                        faces.append([start+n for n in face])
                        mats.append(mat)
                    for step, mat in [(0,edge),(4,silver)]:
                        for j in range(4):
                            a, b = start+step+j, start+step+(j+1)%4
                            faces.append((a,b,b+4,a+4))
                            mats.append(mat)
                piece('mirror', verts, faces, mats, proxy(9.65,10,bottom,top), len(strip)*.57)
    (folder/'disco.json').write_text(json.dumps(data, separators=(',', ':'))+'\n')
    bpy.ops.export_scene.gltf(filepath=str(folder/'disco.glb'), use_selection=True,
                              export_extras=True, export_texcoords=False, export_format='GLB')


if '--export' in sys.argv:
    export_game()
    raise SystemExit(0)


# Seamless sweep for the profile and close-up.
path = [(-100, 0)] + [(14 + 14*sin(i*pi/64), 14 - 14*cos(i*pi/64)) for i in range(33)] + [(28, 90)]
sweep = bpy.data.meshes.new('Sweep')
sweep.from_pydata([(x, y, z) for y, z in path for x in (-100, 100)], [],
                  [(i, i+1, i+3, i+2) for i in range(0, 2*len(path)-2, 2)])
floor = bpy.data.objects.new('Stage', sweep)
scene.collection.objects.link(floor)
floor.data.materials.append(finish('Midnight', (.018, .026, .05), .18, .37))
floor.visible_glossy = False


def light(pos, size, color, power):
    bpy.ops.object.light_add(type='AREA', location=pos)
    lamp = bpy.context.object
    lamp.rotation_euler = (origin-Vector(pos)).to_track_quat('-Z', 'Y').to_euler()
    lamp.data.shape = 'RECTANGLE'
    lamp.data.size, lamp.data.size_y = size
    lamp.data.energy = power
    lamp.data.color = color
    return lamp.data


light((-15,-17,33), (17,9), (1,.96,.91), 8500)
light((18,-6,16), (4,26), (.61,.82,1), 3700)
light((-6,14,29), (20,5), (.7,.86,1), 7300)
light((-19,4,12), (5,23), (.26,.61,1), 4300)
light((19,10,14), (9,18), (.93,.45,.82), 5200)
bpy.ops.object.camera_add()
cam = scene.camera = bpy.context.object
cam.data.lens = 72


def render(name, position, target):
    if os.getenv('VIEW') and name not in os.environ['VIEW'].split():
        return
    cam.location = position
    cam.rotation_euler = (Vector(target)-Vector(position)).to_track_quat('-Z', 'Y').to_euler()
    scene.render.filepath = str(output / (name+'.png'))
    bpy.ops.render.render(write_still=True)


render('hero', (17,-59,32), (0,0,10.7))
render('front', (0,-64,12), (0,0,10.8))
render('detail', (6,-17,31), (1,-3,19.5))

# Pose a strip lifting from the shell and expose the seat behind it.
tiles[17, 0].hide_render = True
tiles[16, 0].hide_render = True
hinge = Vector((-.5,-10,10))
strip = tiles[15, 0]
strip.matrix_world = Matrix.Translation(hinge) @ Matrix.Rotation(-1.04, 4, 'Z') @ Matrix.Translation(-hinge)
render('peel', (14,-19,15), (2,-10,11.3))
strip.matrix_world = Matrix.Identity(4)
tiles[17, 0].hide_render = tiles[16, 0].hide_render = False

# Colored light only, no tint on the glass.
world.nodes['Background'].inputs[1].default_value = .24
for lamp in bpy.data.lights:
    lamp.energy *= .18
light((-14,-10,21), (10,24), (.05,.45,1), 10000)
light((12,-16,11), (13,7), (1,.04,.32), 6500)
light((1,13,16), (23,11), (.46,.08,1), 10500)
light((-5,-13,4), (7,2), (.07,1,.92), 2200)
render('club', (-13,-60,32), (0,0,10.7))
