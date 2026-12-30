import { Compound, Cylinder } from '@dimforge/rapier3d-compat'
import { IcosahedronGeometry, MathUtils, Quaternion, Vector2, Vector3 } from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import model from '../assets/models/lava-lamp.json' with { type: 'json' }
import type { PressHead } from '../simulation/pressHeads'
import { fixedStep, plateHalfDepth, plateHalfWidth } from '../simulation/rig.mjs'
import { CollisionHull } from './CollisionHull'
import type { Collider } from './colliders'
import type { FragmentGeometry } from './cuboidFracture'
import type { RigidFragment } from './fracturePhysics'
import type { BrokenPiece, FracturePolicy } from './fracturePolicy'
import { radiusAlong, type Lump } from './lavaWax'

/** A piece of a broken lamp that bends. The glass between them only breaks. */
export type LampPart =
  | { readonly kind: 'base' | 'lid' }
  | { readonly kind: 'wax'; readonly lump: Lump }

/** How a piece was pressed flat. One that turned over in between was pressed several times. In centimetres around its middle. */
export interface Squash {
  /** The way up while it was pressed. */
  readonly up: readonly [number, number, number]
  /** Where it began and ended along `up` before that, and its radius around it. */
  readonly low: number
  readonly high: number
  readonly wide: number
  /** The share of its height that is left. */
  readonly left: number
}

const { clamp, lerp, smoothstep } = MathUtils
const { tall, rim, folds } = model
/** The model is measured in centimetres. This is one of them in the scene, before scaling. */
export const lampUnit = model.height / tall
export const lavaLampSize = Object.freeze({ width: model.wide * lampUnit, height: model.height, depth: model.wide * lampUnit })
/** Wax above this height falls out when the bottle breaks. The rest lies in the base. */
export const cupLevel = rim + 0.7

/** The bare glass as fractions of the lamp's height and width, for the glass cutter. */
export const lampProfile = model.glass.map(([y, outer, inner]): [number, number, number] =>
  [y / tall - 0.5, 2 * outer / model.wide, 2 * inner / model.wide])

/** The radius of the base at a height. */
function baseRadius(y: number) {
  const { base } = model
  const at = clamp(y / rim * (base.length - 1), 0, base.length - 1.001)
  const i = Math.floor(at)
  return lerp(base[i][1], base[i + 1][1], at - i)
}

const ring = (y: number, r: number, sides = 20) => Array.from({ length: sides }, (_, i) => {
  const angle = i * 2 * Math.PI / sides
  return new Vector3(r * Math.cos(angle), y, r * Math.sin(angle))
})
const ends = folds[0].corners.length
// The base is narrow in the middle, so it takes two hulls. They have three corners to every crease.
const baseHulls = [[0, 1, 2, 3, 4, 5], [5, 6, 7]].map(rows => rows.flatMap(row => {
  const y = folds[row].share * rim
  return ring(y, baseRadius(y), 3 * ends)
}))
const lidHulls = [model.lid.flatMap(([y, r]) => ring(y, r))]

const sphere = mergeVertices(new IcosahedronGeometry(1, 1).deleteAttribute('normal').deleteAttribute('uv'), 1e-3).attributes.position
/** Sample a lump along a fixed direction, shared by collision and display meshes. */
export function lumpSample(direction: Vector3) {
  const radius = radiusAlong(direction)
  return (lump: Lump, point: Vector3) => point.fromArray(lump.center).addScaledVector(direction, radius(lump))
}

const samples = Array.from({ length: sphere.count }, (_, i) => lumpSample(new Vector3().fromBufferAttribute(sphere, i)))
const lumpHulls = new WeakMap<Lump, Vector3[][]>()
/** The corners of a piece before it bends, in centimetres up from the foot of the lamp. */
function corners(part: LampPart) {
  if (part.kind !== 'wax') return part.kind === 'base' ? baseHulls : lidHulls
  const { lump } = part
  let hulls = lumpHulls.get(lump)
  if (!hulls) {
    hulls = [samples.map(sample => sample(lump, new Vector3()))]
    lumpHulls.set(lump, hulls)
  }
  return hulls
}

