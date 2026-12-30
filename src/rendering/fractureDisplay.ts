import { crushedClock, prepareClock } from './alarmClock'
import { looseCrayons, prepareCrayons } from './crayonPieces'
import { looseMagnets } from './magneticBalls'
import { Vector3, BatchedMesh, BufferAttribute, BufferGeometry, Group, Object3D, type MeshStandardMaterial } from 'three'
import type { RigidFragment } from '../objects/fracturePhysics'
import { flatten } from '../objects/cuboidFracture'
import { meshesAhead, type WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { curvedPiece } from './catalogueModels'
import { plankPiece } from './crate'
import { pieceBatch, preparePieces } from './pieces'
import { prepareLamp, squashedLamp } from './lavaLamp'
import { crushedCar, prepareCar } from './toyCar'
import { precutPieces } from './workpieceAssets'

// Cut each pattern once. Every instance owns its GPU buffers, even when
// the same template is reused at a different scale.
const templates = new WeakMap<WorkpieceDefinition, BufferGeometry[]>()

/** Ice starts meshing at the first visible crack, once its contact is fixed. */
export const usesPieceWorker = (definition: WorkpieceDefinition) => meshesAhead(definition) || definition.id === 'ice'

export function prepareFractureModel(definition: WorkpieceDefinition) {
  if (usesPieceWorker(definition)) preparePieces(definition)
  if (definition.id === 'crayons') prepareCrayons()
  if (definition.id === 'toycar') prepareCar()
  if (definition.id === 'lavalamp') prepareLamp()
  if (definition.id === 'alarmclock') prepareClock()
}

function fracturePieces(definition: WorkpieceDefinition, capMaterial: number) {
  if (definition.representation !== 'rigid' || !definition.fracturePattern) return
  const base = definition.size?.definition ?? definition
  if (base.representation !== 'rigid' || !base.fracturePattern) return
  let template = templates.get(base)
  if (!template) {
    const cells = base.fracturePattern.flatMap(flatten)
    if (base.geometry === 'disco' || base.geometry === 'dolls' || base.geometry === 'piggy' || base.geometry === 'geode'
      || base.geometry === 'laptop' || base.geometry === 'keyboard') {
      template = precutPieces(base.geometry)
    } else if (base.geometry === 'crate') {
      template = cells.map(cell => plankPiece(cell, capMaterial))
    } else {
      // The metal and the wax of a lamp have skins of their own.
      template = cells.map(cell => cell.lamp ? new BufferGeometry() : curvedPiece(cell, capMaterial, base))
    }
    templates.set(base, template)
  }
  const scale = definition.size?.factor ?? 1
  // These baked finishes use UVs. Reuse their vertex buffers at every scale.
  const matrixScale = ['laptop', 'keyboard', 'piggy', 'disco'].includes(base.geometry) ? scale : 1
  const pieces = scale === matrixScale ? template : template.map(source => {
    const piece = source.clone().scale(scale, scale, scale)
    const rest = piece.attributes.restPosition?.array ?? []
    for (let i = 0; i < rest.length; i++) rest[i] *= scale
    return piece
  })
  const cells = definition.fracturePattern.flatMap(flatten)
  const grouped = ['disco', 'geode', 'dolls', 'keyboard'].includes(base.geometry)
  const rendered = grouped ? cells.filter(cell => !cell.children) : cells
  // The tool decides which caps of a keyboard come off first, so its tree isn't in the order of its meshes.
  const indices = new Map(rendered.map((cell, i) => [cell, cell.keyboard?.piece ?? i]))
  return { pieces, indices, cells, grouped, matrixScale }
}

// Each material gets one multi-draw batch. Keep parent and child cuts resident
// so secondary fractures only switch visibility and update rigid transforms.
export function fragmentBatches(definition: WorkpieceDefinition, materials: MeshStandardMaterial[], invalidate?: () => void) {
  if (definition.id === 'crayons') return looseCrayons(definition.size?.factor ?? 1, materials[0])
  if (definition.id === 'toycar') return crushedCar(definition.size?.factor ?? 1, materials)
  if (definition.id === 'alarmclock') return crushedClock(definition.size?.factor ?? 1, materials)
  if (definition.id === 'magnets') return looseMagnets(definition.dimensions.width, materials[0])
  if (usesPieceWorker(definition)) return pieceBatch(definition, materials, invalidate)
  const display = fracturePieces(definition, materials.length - 1)
  if (!display) return
  const { pieces, indices, cells, grouped, matrixScale } = display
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

  // The first material is the skin of the shards.
  const bent = definition.id === 'lavalamp' ? squashedLamp(definition.size?.factor ?? 1, materials.slice(1)) : undefined
  if (bent) group.add(bent.group)
  const transform = new Object3D()
  transform.scale.setScalar(matrixScale)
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
    bent?.update(fragments)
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
  return {
    group, update,
    dispose() {
      bent?.dispose()
      for (const child of group.children) if (child instanceof BatchedMesh) child.dispose()
    },
  }
}
