import { Compound } from '@dimforge/rapier3d-compat'
import { MathUtils, Quaternion, Vector3 } from 'three'
import model from '../assets/models/alarm-clock.json'
import { headRise, pressHeads, type PressHead } from '../simulation/pressHeads'
import { fixedStep, plateHalfDepth, plateHalfWidth } from '../simulation/rig.mjs'
import { CollisionHull } from './CollisionHull'
import type { Collider } from './colliders'
import type { FragmentGeometry } from './cuboidFracture'
import { allowOverlap, type RigidFragment } from './fracturePhysics'
import type { BrokenPiece, FracturePolicy } from './fracturePolicy'
import {
  alarmClockSize, backPlate, bezelSkin, caseSkin, centerOf, clockParts, dialSkin, firstRigid,
  fy, fz, glassSkin, handleSkin, hands, hullsOf, isRound, lidSkin, toClock, ty, tz, type ClockPart,
} from './clockModel'
import { bendHull, bentHulls, carry, clockDeformation, foldedShut, untouched, type Bent, type Dent } from './clockDeformation'

const { unit, drum, handle, weights, loose, index } = model
const { clamp } = MathUtils
const right = new Vector3(1, 0, 0)
const spot = new Vector3()

const stages = ['handle', 'bells', 'glass', 'case', 'movement'] as const
/** Each split replaces the case with its next stage. */
export function clockCase(fragments: readonly RigidFragment[]) {
  for (const core of fragments) {
    const shed = core.geometry.clock?.shed
    if (shed !== undefined) return { core, shed, stage: stages[shed] }
  }
  throw new Error('Missing clock case')
}

const compound = (hulls: Float32Array[]) =>
  new Compound(hulls.map(points => new CollisionHull(points)), hulls.map(() => new Vector3()), hulls.map(() => new Quaternion()))

export const alarmClockCollider: Collider = size => compound(bentHulls({ piece: caseSkin, shed: 0 }, untouched, size.width / alarmClockSize.width))

/** Marks how far a part is bent. A restored one already has its collider. */
export function bendClock(fragment: RigidFragment, bent: Bent, scale: number, restored = false) {
  const hulls = bentHulls(fragment.geometry.clock!, bent, scale)
  fragment.bent = bent
  if (hulls.length === 1) fragment.points = hulls[0]
  else {
    const length = hulls.reduce((sum, points) => sum + points.length, 0)
    if (fragment.points?.length !== length) fragment.points = new Float32Array(length)
    let offset = 0
    for (const hull of hulls) {
      fragment.points.set(hull, offset)
      offset += hull.length
    }
  }
  if (restored) return
  // A small allowance covers the curve between the corners of a dented wall.
  if (fragment.geometry.clock!.piece === caseSkin) {
    fragment.collider.setContactSkin(bent.dents.some(d => d.head === 'point') ? 0.003 * scale : 0)
  }
  // Rapier keeps old contacts when a compound turns into a plain hull.
  fragment.collider.setShape(fragment.geometry.clock!.shed !== undefined || hulls.length > 1 ? compound(hulls) : new CollisionHull(hulls[0]))
  fragment.body.recomputeMassPropertiesFromColliders()
}

// ---- Pieces ----------------------------------------------------------------------------------------------------------

const whole = weights.reduce((sum, weight) => sum + weight, 0)
const cell = { indices: [], exteriorIndexCount: 0 }

/** A part that bends keeps the origin of the whole clock, so its dents stay where they are as others come off. */
function bendable(clock: ClockPart, volume = weights[clock.piece] / whole, children?: readonly FragmentGeometry[]): FragmentGeometry {
  const parts = bentHulls(clock, untouched, 1).map(points => {
    const center = [0, 1, 2].map(axis => points.filter((_, i) => i % 3 === axis).reduce((sum, v) => sum + v, 0) / (points.length / 3))
    return { ...cell, volume: 0, center: new Vector3().fromArray(center), vertices: Array.from(points, (v, i) => v - center[i % 3]) }
  })
  const vertices = parts.flatMap(({ center, vertices }) => vertices.map((v, i) => v + center.getComponent(i % 3)))
  // The open case rocks on its own wheels.
  const damping = clock.shed !== undefined && clock.shed >= 3 ? { linear: 3, angular: 6 } : undefined
  return { ...cell, clock, volume, center: new Vector3(), vertices, parts, children, release: 'inherit', clearance: 1, damping }
}

/** In the order of the model's meshes. */
export const alarmClockPieces: readonly FragmentGeometry[] = weights.map((weight, piece) => {
  if (piece < firstRigid) return bendable({ piece })
  const { center, vertices } = loose[piece - firstRigid]
  return { ...cell, clock: { piece }, volume: weight / whole, center: new Vector3().fromArray(center), vertices }
})