const middles = { base: new Vector3(0, rim / 2, 0), lid: new Vector3(0, 34.3, 0) }
const middle = (part: LampPart) => part.kind === 'wax' ? new Vector3().fromArray(part.lump.center) : middles[part.kind]

const [aside, upward, axis] = [new Vector3(), new Vector3(), new Vector3()]

/** Presses a round shape flat. Its top and bottom become level, and its side stays round. A tube gets wider but not longer. */
function flatten(p: Vector3, { low, high, wide, left }: Squash, tube: boolean) {
  const half = (high - low) / 2
  const level = p.dot(upward)
  aside.copy(p).addScaledVector(upward, -level)
  axis.set(0, tube ? 1 : 0, 0).addScaledVector(upward, tube ? -upward.y : 0).normalize()
  const along = aside.dot(axis)
  aside.addScaledVector(axis, -along)
  const v = (level - low) / half - 1
  const u = aside.length() / wide
  const blunt = 2 + 1.5 * (1 - left)
  const corner = Math.hypot(u, v) / Math.max(1e-6, (Math.abs(u) ** blunt + Math.abs(v) ** blunt) ** (1 / blunt))
  // Wax keeps its volume, sheet metal its length around.
  const wider = tube ? 1 + 0.5 * (1 - left) : 1 / Math.sqrt(left * (1.4 - 0.4 * Math.exp(1.5 - 0.75 * blunt)))
  // It also runs further to some sides than to others.
  const lobes = tube ? 1 : 1 + (1 - left) * (0.2 * Math.sin(2.4 * aside.x / wide + 1.9 * aside.z / wide + wide) + 0.13 * Math.sin(5.3 * aside.z / wide - 3.1 * aside.x / wide + 3 * wide))
  p.copy(aside).multiplyScalar(corner * wider * lobes).addScaledVector(axis, along)
    .addScaledVector(upward, low + half * left * (1 + clamp(v * corner, -1, 1)))
}

/** The height that the creases leave when they have formed. After that they close. */
const creased = 5.9

const rowHeights = folds.map(({ corners }) => corners.reduce((sum, [, z]) => sum + z / ends, 0))

// Creases run diagonally across each strip, in opposite directions on alternate rows.
// Interpolate radius and height inside the triangle containing (f, t).
const facet = new Vector2()
function foldedFacet(row: number, column: number, f: number, t: number) {
  const i = (column % ends + ends) % ends
  const next = (i + 1) % ends
  const lower = folds[row].corners
  const upper = folds[row + 1].corners
  const mix = (a: number[], wa: number, b: number[], wb: number, c: number[], wc: number) =>
    facet.set(wa * a[0] + wb * b[0] + wc * c[0], wa * a[1] + wb * b[1] + wc * c[1])
  if (row % 2 === 0) {
    if (f + t <= 1) return mix(lower[i], 1 - f - t, lower[next], f, upper[i], t)
    return mix(upper[next], f + t - 1, lower[next], 1 - t, upper[i], 1 - f)
  }
  if (f >= t) return mix(lower[i], 1 - f, lower[next], f - t, upper[next], t)
  return mix(lower[i], 1 - t, upper[next], f, upper[i], t - f)
}

/**
 * Lays the base down in creases, as `fold` does in scripts/preview/lava_lamp.py. Thin sheet buckles into diamonds,
 * with each row of corners between those of the next. The waist goes first.
 */
