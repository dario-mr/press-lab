import { Ball, Compound, ConvexPolyhedron, Cuboid, Cylinder, type Shape } from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import { CollisionHull } from './CollisionHull'
import { brickSections, concreteCores } from './brickCores'
import { glassProfile, profiles } from './catalogueSolids'
import { handlePieces } from './curvedFracture'
import type { WorkpieceDefinition } from './workpieceDefinitions'

type Size = WorkpieceDefinition['dimensions']

/** The solid shape of a rigid workpiece at a given size. */
export type Collider = (size: Size) => Shape

const identity = { x: 0, y: 0, z: 0, w: 1 }

export const boxCollider: Collider = ({ width, height, depth }) => new Cuboid(width / 2, height / 2, depth / 2)

export const chipCollider: Collider = ({ width, height }) => {
  // Flat box contacts keep the thin layers from crossing. Their corners trace a twelve-sided rim.
  const bars = [0, 1, 2].map(() => new Cuboid(width * Math.SQRT1_2 / 2, height / 2, width * Math.SQRT1_2 / 2))
  return new Compound(bars, bars.map(() => new Vector3()),
    bars.map((_, i) => new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), i * Math.PI / 6)))
}

export const ballCollider: Collider = ({ width }) => new Ball(width / 2)

function sections(boxes: (Size & { center: Vector3 })[]) {
  return new Compound(
    boxes.map(({ width, height, depth }) => new Cuboid(width / 2, height / 2, depth / 2)),
    boxes.map(({ center }) => center),
    boxes.map(() => identity),
  )
}

export const brickCollider: Collider = size => sections(brickSections(size))
export const concreteCollider: Collider = size => sections(brickSections(size, concreteCores))

function profileHull(rings: typeof profiles.apple, { width, height, depth }: Size) {
  const vertices: number[] = []
  for (const [y, r] of rings) {
    for (let i = 0; i < 24; i++) {
      const angle = i * Math.PI / 12
      vertices.push(Math.cos(angle) * r * width / 2, y * height, Math.sin(angle) * r * depth / 2)
    }
  }
  return new CollisionHull(Float32Array.from(vertices))
}

// A many-sided hull can keep rocking as the solver alternates supporting
// vertices. Use a circular contact patch at the foot of upright models.
export function profileCollider(profile: 'apple' | 'egg' | 'bulb'): Collider {
  return size => {
    const rings = profiles[profile]
    if (profile === 'egg') return profileHull(rings, size)
    const bulb = profile === 'bulb'
    const halfHeight = ((bulb ? rings[0][0] : rings[1][0]) + 0.5) * size.height / 2
    const baseRadius = (bulb ? 0.219 : rings[0][1] / 2) * size.width
    return new Compound([profileHull(bulb ? rings : rings.slice(1), size), new Cylinder(halfHeight, baseRadius)],
      [{ x: 0, y: 0, z: 0 }, { x: 0, y: -size.height / 2 + halfHeight, z: 0 }], [identity, identity])
  }
}

export const mugCollider: Collider = size => {
  const { width, height, depth } = size
  // A floor and a ring of wall segments leave the cup open for a narrow tool.
  const bowl = profiles.mug.filter(([, , r]) => r > 0)
  const floor = bowl[0][0]
  const offset = (depth - width) / 2
  const walls = Array.from({ length: 16 }, (_, i) => new CollisionHull(Float32Array.from(
    [i, i + 1].flatMap(edge => bowl.flatMap(([y, outer, inner]) => [inner, outer].flatMap(r => [
      offset + Math.cos(edge * Math.PI / 8) * r * depth / 2, y * height, Math.sin(edge * Math.PI / 8) * r * depth / 2,
    ]))))))
  const handle = handlePieces(size)
  const solids = [...walls, ...handle.map(piece => new CollisionHull(Float32Array.from(piece.vertices)))]
  const centers = [
    { x: offset, y: (floor - 0.5) / 2 * height, z: 0 },
    ...walls.map(() => ({ x: 0, y: 0, z: 0 })),
    ...handle.map(piece => piece.center),
  ]
  return new Compound([new Cylinder((floor + 0.5) / 2 * height, depth * profiles.mug[0][1] / 2), ...solids],
    centers, centers.map(() => identity))
}

export const glassCollider: Collider = size => {
  // A level circular foot takes the weight. Leave the bore open above the
  // shoulder so a centered cone loads the inside of the lip, not a solid lid.
  const { width, height } = size
  const foot = glassProfile[2][0]
  const half = (foot + 0.5) * height / 2
  const shoulder = glassProfile.findIndex(([y]) => y > 0.25)
  const neck = glassProfile.slice(shoulder)
  const walls = Array.from({ length: 12 }, (_, i) => new CollisionHull(Float32Array.from(
    [i, i + 1].flatMap(edge => neck.flatMap(([y, outer, inner]) => [inner, outer].flatMap(r => [
      Math.cos(edge * Math.PI / 6) * r * width / 2, y * height, Math.sin(edge * Math.PI / 6) * r * width / 2,
    ]))))))
  const parts = [new Cylinder(half, width * glassProfile[0][1] / 2), profileHull(glassProfile.slice(2, shoulder + 1), size), ...walls]
  return new Compound(parts, parts.map((_, i) => ({ x: 0, y: i === 0 ? half - height / 2 : 0, z: 0 })), parts.map(() => identity))
}

const ring = (radius: number, y: number) => Array.from({ length: 32 }, (_, i) =>
  new Vector3(Math.cos(i * Math.PI / 16) * radius, y, Math.sin(i * Math.PI / 16) * radius))

/** Points on the outside of a solid that give its extent however it is turned. */
export function outline(shape: Shape): Vector3[] {
  if (shape instanceof Compound) {
    return shape.shapes.flatMap((part, i) => {
      const rotation = new Quaternion().copy(shape.rotations[i])
      return outline(part).map(point => point.applyQuaternion(rotation).add(shape.positions[i]))
    })
  }
  if (shape instanceof ConvexPolyhedron) {
    return Array.from({ length: shape.vertices.length / 3 }, (_, i) => new Vector3().fromArray(shape.vertices, i * 3))
  }
  if (shape instanceof Cuboid) {
    const { x, y, z } = shape.halfExtents
    return [-x, x].flatMap(x => [-y, y].flatMap(y => [-z, z].map(z => new Vector3(x, y, z))))
  }
  if (shape instanceof Cylinder) return [-1, 1].flatMap(side => ring(shape.radius, side * shape.halfHeight))
  if (shape instanceof Ball) {
    return Array.from({ length: 17 }, (_, i) => ring(Math.sin(i * Math.PI / 16) * shape.radius, Math.cos(i * Math.PI / 16) * shape.radius)).flat()
  }
  throw new Error('This collider has no outline')
}
