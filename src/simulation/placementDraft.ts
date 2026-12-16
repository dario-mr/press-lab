import { Box3, BoxGeometry, IcosahedronGeometry, Quaternion, Vector3, type BufferGeometry } from 'three'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import type { WorkpieceDefinition, WorkpiecePose } from '../objects/workpieceDefinitions'
import { occupiedBounds } from './placement'
import { floorY, plateHalfWidth } from './rig.mjs'

const tolerance = 0.003
const clearance = 0.008

export interface PlacementDraft {
  readonly definition: WorkpieceDefinition
  readonly source?: WorkpieceInstance
  readonly positions: Float32Array
  readonly indices?: Uint32Array
  readonly initialPose: WorkpiecePose
}

function authoredSurface(definition: WorkpieceDefinition) {
  if (definition.representation === 'thin-shell') {
    const { vertices, faces } = definition.geometry()
    return { positions: Float32Array.from(vertices), indices: Uint32Array.from(faces) }
  }
  const { width, height, depth } = definition.dimensions
  const mesh: BufferGeometry = definition.representation === 'rigid'
    ? new BoxGeometry(width, height, depth)
    : new IcosahedronGeometry(definition.geometry.radius, definition.geometry.detail)
  try {
    const index = mesh.getIndex()
    return {
      positions: Float32Array.from(mesh.attributes.position.array),
      indices: index ? Uint32Array.from(index.array) : undefined,
    }
  } finally {
    mesh.dispose()
  }
}

export function createPlacementDraft(
  definition: WorkpieceDefinition, initialPose: WorkpiecePose, source?: WorkpieceInstance,
): PlacementDraft {
  const surface = source?.surface
  if (!surface) return { definition, source, initialPose, ...authoredSurface(definition) }
  const inverse = new Quaternion().copy(initialPose.orientation).invert()
  const positions = surface.positions.slice()
  const vertex = new Vector3()
  for (let i = 0; i < positions.length; i += 3) {
    vertex.fromArray(positions, i).sub(initialPose.position).applyQuaternion(inverse).toArray(positions, i)
  }
  return { definition, source, initialPose, positions, indices: surface.indices }
}

function placedBounds(draft: PlacementDraft, pose: WorkpiecePose) {
  const { position: { x, y, z }, orientation: rotation } = pose
  const q = new Quaternion().copy(rotation)
  const box = new Box3()
  if (![x, y, z, q.x, q.y, q.z, q.w].every(Number.isFinite) || Math.abs(q.lengthSq() - 1) > 0.001) return box
  const point = new Vector3()
  for (let i = 0; i < draft.positions.length; i += 3) {
    box.expandByPoint(point.fromArray(draft.positions, i).applyQuaternion(q).add(pose.position))
  }
  return box.expandByScalar(contactSkin(draft.definition))
}

function contactSkin(definition: WorkpieceDefinition) {
  return definition.representation === 'rigid' ? 0 : definition.material.particleRadius
}

function plateFootprint(box: Box3) {
  return box.min.x >= -plateHalfWidth - tolerance && box.max.x <= plateHalfWidth + tolerance
    && box.min.z >= -1 - tolerance && box.max.z <= 1 + tolerance
}

function floorFootprint(box: Box3) {
  return box.min.z >= 1.12 && box.max.z <= 3 && box.min.x >= -3 && box.max.x <= 3
}

function overlapsFootprint(first: Box3, second: Box3) {
  return first.min.x < second.max.x && first.max.x > second.min.x
    && first.min.z < second.max.z && first.max.z > second.min.z
}

function boundsFor(item: WorkpieceInstance) {
  return occupiedBounds(item).expandByScalar(contactSkin(item.definition))
}

export function validatePlacement(draft: PlacementDraft, pose: WorkpiecePose, gap: number, items: Iterable<WorkpieceInstance>) {
  const box = placedBounds(draft, pose)
  if (box.isEmpty()) return false
  if (plateFootprint(box)) {
    if (box.min.y < -tolerance || box.max.y > gap - clearance) return false
  } else if (!floorFootprint(box) || box.min.y < floorY - tolerance || box.max.y > gap - clearance) {
    return false
  }
  for (const other of items) {
    if (other === draft.source) continue
    const occupied = boundsFor(other)
    if (occupied.isEmpty() || !overlapsFootprint(box, occupied)) continue
    if (box.min.y < occupied.max.y - tolerance && box.max.y > occupied.min.y + tolerance) return false
  }
  return true
}

export function lowerOntoSupport(draft: PlacementDraft, pose: WorkpiecePose, items: Iterable<WorkpieceInstance>): WorkpiecePose {
  const box = placedBounds(draft, pose)
  if (box.isEmpty()) return pose
  let supportHeight = floorFootprint(box) ? floorY : 0
  for (const other of items) {
    if (other === draft.source) continue
    const occupied = boundsFor(other)
    if (!occupied.isEmpty() && overlapsFootprint(box, occupied)) supportHeight = Math.max(supportHeight, occupied.max.y)
  }
  return { position: { ...pose.position, y: pose.position.y + supportHeight + clearance - box.min.y }, orientation: pose.orientation }
}
