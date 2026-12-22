"""Render magnetic sphere studies in Blender. One unit is 5 mm.
Set VIEW to a space-separated list of shots, SCALE and SAMPLES for proofs.
"""
import json
import os
from itertools import product
from math import pi
from pathlib import Path

import bpy
from mathutils import Vector

output = Path(__file__).resolve().parents[2] / '.previews' / 'magnetic-balls'
output.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'
scene.unit_settings.scale_length = .005
scene.render.engine = 'CYCLES'
scene.cycles.samples = int(os.getenv('SAMPLES', '24'))
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 9
scene.cycles.glossy_bounces = 7
scene.cycles.sample_clamp_indirect = 8
scene.view_settings.look = 'AgX - Medium High Contrast'
scene.world = bpy.data.worlds.new('Studio')
scene.world.color = (.095, .125, .18)
scene.render.resolution_percentage = int(os.getenv('SCALE', '100'))
scene.render.resolution_x, scene.render.resolution_y = 1500, 1200


def finish(name, color, metallic=1, roughness=.17):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    shader = nodes['Principled BSDF'].inputs
    shader['Base Color'].default_value = (*color, 1)
    shader['Metallic'].default_value = metallic
    shader['Roughness'].default_value = roughness
    if metallic:
        # Very fine variation in the polish, independent of the studio lighting.
        grain = nodes.new('ShaderNodeTexNoise')
        grain.inputs['Scale'].default_value = 120
        grain.inputs['Detail'].default_value = 2
        grain.inputs['Roughness'].default_value = .6
        span = nodes.new('ShaderNodeMapRange')
        span.inputs['To Min'].default_value = roughness-.058
        span.inputs['To Max'].default_value = roughness+.058
        mat.node_tree.links.new(grain.outputs['Fac'], span.inputs['Value'])
        mat.node_tree.links.new(span.outputs[0], shader['Roughness'])
    return mat


nickel = finish('Polished nickel', (.69,.69,.66))
palette = Path(__file__).resolve().parents[2] / 'src/assets/models/magnets.json'
colors = [finish(name, color, .86, .18) for name, color in json.loads(palette.read_text()).items()]

# Linked objects share a single unit-diameter mesh, including in the color study.
bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=5, radius=.5)
prototype = bpy.context.object
prototype.data.materials.append(nickel)
for polygon in prototype.data.polygons:
    polygon.use_smooth = True

grid = {}
for i, j, k in product(range(6), repeat=3):
    obj = prototype if not grid else prototype.copy()
    if obj != prototype:
        scene.collection.objects.link(obj)
    obj.name = f'Ball {i}-{j}-{k}'
    obj.location = (i-2.5, j-2.5, k+.5)
    obj.material_slots[0].link = 'OBJECT'
    obj.material_slots[0].material = nickel
    grid[i,j,k] = obj

bpy.ops.mesh.primitive_plane_add(size=2000)
bpy.context.object.data.materials.append(finish('Graphite', (.042,.065,.09), .1, .52))


# Keep the distant horizon out of the low front view.
bpy.ops.mesh.primitive_plane_add(size=200, location=(0,55,20), rotation=(pi/2,0,0))
bpy.context.object.data.materials.append(finish("Backdrop", (.032,.055,.083), 0, .9))

def softbox(name, pos, size, power, color, target=(0,0,3)):
    bpy.ops.object.light_add(type='AREA', location=pos)
    lamp = bpy.context.object
    lamp.name = name
    lamp.rotation_euler = (Vector(target)-Vector(pos)).to_track_quat('-Z','Y').to_euler()
    lamp.data.shape = 'RECTANGLE'
    lamp.data.size, lamp.data.size_y = size
    lamp.data.energy = power
    lamp.data.color = color


softbox('Key', (-5,-7,11), (10,6), 1450, (1,.94,.86))
softbox('Blue strip', (6,4,7), (2,11), 1550, (.5,.74,1))
softbox('Skylight', (-2,6,12), (12,5), 1850, (.78,.89,1))
softbox('Warm edge', (-9,2,5), (1.4,6), 680, (1,.65,.36))
softbox('Fill', (6,-9,4), (4,8), 500, (.94,.96,1))
bpy.ops.object.camera_add()
cam = scene.camera = bpy.context.object
cam.data.lens = 68


def render(name, position, target):
    if os.getenv('VIEW') and name not in os.environ['VIEW'].split():
        return
    cam.location = position
    cam.rotation_euler = (Vector(target)-Vector(position)).to_track_quat('-Z','Y').to_euler()
    scene.render.filepath = str(output / (name+'.png'))
    bpy.ops.render.render(write_still=True)


hero = (12.8,-18.9,13.4)
render('nickel', hero, (0,0,2.85))
render('front', (0,-19.2,4.4), (0,0,3))
render('detail', (6.6,-8.5,8.8), (1.85,-1.85,4.95))
for (_,_,level), ball in grid.items():
    ball.material_slots[0].material = colors[level]
render('spectrum', hero, (0,0,2.85))

# A posed study of whole rows sliding, with no simulation or game export.
for (i,j,k), ball in grid.items():
    ball.location.x += max(0, k-3)
    if k == 5 and j == 0:
        ball.location = (3.5-i, -3.5, .5)
assert len({tuple(obj.location) for obj in grid.values()}) == len(grid)
render('slide', (12,-21,14), (.75,-.4,2.65))