const random = (i: number, n: number) => Math.sin([997, 1511, 2203][n] * (i + 1))
/** Speeds and spins to the right, up and to the front. */
const pops: Readonly<Record<number, readonly [Vector3, Vector3]>> = {
  [handleSkin]: [new Vector3(0.15, 0.2, -1.2), new Vector3(-3, 0.5, 0)],
  [index['bell left']]: [new Vector3(-1.5, 0.3, 0.3), new Vector3(1, 0, 5)],
  [index['bell right']]: [new Vector3(1.5, 0.35, 0.2), new Vector3(1, 0, -5)],
  [index.hammer]: [new Vector3(0.5, 0.5, -0.8), new Vector3(-4, 2, 1)],
  // Both leave along the axis. Tilting the dial while it is still seated drives its edge through the wall.
  [bezelSkin]: [new Vector3(0, fy, fz).multiplyScalar(2.8), new Vector3()],
  [lidSkin]: [new Vector3(0.15, 0.15, -1.35), new Vector3(-2.4, 0, 0.3)],
  [dialSkin]: [new Vector3(0, fy, fz).multiplyScalar(2.4), new Vector3()],
  [index['foot left']]: [new Vector3(-0.9, 0.1, 0.5), new Vector3(1, 2, 2)],
  [index['foot right']]: [new Vector3(0.9, 0.1, 0.5), new Vector3(1, -2, -2)],
  [backPlate]: [new Vector3(-0.2, 0.05, -1), new Vector3(-2, 0.3, 0)],
}
function releaseOf(piece: number): FragmentGeometry['release'] {
  if (pops[piece]) {
    const [velocity, spin] = pops[piece]
    return { velocity, spin, spinSpace: 'local' }
  }
  const [a, b, c] = [0, 1, 2].map(n => random(piece, n))
  const { x, y } = centerOf(piece)
  if (clockParts[piece].kind === 'splinter') {
    const velocity = new Vector3(1.6 * x + 0.3 * a, 1.2 * y + 0.35 + 0.3 * b, 1.15 + 0.45 * c)
    return { velocity, spin: new Vector3(b, c, a).multiplyScalar(7), spinSpace: 'local' }
  }
  // The movement spills out of the front, hands first.
  const forward = hands.includes(piece) ? 1.1 : 1.45
  const velocity = new Vector3(2 * x + 0.35 * a, 0.15 + 0.1 * b, forward + 0.25 * c)
  return { velocity, spin: new Vector3(2 + b, 2 * c, 1.5 * a), spinSpace: 'local' }
}

/** Build the fracture tree from the empty case outwards. Each layer leaves the next case behind. */
function clockPattern() {
  let core = bendable({ piece: caseSkin, shed: 4 })
  for (let layer = 4; layer > 0; layer--) {
    const children: FragmentGeometry[] = []
    for (const cell of alarmClockPieces) {
      const { piece } = cell.clock!
      if (piece === caseSkin || piece === glassSkin || clockParts[piece].layer !== layer) continue
      children.push({ ...cell, release: releaseOf(piece), damping: { linear: 0.6, angular: 6 } })
    }
    children.push(core)
    const volume = children.reduce((sum, child) => sum + child.volume, 0)
    core = bendable({ piece: caseSkin, shed: layer - 1 }, volume, children)
  }
  return [core]
}

export const alarmClockPattern: readonly FragmentGeometry[] = clockPattern()

// ---- Crush -----------------------------------------------------------------------------------------------------------

/** How much of its height the case has lost to all its dents. */
export const strainOf = ({ dents }: Bent) => dents.reduce((sum, { depth, top, base }) => sum + depth / (top - base), 0)

/** The strain that cracks the glass, and the one that sheds each layer after the bells. */
export const cracked = 0.012
const sheds = [0, 0.055, 0.14, 0.27, Infinity]

/**
 * The load that starts to flatten a part at normal size, how much more it takes as it gives way, and how thin it gets.
 */
const strength = {
  case: { yields: 260, hardens: 480, thinnest: 1.1 * unit },
  sheet: { yields: 60, hardens: 160, thinnest: 0.35 * unit },
  round: { yields: 130, hardens: 420, thinnest: 0.55 * unit },
  thin: { yields: 45, hardens: 160, thinnest: 0.3 * unit },
}

/** The way up and the tip of the tool, in the directions of the clock. */
function toolIn({ body }: RigidFragment, scale: number, tip?: Vector3) {
  const turn = new Quaternion().copy(body.rotation()).invert()
  function direction(axis: Vector3) {
    const { x, y, z } = axis.applyQuaternion(turn)
    return axis.set(x, y * ty + z * tz, y * fy + z * fz)
  }
  return {
    up: direction(new Vector3(0, 1, 0)),
    side: direction(new Vector3(1, 0, 0)),
    at: tip ? toClock(new Vector3().copy(tip).sub(body.translation()).applyQuaternion(turn).divideScalar(scale)) : new Vector3(),
  }
}

