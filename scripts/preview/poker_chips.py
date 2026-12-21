"""Run blender -b --factory-startup -P scripts/preview/poker_chips.py
Append -- --export-chip to build the game GLB. One scene unit is 10 mm. Set CHIP_VIEW, CHIP_SCALE or CHIP_SAMPLES for proofs.
"""
import bpy
import os
import random
from math import sin, cos, pi, tau, radians
from pathlib import Path
from mathutils import Vector

root = Path(__file__).resolve().parents[2]
out = root / ".previews" / "poker-chips"
out.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
prefs = bpy.context.preferences.addons['cycles'].preferences
if os.getenv('CHIP_GPU') and 'METAL' in {x[0] for x in prefs.get_device_types(bpy.context)}:
    prefs.compute_device_type = 'METAL'
    prefs.refresh_devices()
    for dev in prefs.devices:
        dev.use = dev.type == 'METAL'
    scene.cycles.device = 'GPU'
scene.cycles.samples = int(os.getenv('CHIP_SAMPLES','24'))
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 5
scene.render.resolution_percentage = int(os.getenv('CHIP_SCALE','100'))
scene.render.image_settings.file_format='PNG'
scene.view_settings.look = 'AgX - Medium High Contrast'
scene.world = bpy.data.worlds.new('Studio')
scene.world.color = (.24,.27,.31)

def material(name, color, rough=.42, metal=0, grain=0):
    m=bpy.data.materials.new(name)
    if not m.use_nodes: m.use_nodes=True
    nodes=m.node_tree.nodes
    link=m.node_tree.links.new
    shader=nodes.get('Principled BSDF')
    rgb=tuple((v/255)**2.2 for v in bytes.fromhex(color))
    shader.inputs['Base Color'].default_value=(*rgb,1)
    shader.inputs['Roughness'].default_value=rough
    shader.inputs['Metallic'].default_value=metal
    if grain:
        noise=nodes.new('ShaderNodeTexNoise')
        noise.inputs['Scale'].default_value=grain
        noise.inputs['Detail'].default_value=3
        link(nodes.new('ShaderNodeTexCoord').outputs['Object'],noise.inputs['Vector'])
        bump=nodes.new('ShaderNodeBump')
        bump.inputs['Strength'].default_value=.32 if grain>60 else .8
        bump.inputs['Distance'].default_value=.006 if grain>60 else .028
        link(noise.outputs['Fac'],bump.inputs['Height'])
        link(bump.outputs['Normal'],shader.inputs['Normal'])
        ramp=nodes.new('ShaderNodeValToRGB')
        for e,k in zip(ramp.color_ramp.elements,[.52,1.35]):
            e.color=(*[c*k for c in rgb],1)
        link(noise.outputs['Fac'],ramp.inputs[0])
        link(ramp.outputs[0],shader.inputs['Base Color'])
    return m

cream=material('Ivory','ffefd2',grain=105)
ink=material('Midnight','111929',grain=115)
gold=material('Satin brass','efba61',.31,.68)
felt=material('Petrol felt','124043',.95,grain=49)
fonts=Path('/System/Library/Fonts/Supplemental')
def font(name):
    path=fonts/name
    return bpy.data.fonts.load(str(path)) if path.exists() else bpy.data.fonts.get('Bfont Regular')
bold=font('Arial Bold.ttf')
numerals=font('DIN Alternate Bold.ttf')

def part(name,data,mat=None):
    obj=bpy.data.objects.new(name,data)
    collection.objects.link(obj)
    if mat: data.materials.append(mat)
    return obj

def faces(name,verts,polys,mat):
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata(verts,[],polys)
    return part(name,mesh,mat)

def text(label,x,y,z,height,style,mat,roll=0):
    data=bpy.data.curves.new(label,'FONT')
    data.body=label
    data.align_x=data.align_y='CENTER'
    if style: data.font=style
    data.size=height
    data.resolution_u=12
    obj=part(label,data,mat)
    obj.location=(x,y,z)
    obj.rotation_euler.z=roll

def diamond(x,y,z,w,h,angle,mat):
    pts=[(x+a*cos(angle)-b*sin(angle),y+a*sin(angle)+b*cos(angle),z)
         for a,b in [(w,0),(0,h),(-w,0),(0,-h)]]
    faces('Lozenge',pts,[(0,1,2,3)],mat)

