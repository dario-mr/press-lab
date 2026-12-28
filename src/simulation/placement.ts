import { Cylinder } from '@dimforge/rapier3d-compat'
import { Box3, Matrix4, Quaternion, Vector3 } from 'three'
import { outline } from '../objects/colliders'
import { fragmentClearance } from '../objects/fracturePhysics'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import type { WorkpieceDefinition, WorkpiecePose } from '../objects/workpieceDefinitions'
import { floorY, plateHalfDepth, plateHalfWidth, pressFrame } from './rig.mjs'

export type Placement = { stackOn: number } | { x: number; z: number }

const clearance = 0.024
const step = 0.025

// Objects that don't fit on the bed go on the floor in front of the press, where the camera sees them.
const { size: [, , plinthDepth], at: [, , plinthZ] } = pressFrame.plinth
const overflow = { halfWidth: 2.4, back: plinthZ + plinthDepth / 2 + 0.1, front: 2.6 }

/** Whether an object is over the bed, at least in part. */
export function overBed({ min, max }: Box3) {
  return max.x >= -plateHalfWidth && min.x <= plateHalfWidth && max.z >= -plateHalfDepth && min.z <= plateHalfDepth
}

const outlines = new WeakMap<WorkpieceDefinition, readonly Vector3[]>()

/** The outside of an intact rigid object, about its own origin. */
export function rigidOutline(definition: Extract<WorkpieceDefinition, { representation: 'rigid' }>) {
  const known = outlines.get(definition)
  if (known) return known
  const { geometry, dimensions } = definition
  // The boxes of a chip stop short of its round rim, and an apple's stalk stands clear of its collider.
  const points = outline(geometry === 'chip' ? new Cylinder(dimensions.height / 2, dimensions.width / 2) : definition.collider(dimensions))
  if (geometry === 'apple') points.push(new Vector3(0, dimensions.height / 2, 0))
  outlines.set(definition, points)
  return points
}

/** How far a soft body's contact reaches beyond its points. */
export function contactSkin(definition: WorkpieceDefinition) {
  return definition.representation === 'rigid' ? 0 : definition.material.particleRadius
}

export function occupiedBounds(workpiece: WorkpieceInstance) {
  const box = new Box3()
  const cut = workpiece.fractureDefinition
  if (workpiece.fragments && cut.representation === 'rigid') {
    const point = new Vector3()
    for (const { body, geometry, compression, points } of workpiece.fragments) {
      const rotation = new Quaternion().copy(body.rotation())
      const position = body.translation()
      const vertices = points ?? geometry.vertices
      const scale = points ? 1 : fragmentClearance(geometry, cut.material, cut.fracturePattern)
      for (let i = 0; i < vertices.length; i += 3) {
        point.fromArray(vertices, i)
        if (scale !== 1) point.multiplyScalar(scale)
        if (compression) point.applyMatrix4(compression)
        point.applyQuaternion(rotation).add(position)
        box.expandByPoint(point)
      }
    }
  } else if (workpiece.surface) {
    box.setFromArray(workpiece.surface.positions)
  } else {
    const { pose, definition } = workpiece
    if (!pose || definition.representation !== 'rigid') return box
    const rotation = new Quaternion().copy(pose.orientation)
    const point = new Vector3()
    for (const corner of rigidOutline(definition)) box.expandByPoint(point.copy(corner).applyQuaternion(rotation).add(pose.position))
  }
  return box
}

export function findPlacement(
  definition: WorkpieceDefinition,
  workpieces: ReadonlyMap<number, WorkpieceInstance>,
  gap: number,
  bed: readonly Box3[],
  placement?: Placement,
): WorkpiecePose | undefined {
  // Use the rotated footprint for objects that spawn on their side.
  const { width, height, depth } = definition.dimensions
  const rotation = new Matrix4().makeRotationFromQuaternion(new Quaternion().copy(definition.defaultPose.orientation))
  const extent = new Box3().setFromCenterAndSize(new Vector3(), new Vector3(width, height, depth))
    .applyMatrix4(rotation).getSize(new Vector3())
  const soft = definition.representation !== 'rigid'
  const halfWidth = extent.x / 2 + (soft ? clearance : clearance / 2)
  const halfDepth = extent.z / 2 + (soft ? clearance : clearance / 2)
  const top = extent.y + (soft ? 2 * clearance : 0)
  const maxX = plateHalfWidth - halfWidth
  const maxZ = plateHalfDepth - halfDepth
  const occupied = new Map<number, Box3>()
  for (const [id, workpiece] of workpieces) {
    const box = occupiedBounds(workpiece).expandByScalar(contactSkin(workpiece.definition))
    if (!box.isEmpty()) occupied.set(id, box)
  }
  const candidate = new Box3()

  function fits(x: number, bottom: number, z: number) {
    if (bottom + top + clearance > gap) return false
    candidate.min.set(x - halfWidth, bottom, z - halfDepth)
    candidate.max.set(x + halfWidth, bottom + top, z + halfDepth)
    for (const box of occupied.values()) {
      if (box.intersectsBox(candidate)) return false
    }
    return true
  }

  // Pieces rest on top of a fixture wherever their footprint overlaps it.
  function bedTop(x: number, z: number) {
    let top = 0
    for (const fixture of bed) {
      if (x + halfWidth > fixture.min.x && x - halfWidth < fixture.max.x && z + halfDepth > fixture.min.z && z - halfDepth < fixture.max.z) {
        top = Math.max(top, fixture.max.y + clearance)
      }
    }
    return top
  }

  function onPlate(x: number, z: number) {
    return Math.abs(x) <= maxX && Math.abs(z) <= maxZ
  }

  function pose(x: number, bottom: number, z: number): WorkpiecePose {
    return {
      position: { x, y: bottom + definition.defaultPose.position.y, z },
      orientation: definition.defaultPose.orientation,
    }
  }

  if (placement && 'stackOn' in placement) {
    const support = occupied.get(placement.stackOn)
    if (!support || support.min.y < -clearance) return
    const center = support.getCenter(new Vector3())
    const bottom = support.max.y + clearance
    if (onPlate(center.x, center.z) && fits(center.x, bottom, center.z)) return pose(center.x, bottom, center.z)
    return
  }
  if (placement) {
    const bottom = bedTop(placement.x, placement.z)
    if (onPlate(placement.x, placement.z) && fits(placement.x, bottom, placement.z)) {
      return pose(placement.x, bottom, placement.z)
    }
    return
  }

  function nearest(xLimit: number, zMin: number, zMax: number, base: (x: number, z: number) => number, preferredX = 0, preferredZ = 0) {
    let closest: { x: number; z: number; distance: number } | undefined
    for (let ix = -Math.floor(xLimit / step); ix <= Math.floor(xLimit / step); ix++) {
      for (let iz = Math.ceil(zMin / step); iz <= Math.floor(zMax / step); iz++) {
        const x = ix * step
        const z = iz * step
        const distance = (x - preferredX) ** 2 + (z - preferredZ) ** 2
        if (closest && distance >= closest.distance) continue
        if (fits(x, base(x, z), z)) closest = { x, z, distance }
      }
    }
    if (closest) return pose(closest.x, base(closest.x, closest.z), closest.z)
  }

  const firstSoftBody = soft && occupied.size === 0
  const onBed = nearest(maxX, -maxZ, maxZ, bedTop, firstSoftBody ? -0.4 : 0, firstSoftBody ? -maxZ : 0)
  return onBed ?? nearest(overflow.halfWidth - halfWidth, overflow.back + halfDepth, overflow.front - halfDepth, () => floorY)
}
