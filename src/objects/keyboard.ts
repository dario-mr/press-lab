import { Compound, JointData, type World } from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import model from '../assets/models/keyboard.json'
import { pressHeads, type PressHead } from '../simulation/pressHeads'
import { CollisionHull } from './CollisionHull'
import type { Collider } from './colliders'
import type { ToolContact } from './contactFracture'
import { flatten, type FragmentGeometry } from './cuboidFracture'
import type { RigidFragment } from './fracturePhysics'
import type { FracturePolicy } from './fracturePolicy'

export interface KeyboardPart {
  /** Its mesh in the model. A body that still holds several parts has none. */
  readonly piece?: number
  /** How a cap leaves: its speed and its spin. */
  readonly pop?: { readonly speed: Vector3; readonly spin: Vector3 }
  /** The force that breaks this body again, at normal size. */
  readonly holds?: number
  /** Its caps are pinned under the plate. The springs throw them once it has lifted, one wave after the other. */
  readonly springs?: number
  /** Where a half bends against the other one, before scaling. */
  readonly crease?: Vector3
}

const [width, height, depth] = model.size
export const keyboardSize = Object.freeze({ width, height, depth })
const [back, front] = model.rim
const creases = model.creases.map(point => new Vector3().fromArray(point))
const axis = new Vector3().fromArray(model.axis)
const up = new Vector3(1, 0, 0).cross(axis).negate()

/** How far a key goes down. */
const travel = 0.016
/** Where a flat plate stops: just below the keys once they are down, so that even a small case feels its force. */
export const keyboardFlatGap = height - travel - 0.016

/** The steepest that a half can tilt, as a slope, and how far its creased end sinks at most. */
const steepest = 0.1
const sink = 0.042

interface Dent { x: number; reach: number; depth: number }

/**
 * Corners of the case between two points along its length, in up to three blocks. A sharp tool has pushed
 * the switches in at its `dent`. A half is crushed along its `crease`: that end sinks to the bed, so the
 * half rocks and its far end rises.
 */
function shell(from: number, to: number, dent?: Dent, crease?: number) {
  // Past the middle, so that a half stays tilted under its own weight.
  const support = 0.66 * (to - from)
  const slope = Math.min(steepest, sink / support)
  const rise = (x: number) => crease === undefined ? 0 : Math.max(0, support - Math.abs(x - crease)) * slope
  const cuts = dent ? [dent.x - dent.reach, dent.x + dent.reach].filter(x => x > from && x < to) : []
  const ends = [from, ...cuts, to]
  return ends.slice(1).map((end, i) => {
    const start = ends[i]
    const lower = dent && Math.abs((start + end) / 2 - dent.x) < dent.reach ? dent.depth : 0
    const bends = crease === undefined ? [] : [crease - support, crease + support].filter(x => x > start && x < end)
    return [
      ...[start, ...bends, end].flatMap(x => [-1, 1].flatMap(side => [x, rise(x) - height / 2, side * depth / 2])),
      ...[start, end].flatMap(x => [x, back - lower, -depth / 2, x, front - lower, depth / 2]),
    ]
  })
}

function solid(points: number[], volume: number, keyboard: KeyboardPart): FragmentGeometry {
  const axes = [0, 1, 2].map(axis => points.filter((_, i) => i % 3 === axis))
  const center = new Vector3(...axes.map(values => (Math.min(...values) + Math.max(...values)) / 2))
  const offset = center.toArray()
  return { center, vertices: points.map((value, i) => value - offset[i % 3]), volume, keyboard, indices: [], exteriorIndexCount: 0 }
}

const caps: FragmentGeometry[] = model.caps.map(({ center, vertices, volume }, piece) => ({
  center: new Vector3().fromArray(center), vertices, volume, keyboard: { piece }, indices: [], exteriorIndexCount: 0,
}))
const edges = [-width / 2, ...creases.map(({ x }) => x), width / 2]
const sections = edges.slice(1).map((to, i) =>
  solid(shell(edges[i], to)[0], 0.65 * (to - edges[i]) / width, { piece: caps.length + i }))

/** In the order of the model's meshes: every cap, then the case, plate and switches from left to right. */
export const keyboardPieces = [...caps, ...sections]

const isCap = ({ keyboard }: FragmentGeometry) => keyboard?.piece !== undefined && keyboard.piece < caps.length