def chip(value,color,accent):
    global collection
    collection=bpy.data.collections.new('$'+value)
    clay=material('Clay '+value,color,grain=105)
    stripe=material('Spot '+value,accent,grain=105)
    # Revolve the cross-section, including rounded shoulders and recessed concentric grooves.
    profile=[(.005,.154,ink),(.855,.154,ink),(.873,.154,gold),(.881,.154,ink),
             (1.139,.154,ink),(1.159,.154,gold),(1.18,.154,ink),
             (1.19,.15,clay),(1.2,.15,clay),(1.215,.163,clay),(1.23,.165,clay),
             (1.29,.165,clay),(1.3,.16,clay),(1.31,.165,clay),
             (1.51,.165,clay),(1.52,.16,clay),(1.53,.165,clay),
             (1.905,.165,None),(1.924,.161,None),(1.939,.15,None),
             (1.947,.137,None),(1.95,.12,None)]
    path=profile+[(1.95,-.12,None)]+[(r,-z,profile[i+1][2]) for i,(r,z,_) in reversed(list(enumerate(profile[:-1])))]
    n=288
    verts=[(r*cos(tau*j/n),r*sin(tau*j/n),z) for r,z,_ in path for j in range(n)]
    polys=[]
    mats=[]
    for i,(_,_,mat) in enumerate(path[1:]):
        for j in range(n):
            a=i*n+j
            b=i*n+(j+1)%n
            polys.append((a,a+n,b+n,b))
            k=j%48
            mats.append(mat or (cream if k<6 or 10<=k<16 else stripe if k<10 else clay))
    polys.extend([tuple(range(n)), tuple(reversed(range(len(verts)-n,len(verts))))])
    mats.extend([ink,ink])
    obj=faces('Compression molded body',verts,polys,None)
    slots=[ink,clay,cream,gold,stripe]
    for m in slots: obj.data.materials.append(m)
    for f,m in zip(obj.data.polygons,mats):
        f.material_index=slots.index(m)
        f.use_smooth=abs(f.normal.z)<.9999
    for label,sign in [('PRESS LAB',1),('CASINO',-1)]:
        for i,c in enumerate(label):
            a=(i-(len(label)-1)/2)*.215
            if c!=' ': text(c,sin(a),sign*cos(a),.1545,.223,bold,cream,-sign*a)
    text('$'+value,0,.005,.1546,{'5':1.12,'25':.96,'100':.80}[value],numerals,cream)
    for side in (-1,1):
        diamond(0,.61*side,.155,.066,.059,0,gold)
        for k in (-1,1):
            diamond(k*.222,.61*side,.155,.132,.013,0,gold)
        diamond(side,0,.155,.078,.115,0,gold)
        for k in (-1,1):
            diamond(side*.92,k*.39,.155,.028,.043,0,gold)
    for j in range(24):
        a=tau*(j/24+1/36)
        diamond(1.411*cos(a),1.411*sin(a),.1655,.115,.068,a+pi/2,cream if j%4==0 else gold)
    # Mirror the face printing onto the underside.
    for obj in list(collection.objects)[1:]:
        back=obj.copy()
        collection.objects.link(back)
        back.location=(obj.location.x,-obj.location.y,-obj.location.z)
        back.rotation_euler=(pi,0,-obj.rotation_euler.z)
    return collection

red=chip('5','bf132b','232c4c')
green=chip('25','008664','ffae27')
black=chip('100','222337','d02e3a')
bpy.ops.mesh.primitive_plane_add(size=200)
bpy.context.object.data.materials.append(felt)

def light(pos,energy,size,tint):
    bpy.ops.object.light_add(type='AREA',location=pos)
    lamp=bpy.context.object
    lamp.data.energy=energy
    lamp.data.shape='DISK'
    lamp.data.size=size
    lamp.data.color=tint
    lamp.rotation_euler=(-Vector(pos)).to_track_quat('-Z','Y').to_euler()
light((-5,-4,9),1100,6,(1,.89,.76))
light((6,4,6),900,4,(.79,.9,1))
light((6,-5,4),330,5,(.95,.96,1))
bpy.ops.object.camera_add()
cam=scene.camera=bpy.context.object
cam.data.lens=72
pieces=[]
rng=random.Random(44)
def stack(kind,x,y,count=1,angle=0):
    for i in range(count):
        obj=bpy.data.objects.new(kind.name,None)
        scene.collection.objects.link(obj)
        obj.instance_type='COLLECTION'
        obj.instance_collection=kind
        obj.location=(x+rng.uniform(-.034,.034),y+rng.uniform(-.034,.034),.165+i*.33)
        obj.rotation_euler.z=radians(angle if i==count-1 else rng.uniform(-30,30))
        pieces.append(obj)

