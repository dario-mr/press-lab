"""Blender 5.3. Render the bank or append -- --export to bake shards, coins and colliders."""
import json
import os
import sys
from pathlib import Path
from math import cos, sin, pi, tau, sqrt
import bmesh
import bpy
from mathutils import Vector, Matrix

root = Path(__file__).resolve().parents[2]
preview = root / '.previews' / 'piggy-bank'
preview.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = int(os.getenv('SAMPLES', '20'))
scene.cycles.use_denoising = True
scene.world = bpy.data.worlds.new('Studio')
scene.world.color = (.28, .32, .39)
scene.view_settings.look = 'AgX - Medium High Contrast'

def finish(name, hex_color, rough=.23, metal=0):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*[((b / 255 + .055) / 1.055)**2.4 for b in bytes.fromhex(hex_color)], 1)
    m.roughness, m.metallic = rough, metal
    shader = m.node_tree.nodes['Principled BSDF']
    shader.inputs['Base Color'].default_value = m.diffuse_color
    shader.inputs['Roughness'].default_value = rough
    shader.inputs['Metallic'].default_value = metal
    return m

glaze = finish('Rose glaze', 'ff919a')
blush = finish('Peony', 'ed526a')
ink = finish('Espresso', '2b101e', .17)
white = finish('Porcelain', 'fff8df')
biscuit = finish('Biscuit', 'f4d0b1', .85)
edge = finish('Break', 'ffead6', .93)
gold = finish('Gold', 'ffae20', .28, .78)
stamp = finish('Stamp', 'a6530b', .36, .65)

def select(obj):
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)

def apply(obj, mod):
    select(obj)
    bpy.ops.object.modifier_apply(modifier=mod.name)

def style(obj, name, mat):
    obj.name = name
    obj.data.materials.append(mat)
    for f in obj.data.polygons:
        f.use_smooth = True
    return obj

def oval(name, pos, size, mat, n=24):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=n, ring_count=n//2, location=pos)
    obj = bpy.context.object
    obj.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return style(obj, name, mat)

def mesh_object(name, verts, faces):
    data = bpy.data.meshes.new(name)
    data.from_pydata(verts, [], faces)
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    return obj

def loft(name, rings, mat, n=32):
    verts = [(x+rx*cos(tau*i/n), y+ry*sin(tau*i/n), z) for x,y,z,rx,ry in rings for i in range(n)]
    faces = [tuple(reversed(range(n))),tuple(range(len(verts)-n,len(verts)))]
    for k in range(len(rings)-1):
        for j in range(n):
            a, b = k*n+j, k*n+(j+1)%n
            faces.append((a,b,b+n,a+n))
    return style(mesh_object(name, verts, faces), name, mat)

def line(name, pts, radius, mat):
    curve = bpy.data.curves.new(name, 'CURVE')
    curve.dimensions = '3D'
    curve.bevel_depth = radius
    curve.bevel_resolution = 3
    curve.use_fill_caps = True
    path = curve.splines.new('POLY')
    path.points.add(len(pts)-1)
    for p, xyz in zip(path.points, pts):
        p.co = (*xyz,1)
    obj = bpy.data.objects.new(name, curve)
    scene.collection.objects.link(obj)
    select(obj)
    bpy.ops.object.convert(target='MESH')
    return style(bpy.context.object, name, mat)

def cut(obj, tool, operation):
    mod = obj.modifiers.new('Ceramic', 'BOOLEAN')
    mod.operation, mod.object, mod.solver = operation, tool, 'EXACT'
    mod.material_mode = 'TRANSFER'
    apply(obj, mod)
    bpy.data.objects.remove(tool, do_unlink=True)

def bevel(obj, size):
    mod = obj.modifiers.new('Rounded lip', 'BEVEL')
    mod.width, mod.segments = size, 3
    mod.limit_method = 'ANGLE'
    apply(obj, mod)

# Six-inch bank, with a continuous wall and a rounded opening through the back.
body = oval('Bank', (0,0,0), (1.19,.94,.89), glaze, 64)
cut(body, oval('Cavity',(0,0,0),(1.122,.873,.823),biscuit,56), 'DIFFERENCE')
bpy.ops.mesh.primitive_cube_add(location=(-.18,0,.9))
slot = bpy.context.object
slot.dimensions = (.67,.112,.55)
bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
style(slot,'Slot',glaze)
bevel(slot,.052)
cut(body,slot,'DIFFERENCE')
bevel(body,.009)