function baseCrease(p: Vector3) {
  const y = clamp(p.y, 0, rim)
  const share = y / rim
  const flat = Math.hypot(p.x, p.z)
  const rest = baseRadius(y)
  const turn = Math.atan2(-p.z, p.x)
  const step = 2 * Math.PI / ends
  let row = 0
  while (row < folds.length - 2 && folds[row + 1].share < share) row++
  const t = (share - folds[row].share) / (folds[row + 1].share - folds[row].share)
  const odd = row % 2
  const u = turn / step - odd / 2 - (odd ? -0.5 : 0.5) * t
  const i = Math.floor(u)
  const f = u - i
  let { x: radius, y: level } = foldedFacet(row, i, f, t)
  // Between corners the sheet runs straight. The foot and the rim stay rounder.
  const within = turn / step - odd / 2 * (1 - t) - (1 - odd) / 2 * t
  const chord = Math.cos(step / 2) / Math.cos((within - Math.floor(within) - 0.5) * step)
  const facets = Math.min(1, share / 0.2) * (share < 0.85 ? 1 : 1 - 4 * (share - 0.85))
  // Whatever lies inside the sheet follows it.
  const inside = flat / rest
  radius = (radius + 0.25 * facets) * (1 + (chord - 1) * facets) * inside
  const lean = share ** 1.5
  const average = (1 - t) * rowHeights[row] + t * rowHeights[row + 1]
  level = lerp(average, level, Math.min(1, inside))
  level = Math.max(0, level + 0.2 * lean * radius * Math.cos(turn + 0.7))

  return { y, share, flat, radius, lean, level, cos: Math.cos(turn), sin: Math.sin(turn) }
}

function fold(p: Vector3, height: number, turnedOver: boolean, crease = baseCrease(p)) {
  const { y, share, flat, radius, lean, level, cos, sin } = crease
  const folded = clamp((rim - height) / (rim - creased), 0, 1)
  const done = (share: number) => smoothstep(1.6 * folded - Math.abs(share - 0.6), 0, 1)
  const here = done(share)
  const top = lerp(rim, creased, done(1))
  const wide = lerp(flat, radius, here)
  p.set(wide * cos + 0.55 * lean * here,
    (lerp(y, level, here) + p.y - y) * height / top + (turnedOver ? rim - height : 0),
    -wide * sin + 0.35 * lean * here)
}

const lidPhase = (p: Vector3) => 1.3 * Math.sin(5 * Math.atan2(p.z, p.x))

/** The portion of an upright fold that depends only on the unpressed metal. */
export function lampCrease(p: Vector3, kind: 'base' | 'lid') {
  return kind === 'base' ? baseCrease(p) : lidPhase(p)
}

/** Moves a point of a piece to where the press has left it. Collisions and the model on screen both use this. */
export function squashPoint(p: Vector3, part: LampPart, squash: readonly Squash[], restCrease?: ReturnType<typeof lampCrease>) {
  const center = middle(part)
  for (let i = 0; i < squash.length; i++) {
    const step = squash[i]
    const { up, low, high, left } = step
    upward.fromArray(up)
    const upright = part.kind !== 'wax' && Math.abs(up[1]) > 0.75
    if (upright && part.kind === 'base') {
      fold(p, rim * left, up[1] < 0, i === 0 && typeof restCrease === 'object' ? restCrease : undefined)
      continue
    }
    p.sub(center)
    if (upright) {
      // The lid crumples into a few rings.
      const share = (p.dot(upward) - low) / (high - low)
      const phase = i === 0 && typeof restCrease === 'number' ? restCrease : lidPhase(p)
      const wave = 1 + 0.2 * (1 - left) * Math.sin(5 * Math.PI * share + phase)
      p.addScaledVector(upward, (high - low) * share * (left - 1))
      p.x *= wave
      p.z *= wave
    } else flatten(p, step, part.kind !== 'wax')
    p.add(center)
  }
  return p
}

const squashed = (part: LampPart, squash: readonly Squash[]) =>
  corners(part).map(points => points.map(p => squashPoint(p.clone(), part, squash)))

