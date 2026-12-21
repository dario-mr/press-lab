import { BatchedMesh, BufferAttribute, BufferGeometry, Group, type Camera, type Scene, type WebGLRenderer } from 'three'
import { workpieceCatalogue, type WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { prepareFractureModel } from './fractureDisplay'
import type { ParticleDisplay } from './fractureParticles'
import { hasWorkpieceAsset, loadWorkpieceAsset } from './workpieceAssets'
import { fragmentMaterials } from './workpieceVisual'

// A zero-area triangle selects the same shader programs as real shards without covering a pixel.
function speck() {
  const geometry = new BufferGeometry()
  for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2], ['restPosition', 3]] as const) {
    geometry.setAttribute(name, new BufferAttribute(new Float32Array(3 * size), size))
  }
  return geometry
}

// Every breakable catalogue piece whose model loaded.
async function breakablePieces() {
  const breakable = workpieceCatalogue.filter(definition =>
    definition.representation === 'rigid' && definition.material.fracture && definition.appearance)
  const loaded = await Promise.all(breakable.map(({ id }) =>
    hasWorkpieceAsset(id) ? loadWorkpieceAsset(id).then(() => true, () => false) : true))
  return breakable.filter((_, index) => loaded[index])
}

// One fragment batch per material of every piece.
function fragmentStandIns(pieces: readonly WorkpieceDefinition[]) {
  const group = new Group()
  const geometry = speck()
  for (const definition of pieces) {
    for (const material of fragmentMaterials(definition, definition.appearance!)) {
      const batch = new BatchedMesh(1, 3, 0, material)
      batch.addInstance(batch.addGeometry(geometry))
      batch.castShadow = batch.receiveShadow = true
      group.add(batch)
    }
  }
  return group
}

const nextTask = () => new Promise(resolve => setTimeout(resolve))

/**
 * Prepares what the first fracture of each piece would otherwise do mid-crush. Compiles the shader
 * programs of fragment batches and particle sprays, including their shadow variants. The stand-in
 * materials are never disposed, so the renderer keeps these programs even after every real piece
 * using them is removed. Then prepares the models that fragments are cut from, one per task.
 */
export async function warmUpFractures(
  renderer: WebGLRenderer, scene: Scene, camera: Camera, particles: ParticleDisplay, cancelled: () => boolean,
) {
  const pieces = await breakablePieces()
  if (cancelled()) return
  const fragments = fragmentStandIns(pieces)
  particles.prepareWarmup()
  // Stay out of the scene while compiling, so no frame in between waits on an unfinished program.
  await Promise.all([renderer.compileAsync(fragments, camera, scene), renderer.compileAsync(particles.group, camera, scene)])
  if (cancelled()) return
  // Shadow depth programs compile only in a shadow pass.
  scene.add(fragments)
  renderer.render(scene, camera)
  scene.remove(fragments)
  for (const batch of fragments.children as BatchedMesh[]) batch.dispose()

  for (const definition of pieces) {
    await nextTask()
    if (cancelled()) return
    prepareFractureModel(definition)
  }
}