for sign in (-1,1):
    for x in (-.64,.64):
        loft('Foot',[(x,sign*.445,z,r,r) for z,r in
             [(-1.019,.15),(-1.014,.175),(-.99,.19),(-.94,.193),(-.62,.224),(-.36,.18)]],glaze,24)
    # Follow the same tapered outline from the back over the raised rim
    # and into the bowl. The glaze boundary is a complete loop on the lip.
    rings = [(.47,.12),(.48,.42),(.51,.71),(.56,.91),(.615,1),(.67,.96),
             (.704,.87),(.709,.79),(.697,.71),(.661,.56),(.635,.32),(.626,.1)]
    segments = 48
    ear = loft('Ear',[(0,0,x,r,r) for x,r in rings],glaze,segments)
    ear.data.materials.append(blush)
    # loft puts both caps first, followed by one strip per pair of rings.
    for f in ear.data.polygons:
        if f.index == 1 or f.index >= 2 + 7*segments:
            f.material_index = 1
    for v in ear.data.vertices:
        u,t,x = v.co
        v.co = (x+.05*t*t*t, sign*(.51+.073*t)+.196*u*(1-.36*t), .77+.306*t)
    ear.data.update()
    for y,z,r,mat in [(.437,.227,.076,ink),(.537,.028,.12,blush)]:
        x = 1.19*sqrt(1-(y/.94)**2-(z/.89)**2)
        normal = Vector((x/1.19**2,sign*y/.94**2,z/.89**2)).normalized()
        center = Vector((x,sign*y,z))
        eye = oval('Eye' if mat==ink else 'Rouge', center, (r,r if mat==ink else r*.59,.043 if mat==ink else .011),mat)
        eye.rotation_euler = normal.to_track_quat('Z','Y').to_euler()
        if mat==ink:
            oval('Glint',center+normal*.037+Vector((0,-.015,.026)),(.015,)*3,white,12)

nose = loft('Snout',[(0,0,x,h,w) for x,h,w in [
    (1.06,.17,.266),(1.16,.192,.298),(1.273,.213,.326),(1.32,.205,.317),
    (1.345,.183,.295),(1.357,.156,.269),(1.36,.137,.246),(1.36,.12,.22)]],glaze,64)
nose.rotation_euler.y = pi/2
nose.location.z = -.02
nose.data.materials.append(blush)
for f in nose.data.polygons:
    if f.center.z>1.3: f.material_index = 1
for side in (-1,1):
    cut(nose, oval('Nostril',(1.368,.119*side,-.013),(.051,.049,.081),ink), 'DIFFERENCE')
# Keep the planar face independent of the curved nostril walls. Otherwise
# the glTF triangulation interpolates their normals across the entire snout.
for f in nose.data.polygons:
    if f.normal.z > .99999:
        f.use_smooth = False
smile = []
for i in range(-16,17):
    y = i*.015
    z = -.36+1.55*y*y
    smile.append((1.19*sqrt(1-(y/.94)**2-(z/.89)**2),y,z))
line('Smile',smile,.014,ink)
line('Curly tail',[(-1.114-.32*i/64,.145*sin(i*.157),.22+.145*cos(i*.157)) for i in range(65)],.049,glaze)

oval('Tail tip',(-1.434,.145*sin(64*.157),.22+.145*cos(64*.157)),(.049,)*3,glaze,16)

def render():
    bpy.ops.mesh.primitive_plane_add(size=200, location=(0,0,-1.02))
    bpy.context.object.data.materials.append(finish('Petrol','174347',.88))
    for pos,power,size,tint in [((2,-4,5),510,4,(1,.89,.79)),((-3,2,4),620,3,(.8,.91,1)),((4,3,2),220,3,(1,.82,.8))]:
        bpy.ops.object.light_add(type='AREA',location=pos)
        lamp = bpy.context.object
        lamp.data.energy,lamp.data.size,lamp.data.color = power,size,tint
        lamp.rotation_euler = (-Vector(pos)).to_track_quat('-Z','Y').to_euler()
    bpy.ops.object.camera_add()
    cam = scene.camera = bpy.context.object
    cam.data.lens = 60
    scene.render.resolution_x,scene.render.resolution_y = 1400,1050
    scene.render.resolution_percentage = int(os.getenv('SCALE','100'))
    for name,pos,target in [('face',(5.85,0,.72),(0,0,.025)),('bank',(6.1,-3.65,2.25),(0,0,-.04)),('profile',(1,-6.8,2),(0,0,0)),('slot',(-2.35,-3.6,5.6),(-.05,0,.48))]:
        cam.location = pos
        cam.rotation_euler = (Vector(target)-Vector(pos)).to_track_quat('-Z','Y').to_euler()
        scene.render.filepath = str(preview/(name+'.png'))
        bpy.ops.render.render(write_still=True)

if '--export' not in sys.argv:
    render()
    raise SystemExit(0)

# Cut the hollow shell with convex Voronoi cells. Every closed cut face gets a
# separate material so the game can omit those surfaces until the shell breaks.
from mathutils.geometry import points_in_planes

def hull(name, points):
    bm = bmesh.new()
    for point in points:
        bm.verts.new(point)
    bmesh.ops.convex_hull(bm, input=list(bm.verts))
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    obj.data.materials.append(edge)
    return obj

def seed(i, count):
    z = 2*(i+.5)/count-1
    r = sqrt(1-z*z)
    return Vector((1.19*r*cos(i*2.4),.94*r*sin(i*2.4),.89*z))

def world_vertices(obj):
    return [obj.matrix_world @ v.co for v in obj.data.vertices]

