import { BatchedMesh, BufferAttribute, BufferGeometry, Float32BufferAttribute, Group, Object3D, Sphere, type MeshStandardMaterial } from 'three'
import { contactFracture } from '../objects/contactFracture'
import { flatten, type FragmentGeometry } from '../objects/cuboidFracture'
import type { RigidFragment } from '../objects/fracturePhysics'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { meshPiece, type MasonryId } from './masonryPiece'

const pieces = new WeakMap<FragmentGeometry, BufferGeometry>()

function keepPiece(cell: FragmentGeometry, { positions, normals, rest, indices }: ReturnType<typeof meshPiece>) {
  const piece = new BufferGeometry()
  piece.setAttribute('position', new BufferAttribute(positions, 3))
  piece.setAttribute('normal', new BufferAttribute(normals, 3))
  piece.setAttribute('restPosition', new BufferAttribute(rest, 3))
  piece.setIndex(new BufferAttribute(indices, 1))
  pieces.set(cell, piece)
  return piece
}

/** One rough-faced piece in its body frame. */
export function masonryPiece(cell: FragmentGeometry, id: MasonryId) {
  return pieces.get(cell) ?? keepPiece(cell, meshPiece(cell, id))
}

/** The bare cell, shown for the few frames until its rough piece arrives from the worker. */
export function plainPiece({ parts, ...cell }: FragmentGeometry) {
  const positions: number[] = []
  const rest: number[] = []
  for (const { center, vertices, indices } of parts ?? [cell]) for (const i of indices) {
    const point = [vertices[i * 3] + center.x, vertices[i * 3 + 1] + center.y, vertices[i * 3 + 2] + center.z]
    rest.push(...point)
    positions.push(point[0] - cell.center.x, point[1] - cell.center.y, point[2] - cell.center.z)
  }
  const piece = new BufferGeometry()
  piece.setAttribute('position', new Float32BufferAttribute(positions, 3))
  piece.setAttribute('restPosition', new Float32BufferAttribute(rest, 3))
  piece.computeVertexNormals()
  piece.setIndex(Array.from({ length: rest.length / 3 }, (_, i) => i))
  return piece
}

let workers: { first: Worker; later: Worker } | undefined
let requested = 0
const waiting = new Map<number, FragmentGeometry>()

