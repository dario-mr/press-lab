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
export const headBorder = 0.01
/** How much of the wedge's edge is straight, between its rounded ends. */
export const wedgeEdge = 2 * (pressHeads.wedge.halfLength - headBorder)

const { wedge, point, cylinder } = pressHeads
/** How far a head's surface rises above its tip, off to the side, at its real size. */
export const headRise: Record<PressHead, (x: number, z: number) => number> = {
  flat: () => 0,
  point: (x, z) => Math.hypot(x, z) * point.length / point.radius,
  wedge: (x, z) => Math.abs(z) >= wedge.halfLength ? Infinity : Math.abs(x) * wedge.length / wedge.halfWidth,
  cylinder: (x, z) => Math.hypot(x, z) >= cylinder.radius ? Infinity : 0,
}
