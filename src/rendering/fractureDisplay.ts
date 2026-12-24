import { looseMagnets } from './magneticBalls'
import { Vector3, BatchedMesh, BufferAttribute, BufferGeometry, Group, Object3D, type MeshStandardMaterial } from 'three'
import type { RigidFragment } from '../objects/fracturePhysics'
import { flatten } from '../objects/cuboidFracture'
import { meshesAhead, type WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { curvedPiece } from './catalogueModels'
import { plankPiece } from './crate'
import { cuttableModel } from './cuttableModel'
import { fragmentDisplayGeometry } from './fragmentGeometry'
import { pieceBatch, preparePieces } from './pieces'
import { precutPieces } from './workpieceAssets'

// Cut each pattern once. Every instance owns its GPU buffers, even when
// the same template is reused at a different scale.
const templates = new WeakMap<WorkpieceDefinition, BufferGeometry[]>()

// Shapes whose pieces are built from their fracture cells instead of cut from the display model.
const builtPieces = ['disco', 'magnets', 'dolls', 'geode', 'piggy', 'sphere', 'glass', 'egg', 'bulb', 'mug', 'crate']

/** Prepares the model that the piece's fractures are cut from, ahead of its first crush. */
export function prepareFractureModel(definition: WorkpieceDefinition) {
  if (definition.representation !== 'rigid' || !definition.material.fracture) return
  if (meshesAhead(definition)) preparePieces(definition)
  else if (!builtPieces.includes(definition.geometry)) cuttableModel(definition)
}

function fracturePieces(definition: WorkpieceDefinition, capMaterial: number) {
  if (definition.representation !== 'rigid' || !definition.fracturePattern) return
  const base = definition.size?.definition ?? definition
  if (base.representation !== 'rigid' || !base.fracturePattern) return
  let template = templates.get(base)
  if (!template) {
    const cells = base.fracturePattern.flatMap(flatten)
    if (base.geometry === 'disco' || base.geometry === 'dolls' || base.geometry === 'piggy' || base.geometry === 'geode') {
      template = precutPieces(base.geometry)
    } else if (base.geometry === 'crate') {
      template = cells.map(cell => plankPiece(cell, capMaterial))
    } else if (builtPieces.includes(base.geometry)) {
      template = cells.map(cell => curvedPiece(cell, capMaterial, base))
    } else {
      const { model, blocks, screenStart } = cuttableModel(base)
      const groups = model.groups
      try {
        // At the hinge the two panels overlap. Cut only the assembly that
        // belongs to this fragment, preserving the GLB's material indices.
        const deck = groups.slice(0, screenStart)
        const screen = groups.slice(screenStart)
        template = cells.map(cell => {
          if (cell.panel) model.groups = cell.panel === 'deck' ? deck : screen
          return fragmentDisplayGeometry(model, cell, base.dimensions, capMaterial, !!cell.panel, blocks)
        })
      } finally {
        model.groups = groups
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
  const cells = definition.fracturePattern.flatMap(flatten)
  const grouped = base.geometry === 'disco' || base.geometry === 'geode' || base.geometry === 'dolls'
  const rendered = grouped ? cells.filter(cell => !cell.children) : cells
  const indices = new Map(rendered.map((cell, i) => [cell, i]))
  return { pieces, indices, cells, grouped }
}

// Each material gets one multi-draw batch. Keep parent and child cuts resident
// so secondary fractures only switch visibility and update rigid transforms.
export function fragmentBatches(definition: WorkpieceDefinition, materials: MeshStandardMaterial[]) {
  if (definition.id === 'magnets') return looseMagnets(definition.dimensions.width, materials[0])
  if (meshesAhead(definition)) return pieceBatch(definition, materials)
  const display = fracturePieces(definition, materials.length - 1)
  if (!display) return
  const { pieces, indices, cells, grouped } = display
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
  // A geode group displays all its descendants. Nested dolls show only
  // the exposed shell, keeping the smaller shells hidden until release.
  const bindings = new Map(cells.map(cell => {
    const leaves = grouped && cell.children
      ? (cell.dollScale !== undefined ? cell.children : flatten(cell)).filter(child => !child.children)
      : [cell]
    return [cell, leaves.map(leaf => ({
      slots: slots[indices.get(leaf)!],
      offset: leaf === cell ? undefined : new Vector3().copy(leaf.center).sub(cell.center),
    }))]
  }))
  const parts = (fragment: RigidFragment) => bindings.get(fragment.geometry)!
  const offset = new Vector3()
  function visible(fragment: RigidFragment, show: boolean) {
    for (const part of parts(fragment)) for (const { batch, id } of part.slots) batch.setVisibleAt(id, show)
  }
  function update(fragments: readonly RigidFragment[]) {
    if (previous !== fragments) {
      for (const old of previous) visible(old, false)
      for (const next of fragments) visible(next, true)
      previous = fragments
    }
    for (const fragment of fragments) {
      const { body } = fragment
      if (body.isSleeping()) {
        if (sleeping.has(fragment)) continue
        sleeping.add(fragment)
      } else sleeping.delete(fragment)
      const position = body.translation()
      transform.quaternion.copy(body.rotation())
      for (const part of parts(fragment)) {
        transform.position.copy(position)
        if (part.offset) transform.position.add(offset.copy(part.offset).applyQuaternion(transform.quaternion))
        transform.updateMatrix()
        for (const { batch, id } of part.slots) batch.setMatrixAt(id, transform.matrix)
      }
    }
  }
  return { group, update, dispose: () => group.children.forEach(child => (child as BatchedMesh).dispose()) }
}