def render(name,eye,target,size):
    cam.location=eye
    cam.rotation_euler=(Vector(target)-Vector(eye)).to_track_quat('-Z','Y').to_euler()
    cam.data.dof.use_dof = name == 'detail'
    cam.data.dof.focus_distance = 9.85
    cam.data.dof.aperture_fstop = 1.15
    scene.render.resolution_x,scene.render.resolution_y=size
    scene.render.filepath=str(out/(name+'.png'))
    if os.getenv('CHIP_VIEW',name)==name:
        bpy.ops.render.render(write_still=True)
    for obj in pieces: bpy.data.objects.remove(obj,do_unlink=True)
    pieces.clear()

def export_chip():
    """Bake the printed face without studio lighting, then wrap its outer band over the rim."""
    import tempfile
    stack(red,0,0)
    cam.data.type='ORTHO'
    cam.data.ortho_scale=3.9
    cam.location=(0,0,6)
    cam.rotation_euler=(0,0,0)
    scene.view_settings.view_transform='Standard'
    scene.view_settings.look='None'
    scene.render.resolution_x=scene.render.resolution_y=768
    scene.render.resolution_percentage=100
    scene.cycles.samples=8
    scene.cycles.use_denoising=False
    for m in bpy.data.materials:
        if not m.node_tree: continue
        tree=m.node_tree
        base=tree.nodes['Principled BSDF'].inputs['Base Color']
        emission=tree.nodes.new('ShaderNodeEmission')
        if base.links:
            tree.links.new(base.links[0].from_socket,emission.inputs['Color'])
        else:
            emission.inputs['Color'].default_value=base.default_value
        tree.links.new(emission.outputs[0],tree.nodes['Material Output'].inputs['Surface'])
    with tempfile.TemporaryDirectory() as folder:
        scene.render.filepath=folder+'/chip.png'
        bpy.ops.render.render(write_still=True)
        surface=material('Casino clay','ffffff',.56)
        tree=surface.node_tree
        tex=tree.nodes.new('ShaderNodeTexImage')
        tex.image=bpy.data.images.load(scene.render.filepath)
        tex.image.pack()
        tree.links.new(tex.outputs['Color'],tree.nodes['Principled BSDF'].inputs['Base Color'])
    # One shared material. The two faces read upright when flipped about X.
    rings=[(1.18,.154),(1.22,.165),(1.905,.165),(1.939,.15),(1.95,.12)]
    rings += [(r,-z) for r,z in reversed(rings)]
    n=72
    verts=[(r*cos(tau*j/n),r*sin(tau*j/n),z) for r,z in rings for j in range(n)]
    polys=[tuple(range(n)),tuple(reversed(range(len(verts)-n,len(verts))))]
    for i in range(len(rings)-1):
        for j in range(n):
            a=i*n+j
            b=i*n+(j+1)%n
            polys.append((a,a+n,b+n,b))
    mesh=bpy.data.meshes.new('Chip')
    mesh.from_pydata(verts,[],polys)
    uv=mesh.uv_layers.new()
    for f in mesh.polygons:
        f.use_smooth=abs(f.normal.z)<.999
        for loop in f.loop_indices:
            x,y,z=mesh.vertices[mesh.loops[loop].vertex_index].co
            scale=min(1,1.87/(x*x+y*y)**.5)/3.9
            # Mirror around the first insert's centre so both bevels match the side.
            if f.center.z<-.01:
                a=radians(20)
                x,y=x*cos(a)+y*sin(a),x*sin(a)-y*cos(a)
            uv.data[loop].uv=(.5+x*scale,.5+y*scale)
    obj=bpy.data.objects.new('Press Lab $5',mesh)
    scene.collection.objects.link(obj)
    mesh.materials.append(surface)
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.ops.export_scene.gltf(filepath=str(root/'src/assets/models/chip.glb'),use_selection=True,export_format='GLB')

if '--export-chip' in os.sys.argv:
    export_chip()
    raise SystemExit(0)

stack(red,-1.47,.65,11,-9)
stack(red,1.96,-1.75,1,15)
render('stack',(0,-16.9,14.4),(0,0,1.08),(1440,1080))
stack(red,-4.32,0,1,-11)
stack(green,0,0,1,0)
stack(black,4.32,0,1,9)
render('faces',(0,-3,28),(0,0,.2),(1800,720))
stack(green,-3.9,1.75,7)
stack(red,3.8,2,10)
stack(black,0,-.55,5,-12)
render('detail',(0,-10,5.6),(0,-.45,1.07),(1600,1000))