// Check the arch in the tool's horizontal plane. The clock may be turned on the bed.
const arch = handle.line.flatMap(([x, y]) => [-x, x].map(across => new Vector3(across, y, handle.y)))
function onHandle({ up, at, side }: ReturnType<typeof toolIn>, head: PressHead, scale: number) {
  if (up.y < 0.8) return false
  if (head === 'flat') return true
  const forward = new Vector3().crossVectors(side, up)
  const [width, depth] = pressHeads[head].footprint
  const padding = handle.radius * scale
  return arch.some(point => {
    spot.copy(point).sub(at).multiplyScalar(scale)
    const x = spot.dot(side), z = spot.dot(forward)
    if (head === 'wedge') return Math.abs(x) <= width + padding && Math.abs(z) <= depth + padding
    return Math.hypot(x, z) <= width + padding
  })
}

type Pressed = BrokenPiece & { readonly head?: PressHead; readonly tip?: Vector3 }

/** How far a part is pushed into the bed, and into the tool that touches it. In scene units. */
function overlap({ body, points, geometry }: RigidFragment, head: PressHead | undefined, tip: Vector3 | undefined) {
  const turn = new Quaternion().copy(body.rotation())
  const origin = body.translation()
  const vertices = points ?? geometry.vertices
  let [low, over] = [0, 0]
  for (let i = 0; i < vertices.length; i += 3) {
    spot.fromArray(vertices, i).applyQuaternion(turn).add(origin)
    if (Math.abs(spot.x) > plateHalfWidth || Math.abs(spot.z) > plateHalfDepth) continue
    low = Math.min(low, spot.y)
    if (head && tip) over = Math.max(over, spot.y - tip.y - headRise[head](spot.x - tip.x, spot.z - tip.z))
  }
  return { bed: -low, tool: over }
}

/** Lets a case that has folded shut overlap the parts between its walls, which have no room there. */
function catchParts({ piece: { geometry, body, collider }, pieces, scale }: Pressed, { up, base, top, wide, depth }: Dent) {
  const turn = new Quaternion().copy(body.rotation()).invert()
  const origin = body.translation()
  for (const part of pieces) {
    if (part.geometry === geometry || part.trappedBy === collider) continue
    const { x, y, z } = toClock(spot.copy(part.body.translation()).sub(origin).applyQuaternion(turn).divideScalar(scale))
    const level = x * up[0] + y * up[1]
    const inside = level > base && level < top - depth && Math.abs(y * up[0] - x * up[1]) < 1.4 * wide && z < drum[0][1] && z > drum[3][1]
    if (inside) allowOverlap(part, collider)
  }
}

function lowerHandle({ piece, scale, head, tip }: Pressed, bent: Bent, load: number) {
  if (load <= 80 || bent.fold === 1) return
  const tool = toolIn(piece, scale, tip)
  if (!onHandle(tool, head ?? 'flat', scale)) return
  const { up, at } = tool
  // Choose the side away from the point once, before the clock starts to tilt.
  const forward = bent.forward ?? (head === 'point' && at.z + (handle.crest - at.y) * up.z / up.y < handle.y)
  const travel = Math.min(1, (load - 80) / 900) * fixedStep / scale
  const fold = Math.min(1, bent.fold + travel / (handle.crest - handle.foot))
  bendClock(piece, { ...bent, fold, forward }, scale)
}

function liftOutOfBed({ body }: RigidFragment, bed: number) {
  if (bed > 0.01) {
    const { x, y, z } = body.translation()
    body.setTranslation({ x, y: y + bed - 0.004, z }, true)
  }
}

/** Let squeezed parts slide away without launching them as the press lifts. */
function limitRelease({ body }: RigidFragment) {
  const { x, y, z } = body.linvel()
  const slower = Math.min(1, 4 / Math.hypot(x, z))
  if (slower < 1 || y > 0.8) body.setLinvel({ x: slower * x, y: Math.min(0.8, y), z: slower * z }, true)
}

