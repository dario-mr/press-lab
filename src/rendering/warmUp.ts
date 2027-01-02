import { ambientPass } from './ambientLight'
import {
  BatchedMesh, BufferAttribute, BufferGeometry, Color, DataTexture, DoubleSide, Group, HalfFloatType, InstancedMesh, Line, LineBasicMaterial,
  Mesh, MeshBasicMaterial, MeshStandardMaterial, NoToneMapping, WebGLRenderTarget, type Camera, type Material, type Object3D, Scene,
  type WebGLRenderer,
} from 'three'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import { PressSimulation } from '../simulation/PressSimulation'
import { fixedStep } from '../simulation/rig.mjs'
import { soundEngine } from '../audio/SoundEngine'
import { workpieceCatalogue, type WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { nextLoaded } from './catalogueLoader'
import { crackMaterial } from './cracks'
import { fragmentBatches, prepareFractureModel } from './fractureDisplay'
import { ParticleDisplay } from './fractureParticles'
import { hasVertexAlpha } from './workpieceAssets'
import { loadPress } from './pressModel'
import { qualityLevels } from './quality'
import { loadHose } from './vacuumVortex'
import { fragmentMaterials, materialLayers, outlines, workpieceMaterial } from './workpieceVisual'

// A zero-area triangle selects the same shader programs as a real shape without covering a pixel.
function speck(vertexAlpha = false) {
  const geometry = new BufferGeometry()
  for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2], ['restPosition', 3]] as const) {
    geometry.setAttribute(name, new BufferAttribute(new Float32Array(3 * size), size))
  }
  if (vertexAlpha) geometry.setAttribute('color', new BufferAttribute(new Float32Array(12), 4))
  return geometry
}

const breakable = (definition: WorkpieceDefinition) =>
  definition.representation === 'rigid' && !!definition.material.fracture && !!definition.appearance

// One fragment batch per material of the piece.
function fragmentStandIns(definition: WorkpieceDefinition) {
  const geometry = speck(hasVertexAlpha(definition.id))
  return fragmentMaterials(definition, definition.appearance!).map(material => {
    const batch = new BatchedMesh(1, 3, 0, material)
    batch.addInstance(batch.addGeometry(geometry))
    batch.castShadow = batch.receiveShadow = true
    return batch
  })
}

// The whole piece, as placed and as the ghost that follows the pointer.
function wholeStandIns(definition: WorkpieceDefinition) {
  const geometry = speck(hasVertexAlpha(definition.id))
  return [false, true].flatMap(ghost => materialLayers(workpieceMaterial(definition, ghost)))
    .map(material => new Mesh(geometry, material))
}

function toolStandIns() {
  // The same settings as the materials of TransformControls.
  const gizmo = { depthTest: false, depthWrite: false, transparent: true, fog: false, toneMapped: false }
  return [
    new Mesh(speck(), crackMaterial()),
    new Mesh(speck(), outlines.mask),
    new InstancedMesh(speck(), outlines.selected, 1),
    new Mesh(speck(), new MeshBasicMaterial({ ...gizmo, side: DoubleSide })),
    new Line(speck(), new LineBasicMaterial(gizmo)),
  ]
}

// Shadows need one program for each kind of mesh and side, with and without a colour map. The renderer
// looks for another only when the kind changes from one mesh to the next, so the kinds alternate.
function shadowStandIns() {
  const map = new DataTexture(new Uint8Array(4), 1, 1)
  const front = new MeshBasicMaterial()
  const materials = [front, new MeshBasicMaterial({ side: DoubleSide }), new MeshBasicMaterial({ map }), new MeshBasicMaterial({ map, side: DoubleSide })]
  const batch = (material: Material) => {
    const mesh = new BatchedMesh(1, 3, 0, material)
    mesh.addInstance(mesh.addGeometry(speck()))
    return mesh
  }
  const loose = new InstancedMesh(speck(), front, 1)
  loose.setColorAt(0, new Color())
  const casters = [...materials.flatMap(material => [batch(material), new Mesh(speck(), material)]), loose]
  for (const caster of casters) caster.castShadow = true
  return casters
}

