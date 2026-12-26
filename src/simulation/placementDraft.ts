import { Box3, Quaternion, Vector3 } from 'three'
import { volumeSurface } from '../objects/catalogueGeometry'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import type { WorkpieceDefinition, WorkpiecePose } from '../objects/workpieceDefinitions'
import { fixtureBounds, type BedFixture } from './bedFixtures'
import { contactSkin, occupiedBounds, rigidOutline } from './placement'
import { pressHeads, type PressHead } from './pressHeads'
import { carriage, columnX, floorY, plateHalfDepth, plateHalfHeight, plateHalfWidth, pressFrame, workshopReach } from './rig.mjs'

const tolerance = 0.003
const clearance = 0.008
/** Room kept around the ram, enough for the flange that bolts the flat plate to it. */
const ramClearance = 0.27

export interface PlacementDraft {
  readonly definition: WorkpieceDefinition
  readonly source?: WorkpieceInstance
  readonly companions?: PlacementDraft[]
  readonly positions: Float32Array
  readonly indices?: Uint32Array
  readonly initialPose: WorkpiecePose
  readonly resizeCenter?: Vector3
}

function authoredSurface(definition: WorkpieceDefinition) {
  if (definition.representation === 'thin-shell') {
    const { vertices, faces } = definition.geometry()
    return { positions: Float32Array.from(vertices), indices: Uint32Array.from(faces) }
  }
  if (definition.representation === 'wire') return { positions: Float32Array.from(definition.geometry()) }
  if (definition.representation === 'rigid') {
    return { positions: Float32Array.from(rigidOutline(definition).flatMap(point => point.toArray())) }
  }
  const mesh = volumeSurface(definition)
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

export function createResizeDraft(source: WorkpieceInstance, pose: WorkpiecePose, items: Iterable<WorkpieceInstance>, bed: readonly Box3[]): PlacementDraft {
  const definition = source.definition
  const surface = authoredSurface(definition)
  // Rigid models are already centered on their origin.
  const resizeCenter = new Vector3()
  if (definition.representation !== 'rigid') new Box3().setFromArray(surface.positions).getCenter(resizeCenter)
  for (let i = 0; i < surface.positions.length; i += 3) {
    surface.positions[i] -= resizeCenter.x
    surface.positions[i + 1] -= resizeCenter.y
    surface.positions[i + 2] -= resizeCenter.z
  }
  const draft = { definition, source, ...surface, resizeCenter, initialPose: pose }
  return { ...draft, initialPose: keepDraftBottom(draft, pose, supportedBottom(source, items, bed)) }
}

export function keepDraftBottom(draft: PlacementDraft, pose: WorkpiecePose, bottom: number, factor = 1): WorkpiecePose {
  const box = placedBounds(draft, pose, factor)
  return { ...pose, position: { ...pose.position, y: pose.position.y + bottom - box.min.y } }
}

export function placedBounds(draft: PlacementDraft, pose: WorkpiecePose, factor = 1) {
  const { position: { x, y, z }, orientation: rotation } = pose
  const q = new Quaternion().copy(rotation)
  const box = new Box3()
  if (![x, y, z, q.x, q.y, q.z, q.w].every(Number.isFinite) || Math.abs(q.lengthSq() - 1) > 0.001) return box
  const point = new Vector3()
  for (let i = 0; i < draft.positions.length; i += 3) {
    box.expandByPoint(point.fromArray(draft.positions, i).multiplyScalar(factor).applyQuaternion(q).add(pose.position))
  }
  return box.expandByScalar(contactSkin(draft.definition) * factor)
}

function plateFootprint(box: Box3) {
  return box.min.x >= -plateHalfWidth - tolerance && box.max.x <= plateHalfWidth + tolerance
    && box.min.z >= -plateHalfDepth - tolerance && box.max.z <= plateHalfDepth + tolerance
}

function obstacle(min: [number, number, number], max: [number, number, number]) {
  return new Box3(new Vector3(...min), new Vector3(...max))
}

function partBounds({ size, at }: typeof carriage, x = 0, y = 0) {
  const [px, py, pz] = at
  return new Box3().setFromCenterAndSize(new Vector3(px + x, py + y, pz), new Vector3(...size))
}

// The part of the press base under the bed is solid all the way to the floor.
const bedSupport = obstacle([-plateHalfWidth, floorY, -plateHalfDepth], [plateHalfWidth, 0, plateHalfDepth])

const { column, collar, ...centredParts } = pressFrame
const fixedObstacles = [
  ...Object.values(centredParts).map(part => partBounds(part)),
  ...[-columnX, columnX].flatMap(x => [partBounds(column, x), partBounds(collar, x)]),
]
const crossbeamBottom = partBounds(pressFrame.crossbeam).min.y

function intersects(first: Box3, second: Box3) {
  return first.min.x < second.max.x - tolerance && first.max.x > second.min.x + tolerance
    && first.min.y < second.max.y - tolerance && first.max.y > second.min.y + tolerance
    && first.min.z < second.max.z - tolerance && first.max.z > second.min.z + tolerance
}

function overlapsFootprint(first: Box3, second: Box3) {
  return first.min.x < second.max.x && first.max.x > second.min.x
    && first.min.z < second.max.z && first.max.z > second.min.z
}

export function boundsFor(item: WorkpieceInstance, measure = occupiedBounds) {
  return measure(item).clone().expandByScalar(contactSkin(item.definition))
}

export function supportedBottom(source: WorkpieceInstance, items: Iterable<WorkpieceInstance>, bed: readonly Box3[]) {
  const box = boundsFor(source)
  const bottom = box.min.y
  const middle = (bottom + box.max.y) / 2
  const supports = [bedSupport]
  for (const other of items) {
    if (other !== source) supports.push(boundsFor(other))
  }

  let height = floorY
  for (const support of supports) {
    if (support.min.y < bottom - tolerance && support.max.y <= middle && overlapsFootprint(box, support)) {
      height = Math.max(height, support.max.y)
    }
  }
  // A piece can settle down into a fixture's groove or hole; it is lifted clear of the whole fixture.
  for (const fixture of bed) {
    if (overlapsFootprint(box, fixture)) height = Math.max(height, fixture.max.y)
  }

  // A settled piece can dip into the bounds of its support. Start rotations and resizes just above it.
  return bottom < height - tolerance ? height + clearance : bottom
}

export type PlacementIssue = 'outside' | 'frame' | 'fixture' | 'ram' | 'occupied' | 'size' | 'invalid'

export function validatePlacement(...args: Parameters<typeof placementIssue>) {
  return placementIssue(...args) === undefined
}

export function placementIssue(
  draft: PlacementDraft, pose: WorkpiecePose, press: { gap: number; head: PressHead; fixture: BedFixture },
  items: Iterable<WorkpieceInstance>, factor = 1,
): PlacementIssue | undefined {
  const box = placedBounds(draft, pose, factor)
  if (box.isEmpty()) return 'invalid'
  if (box.min.y < floorY - tolerance
    || box.min.x < -workshopReach || box.max.x > workshopReach || box.min.z < -workshopReach || box.max.z > workshopReach) return 'outside'
  if (fixedObstacles.some((obstacle) => intersects(box, obstacle))) return 'frame'
  if (fixtureBounds(press.fixture).some((fixture) => intersects(box, fixture))) return 'fixture'
  const { gap, head } = press
  const { depth, footprint: [halfX, halfZ] } = pressHeads[head]
  const ramEnd = gap + depth + 2 * plateHalfHeight
  const movingObstacles = [
    obstacle([-halfX, gap, -halfZ], [halfX, ramEnd, halfZ]),
    obstacle([-ramClearance, ramEnd, -ramClearance], [ramClearance, crossbeamBottom, ramClearance]),
  ]
  if (head === 'flat') movingObstacles.push(partBounds(carriage, 0, gap + plateHalfHeight))
  if (movingObstacles.some((obstacle) => intersects(box, obstacle))) return 'ram'
  for (const other of items) {
    if (other !== draft.source && intersects(box, boundsFor(other))) return 'occupied'
  }
}

export function lowerOntoSupport(
  draft: PlacementDraft, pose: WorkpiecePose, items: Iterable<WorkpieceInstance>, bed: readonly Box3[], surfaceHeight?: number,
): WorkpiecePose {
  const box = placedBounds(draft, pose)
  if (box.isEmpty()) return pose
  let supportHeight = surfaceHeight
  if (supportHeight === undefined) {
    supportHeight = plateFootprint(box) ? 0 : floorY
    for (const fixture of bed) {
      if (overlapsFootprint(box, fixture)) supportHeight = Math.max(supportHeight, fixture.max.y)
    }
    for (const other of items) {
      if (other === draft.source) continue
      const occupied = boundsFor(other)
      if (!occupied.isEmpty() && overlapsFootprint(box, occupied)) supportHeight = Math.max(supportHeight, occupied.max.y)
    }
  }
  return { position: { ...pose.position, y: pose.position.y + supportHeight + clearance - box.min.y }, orientation: pose.orientation }
}

export function liftOverSupports(draft: PlacementDraft, pose: WorkpiecePose, items: Iterable<WorkpieceInstance>, bed: readonly Box3[]): WorkpiecePose {
  const box = placedBounds(draft, pose)
  if (box.isEmpty()) return pose

  const supports = [bedSupport, ...bed]
  for (const other of items) {
    if (other === draft.source) continue
    const occupied = boundsFor(other)
    if (overlapsFootprint(box, occupied)) supports.push(occupied)
  }
  supports.sort((first, second) => first.max.y - second.max.y)

  let lift = 0
  for (const support of supports) {
    if (!intersects(box, support)) continue
    const distance = support.max.y + clearance - box.min.y
    box.min.y += distance
    box.max.y += distance
    lift += distance
  }
  return lift > 0 ? { ...pose, position: { ...pose.position, y: pose.position.y + lift } } : pose
}

export function translatedPose(anchor: PlacementDraft, target: WorkpiecePose, other: PlacementDraft) {
  const offset = new Vector3().copy(target.position).sub(anchor.initialPose.position)
  return { position: offset.add(other.initialPose.position), orientation: other.initialPose.orientation }
}
