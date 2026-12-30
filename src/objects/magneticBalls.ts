import type { RigidBody, Vector } from '@dimforge/rapier3d-compat'
import type { FragmentGeometry } from './cuboidFracture'
import type { WorkpieceInstance } from './WorkpieceInstance'
import palette from '../assets/models/magnets.json'

export const magnetColors = Object.values(palette)
export const rows = magnetColors.length
const side = 0.84
export const magnetSize = Object.freeze({ width: side, height: side, depth: side })

// Layer order is also the persistent fragment index for saves and replay.
export function ballGrid(width: number): FragmentGeometry[] {
  const pitch = width / rows
  const radius = pitch / 2
  const coordinate = (i: number) => (i - (rows - 1) / 2) * pitch
  return Array.from({ length: rows ** 3 }, (_, i) => {
    const layer = Math.floor(i / (rows * rows))
    return {
      center: { x: coordinate(i % rows), y: coordinate(layer), z: coordinate(Math.floor(i / rows) % rows) },
      magnet: { radius, layer }, volume: (4 / 3) * Math.PI * radius ** 3,
      vertices: [], indices: [], exteriorIndexCount: 0,
    }
  })
}

interface BallState {
  body: RigidBody
  p: Vector
  v: Vector
  mass: number
  radius: number
  asleep: boolean
  nextInStrip: number
  piece: WorkpieceInstance
  center: Vector
}

// Short-range attraction between any two loose magnets, including ones from
// different cubes. A separating pair can escape, then catch a new neighbour.
// Sweep on X to skip distant pairs without keeping link state across snapshots.
export function attractMagnets(pieces: Iterable<WorkpieceInstance>, dt: number) {
  const balls: BallState[] = []
  let largest = 0
  for (const piece of pieces) {
    if (piece.definition.id !== 'magnets' || !piece.fragments) continue
    for (const { body, geometry } of piece.fragments) {
      const radius = geometry.magnet!.radius
      largest = Math.max(largest, radius)
      balls.push({
        piece, center: geometry.center, body, radius, nextInStrip: 0,
        p: body.translation(), v: body.linvel(), mass: body.mass(), asleep: body.isSleeping(),
      })
    }
  }
  if (!balls.length) return
  balls.sort((a, b) => a.p.x - b.p.x)
  const reach = 1.265
  const shearLimit = 0.14
  const braceRange = Math.SQRT2 + shearLimit
  // A flattened pile is wide in both X and Z. Keep the X sweep order
  // (including ties) but only visit balls in the same or adjacent Z strips.
  const width = braceRange * 2 * largest
  const strips = new Map<number, BallState[]>()
  for (const ball of balls) {
    const strip = Math.floor(ball.p.z / width)
    for (let offset = -1; offset <= 1; offset++) {
      const k = strip + offset
      let list = strips.get(k)
      if (!list) {
        list = []
        strips.set(k, list)
      }
      list.push(ball)
      if (offset === 0) ball.nextInStrip = list.length
    }
  }
  for (const a of balls) {
    const nearby = strips.get(Math.floor(a.p.z / width))!
    for (let j = a.nextInStrip; j < nearby.length; j++) {
      const b = nearby[j]
      const x = b.p.x - a.p.x
      if (x > braceRange * (a.radius + largest)) break
      if (a.asleep && b.asleep) continue
      const y = b.p.y - a.p.y, z = b.p.z - a.p.z
      const diameter = a.radius + b.radius
      const d2 = x * x + y * y + z * z
      if (d2 >= (braceRange * diameter) ** 2 || d2 < 1e-10) continue
      const distance = Math.sqrt(d2)
      const gap = Math.max(0, distance - diameter)
      const speed = ((b.v.x - a.v.x) * x + (b.v.y - a.v.y) * y + (b.v.z - a.v.z) * z) / distance
      let pull: number
      if (distance < reach * diameter) {
        const falloff = 1 - gap / ((reach - 1) * diameter)
        pull = Math.min(48, Math.max(0, gap * 4200 + speed * 32)) * falloff
      } else {
        // Resist shear across the diagonals of each square in the original
        // lattice. Once a square skews, its corners are free to slide past.
        if (a.piece !== b.piece) continue
        const dx = a.center.x - b.center.x, dy = a.center.y - b.center.y, dz = a.center.z - b.center.z
        if (Math.abs(dx * dx + dy * dy + dz * dz - 2 * diameter * diameter) > 1e-6) continue
        const stretch = distance - Math.SQRT2 * diameter
        const weight = 1 - Math.abs(stretch) / (shearLimit * diameter)
        if (weight <= 0) continue
        pull = (stretch * 3400 + speed * 14) * weight
      }
      if (Math.abs(pull) < 0.45) continue
      const impulse = pull * dt / (distance * (1 / a.mass + 1 / b.mass))
      a.body.applyImpulse({ x: x * impulse, y: y * impulse, z: z * impulse }, true)
      b.body.applyImpulse({ x: -x * impulse, y: -y * impulse, z: -z * impulse }, true)
    }
  }
}