/** Continue the previous dent until the tool changes, moves across the surface or presses from another direction. */
function selectDent({ piece, scale, head, tip }: Pressed, clock: ClockPart, bent: Bent) {
  const { up, side, at } = toolIn(piece, scale, tip)
  const small = clock.piece >= firstRigid
  // Small parts flatten as a whole. Sheets fold across the clock or along it, whichever is closer.
  const tool = small ? 'flat' : head ?? 'flat'
  if (small) up.set(0, 1, 0).applyQuaternion(new Quaternion().copy(piece.body.rotation()).invert())
  else if (Math.abs(up.z) > 0.72) up.set(0, 0, Math.sign(up.z))
  else up.setZ(0).normalize()

  const last = bent.dents.at(-1)
  if (last && last.head === tool && up.dot(spot.fromArray(last.up)) >= (small ? 0.85 : 0.95)) {
    const moved = tool !== 'flat' && spot.fromArray(last.tip).sub(at).projectOnPlane(up).length() > 0.07
    if (!moved) return { dent: last, kept: bent.dents.slice(0, -1) }
  }
  // The new fold smooths away a shallow dent in the previous direction.
  const kept = last && last.depth < 0.04 * (last.top - last.base) ? bent.dents.slice(0, -1) : bent.dents
  const previous = { ...bent, dents: kept }
  const deform = clockDeformation(clock.piece, previous, scale)
  const points = hullsOf(clock, kept).bending.flatMap(hull => bendHull(hull, deform))
  if (!small) points.forEach(toClock)
  function reach(direction: Vector3) {
    const along = points.map(p => p.dot(direction))
    return [Math.min(...along), Math.max(...along)]
  }
  const wide = Math.abs(up.z) === 1 ? right : new Vector3(-up.y, up.x, 0).normalize()
  const [base, top] = reach(up)
  const [from, to] = reach(wide)
  const dent: Dent = {
    head: tool, tip: at.toArray(), up: up.toArray(), side: side.toArray(),
    base, top, wide: (to - from) / 2, depth: 0,
  }
  return { dent, kept }
}

function strengthOf({ piece, shed }: ClockPart) {
  if (shed !== undefined) return strength.case
  if (piece < firstRigid) return strength.sheet
  return isRound(piece) ? strength.round : strength.thin
}

/** Folds the handle or flattens a part a little under the force of one tick. */
function give(pressed: Pressed, force: number) {
  const { piece, scale, head, tip } = pressed
  const { geometry: { clock }, bent = untouched } = piece
  if (!clock || !clockParts[clock.piece].bends || piece.body.isSleeping()) return
  const load = force / scale ** 2
  if (clock.shed === 0) return lowerHandle(pressed, bent, load)

  // The press tip is available even for airborne parts. Only limit speed under an actual load.
  const low = tip && tip.y < 0.5 * scale
  if (!force && !low) return
  const { bed, tool } = overlap(piece, head, tip)
  if (low) liftOutOfBed(piece, bed)
  if (!force) return
  const { yields, hardens, thinnest } = strengthOf(clock)
  if (low && (head || bed > 0.004 || load > yields)) limitRelease(piece)

  // A light part without room between tool and bed has to fold further.
  const squeezed = Math.max(0, bed + tool - 0.004)
  const over = load - yields - hardens * strainOf(bent)
  if (over <= 0 && !squeezed) return
  const { dent, kept } = selectDent(pressed, clock, bent)
  const most = dent.top - dent.base - thinnest * (squeezed ? 0.42 : 1)
  const depth = Math.min(most, dent.depth + (clamp(over / 900, 0, 1) * fixedStep + 0.35 * squeezed) / scale)
  // Replacing a collider loses its contacts. Leave it alone while held at the limit.
  if (depth <= dent.depth) return
  const next = { ...dent, depth }
  const folded = { ...bent, dents: [...kept, next] }
  // A new tool can smooth out a shallow dent, but it cannot mend the glass.
  if (clock.shed === 1 && strainOf(folded) > cracked) folded.cracked = true
  bendClock(piece, folded, scale)
  if (clock.shed && foldedShut(folded)) catchParts(pressed, next)
}

export const alarmClockFracture: FracturePolicy = {
  give,
  splitForce({ piece, scale, head = 'flat', tip }) {
    const { geometry: { clock, children }, bent = untouched } = piece
    if (!children || clock?.shed === undefined) return
    if (clock.shed) return strainOf(bent) > sheds[clock.shed] ? -1 : undefined
    return bent.fold === 1 || !onHandle(toolIn(piece, scale, tip), head, scale) ? 420 : undefined
  },
  afterSplit(_, { piece, scale }, parts) {
    const { bent = untouched } = piece
    const deform = clockDeformation(caseSkin, bent, scale)
    for (const part of parts) {
      const { piece } = part.geometry.clock!
      if (piece === handleSkin && bent.forward) {
        // Mirror the rearward kick when the arch folded towards the face.
        const kick = new Vector3(0, 0, -2 * pops[handleSkin][0].z).applyQuaternion(new Quaternion().copy(part.body.rotation()))
        part.body.setLinvel(kick.add(part.body.linvel()), true)
      }
      if (piece < firstRigid) {
        // Sheet metal keeps the dents of the case it was part of.
        bendClock(part, bent, scale)
        continue
      }
      const moved = carry(piece, deform).multiplyScalar(scale).applyQuaternion(new Quaternion().copy(part.body.rotation()))
      part.body.setTranslation(moved.add(part.body.translation()), true)
    }
    return undefined
  },
}