bpy.context.view_layer.update()
bounds = [p for obj in scene.objects for p in world_vertices(obj)]
seeds = [seed(i,32) for i in range(32)]
pieces = [[] for _ in seeds]
for obj in list(scene.objects):
    if obj == body:
        continue
    pts = world_vertices(obj)
    center = sum(pts,Vector())/len(pts)
    nearest = min(range(len(seeds)),key=lambda i:(seeds[i]-center).length)
    pieces[nearest].append(obj)

for i,site in enumerate(seeds):
    planes = [Vector((*axis,-2)) for axis in [(1,0,0),(-1,0,0),(0,1,0),(0,-1,0),(0,0,1),(0,0,-1)]]
    for other in seeds:
        if other != site:
            direction = (other-site).normalized()
            planes.append(Vector((*direction,-direction.dot((site+other)*.5))))
    points,_ = points_in_planes(planes,1e-6,1e-7)
    shard = body.copy()
    shard.data = body.data.copy()
    scene.collection.objects.link(shard)
    cut(shard,hull('Cell',points),'INTERSECT')
    assert len(shard.data.polygons)>12
    for face in shard.data.polygons:
        if shard.data.materials[face.material_index] == edge:
            face.use_smooth = False
    # Match the intact glaze normals along adjoining curved surfaces.
    transfer = shard.modifiers.new('Continuous glaze','DATA_TRANSFER')
    transfer.object = body
    transfer.use_loop_data = True
    transfer.data_types_loops = {'CUSTOM_NORMAL'}
    transfer.loop_mapping = 'POLYINTERP_NEAREST'
    transfer.use_max_distance = True
    transfer.max_distance = .001
    apply(shard,transfer)
    pieces[i].insert(0,shard)
bpy.data.objects.remove(body,do_unlink=True)

def coin():
    rings = [(0,0,z,r,r) for z,r in [(-.028,.138),(-.036,.15),(-.036,.177),(-.026,.19),
                                      (.026,.19),(.036,.177),(.036,.15),(.028,.138)]]
    disc = loft('Coin', rings, gold, 32)
    for f in disc.data.polygons:
        if abs(f.normal.z)>.9: f.use_smooth = False
    stars = []
    for sign in (-1,1):
        star = [(r*cos(i*pi/5),r*sin(i*pi/5),sign*.033) for i in range(10) for r in [.116 if i%2==0 else .058]]
        mark = mesh_object('Star',star,[tuple(range(10))[::sign]])
        mark.data.materials.append(stamp)
        stars.append(mark)
    return [disc,*stars]

shell_count = len(pieces)
for i in range(12):
    a = (i%6)*pi/3
    pos = Vector((.53*cos(a),.449*sin(a),-.46+.086*(i//6)))
    group = coin()
    for obj in group:
        obj.location = pos
        obj.rotation_euler.z = i*1.72
    pieces.append(group)

# Express the GLB and collision samples in the same centred, Y-up game frame.
# The snout points along Blender +X. Turn it toward the game camera (+Z after export).
rotation = Matrix.Rotation(-pi/2,4,'Z')
rotated = [rotation @ p for p in bounds]
low = Vector(min(p[j] for p in rotated) for j in range(3))
high = Vector(max(p[j] for p in rotated) for j in range(3))
transform = Matrix.Scale(.48,4) @ Matrix.Translation(-(high+low)/2) @ rotation
game = Matrix.Rotation(-pi/2,4,'X')
size = game @ ((high-low)*.48)
def rounded(vec):
    return [round(x,6) for x in vec]

# Support points give small convex collision proxies without shipping the full
# triangle mesh to the solver. Mass is proportional to ceramic or metal volume.
directions = [Vector((x,y,z)) for x in (-1,0,1) for y in (-1,0,1) for z in (-1,0,1) if x or y or z]
data = dict(size=rounded(map(abs,size)), shellCount=shell_count, cells=[])
for i,group in enumerate(pieces):
    select(group[0])
    for obj in group:
        obj.select_set(True)
    if len(group)>1:
        bpy.ops.object.join()
    obj = group[0]
    bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
    obj.data.transform(transform)
    obj.name = f'Piece{i}'
    obj['piece'] = i
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    volume = bm.calc_volume()
    bm.free()
    points = [game @ v.co for v in obj.data.vertices]
    proxy = list(dict.fromkeys(tuple(max(points,key=d.dot)) for d in directions))
    center = sum(map(Vector,proxy),Vector())/len(proxy)
    assert volume>0 and len(proxy)>=4
    data['cells'].append(dict(center=rounded(center), volume=round(volume,8),
                              vertices=[v for p in proxy for v in rounded(Vector(p)-center)]))

folder = root / 'src/assets/models'
(folder/'piggy-bank.json').write_text(json.dumps(data,separators=(',',':'))+'\n')
bpy.ops.export_scene.gltf(filepath=str(folder/'piggy-bank.glb'),export_extras=True,export_texcoords=False,export_format='GLB')
