import { Ball, Compound, ConvexPolyhedron, Cuboid, Cylinder, type Shape } from '@dimforge/rapier3d-compat'
import { Vector3 } from 'three'
import { brickSections, concreteCores } from './brickCores'
import { crateBoards, laptopPanels, profiles } from './catalogueSolids'
import { handlePieces } from './curvedFracture'
import type { WorkpieceDefinition } from './workpieceDefinitions'

type Size = WorkpieceDefinition['dimensions']

/** The solid shape of a rigid workpiece at a given size. */
export type Collider = (size: Size) => Shape

const identity = { x: 0, y: 0, z: 0, w: 1 }

export const boxCollider: Collider = ({ width, height, depth }) => new Cuboid(width / 2, height / 2, depth / 2)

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
export const crateCollider: Collider = size => sections(crateBoards(size))

export const laptopCollider: Collider = size => {
  const panels = laptopPanels(size)
  return new Compound(panels.map(p => new Cuboid(p.width / 2, p.height / 2, p.depth / 2)),
    panels.map(p => p.center), panels.map(p => p.rotation))
}

export function profileCollider(profile: keyof typeof profiles): Collider {
  return ({ width, height, depth }) => {
    const vertices: number[] = []
    for (const [y, r] of profiles[profile]) {
      for (let i = 0; i < 24; i++) {
        const angle = i * Math.PI / 12
        vertices.push(Math.cos(angle) * r * width / 2, y * height, Math.sin(angle) * r * depth / 2)
      }
    }
    return new ConvexPolyhedron(Float32Array.from(vertices))
  }
}

// A hull standing on the bulb's flat 24-sided tip drifts on its contacts and rocks itself
// over, so the screw cap is a cylinder (from its foot to the top of the thread).
export const bulbCollider: Collider = ({ width, height, depth }) => {
  const rings = profiles.bulb.filter(([y]) => y >= -0.46)
  const [[foot], , [capTop, capRadius]] = profiles.bulb
  const vertices: number[] = []
  for (const [y, r] of rings) {
    for (let i = 0; i < 24; i++) {
      const angle = i * Math.PI / 12
      vertices.push(Math.cos(angle) * r * width / 2, y * height, Math.sin(angle) * r * depth / 2)
    }
  }
  const cap = (capTop - foot) / 2 * height
  return new Compound([new ConvexPolyhedron(Float32Array.from(vertices)), new Cylinder(cap, capRadius * width / 2)],
    [{ x: 0, y: 0, z: 0 }, { x: 0, y: foot * height + cap, z: 0 }], [identity, identity])
}

export const mugCollider: Collider = size => {
  const { width, height, depth } = size
  // A floor and a ring of wall segments leave the cup open for a narrow tool.
  const [, , [floor, , inner]] = profiles.mug
  const offset = (depth - width) / 2
  const walls = Array.from({ length: 16 }, (_, i) => new ConvexPolyhedron(Float32Array.from(
    [i, i + 1].flatMap(edge => [inner, 1].flatMap(r => [floor, 0.5].flatMap(y => [
      offset + Math.cos(edge * Math.PI / 8) * r * depth / 2, y * height, Math.sin(edge * Math.PI / 8) * r * depth / 2,
    ]))))))
  const handle = handlePieces(size)
  const solids = [...walls, ...handle.map(piece => new ConvexPolyhedron(Float32Array.from(piece.vertices)))]
  const centers = [
    { x: offset, y: (floor - 0.5) / 2 * height, z: 0 },
    ...walls.map(() => ({ x: 0, y: 0, z: 0 })),
    ...handle.map(piece => piece.center),
  ]
  return new Compound([new Cylinder((floor + 0.5) / 2 * height, depth / 2), ...solids],
    centers, centers.map(() => identity))
}

export const glassCollider: Collider = ({ width, height }) => {
  // Two coaxial sections keep the narrow neck clear when stacking.
  const shoulder: number[] = []
  for (let i = 0; i < 24; i++) {
    const t = i * Math.PI / 12
    for (const [y, radius] of [[0.09, 0.5], [0.27, 0.21]]) {
      shoulder.push(Math.cos(t) * radius * width, y * height, Math.sin(t) * radius * width)
    }
  }
  return new Compound([
    new Cylinder(height * 0.295, width / 2), new ConvexPolyhedron(new Float32Array(shoulder)),
    new Cylinder(height * 0.115, width * 0.22),
  ], [-0.205, 0, 0.385].map(y => ({ x: 0, y: y * height, z: 0 })), [identity, identity, identity])
}