/** Corners of a hull in the frame of its body. */
const inBody = (points: readonly Vector3[], center: Vector3, scale: number) => {
  const shape = new Float32Array(3 * points.length)
  points.forEach((p, i) => p.sub(center).multiplyScalar(lampUnit * scale).toArray(shape, 3 * i))
  return shape
}

const compound = (hulls: Float32Array[]) =>
  new Compound(hulls.map(points => new CollisionHull(points)), hulls.map(() => new Vector3()), hulls.map(() => new Quaternion()))

const foot = 0.6
export const lavaLampCollider: Collider = ({ width }) => {
  const scale = width / lavaLampSize.width
  const center = new Vector3(0, tall / 2, 0)
  // A round foot, because a hull with many sides keeps rocking from one to the next.
  const [lower, cup] = baseHulls.map(points => points.map(({ x, y, z }) => new Vector3(x, Math.max(foot, y), z)))
  const glass = model.glass.flatMap(([y, r]) => ring(y, r))
  const hulls = [lower, cup, glass, ...lidHulls].map(points => new CollisionHull(inBody(points.map(p => p.clone()), center, scale)))
  const unit = lampUnit * scale
  return new Compound([new Cylinder(foot / 2 * unit, 5.3 * unit), ...hulls],
    [new Vector3(0, (foot - tall) / 2 * unit, 0), ...hulls.map(() => new Vector3())], [0, ...hulls].map(() => new Quaternion()))
}

/** Marks how flat a piece is. A restored one already has its collider. */
export function squashLamp(piece: RigidFragment, squash: readonly Squash[], scale: number, restored = false) {
  const part = piece.geometry.lamp!
  const hulls = squashed(part, squash).map(points => inBody(points, middle(part), scale))
  piece.squash = squash
  piece.points = Float32Array.from(hulls.flatMap(points => [...points]))
  if (restored) return
  piece.collider.setShape(hulls.length > 1 ? compound(hulls) : new CollisionHull(hulls[0]))
  piece.body.recomputeMassPropertiesFromColliders()
}

function piece(lamp: LampPart, volume: number): FragmentGeometry {
  const { x, y, z } = middle(lamp)
  const center = new Vector3(x, y - tall / 2, z).multiplyScalar(lampUnit)
  const hulls = corners(lamp).map(points => Array.from(inBody(points.map(p => p.clone()), middle(lamp), 1)))
  const cell = { volume: volume * lampUnit ** 3, vertices: hulls.flat(), indices: [], exteriorIndexCount: 0 }
  return {
    ...cell, lamp, center,
    parts: hulls.length > 1 ? hulls.map(vertices => ({ ...cell, vertices, volume: 0, center })) : undefined,
  }
}
/** What the metal weighs, as cubic centimetres of glass. */
const [baseWeight, lidWeight] = [210, 40]

/** In the order of the model's meshes. The glass is whole in the last one. */
export const lavaLampPieces: readonly FragmentGeometry[] = [
  piece({ kind: 'base' }, baseWeight), piece({ kind: 'lid' }, lidWeight),
  { center: new Vector3(), volume: 0, vertices: [], indices: [], exteriorIndexCount: 0 },
]

/** The pieces that a burst bottle leaves besides its glass. */
export const lampPattern = (wax: readonly Lump[]) =>
  [...lavaLampPieces.slice(0, 2), ...wax.map(lump => piece({ kind: 'wax', lump }, 0.9 * lump.size))]

/** The load that starts to flatten each piece at normal size, the one that finishes it, and how thin it gets in centimetres. */
const strength = {
  base: { yields: 420, holds: 1300, thinnest: 2.7 },
  lid: { yields: 220, holds: 800, thinnest: 0.9 },
  wax: { yields: 12, holds: 200, thinnest: 0.55 },
}