/** One body with everything in `children`, resting on these blocks of the case. */
function body(children: FragmentGeometry[], blocks: number[][], keyboard: KeyboardPart): FragmentGeometry {
  const volume = children.reduce((sum, cell) => sum + cell.volume, 0)
  const center = children.reduce((sum, cell) => sum.addScaledVector(cell.center, cell.volume), new Vector3()).divideScalar(volume)
  const parts = [...blocks.map(points => solid(points, 0, {})), ...children.flatMap(flatten).filter(isCap)]
  const vertices = parts.flatMap(part => {
    const offset = new Vector3().copy(part.center).sub(center).toArray()
    return part.vertices.map((value, i) => value + offset[i % 3])
  })
  return { children, center, volume, keyboard, parts, vertices, indices: [], exteriorIndexCount: 0 }
}

/** Half extents of what a tool pushes in, in metres. A tip or an edge is about one key wide: the rod above it stays clear of the caps. */
function pressed(head: PressHead, scale: number) {
  const { footprint } = pressHeads[head]
  const key = 0.04 * scale
  return head === 'point' ? [key, key] : head === 'wedge' ? [key, footprint[1]] : footprint
}

const clamp = (value: number, limit: number) => Math.min(limit, Math.max(-limit, value))
const halfWidth = ({ vertices }: FragmentGeometry) => Math.max(...vertices.filter((_, i) => i % 3 === 0))

/**
 * Caps come off in waves that spread from a narrow tool, then the case snaps at the crease nearest to it.
 * Caps further out stay on their half. A flat plate snaps the case with the keys down. The caps fly as it
 * lifts, the highest first.
 */
export function keyboardPattern({ head, point, rotation }: ToolContact, scale: number): readonly FragmentGeometry[] {
  const hit = new Vector3().fromArray(point)
  const turn = new Quaternion().fromArray(rotation)
  const toTool = turn.clone().invert()
  const flat = head === 'flat'
  const [reachX, reachZ] = pressed(head, scale).map(half => half / scale)
  // A plate bears on the whole length, so the case gives in the middle.
  const bend = flat ? 0 : hit.x
  const crease = creases.reduce((best, line) => Math.abs(line.x - bend) < Math.abs(best.x - bend) ? line : best)

  const ranked = caps.map((cap, i) => {
    const { x, z } = cap.center
    const half = halfWidth(cap)
    // A wide cap is as near as its nearest end.
    const from = new Vector3().copy(cap.center).sub(hit)
    from.x -= clamp(from.x, half)
    from.applyQuaternion(toTool)
    const distance = flat ? -from.y : Math.hypot(from.x - clamp(from.x, reachX), from.z - clamp(from.z, reachZ))
    const [a, b, c] = [997, 1511, 2203].map(n => Math.sin(n * (i + 1)))
    const speed = flat ? new Vector3(1.2 * x + 0.6 * a, 1.9 + 0.6 * b, 3.5 * z + 0.6 * c)
      : from.setY(0).normalize().multiplyScalar((distance ? 0.9 : 1.3) + 0.35 * a).applyQuaternion(turn)
    // The tool is still above the nearest ones.
    if (!flat) speed.y += distance ? 1.7 + 0.6 * b : 0.25
    const pop = { speed: speed.multiplyScalar(Math.sqrt(scale)), spin: new Vector3(b, c, a).multiplyScalar(distance ? 16 : 4) }
    const center = flat ? new Vector3().copy(cap.center).addScaledVector(up, -travel) : cap.center
    const loose: FragmentGeometry = { ...cap, center, keyboard: { ...cap.keyboard, pop } }
    return { cap: loose, distance, bent: Math.abs(x - crease.x) < half }
  })
  const nearest = Math.min(...ranked.map(({ distance }) => distance))
  const span = flat ? Math.max(...ranked.map(({ distance }) => distance)) - nearest : 1
  const ends = flat ? [0.25, 0.6, 0.9] : [0.0125, 0.055, 0.1]
  const waves: FragmentGeometry[][] = [[], [], []]
  const last: FragmentGeometry[] = []
  const seated: FragmentGeometry[] = []
  for (const { cap, distance, bent } of ranked) {
    const wave = ends.filter(end => (distance - nearest) / span > end).length
    const group = waves[wave] ?? (flat || bent || distance < 0.15 ? last : seated)
    group.push(cap)
  }

  // An edge or a tip sinks a little further before each wave. A blunt head has to hold on instead.
  const dent = (depth: number) => head === 'wedge' || head === 'point' ? { x: hit.x, reach: 0.03, depth } : undefined
  const halves = [-1, 1].map(side => {
    const own = (cell: FragmentGeometry) => cell.center.x < crease.x === side < 0
    const [from, to] = side < 0 ? [edges[0], crease.x] : [crease.x, edges.at(-1)!]
    const blocks = shell(from, to, dent(0.036), crease.x)
    return (flat ? [...waves, last] : [seated]).reduceRight((rest, group, springs) => {
      const held = group.filter(own)
      return held.length ? body([...held, rest], blocks, { crease, ...flat ? { springs } : { holds: 300 } }) : rest
    }, body(sections.filter(own), blocks, { crease }))
  })
  const whole = (rest: FragmentGeometry[], holds: number, depth = 0) => body(rest, shell(edges[0], edges.at(-1)!, dent(depth)), { holds })
  // The plate reaches its stop before a small case can push back hard.
  if (flat) return [whole(halves, 100)]
  return waves.filter(wave => wave.length).reduceRight<FragmentGeometry[]>((rest, wave, i, { length }) =>
    [...wave, whole(rest, i === length - 1 ? 700 : 250, 0.012 * (i + 1))], [...last, ...halves])
}

