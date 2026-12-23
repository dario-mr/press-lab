import { Compound, Cuboid } from '@dimforge/rapier3d-compat'
import { Vector3 } from 'three'
import crate from '../assets/models/crate.json'
import type { Collider } from './colliders'
import type { Split } from './contactFracture'
import type { FragmentGeometry } from './cuboidFracture'

const [width, height, depth] = crate.size
export const crateSize = Object.freeze({ width, height, depth })

// Stock coordinates run along the grain, across the face and out of it.
// They keep the scale of the Blender source, `crateUnit` per scene unit.
export const crateUnit = crate.unit
export const crateBoards = crate.boards.map(board => {
  const along = new Vector3().fromArray(board.along)
  const across = new Vector3().fromArray(board.across)
  return { ...board, center: new Vector3().fromArray(board.center), along, across, out: along.clone().cross(across) }
})

/** A length of one board. Limits inside the board are breaks. */
export interface Plank {
  readonly board: number
  readonly along: readonly [number, number]
  readonly across: readonly [number, number]
}

export const crateCollider: Collider = size => {
  const scale = size.width / width
  return new Compound(
    crateBoards.map(({ along, across, out, size: [length, breadth, thickness] }) => {
      const half = (axis: 'x' | 'y' | 'z') => scale / crateUnit / 2 *
        (Math.abs(along[axis]) * length + Math.abs(across[axis]) * breadth + Math.abs(out[axis]) * thickness)
      return new Cuboid(half('x'), half('y'), half('z'))
    }),
    crateBoards.map(({ center }) => center.clone().multiplyScalar(scale)),
    crateBoards.map(() => ({ x: 0, y: 0, z: 0, w: 1 })),
  )
}

function plankCell(plank: Plank): FragmentGeometry {
  const { center, along, across, out, size: [, , thickness] } = crateBoards[plank.board]
  const span = (limits: Plank['along']) => limits[1] - limits[0]
  const middle = (limits: Plank['along']) => (limits[0] + limits[1]) / 2 / crateUnit
  const vertices = [-1, 1].flatMap(a => [-1, 1].flatMap(b => [-1, 1].flatMap(c => new Vector3()
    .addScaledVector(along, a * span(plank.along)).addScaledVector(across, b * span(plank.across))
    .addScaledVector(out, c * thickness).divideScalar(2 * crateUnit).toArray())))
  return {
    plank, vertices, indices: [], exteriorIndexCount: 0,
    center: center.clone().addScaledVector(along, middle(plank.along)).addScaledVector(across, middle(plank.across)),
    volume: span(plank.along) * span(plank.across) * thickness / crateUnit ** 3,
  }
}

// Leave room for splinters, and enough wood to hold a strip together.
const margin = { along: 1.7, across: 0.45 }

function part(cell: FragmentGeometry, axis: 'along' | 'across', at: number): [FragmentGeometry, FragmentGeometry] | undefined {
  const plank = cell.plank!
  const [low, high] = plank[axis]
  if (at < low + margin[axis] || at > high - margin[axis]) return
  return [plankCell({ ...plank, [axis]: [low, at] }), plankCell({ ...plank, [axis]: [at, high] })]
}

/**
 * Wood snaps across the grain or splits along it. Turn a cutting plane into
 * whichever break it is closest to, where it passes nearest the tool.
 */
export function plankSplit(point: Vector3): Split<FragmentGeometry> {
  return (cell, normal, distance) => {
    const board = crateBoards[cell.plank!.board]
    const axis = Math.abs(normal.dot(board.along)) > Math.abs(normal.dot(board.across)) ? 'along' : 'across'
    const facing = normal.dot(board[axis])
    if (Math.abs(facing) < 0.8) return
    const hit = point.clone().addScaledVector(normal, distance - normal.dot(point)).sub(board.center)
    // Knots and grain keep neighbouring boards from breaking in one line.
    const stray = axis === 'along' ? 0.7 * Math.sin(board.look[2] * 9) : 0
    const halves = part(cell, axis, hit.dot(board[axis]) * crateUnit + stray)
    return halves && facing < 0 ? [halves[1], halves[0]] : halves
  }
}

/** Whole boards, with the long ones already broken once when a plate spreads the load. */
export function cratePattern(random: () => number, spread: boolean) {
  return crateBoards.flatMap(({ part: name, size: [length, breadth] }, board) => {
    const whole = plankCell({ board, along: [-length / 2, length / 2], across: [-breadth / 2, breadth / 2] })
    const snap = random() < 0.75
    const at = (random() - 0.5) * (snap ? 0.5 * length : 0.4 * breadth)
    if (!spread || name === 'end' || name === 'cleat') return [whole]
    return part(whole, snap ? 'along' : 'across', at) ?? [whole]
  })
}

/** Renewed compression snaps a long piece, then splits a broad one. */
export function weakenPlank(cell: FragmentGeometry, random: () => number): FragmentGeometry {
  const { along } = cell.plank!
  const axis = along[1] - along[0] > 6.4 ? 'along' : 'across'
  const [low, high] = cell.plank![axis]
  const children = part(cell, axis, low + (high - low) * (0.35 + 0.3 * random()))
  return children ? { ...cell, children } : cell
}
