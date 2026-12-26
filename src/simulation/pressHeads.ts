import RAPIER from '@dimforge/rapier3d-compat'
import { plateHalfDepth, plateHalfHeight, plateHalfWidth } from './rig.mjs'

/** The piston rod's radius; the point, wedge and cylinder heads sit flush with it. */
export const ramRadius = 0.138

// The ram's end sits where the flat plate's top would, so a head that long opens its tip that much lower.
const hung = <T extends { length: number }>(head: T) => ({ ...head, depth: head.length - 2 * plateHalfHeight })

/**
 * A head replaces the flat plate and its carriage, mounted straight on the ram. The plate body stays
 * one plate half-height above the tool's lowest point, so gaps and travel limits still measure to
 * whatever touches first. The footprint is the tool's half extent in X and Z.
 * Concentration scales a direct head contact against fracture thresholds: the same force over a
 * smaller area breaks brittle material sooner.
 */
export const pressHeads = {
  flat: {
    name: 'Flat', description: 'Flat plate: spreads the load evenly',
    depth: 0, footprint: [plateHalfWidth, plateHalfDepth], concentration: 1,
  },
  point: hung({
    name: 'Point', description: 'Pointed tip: punctures and cracks at a third of the force',
    length: 0.42, radius: ramRadius, footprint: [ramRadius, ramRadius], concentration: 3,
  }),
  wedge: hung({
    name: 'Wedge', description: 'Wedge: splits along its edge at half the force',
    length: 0.38, halfWidth: ramRadius, halfLength: 0.225, footprint: [ramRadius, 0.225], concentration: 2,
  }),
  cylinder: hung({
    name: 'Cylinder', description: 'Cylinder: a round punch as wide as the ram; cracks at 70% of the force',
    length: 0.35, radius: ramRadius, footprint: [ramRadius, ramRadius], concentration: 1.4,
  }),
}

export type PressHead = keyof typeof pressHeads
export const pressHeadIds = Object.keys(pressHeads) as PressHead[]

// Rounded edges keep soft-body particles from snagging on a mathematically sharp tip.
const border = 0.01
/** How much of the wedge's edge is straight, between its rounded ends. */
export const wedgeEdge = 2 * (pressHeads.wedge.halfLength - border)

export function headColliderDesc(head: PressHead) {
  const tip = -plateHalfHeight
  switch (head) {
    case 'flat': return undefined
    case 'point': {
      const { length, radius } = pressHeads.point
      // A cone's apex is at +Y; a half turn about X points it down.
      return RAPIER.ColliderDesc.roundCone(length / 2 - border, radius - border, border)
        .setTranslation(0, tip + length / 2, 0).setRotation({ x: 1, y: 0, z: 0, w: 0 })
    }
    case 'wedge': {
      const { length, halfWidth, halfLength } = pressHeads.wedge
      const [w, l, top] = [halfWidth - border, halfLength - border, length - border]
      const points = new Float32Array([-w, top, -l, w, top, -l, -w, top, l, w, top, l, 0, border, -l, 0, border, l])
      return RAPIER.ColliderDesc.roundConvexHull(points, border)!.setTranslation(0, tip, 0)
    }
    case 'cylinder': {
      const { length, radius } = pressHeads.cylinder
      return RAPIER.ColliderDesc.roundCylinder(length / 2 - border, radius - border, border)
        .setTranslation(0, tip + length / 2, 0)
    }
  }
}