const [wholeCase] = shell(-width / 2, width / 2)
const everyCap = caps.flatMap(({ center: { x, y, z }, vertices }) => vertices.map((value, i) => value + [x, y, z][i % 3]))

export const keyboardCollider: Collider = size => {
  const scale = size.width / width
  const hulls = [wholeCase, everyCap].map(points => new CollisionHull(Float32Array.from(points, value => value * scale)))
  return new Compound(hulls, hulls.map(() => new Vector3()), hulls.map(() => new Quaternion()))
}

/**
 * A creased plate still joins two halves at these points, before scaling. A real hinge would fight the press as it
 * squeezes them apart, and throw them when it lifts, so a damped spring at either end of the crease gives a little instead.
 */
export function hinge(world: World, [left, right]: readonly RigidFragment[], points: readonly Vector3[], scale: number) {
  const mass = (left.body.mass() + right.body.mass()) / 8
  const rate = 40
  for (const point of points) {
    const [from, to] = [left, right].map(({ geometry }) => point.clone().multiplyScalar(scale).sub(geometry.center))
    world.createImpulseJoint(JointData.spring(0, rate ** 2 * mass, 2 * rate * mass, from, to), left.body, right.body, true)
      .setContactsEnabled(false)
  }
}

export const keyboardFracture: FracturePolicy = {
  splitForce({ piece: { geometry, body }, head, tip, scale }) {
    const { holds, springs, crease } = geometry.keyboard ?? {}
    if (!crease) return holds
    if (!tip) return
    const turn = new Quaternion().copy(body.rotation())
    const seats = geometry.children!.filter(isCap).map(({ center }) =>
      new Vector3().copy(center).sub(geometry.center).applyQuaternion(turn).add(body.translation()).sub(tip))
    // Nothing has to push once the plate is gone.
    if (springs !== undefined) return seats.every(({ y }) => y < -(0.04 + 0.03 * springs) * scale) ? -1 : undefined
    // The tool that folded the case leaves the outer caps alone. They come off once it lands on them.
    if (!head) return
    const [reachX, reachZ] = pressed(head, scale)
    return seats.some(({ x, z }) => Math.abs(x) < reachX + 0.03 * scale && Math.abs(z) < reachZ + 0.03 * scale) ? holds : undefined
  },
  afterSplit(world, { piece, pieces, scale }, parts) {
    const halves = [...pieces.filter(other => other !== piece), ...parts].filter(({ geometry }) => geometry.keyboard?.crease)
    if (halves.length === 2) {
      hinge(world, halves.sort((a, b) => a.geometry.center.x - b.geometry.center.x),
        [-0.2, 0.2].map(end => halves[0].geometry.keyboard!.crease!.clone().addScaledVector(axis, end)), scale)
    }
    return undefined
  },
}
