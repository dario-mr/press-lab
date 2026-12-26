"""Rainbow modelling clay, studio study in centimetres. Append -- --export for the game model.
Take one 7.67 x 6 x 0.83 cm slice from each of six 23 x 6 x 2.5 cm bars.
Stock dimensions: https://zartart.com.au/products/plasticine-500g
"""
import os
import sys
from math import cos, exp, hypot, pi, sin, sqrt
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector, noise

export = '--export' in sys.argv
out = Path(__file__).resolve().parents[2] / '.previews/clay'
out.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.scale_length = .01
scene.render.engine = 'CYCLES'
scene.cycles.samples = int(os.getenv('SAMPLES', '16'))
scene.cycles.use_denoising = True
scene.render.resolution_x, scene.render.resolution_y = 1200, 900
scene.render.resolution_percentage = int(os.getenv('SCALE', '100'))
scene.view_settings.look = 'AgX - Medium High Contrast'
scene.world = bpy.data.worlds.new('Studio')
scene.world.color = (.23, .26, .34)


def material(name, color, clay=True):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = (*color, 1)
    bsdf.inputs['Roughness'].default_value = .63
    if clay:
        coord = nodes.new('ShaderNodeTexCoord').outputs['Object']
        previous = None
        for scale, depth in [(4, .043), (46, .014)]:
            grain = nodes.new('ShaderNodeTexNoise')
            grain.inputs['Scale'].default_value = scale
            grain.inputs['Detail'].default_value = 3
            links.new(coord, grain.inputs['Vector'])
            bump = nodes.new('ShaderNodeBump')
            bump.inputs['Distance'].default_value = depth
            bump.inputs['Strength'].default_value = .32
            links.new(grain.outputs['Fac'], bump.inputs['Height'])
            if previous:
                links.new(previous, bump.inputs['Normal'])
            previous = bump.outputs['Normal']
        if name == 'Cherry':
            # Oval fingerprint ridges in the near thumb impression.
            def vector(op, source, value):
                node = nodes.new('ShaderNodeVectorMath')
                node.operation = op
                links.new(source, node.inputs[0])
                node.inputs[1].default_value = value
                return node.outputs[0]

            local = vector('SUBTRACT', coord, (-1.7, -.9, 5))
            oval = vector('MULTIPLY', local, (1, .72, 1))
            rings = nodes.new('ShaderNodeTexWave')
            rings.wave_type = 'RINGS'
            rings.rings_direction = 'Z'
            rings.inputs['Scale'].default_value = 10
            rings.inputs['Distortion'].default_value = 1.4
            links.new(oval, rings.inputs['Vector'])
            distance = nodes.new('ShaderNodeVectorMath')
            distance.operation = 'LENGTH'
            links.new(oval, distance.inputs[0])
            fade = nodes.new('ShaderNodeMapRange')
            fade.inputs['From Min'].default_value = .25
            fade.inputs['From Max'].default_value = .82
            fade.inputs['To Min'].default_value = .34
            fade.inputs['To Max'].default_value = 0
            links.new(distance.outputs['Value'], fade.inputs[0])
            imprint = nodes.new('ShaderNodeBump')
            imprint.inputs['Distance'].default_value = .011
            links.new(fade.outputs[0], imprint.inputs['Strength'])
            links.new(rings.outputs[0], imprint.inputs['Height'])
            links.new(previous, imprint.inputs['Normal'])
            previous = imprint.outputs[0]
        links.new(previous, bsdf.inputs['Normal'])
    return mat


palette = [
    ('Violet', (.26, .038, .62)), ('Blue', (.014, .26, .92)),
    ('Jade', (.015, .63, .22)), ('Lemon', (1, .73, .018)),
    ('Tangerine', (1, .188, .012)), ('Cherry', (.88, .019, .058)),
]
half = Vector((23/6, 3, 5/12))
layers = []


def sheet(i, name, color):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2)
    bmesh.ops.subdivide_edges(bm, edges=list(bm.edges), cuts=19 if export else 79, use_grid_fill=True)
    if export:
        # The layers never separate. Keep the rounded lips at each seam but
        # omit buried faces that would cross the outer skin in a deep dent.
        bm.normal_update()
        for face in list(bm.faces):
            if (i > 0 and face.normal.z < -.99) or (i < len(palette)-1 and face.normal.z > .99):
                center = face.calc_center_median()
                if max(abs(center.x), abs(center.y)) < .8:
                    bm.faces.remove(face)
        # Project each face onto the baked plane. Only the top uses the thumbprint.
        uv = bm.loops.layers.uv.new()
        bm.normal_update()
        for face in bm.faces:
            axis = max(range(3), key=lambda k: abs(face.normal[k]))
            for loop in face.loops:
                x, y, z = loop.vert.co
                if axis == 2 and face.normal.z > 0 and i == 5:
                    loop[uv].uv = (.5 + x*half.x/8, .5 + y*half.y/8)
                elif axis == 2:
                    loop[uv].uv = (.5 + .47*x, .76 + .2*y)
                else:
                    loop[uv].uv = (.5 + (.47*x if axis == 1 else .37*y), .1 + .052*z)
    for vertex in bm.verts:
        p = Vector(a*b for a, b in zip(vertex.co, half))
        # Soften the vertical corners more than the edges between sheets.
        radius = Vector((.44, .44, .14))
        core = half - radius
        q = Vector(max(-r, min(r, a)) for a, r in zip(p, core))
        n = Vector(a/r for a, r in zip(p-q, radius)).normalized()
        x, y, z = q + Vector(a*r for a, r in zip(n, radius))
        h = (i+.5)*2*half.z + z
        # The same ripples on both sides of each interface keep the sheets joined.
        wave = .065*sin(1.3*x+.7*y+2*h) + .038*cos(2.4*y-.8*x+h)
        edge = noise.noise(Vector((x, y, h))*.82)
        x += .05*sin(3*i) + .062*edge + .036*sin(2*y+i)
        y += .042*cos(4*i) + .064*edge + .041*sin(1.8*x+i)
        h += min(1, h)*(wave + .025*edge)
        if i == 5 and z > 0:
            # Shallow thumb impressions left by pressing the stack together.
            for a, b in [(-1.7, -.9), (1.5, 1)]:
                h -= .12*exp(-((x-a)**2 + .55*(y-b)**2)*1.6)
        vertex.co = (x, y, h)
    mesh = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(material(name, color))
    for face in mesh.polygons:
        face.use_smooth = True
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    return obj


