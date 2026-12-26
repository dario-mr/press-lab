import { Box3, Vector3 } from 'three'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import type { WorkpiecePose } from '../objects/workpieceDefinitions'
import { boundsFor, placedBounds, translatedPose, type PlacementDraft } from './placementDraft'
import { plateHalfDepth, plateHalfWidth } from './rig.mjs'

const bed = new Box3(new Vector3(-plateHalfWidth, 0, -plateHalfDepth), new Vector3(plateHalfWidth, 0, plateHalfDepth))
const snapDistance = 0.065
const axes = ['x', 'z'] as const
type Axis = typeof axes[number]
type Match = { offset: number; coordinate: number; target: Box3 }

export function alignPlacement(
  draft: PlacementDraft, pose: WorkpiecePose, items: Iterable<WorkpieceInstance>,
  support?: WorkpieceInstance, constrained = false,
) {
  const box = placedBounds(draft, pose)
  for (const other of draft.companions ?? []) {
    box.union(placedBounds(other, translatedPose(draft, pose, other)))
  }
  const center = box.getCenter(new Vector3())
  const matches: Partial<Record<Axis, Match>> = {}
  function consider(target: Box3, stack = false) {
    const middle = target.getCenter(new Vector3())
    for (const axis of axes) {
      // A single-axis gizmo must never pull the object along the other axis.
      if (constrained && pose.position[axis] === draft.initialPose.position[axis]) continue
      function match(from: number, coordinate: number) {
        const offset = coordinate - from
        if (stack || Math.abs(offset) < Math.abs(matches[axis]?.offset ?? snapDistance)) {
          matches[axis] = { offset, coordinate, target }
        }
      }
      match(center[axis], middle[axis])
      if (stack) continue
      match(box.min[axis], target.min[axis])
      match(box.max[axis], target.max[axis])
      if (target !== bed) {
        match(box.min[axis], target.max[axis])
        match(box.max[axis], target.min[axis])
      }
    }
  }

  if (support?.lifecycle === 'active') {
    consider(boundsFor(support), true)
  } else {
    if (box.min.y >= -0.003 && box.min.x < bed.max.x && box.max.x > bed.min.x
      && box.min.z < bed.max.z && box.max.z > bed.min.z) consider(bed)
    for (const item of items) {
      if (item === draft.source || item.lifecycle !== 'active' || draft.companions?.some(d => d.source === item)) continue
      const target = boundsFor(item)
      if (target.distanceToPoint(center) < 2) consider(target)
    }
  }

  const delta = new Vector3(matches.x?.offset ?? 0, 0, matches.z?.offset ?? 0)
  box.translate(delta)
  const guides: Vector3[] = []
  for (const axis of axes) {
    const match = matches[axis]
    if (!match) continue
    const cross = axis === 'x' ? 'z' : 'x'
    const line = new Vector3(0, box.min.y + 0.005, 0)
    line[axis] = match.coordinate
    line[cross] = Math.min(box.min[cross], match.target.min[cross]) - 0.12
    guides.push(line.clone())
    line[cross] = Math.max(box.max[cross], match.target.max[cross]) + 0.12
    guides.push(line)
  }
  return { pose: { ...pose, position: delta.add(pose.position) }, guides }
}