/** Where a piece that is about to be pressed begins and ends, and how wide it is. */
function measure(part: LampPart, squash: readonly Squash[], up: Vector3): Squash {
  const center = middle(part)
  const points = squashed(part, squash).flat().map(p => p.sub(center))
  const reach = (direction: Vector3) => {
    const along = points.map(p => p.dot(direction))
    return [Math.min(...along), Math.max(...along)]
  }
  const side = new Vector3(up.y, up.z, up.x).cross(up).normalize()
  const other = new Vector3().crossVectors(up, side)
  if (part.kind !== 'wax' && Math.abs(up.y) < 0.75) {
    side.set(0, 1, 0).cross(up).normalize()
    other.copy(side)
  }
  const [a, b] = [side, other].map(direction => {
    const [from, to] = reach(direction)
    return (to - from) / 2
  })
  const [low, high] = reach(up)
  return { up: up.toArray(), low, high, wide: Math.sqrt(a * b), left: 1 }
}

/** How far a piece is pushed into the bed and into the plate, if that touches it. In metres. */
function overlap({ body, points }: RigidFragment, plate: number | undefined) {
  const { x, y: middle, z } = body.translation()
  const row = new Vector3(0, 1, 0).applyQuaternion(new Quaternion().copy(body.rotation()).invert())
  let [low, high] = [Infinity, -Infinity]
  for (let i = 0; i < points!.length; i += 3) {
    const y = middle + points![i] * row.x + points![i + 1] * row.y + points![i + 2] * row.z
    low = Math.min(low, y)
    high = Math.max(high, y)
  }
  const bed = Math.abs(x) < plateHalfWidth && Math.abs(z) < plateHalfDepth ? Math.max(0, -low) : 0
  return bed + (plate === undefined ? 0 : Math.max(0, high - plate))
}

/** Flattens the metal and the wax a little under the force of one tick. They stay that way. */
function give({ piece, scale, head, tip }: BrokenPiece & { readonly head?: PressHead; readonly tip?: Vector3 }, force: number) {
  const { geometry: { lamp }, body, squash = [] } = piece
  if (!lamp || !force) return
  const { yields, holds, thinnest } = strength[lamp.kind]
  const load = force / scale ** 2
  if (!piece.points) squashLamp(piece, squash, scale, true)
  // Contacts give under a light piece, so it can also be squeezed too little for the room that is left.
  const squeezed = Math.max(0, overlap(piece, head === 'flat' ? tip!.y : undefined) - 0.003)
  if (load <= yields && !squeezed) return
  const up = new Vector3(0, 1, 0).applyQuaternion(new Quaternion().copy(body.rotation()).invert())
  const last = squash.at(-1)
  const same = last && up.dot(new Vector3().fromArray(last.up)) > 0.85
  // Hardly pressed the other way, so that no longer shows.
  const kept = last && (same || last.left > 0.96) ? squash.slice(0, -1) : squash
  const now = same ? last : measure(lamp, kept, up)
  const thick = (now.high - now.low) * lampUnit * scale
  // Pinned between the plate and other pieces it has to fold further, or the plate would never come to rest.
  const least = Math.min(1, thinnest * (squeezed ? 0.42 : 1) / (now.high - now.low))
  if (now.left <= least) return
  const over = load - lerp(yields, holds, ((1 - now.left) / (1 - least)) ** 2)
  // Metres per second, faster the harder it is pushed.
  const speed = clamp(over / (lamp.kind === 'wax' ? 250 : 1800), 0, 1)
  const left = Math.max(least, now.left - Math.max(speed * fixedStep, 0.35 * squeezed) / thick)
  if (left < now.left) squashLamp(piece, [...kept, { ...now, left }], scale)
}

export const lavaLampFracture: FracturePolicy = {
  give,
  spill(pieces, scale) {
    // Most of the liquid runs down the base. Its position also sets the puddle's angle for replay.
    const { x, z } = pieces.find(({ geometry }) => geometry.lamp?.kind === 'base')!.body.translation()
    return { x, y: 0, z, size: 0.17 * scale, turn: 13 * x + 17 * z, color: 0x2e1b7f, spreadSeconds: -0.12 }
  },
}