for index, (name, color) in enumerate(palette):
    layers.append(sheet(index, name, color))

if export:
    # Bake the two scales of clay grain and print together, without studio lighting.
    bpy.ops.mesh.primitive_plane_add(size=8, location=(0, 0, 5))
    plane = bpy.context.object
    bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)
    plane.data.materials.append(layers[-1].active_material)
    image = bpy.data.images.new('Clay relief', width=512, height=512, alpha=False)
    image.colorspace_settings.name = 'Non-Color'
    nodes = plane.active_material.node_tree.nodes
    target = nodes.new('ShaderNodeTexImage')
    target.image = image
    nodes.active = target
    scene.cycles.samples = 2
    bpy.ops.object.bake(type='NORMAL')
    image.pack()
    bpy.data.objects.remove(plane, do_unlink=True)
    for layer in layers:
        layer.select_set(True)
        tree = layer.active_material.node_tree
        bsdf = tree.nodes['Principled BSDF']
        color = bsdf.inputs['Base Color'].default_value
        color[:3] = [v * .62 for v in color[:3]]
        texture = tree.nodes.new('ShaderNodeTexImage')
        texture.image = image
        normal = tree.nodes.new('ShaderNodeNormalMap')
        tree.links.new(texture.outputs['Color'], normal.inputs['Color'])
        tree.links.new(normal.outputs['Normal'], bsdf.inputs['Normal'])
    bpy.ops.export_scene.gltf(
        filepath=str(out.parents[1] / 'src/assets/models/clay.glb'),
        use_selection=True, export_yup=True, export_format='GLB',
    )
    sys.exit(0)

bpy.ops.mesh.primitive_plane_add(size=3000)
bpy.context.object.data.materials.append(material('Slate', (.085, .105, .135), False))
for location, size, power in [((-6,-6,12), 8, 1600), ((6,-4,6), 6, 460), ((1,7,9), 5, 1300)]:
    bpy.ops.object.light_add(type='AREA', location=location)
    light = bpy.context.object
    light.data.size, light.data.energy = size, power
    light.rotation_euler = (Vector((0,0,2))-light.location).to_track_quat('-Z','Y').to_euler()
bpy.ops.object.camera_add()
scene.camera = camera = bpy.context.object


def shot(name, offset, target=(0,0,2.4), lens=65):
    camera.location = Vector(target) + Vector(offset)
    camera.rotation_euler = (-Vector(offset)).to_track_quat('-Z','Y').to_euler()
    camera.data.lens = lens
    scene.render.filepath = str(out / f'{name}.png')
    bpy.ops.render.render(write_still=True)


shot('stack', (12,-19,10))
shot('profile', (7,-23,3))
shot('comparison', (14,-46,6))
shot('detail', (3,-6,5), (-1.55,-1.7,4.6), 72)
# Remove a corner for inspection only.
bpy.ops.mesh.primitive_cube_add(size=10, location=(5.65,-5.45,2))
cutter = bpy.context.object
cutter.hide_render = True
for layer in layers:
    cut = layer.modifiers.new('Section', 'BOOLEAN')
    cut.object = cutter
    cut.operation = 'DIFFERENCE'
shot('section', (14,-17,12))
for layer in layers:
    layer.modifiers.clear()
    # Art-directed silhouette after unloading, independent of the game solver.
    for vertex in layer.data.vertices:
        x, y, h = vertex.co
        u, v = x/half.x, y/half.y
        t = h/5
        spread = 2.04 - .25*t + .04*sin(pi*t) + .022*sin(3*y+2*x+t*4)
        x *= spread*sqrt(1-.39*v*v)
        y *= spread*sqrt(1-.39*u*u)
        curl = min(1, hypot(u,v))**5
        vertex.co = (x, y, 1.54*t + curl*(.055*sin(2*pi*t)+.08*t*sin(2*x+y)))
    layer.data.update()
shot('pressed', (12,-30,6), (0,0,.8))
