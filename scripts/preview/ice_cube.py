"""Blender Cycles studies of a 2-inch cocktail cube. One unit is 1 cm.
Append -- --export for the game surface. VIEW selects shots by name. SCALE and SAMPLES control proof renders.
"""
import os
import sys
from math import exp, sin, cos, pi
from pathlib import Path
from random import Random

import bpy
import bmesh
from mathutils import Vector, noise

output = Path(__file__).resolve().parents[2] / '.previews' / 'ice-cube'
output.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'
scene.unit_settings.scale_length = .01
scene.render.engine = 'CYCLES'
scene.cycles.samples = int(os.getenv('SAMPLES', '26'))
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 14
scene.cycles.transmission_bounces = 12
scene.cycles.sample_clamp_indirect = 6
scene.view_settings.look = 'AgX - Medium High Contrast'
scene.render.resolution_percentage = int(os.getenv('SCALE', '100'))
scene.render.resolution_x, scene.render.resolution_y = 1200, 990
scene.world = bpy.data.worlds.new('Studio')
scene.world.color = (.09, .14, .22)
rng = Random(82)
half = 2.54
origin = Vector((0, 0, half))


def finish(name, rgb, rough, transmission=0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes['Principled BSDF'].inputs
    shader['Base Color'].default_value = (*rgb, 1)
    shader['Roughness'].default_value = rough
    shader['Transmission Weight'].default_value = transmission
    shader['IOR'].default_value = 1.31
    return mat


ice = finish('Wet ice', (.91,.982,1), .038, 1)
tree = ice.node_tree
nodes = tree.nodes
texture = nodes.new('ShaderNodeTexNoise')
texture.inputs['Scale'].default_value = 10
texture.inputs['Detail'].default_value = 4
bump = nodes.new('ShaderNodeBump')
bump.inputs['Strength'].default_value = .11
bump.inputs['Distance'].default_value = .052
tree.links.new(texture.outputs['Fac'], bump.inputs['Height'])
tree.links.new(bump.outputs[0], nodes['Principled BSDF'].inputs['Normal'])
# Frost fades with distance from the last water to freeze.
coord = nodes.new('ShaderNodeTexCoord').outputs['Object']
distance = nodes.new('ShaderNodeVectorMath')
distance.operation = 'LENGTH'
tree.links.new(coord, distance.inputs[0])
cloud = nodes.new('ShaderNodeTexNoise')
cloud.inputs['Scale'].default_value = 1.55
cloud.inputs['Detail'].default_value = 5
tree.links.new(coord, cloud.inputs['Vector'])


def math_node(op, a, b):
    node = nodes.new('ShaderNodeMath')
    node.operation = op
    for i, value in enumerate((a,b)):
        if isinstance(value, (int,float)):
            node.inputs[i].default_value = value
        else:
            tree.links.new(value, node.inputs[i])
    return node.outputs[0]


density = math_node('MAXIMUM', 0, math_node('SUBTRACT', math_node('MULTIPLY', cloud.outputs['Fac'], 2.86),
                                         distance.outputs['Value']))
scatter = nodes.new('ShaderNodeVolumeScatter')
scatter.inputs['Color'].default_value = (.77,.93,1,1)
tree.links.new(math_node('MULTIPLY', density, 2.4), scatter.inputs['Density'])
tree.links.new(scatter.outputs[0], nodes['Material Output'].inputs['Volume'])

# Round a dense welded grid around a smaller box, then gently warp each face.
bpy.ops.mesh.primitive_cube_add(size=2*half, location=origin)
cube = bpy.context.object
cube.name = 'Ice'
cube.data.materials.append(ice)
bm = bmesh.new()
bm.from_mesh(cube.data)
bmesh.ops.subdivide_edges(bm, edges=list(bm.edges), cuts=23 if "--export" in sys.argv else 79, use_grid_fill=True)
for v in bm.verts:
    p = v.co.copy()
    radius = .43 + .085 * noise.noise(p*.57)
    inner = half-radius
    q = Vector(max(-inner,min(inner,t)) for t in p)
    normal = (p-q).normalized()
    ripple = .035*noise.noise(p*1.17) + .011*noise.noise(p*3.1)
    if normal.z > 0:
        ripple -= .105*exp(-(p.x*p.x + p.y*p.y)*.45)
    v.co = q + normal * (radius + ripple * min(1, (p.z+half)*2))
    v.co.xy *= 1 + .009*p.z
bm.to_mesh(cube.data)
bm.free()
bpy.ops.object.shade_smooth()
# Only the outer surface is clipped into moving shards. The game shader
# draws the air inclusions and frost in the unbroken cube's coordinates.
if '--export' in sys.argv:
    cube.data.materials.clear()
    cube.data.materials.append(finish('Ice surface', (.62,.85,.96), .095))
    cube.location = (0,0,0)
    target = Path(__file__).resolve().parents[2] / 'src/assets/models/ice.glb'
    bpy.ops.export_scene.gltf(filepath=str(target), export_texcoords=False, export_format='GLB')
    raise SystemExit(0)

# Approximate light transmitted onto the slate through the clear rim.
shadow = nodes.new('ShaderNodeBsdfTransparent')
shadow.inputs[0].default_value = (.37,.48,.56,1)
mix = nodes.new('ShaderNodeMixShader')
tree.links.new(nodes.new('ShaderNodeLightPath').outputs['Is Shadow Ray'], mix.inputs[0])
tree.links.new(nodes['Principled BSDF'].outputs[0], mix.inputs[1])
tree.links.new(shadow.outputs[0], mix.inputs[2])
tree.links.new(mix.outputs[0], nodes['Material Output'].inputs['Surface'])

# Inward normals put air on the inside of the cavities.
air = finish('Air inclusions', (1,1,1), .06, 1)
bm = bmesh.new()


def bubble(center, radius, length, direction):
    rot = direction.to_track_quat('Z','Y')
    for v in bmesh.ops.create_icosphere(bm, subdivisions=2 if radius > .032 else 1, radius=radius)['verts']:
        v.co.z *= length
        v.co = center + rot @ v.co


for i in range(430):
    p = Vector(rng.gauss(0,.98) for _ in range(3))
    if max(map(abs,p)) < 2.1:
        bubble(p, .012+.082*rng.random()**4, rng.uniform(1,1.7), p)
for i in range(77):
    axis = Vector(rng.uniform(-1,1) for _ in range(3)).normalized()
    p = axis*rng.uniform(.82,1.42) + Vector(rng.gauss(0,.22) for _ in range(3))
    for j in range(rng.randint(3,10)):
        p += axis*rng.uniform(.056,.118)
        if max(map(abs,p)) < 2.13:
            bubble(p, rng.uniform(.006,.018), rng.uniform(1.3,3.4), axis)
bmesh.ops.reverse_faces(bm, faces=list(bm.faces))
mesh = bpy.data.meshes.new('Bubbles')
bm.to_mesh(mesh)
bm.free()
inclusions = bpy.data.objects.new('Bubbles', mesh)
scene.collection.objects.link(inclusions)
inclusions.location = origin
inclusions.visible_shadow = False
mesh.materials.append(air)
for face in mesh.polygons:
    face.use_smooth = True

# Sweep up behind the cube so the camera never sees a horizon.
path = [(-80,0)] + [(10+9*sin(i*pi/64),9-9*cos(i*pi/64)) for i in range(33)] + [(19,65)]
sweep = bpy.data.meshes.new('Sweep')
sweep.from_pydata([(x,y,z) for y,z in path for x in (-100,100)], [],
                  [(i,i+1,i+3,i+2) for i in range(0,2*len(path)-2,2)])
floor = bpy.data.objects.new('Stage',sweep)
scene.collection.objects.link(floor)
floor.data.materials.append(finish('Slate', (.043,.078,.115), .32))


# Beads of meltwater are studio props, kept separate from the cube.
water = finish('Meltwater', (.95,.99,1), .028, 1)
for x, y, radius in [
    (-1.6,-2.61,.21), (-1.9,-2.77,.066), (.85,-2.69,.105),
    (2.59,-1.85,.25), (2.88,-1.65,.115), (3.03,-1.78,.057),
    (2.66,.47,.16), (2.92,.58,.046), (-2.8,-1.63,.19),
]:
    bpy.ops.mesh.primitive_uv_sphere_add(radius=radius, location=(x,y,.005))
    drop = bpy.context.object
    drop.scale = (1.2, 1, .53)
    drop.data.materials.append(water)
    bpy.ops.object.shade_smooth()


def light(pos, size, power, color):
    bpy.ops.object.light_add(type='AREA', location=pos)
    lamp = bpy.context.object
    lamp.rotation_euler = (origin-Vector(pos)).to_track_quat('-Z', 'Y').to_euler()
    lamp.data.shape = 'RECTANGLE'
    lamp.data.size, lamp.data.size_y = size
    lamp.data.energy = power
    lamp.data.color = color


light((-7,-7,11), (7,6), 1050, (1,.94,.89))
light((6,5,8), (3,10), 1400, (.5,.8,1))
light((-6,7,5), (5,8), 1050, (.67,.88,1))
light((8,-5,3), (1,9), 450, (.83,.96,1))
bpy.ops.object.camera_add()
cam = scene.camera = bpy.context.object
cam.data.lens = 70


def render(name, position, target=origin):
    if os.getenv('VIEW') and name not in os.environ['VIEW'].split():
        return
    cam.location = position
    cam.rotation_euler = (Vector(target)-Vector(position)).to_track_quat('-Z','Y').to_euler()
    scene.render.filepath = str(output / (name+'.png'))
    bpy.ops.render.render(write_still=True)


render('hero', (10.4,-15.8,10.6), (0,0,2.4))
render('front', (0,-17.8,5.7))
render('detail', (5.6,-7.8,7.4), (1.2,-1.7,3.65))

# Posed compression study. Thin, folded air gaps catch light under the
# surface and taper to a point as the fracture runs away from the crown.
fissure = finish('Fracture', (.88,.96,1), .11, .77)
vertices, faces = [], []


def split(start, end, breadth, normal, branches):
    axis = end-start
    across = axis.cross(normal).normalized()
    steps = 18
    base = len(vertices)
    path = []
    bend = across * rng.uniform(-.24,.24) + normal * rng.uniform(-.12,.12)
    for i in range(steps+1):
        t = i/steps
        envelope = sin(t*pi)**.65
        p = start + t*axis + envelope*(bend + across*rng.uniform(-.042,.042) + normal*rng.uniform(-.026,.026))
        path.append(p)
        w = breadth * (.028 + envelope*rng.uniform(.55,1))
        for k in (-1, 0, 1):
            vertices.append(p + k*w*across + normal*abs(k)*w*rng.uniform(.03,.25))
        if i:
            for j in (0,1):
                a = base + 3*i + j
                faces.append((a-3,a-2,a+1,a))
    for j in range(branches):
        i = rng.randint(4,13)
        offset = across * (-1 if j % 2 else 1)*rng.uniform(.24,.7)
        target = path[i] + offset + axis*rng.uniform(.12,.35)
        target = Vector(max(-2.2,min(2.2,x)) for x in target)
        split(path[i], target, breadth*.33, normal+.44*across, 0)


for i in range(7):
    a = 2*pi*i/7 + .13
    radial = Vector((cos(a),sin(a),0))
    up = Vector((0,0,1))
    start = radial*.27 + up*2.35
    end = radial*(2.25/max(abs(radial.x),abs(radial.y))) + up*rng.uniform(-1.85,.94)
    split(start,end,rng.uniform(.09,.20),radial.cross(up)+up*rng.uniform(-.62,.62),4)
mesh = bpy.data.meshes.new('Fissures')
mesh.from_pydata(vertices, [], faces)
mesh.materials.append(fissure)
cracks = bpy.data.objects.new('First pressure',mesh)
scene.collection.objects.link(cracks)
cracks.location = origin
cracks.visible_shadow = False
cracks.modifiers.new('Air gap', 'SOLIDIFY').thickness = .002
render('pressure', (10.4,-15.8,10.6), (0,0,2.4))
