import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { crateBoards } from '../objects/catalogueSolids'
import { BatchedMesh, BufferAttribute, BufferGeometry, Group, Object3D, type MeshStandardMaterial } from 'three'
import type { RigidFragment } from '../objects/fracturePhysics'
import { flatten } from '../objects/cuboidFracture'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { curvedPiece } from './catalogueModels'
import { fragmentDisplayGeometry } from './fragmentGeometry'
import { rigidDisplayGeometry } from './workpieceVisual'

// Cut each pattern once. Every instance owns its GPU buffers, even when
// the same template is reused at a different scale.
const templates = new WeakMap<WorkpieceDefinition, BufferGeometry[]>()

function fracturePieces(definition: WorkpieceDefinition, capMaterial: number) {
  if (definition.representation !== 'rigid' || !definition.fracturePattern) return
  const base = definition.size?.definition ?? definition
  if (base.representation !== 'rigid' || !base.fracturePattern) return
  let template = templates.get(base)
  if (!template) {
    const cells = base.fracturePattern.flatMap(flatten)
    if (['sphere', 'glass', 'egg', 'bulb', 'mug'].includes(base.geometry)) {
      template = cells.map(cell => curvedPiece(cell, capMaterial, base.geometry === 'sphere'))
    } else if (base.geometry === 'crate') {
      // Clip only the parent board. Cutting the entire crate adds coplanar
      // caps on its inner walls and can capture faces from adjoining boards.
      const boards = crateBoards(base.dimensions)
      template = cells.map(cell => {
        const board = boards.find(({ center, width, height, depth }) =>
          Math.abs(center.x - cell.center.x) <= width / 2 &&
          Math.abs(center.y - cell.center.y) <= height / 2 &&
          Math.abs(center.z - cell.center.z) <= depth / 2)!
        const { x, y, z } = board.center
        const mesh = new RoundedBoxGeometry(board.width, board.height, board.depth, 1, base.dimensions.height * 0.008)
        mesh.clearGroups()
        mesh.translate(x, y, z)
        const piece = fragmentDisplayGeometry(mesh, cell, base.dimensions, capMaterial, true)
        mesh.dispose()
        return piece
      })
    } else {
      const geometry = rigidDisplayGeometry(base)
      const model = geometry.index ? geometry.toNonIndexed() : geometry
      try {
        // At the hinge the two panels overlap. Cut only the assembly that
        // belongs to this fragment, preserving the GLB's material indices.
        const split = geometry.userData.screenStart
        const deck = model.groups.slice(0, split)
        const screen = model.groups.slice(split)
        template = cells.map(cell => {
          if (cell.panel) model.groups = cell.panel === 'deck' ? deck : screen
          return fragmentDisplayGeometry(model, cell, base.dimensions, capMaterial, !!cell.panel || base.geometry === 'apple')
        })
      } finally {
        if (model !== geometry) model.dispose()
        geometry.dispose()
      }
    }
    templates.set(base, template)
  }
  const scale = definition.size?.factor ?? 1
  const pieces = scale === 1 ? template : template.map(source => {
    const piece = source.clone().scale(scale, scale, scale)
    const rest = piece.attributes.restPosition.array
    for (let i = 0; i < rest.length; i++) rest[i] *= scale
    return piece
  })
  const indices = new Map(definition.fracturePattern.flatMap(flatten).map((cell, i) => [cell, i]))
  return { pieces, indices }
}

// Each material gets one multi-draw batch. Keep parent and child cuts resident
// so secondary fractures only switch visibility and update rigid transforms.
export function fragmentBatches(definition: WorkpieceDefinition, materials: MeshStandardMaterial[]) {
  const display = fracturePieces(definition, materials.length - 1)
  if (!display) return
  const { pieces, indices } = display
  const group = new Group()
  const slots = pieces.map(() => [] as { batch: BatchedMesh; id: number }[])
  materials.forEach((material, layer) => {
    const ranges = pieces.flatMap((piece, index) => piece.groups
      .filter(range => range.count && range.materialIndex === layer)
      .map(range => ({ ...range, piece, index })))
    if (!ranges.length) return
    const vertices = ranges.reduce((sum, range) => sum + range.count, 0)
    const batch = new BatchedMesh(ranges.length, vertices, 0, material)
    batch.castShadow = batch.receiveShadow = true
    batch.frustumCulled = false // The batch bounds change as shards scatter.
    batch.sortObjects = false
    group.add(batch)
    for (const { piece, index, start, count } of ranges) {
      // Cuts are non-indexed. BatchedMesh copies these views into its own buffer.
      const slice = new BufferGeometry()
      for (const [name, attribute] of Object.entries(piece.attributes)) {
        const { array, itemSize, normalized } = attribute
        slice.setAttribute(name, new BufferAttribute(array.subarray(start * itemSize, (start + count) * itemSize), itemSize, normalized))
      }
      const id = batch.addInstance(batch.addGeometry(slice))
      batch.setVisibleAt(id, false)
      slots[index].push({ batch, id })
    }
  })

  const transform = new Object3D()
  let previous: readonly RigidFragment[] = []
  const sleeping = new WeakSet<RigidFragment>()
  const parts = (fragment: RigidFragment) => slots[indices.get(fragment.geometry)!]
  function update(fragments: readonly RigidFragment[]) {
    if (previous !== fragments) {
      for (const old of previous) for (const { batch, id } of parts(old)) batch.setVisibleAt(id, false)
      for (const next of fragments) for (const { batch, id } of parts(next)) batch.setVisibleAt(id, true)
      previous = fragments
    }
    for (const fragment of fragments) {
      const { body } = fragment
      if (body.isSleeping()) {
        if (sleeping.has(fragment)) continue
        sleeping.add(fragment)
      } else sleeping.delete(fragment)
      transform.position.copy(body.translation())
      transform.quaternion.copy(body.rotation())
      transform.updateMatrix()
      for (const { batch, id } of parts(fragment)) batch.setMatrixAt(id, transform.matrix)
    }
  }
  return { group, update, dispose: () => group.children.forEach(child => (child as BatchedMesh).dispose()) }
}