const nextTask = () => new Promise(resolve => setTimeout(resolve))

// A real impact also exercises the glass cutter, wax separation and Rapier body creation.
// The rehearsal owns its world and display, so a preset can already be running.
export async function rehearseLamp(camera: Camera, cancelled: () => boolean, draw: (group: Group, lamp: WorkpieceInstance) => void) {
  const simulation = new PressSimulation('empty')
  const spray = new ParticleDisplay()
  try {
    simulation.loadSharedScene({
      head: 'flat', fixture: 'none', speed: 0.6, force: 2500,
      pieces: [{ id: 'lavalamp', scale: 0.55, pose: {
        position: { x: -2, y: -0.2, z: 0 }, orientation: { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 },
      } }],
    })
    const lamp = simulation.workpiece!
    // Drop it sideways so the liquid starts spreading right at impact.
    for (let tick = 0; tick < 60 && !lamp.fragments; tick++) {
      if (tick % 10 === 0) {
        await nextTask()
        if (cancelled()) return
      }
      simulation.advance(fixedStep)
    }
    if (!lamp.fragments) return
    // Spread the first few frames of the pour over separate tasks.
    for (let frame = 0; frame < 10; frame++) {
      await nextTask()
      if (cancelled()) return
      const elapsed = simulation.advance(2 * fixedStep)
      spray.update(simulation.workpieces, simulation.plateY, camera, elapsed, simulation.residue)
    }
    await nextTask()
    if (cancelled()) return
    draw(spray.group, lamp)
  } finally {
    spray.dispose()
    simulation.dispose()
  }
}

/**
 * Prepares what the first use of each catalogue piece would otherwise do mid-frame. Compiles the
 * shader programs of whole pieces, ghosts, fragments, particle sprays and tools, including their
 * shadow variants. The stand-in materials are never disposed, so the renderer keeps these programs
 * even after every real piece using them is removed. Then prepares the models that fragments are
 * cut from, one per task. Calls onSharedReady once everything that needs no catalogue model is done.
 */
