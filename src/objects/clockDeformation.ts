import { MathUtils, Vector3 } from 'three'
import { pressHeads } from '../simulation/pressHeads'
import model from '../assets/models/alarm-clock.json'
import {
  axisOf, centerOf, firstRigid, fromClock, fy, fz, handleHull, handleSkin, hullsOf, isRound,
  rigidHulls, toClock, ty, tz, type ClockPart,
} from './clockModel'
import { nearness, type Dent as ToolDent } from './dent'

const { unit, handle } = model
const { clamp, smoothstep } = MathUtils

/**
 * Where a part was pushed in. Sheet metal measures it in the directions of the clock: to its right, to its top and to
 * its front. The bells and the movement measure it around their own middle.
 */
export interface Dent extends ToolDent {
  /** Half its width across `up` before that. */
  readonly wide: number
}

/** What the press has done to a part so far: how far the handle is down, and its dents in the order they came. */
export interface Bent {
  readonly fold: number
  readonly forward?: boolean
  readonly cracked: boolean
  readonly dents: readonly Dent[]
}

export const untouched: Bent = { fold: 0, dents: [], cracked: false }

/** A sharp crease at every whole number, up to 1 between them. */
function crease(v: number) {
  const offset = v - Math.round(v)
  return 2 * Math.sqrt(offset * offset + 0.035 ** 2)
}

/** The handle folds down onto the bells, away from the point. Its sides bow out. */
function foldHandle(p: Vector3, fold: number, forward = false) {
  const { foot, crest } = handle
  const t = Math.max(0, (p.y - foot) / (crest - foot))
  const down = 0.95 * fold
  p.y -= down * (crest - foot) * t + 0.5 * unit * down * t * Math.max(0, 1 - (p.x / (1.9 * unit)) ** 2)
  p.x *= 1 + 0.34 * down * Math.sin(0.8 * Math.PI * t)
  p.z += (forward ? 2.6 : -2.6) * unit * fold * t
}

/** Sheet metal spreads as it flattens. */
function press(dent: Dent, scale: number) {
  const { up: [ux, uy, uz], base, top, wide, depth: sunk, head } = dent
  const flat = head === 'flat'
  const tall = top - base
  // The wider shoulder of the cone enters the dent as the point goes deeper.
  const width = head === 'point' ? Math.hypot(0.11, sunk * pressHeads.point.radius / pressHeads.point.length) : 0.11
  // The folds get smaller with the part, and as it runs out of height.
  const grain = Math.min(unit * Math.min(1, tall / 0.7), 0.3 * (tall - sunk))
  // A narrow tool makes a hole and drags the rest of the case down a little.
  const strain = (flat ? 1 : 0.3) * sunk / tall
  const left = 1 - strain
  const blunt = 2 / (1 - 0.38 * strain)
  const spread = 1 + 0.52 * strain - 0.12 * strain ** 2
  const ridge = smoothstep(strain, 0, 0.4)
  return (p: Vector3) => {
    let level = p.x * ux + p.y * uy + p.z * uz
    if (uz) {
      // On its face or its back, the wall buckles into rings.
      const share = clamp((level - base) / tall, 0, 1)
      const wave = 1 + strain * (0.1 * Math.sin(Math.PI * share) + 0.12 * Math.sin(3 * Math.PI * share)) * Math.min(1, Math.sqrt(p.x * p.x + p.y * p.y) / wide)
      p.x *= wave
      p.y *= wave
      level = base + (level - base) * left
      p.z = level * uz
    } else {
      const aside = p.y * ux - p.x * uy
      const u = aside / wide
      const v = 2 * (level - base) / tall - 1
      const r = Math.sqrt(u * u + v * v)
      const corner = r ? r / (Math.abs(u) ** blunt + Math.abs(v) ** blunt) ** (1 / blunt) : 1
      const across = aside * corner * spread
      level = base + tall / 2 * left * (1 + v * corner)
      if (flat && v > 0) {
        const over = ridge * (v / r) ** 2 * Math.min(1, 1.45 * r)
        const [x, z] = [across / grain, p.z / grain]
        const folds = 0.55 * crease(0.21 * x + 0.11 * z + 0.3) + 0.32 * crease(0.43 * x - 0.2 * z)
        level -= grain * over * (folds + 0.5 * Math.max(0, 1 - (x / 3.4) ** 2))
        p.z += grain * over * 0.22 * (crease(0.3 * x + 0.2 * level / grain) - 0.5)
      }
      p.x = level * ux - across * uy
      p.y = level * uy + across * ux
    }
    if (flat) return
    const drop = 0.7 * sunk * clamp((level - base) / (tall * left), 0, 1) * nearness(dent, p.x, p.y, p.z, scale, width)
    p.x -= drop * ux
    p.y -= drop * uy
    p.z -= drop * uz
  }
}