function startWorker() {
  const worker = new Worker(new URL('./masonryWorker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = ({ data }: MessageEvent<{ id: number; mesh: ReturnType<typeof meshPiece> }>) => {
    const cell = waiting.get(data.id)!
    waiting.delete(data.id)
    if (!pieces.has(cell)) keepPiece(cell, data.mesh)
  }
  return worker
}

/**
 * Meshes pieces in the background. Later splits
 * have their own worker, so several objects breaking together do not wait for each other's.
 */
function requestPieces(id: MasonryId, cells: readonly FragmentGeometry[], split: 'first' | 'later') {
  // Tests run without workers.
  if (typeof Worker === 'undefined') return
  workers ??= { first: startWorker(), later: startWorker() }
  const missing = cells.filter(cell => !pieces.has(cell))
  missing.forEach((cell, i) => waiting.set(requested + i, cell))
  // The parts of a later split are requested by themselves.
  workers[split].postMessage({ id, first: requested, cells: missing.map(cell => ({ ...cell, children: undefined })) })
  requested += missing.length
}

/** Samples the material and meshes one break here and in the workers, so the first real one runs compiled code. */
export function prepareMasonry(definition: WorkpieceDefinition) {
  const id = definition.id as MasonryId
  const cut = contactFracture(definition, { head: 'flat', point: [0, definition.dimensions.height / 2, 0], rotation: [0, 0, 0, 1] })
  if (cut.representation !== 'rigid' || !cut.fracturePattern) return
  requestPieces(id, cut.fracturePattern, 'first')
  requestPieces(id, cut.fracturePattern.flatMap(flatten).filter(cell => !cell.children), 'later')
  cut.fracturePattern.forEach(cell => masonryPiece(cell, id))
}

/**
 * Shows the pieces of one broken brick or block. They are meshed in the background while the press
 * squeezes the whole object. A piece that is needed sooner shows as its bare cell.
 */
export function masonryBatch(definition: WorkpieceDefinition, material: MeshStandardMaterial) {
  if (definition.representation !== 'rigid' || !definition.fracturePattern) return
  const base = definition.size?.definition ?? definition
  if (base.representation !== 'rigid' || !base.fracturePattern) return
  const scale = definition.size?.factor ?? 1
  const id = definition.id as MasonryId
  // Placement scales the cells, while the material is sampled at the original size.
  const cells = definition.fracturePattern.flatMap(flatten)
  const sources = base.fracturePattern.flatMap(flatten)
  const indices = new Map(cells.map((cell, i) => [cell, i]))
  const later = sources.filter(cell => !base.fracturePattern!.includes(cell))
  const queues = [base.fracturePattern, later].map(queue => queue.map(cell => sources.indexOf(cell)))
  const batch = new BatchedMesh(cells.length, 120_000, 720_000, material)
  batch.castShadow = batch.receiveShadow = true
  batch.frustumCulled = false
  batch.sortObjects = false
  // Measuring every piece would stall the frame that shows them.
  batch.perObjectFrustumCulled = false
  batch.boundingSphere = new Sphere()
  // Drawn empty, it would compile a shader of its own.
  batch.visible = false
  const slots: (number | undefined)[] = []
  const plain = new Set<number>()

  function slot(index: number) {
    let shown = slots[index]
    const late = typeof Worker !== 'undefined' && !pieces.has(sources[index])
    if (shown !== undefined && (late || !plain.has(index))) return shown
    let piece = late ? plainPiece(sources[index]) : masonryPiece(sources[index], id)
    if (scale !== 1) {
      piece = piece.clone()
      piece.scale(scale, scale, scale)
      const rest = piece.attributes.restPosition.array
      for (let i = 0; i < rest.length; i++) rest[i] *= scale
    }
    if (batch.unusedVertexCount < piece.attributes.position.count || batch.unusedIndexCount < piece.index!.count) {
      const { position } = batch.geometry.attributes
      batch.setGeometrySize(position.count * 2, batch.geometry.index!.count * 2)
    }
    const geometry = batch.addGeometry(piece)
    if (late) plain.add(index)
    else plain.delete(index)
    if (shown !== undefined) {
      batch.setGeometryIdAt(shown, geometry)
      return shown
    }
    shown = slots[index] = batch.addInstance(geometry)
    batch.setVisibleAt(shown, false)
    batch.visible = true
    return shown
  }

  const transform = new Object3D()
  let previous: readonly RigidFragment[] = []
  const sleeping = new WeakSet<RigidFragment>()
  requestPieces(id, base.fracturePattern, 'first')
  requestPieces(id, later, 'later')
  /** Moves meshed pieces to the batch, a few per frame, so they are uploaded before they show. */
  function prepare() {
    const deadline = performance.now() + 2
    for (const queue of queues) {
      while (queue.length && pieces.has(sources[queue[0]]) && performance.now() < deadline) slot(queue.shift()!)
    }
  }
  function update(fragments: readonly RigidFragment[]) {
    const shown = (fragment: RigidFragment) => slot(indices.get(fragment.geometry)!)
    if (previous !== fragments) {
      for (const old of previous) batch.setVisibleAt(shown(old), false)
      for (const fragment of fragments) batch.setVisibleAt(shown(fragment), true)
      previous = fragments
    }
    // Sleeping pieces are skipped below, but still need their rough faces.
    for (const index of plain) slot(index)
    for (const fragment of fragments) {
      const { body } = fragment
      if (body.isSleeping()) {
        if (sleeping.has(fragment)) continue
        sleeping.add(fragment)
      } else sleeping.delete(fragment)
      transform.position.copy(body.translation())
      transform.quaternion.copy(body.rotation())
      transform.updateMatrix()
      batch.setMatrixAt(shown(fragment), transform.matrix)
    }
    prepare()
  }
  const group = new Group()
  group.add(batch)
  return { group, update, prepare, dispose: () => batch.dispose() }
}