export async function warmUp(
  renderer: WebGLRenderer, scene: Scene, camera: Camera, particles: ParticleDisplay,
  drawView: () => void, cancelled: () => boolean, onSharedReady: () => void,
) {
  // Glass, ice and PET refract an image of the scene and the bed reflects one, drawn without tone mapping by other programs.
  // Large enough to leave the image behind glass a pixel at every quality level.
  const width = Math.ceil(1 / Math.min(...Object.values(qualityLevels).map(level => level.behindGlass)))
  const offscreen = new WebGLRenderTarget(width, width, { type: HalfFloatType })

  // Stay out of the scene while compiling, so no frame in between waits on an unfinished program.
  async function compile(root: Object3D) {
    // compileAsync looks its programs up again on every check and throws once the renderer is disposed.
    const programs = () => [...renderer.compile(root, camera, scene)].map(material =>
      (renderer.properties.get(material) as { currentProgram: { isReady: () => boolean | null } }).currentProgram)
    const direct = programs()
    const { toneMapping } = renderer
    const target = renderer.getRenderTarget()
    renderer.toneMapping = NoToneMapping
    renderer.setRenderTarget(offscreen)
    const images = programs()
    renderer.setRenderTarget(target)
    renderer.toneMapping = toneMapping
    // A lost context answers null.
    while (!cancelled() && [...direct, ...images].some(program => program.isReady() === false)) {
      await new Promise(resolve => setTimeout(resolve, 10))
    }
  }

  // A compiled program is only finished by its first draw, which takes long enough to drop frames.
  function draw(root: Object3D) {
    scene.add(root)
    root.traverse(part => {
      part.frustumCulled = false
      if (part instanceof BatchedMesh) part.perObjectFrustumCulled = false
    })
    // The stand-ins cover no pixels, so the screen shows the workshop as in any other frame.
    drawScene()
    scene.remove(root)
  }

  function drawScene() {
    const { toneMapping } = renderer
    drawView()
    renderer.toneMapping = NoToneMapping
    renderer.setRenderTarget(offscreen)
    renderer.render(scene, camera)
    renderer.setRenderTarget(null)
    renderer.toneMapping = toneMapping
  }

  // The press joins the scene as soon as it has loaded, well before the scene itself is compiled below.
  await loadPress().catch(() => undefined)
  if (cancelled()) return
  const broom = particles.sweep.prepare().catch(() => undefined)
  const tools = new Group().add(...toolStandIns())
  particles.prepareWarmup()
  await compile(tools)
  await broom
  if (cancelled()) return
  draw(tools)
  await compile(particles.group)
  if (cancelled()) return
  particles.showAll(drawScene)
  drawView()
  await nextTask()
  if (cancelled()) return
  soundEngine.prepare()
  onSharedReady()

  const casters = new Scene().add(...shadowStandIns())
  // The lights of the scene are part of every program, even for depth.
  scene.add(casters)
  const ambient = ambientPass(renderer)
  ambient.draw(scene, [casters], [], camera, 1, 1)
  ambient.finish()
  scene.remove(casters)
  const pieces: WorkpieceDefinition[] = []
  // Share the screen and offscreen draws, keeping batches small to limit frame stalls.
  const remaining = new Set(workpieceCatalogue.map(({ id }) => id))
  while (remaining.size) {
    const ready = await nextLoaded(remaining, 2)
    if (cancelled()) return
    if (!ready.length) break
    const standIns = new Group(), batches = new Group()
    for (const definition of ready) {
      standIns.add(...wholeStandIns(definition))
      if (definition.tube) standIns.add(new Mesh(speck(), new MeshStandardMaterial({ vertexColors: true })))
      if (!breakable(definition)) continue
      pieces.push(definition)
      for (const batch of fragmentStandIns(definition)) {
        const { geometry, material } = batch
        // The cracked display first shows in the middle of a crush.
        if (material instanceof MeshStandardMaterial && material.emissiveMap) renderer.initTexture(material.emissiveMap)
        // The vortex that clears the scene draws each loose piece as its own mesh.
        standIns.add(new Mesh(geometry, material))
        batches.add(batch)
      }
    }
    // A batch and a loose mesh share a material but select different programs. Wait for each in turn.
    if (batches.children.length) {
      await compile(batches)
      if (cancelled()) return
    }
    await compile(standIns)
    if (cancelled()) return
    draw(standIns.add(batches))
    if (ready.some(piece => piece.id === 'lavalamp')) {
      await nextTask()
      if (cancelled()) return
      await rehearseLamp(camera, cancelled, (group, lamp) => {
        const materials = fragmentMaterials(lamp.definition, lamp.definition.appearance!)
        const display = fragmentBatches(lamp.fractureDefinition, materials)
        const target = renderer.getRenderTarget()
        try {
          if (display && !('prepare' in display)) {
            display.update(lamp.fragments!)
            group.add(display.group)
          }
          group.traverse(part => { part.frustumCulled = false })
          scene.add(group)
          renderer.setRenderTarget(offscreen)
          renderer.render(scene, camera)
        } finally {
          renderer.setRenderTarget(target)
          scene.remove(group)
          display?.dispose()
          for (const material of materials) material.dispose()
        }
      })
      if (cancelled()) return
    }
    if (batches.children.length) casters.add(...batches.children)
  }
  await compile(scene)
  const vacuum = await loadHose().then(group => group.clone().translateY(1000), () => undefined)
  if (cancelled()) return
  if (vacuum) {
    // Drawn once, out of sight, so that the first clean-up uploads nothing.
    vacuum.traverse(part => { part.frustumCulled = false })
    await compile(vacuum)
    casters.add(vacuum)
  }
  if (cancelled()) return
  // Shadow depth programs compile only in a shadow pass.
  scene.add(casters)
  drawView()
  scene.remove(casters)
  for (const mesh of casters.children) if (mesh instanceof BatchedMesh || mesh instanceof InstancedMesh) mesh.dispose()
  offscreen.dispose()

  for (const definition of pieces) {
    await nextTask()
    if (cancelled()) return
    prepareFractureModel(definition)
  }
}