/** Resolve each dent's axes once for the whole bell, wheel or plate. */
function crumple(piece: number, dent: Dent, scale: number) {
  const up = new Vector3().fromArray(dent.up)
  const along = axisOf(piece).clone()
  const lean = up.dot(along)
  const upright = Math.abs(lean) < 0.72
  if (upright) along.addScaledVector(up, -lean).normalize()
  if (upright && !isRound(piece)) {
    // A wheel or a plate that stands up buckles and ends up folded double.
    const tall = dent.top - dent.base
    const strain = dent.depth / tall
    const bow = tall * Math.min(0.5, 0.64 * Math.sqrt(strain))
    const rise = tall * (1 - strain)
    return (p: Vector3) => {
      const share = clamp((p.dot(up) - dent.base) / tall, 0, 1)
      const slope = bow * Math.PI * Math.cos(Math.PI * share)
      const thick = p.dot(along)
      const steep = thick / Math.hypot(rise, slope)
      p.addScaledVector(along, bow * Math.sin(Math.PI * share) + rise * steep - thick)
      p.addScaledVector(up, dent.base + rise * share - slope * steep - p.dot(up))
    }
  }
  // Bells and springs flatten like the case, in their own frame.
  if (!upright) along.copy(up).multiplyScalar(Math.sign(lean))
  const second = upright ? up : new Vector3(along.y, along.z, along.x).cross(along).normalize()
  const across = new Vector3().crossVectors(second, along)
  const flatten = press({ ...dent, up: upright ? [0, 1, 0] : [0, 0, Math.sign(lean)] }, scale)
  return (p: Vector3) => {
    p.set(p.dot(across), p.dot(second), p.dot(along))
    flatten(p)
    const { x, y, z } = p
    p.set(0, 0, 0).addScaledVector(across, x).addScaledVector(second, y).addScaledVector(along, z)
  }
}

/** Collisions and drawing use the same deformation, prepared once per change of shape. */
export function clockDeformation(piece: number, { fold, forward, dents }: Bent, scale: number) {
  const sheet = piece < firstRigid
  const bends = dents.map(dent => sheet ? press(dent, scale) : crumple(piece, dent, scale))
  return (p: Vector3) => {
    if (sheet) toClock(p)
    if (piece === handleSkin && fold) foldHandle(p, fold, forward)
    for (const bend of bends) bend(p)
    return sheet ? fromClock(p) : p
  }
}

export function bendHull(points: readonly Vector3[], deform: ReturnType<typeof clockDeformation>) {
  return points.map(p => deform(p.clone()))
}

/** How far a part inside the case or on it has moved with it. */
export function carry(piece: number, deform: ReturnType<typeof clockDeformation>) {
  const center = centerOf(piece)
  return deform(center.clone()).sub(center)
}

/** Gives a hull that was pressed flat some thickness again. Without any, it has no inertia and the solver throws everything around. */
function thicken(points: readonly Vector3[], piece: number, { up: [x, y, z] }: Dent) {
  const direction = piece < firstRigid ? new Vector3(x, y * ty + z * fy, y * tz + z * fz) : new Vector3(x, y, z)
  const levels = points.map(p => p.dot(direction))
  const [low, high] = [Math.min(...levels), Math.max(...levels)]
  const lack = 0.15 * unit - (high - low)
  if (lack > 0) points.forEach((p, i) => p.addScaledVector(direction, (levels[i] > (low + high) / 2 ? lack : -lack) / 2))
}

/** Whether a plate has pressed the round wall together, so that nothing is left between its two sides. */
export const foldedShut = ({ dents }: Bent) => dents.length > 0 && dents.every(({ head, up }) => head === 'flat' && !up[2])
  && dents.at(-1)!.depth > 0.5 * (dents.at(-1)!.top - dents.at(-1)!.base)

export function bentHulls(part: ClockPart, bent: Bent, scale: number) {
  const { bending, carried } = hullsOf(part, bent.dents)
  const deform = clockDeformation(part.piece, bent, scale)
  const hulls = [
    ...bending.map(hull => bendHull(hull, hull === handleHull ? clockDeformation(handleSkin, bent, scale) : deform)),
    ...carried.map(piece => {
      const moved = carry(piece, deform)
      return rigidHulls[piece - firstRigid].map(p => p.clone().add(moved))
    }),
  ]
  for (const hull of hulls) for (const dent of bent.dents) thicken(hull, part.piece, dent)
  // Many thin slices next to each other sink into the bed and tremble there. One piece lies still.
  return (part.shed && foldedShut(bent) ? [hulls.flat()] : hulls).map(points => {
    const shape = new Float32Array(3 * points.length)
    points.forEach((p, i) => p.multiplyScalar(scale).toArray(shape, 3 * i))
    return shape
  })
}
