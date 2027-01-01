import { Quaternion, Vector3 } from 'three'
import model from '../assets/models/lava-lamp.json' with { type: 'json' }
import { headRise, pressHeads, type PressHead } from '../simulation/pressHeads'
import { fixedStep, floorY, plateHalfDepth, plateHalfWidth } from '../simulation/rig.mjs'
import type { RigidFragment } from './fracturePhysics'
import { baseRadius, lampUnit } from './lavaLamp'
import { cavityRadius, type Lump } from './lavaWax'

// The liquid of a burst lamp until it settles. Most of it is a fluid of particles that push each other away when
// crowded. The bursting glass also throws out strands, which break up into drops. Whatever lands is handed over where it
// lands. It is part of the scene, so it runs on fixed ticks without random numbers. Nothing in the physics feels it.
// Lengths are in centimetres of the lamp, along the world's axes from the foot of the lamp.

const { rim, fill } = model
/** How far apart the particles start, and how far each feels the others. */
const spacing = 1.05
const reach = 2.1 * spacing
/** What one particle holds. */
const volume = spacing ** 3
/** Crowding in liquid at rest, and how hard it resists more of it or, much less, being torn apart. */
const crowded = 3.2
const stiffness = 2200
const spread = 2600
const cohesion = 0.2
const viscosity = 4
/** The air holds thin sheets and drops back, so they fall slower than the glass. */
const pull = 0.7
const air = 0.5
/** Keeps the middle of a particle this far from anything solid. */
const skin = 0.35
/** Slows liquid that slides over the bed, and the share of it that stays behind, slow and fast, per second. */
const rub = 3
const stays = [14, 4]
/** Strands that the burst throws out, and drops in each. */
const strands = 34
const beads = 12
/** Position, velocity and radius. */
export const dropStride = 7
export const mostDrops = 1100

export interface LampPour {
  /** The lamp it came from. */
  piece: number
  /** Where the lamp stood, and the length of a centimetre there. */
  readonly x: number
  /** Height of the surface the pour starts on. Particle heights are relative to it. */
  readonly y: number
  readonly z: number
  readonly unit: number
  age: number
  count: number
  readonly positions: Float32Array
  readonly velocities: Float32Array
  /** The share of each particle that has not stayed behind on the bed yet. */
  readonly left: Float32Array
  dropCount: number
  readonly drops: Float32Array
}

export const copyPour = (pour: LampPour): LampPour => ({
  ...pour, positions: pour.positions.slice(), velocities: pour.velocities.slice(), left: pour.left.slice(), drops: pour.drops.slice(),
})

/** What becomes of the liquid. In world units. */
export interface Landing {
  bed(x: number, z: number, radius: number, volume: number): void
  floor(x: number, z: number, radius: number, volume: number): void
  head(x: number, rise: number, z: number, radius: number): void
}

/** A number from 0 to 1 that looks random and is the same every time. */
const chance = (i: number, k: number) => {
  const value = Math.sin(i * 127.1 + k * 311.7) * 43758.5453
  return value - Math.floor(value)
}

const rotation = new Quaternion(), inverse = new Quaternion()
const middle = new Vector3(), point = new Vector3(), speed = new Vector3()

/** Fills the space inside the glass that stood on this base, around the wax. */
export function burstLamp(body: Pick<RigidFragment['body'], 'translation' | 'rotation'>, wax: readonly Lump[], scale: number): Omit<LampPour, 'piece'> {
  const unit = lampUnit * scale
  const { x, y, z } = body.translation()
  const surface = y < 0 ? floorY : 0
  const seed = 31 * x + 57 * z
  rotation.copy(body.rotation())
  middle.copy(body.translation())
  middle.x = middle.z = 0
  middle.y -= surface
  middle.divideScalar(unit)
  const points: number[] = [], speeds: number[] = []
  const wide = Math.ceil(model.wide / 2 / spacing)
  for (let row = 0; rim + (row + 0.5) * spacing < fill; row++) for (let i = -wide; i <= wide; i++) for (let k = -wide; k <= wide; k++) {
    // Every other layer lies over the gaps of the one below.
    const shift = row % 2 / 2 - 0.25
    point.set((i + shift) * spacing, rim + (row + 0.5) * spacing, (k + shift) * spacing)
    const out = Math.hypot(point.x, point.z), room = cavityRadius(point.y) - 0.45
    if (out > room) continue
    if (wax.some(({ center: [a, b, c], reach }) => Math.hypot(point.x - a, point.y - b, point.z - c) < 0.8 * Math.min(...reach))) continue
    // The glass gives way in some places before others, and the liquid leaves through those.
    const turn = Math.atan2(point.z, point.x)
    const gush = 0.5 + 0.5 * Math.sin(3 * turn + 0.31 * point.y + seed) * Math.sin(2 * turn - 0.43 * point.y + 2 * seed)
    speed.set(point.x, 0, point.z).multiplyScalar((4 + 46 * gush ** 2) / room * (out / room))
    speed.y = (8 + 22 * chance(points.length, 5)) * gush * out / room
    point.x += 0.1 * (chance(points.length, 1) - 0.5)
    point.z += 0.1 * (chance(points.length, 2) - 0.5)
    point.y -= rim / 2
    points.push(...point.applyQuaternion(rotation).add(middle))
    speeds.push(...speed.applyQuaternion(rotation))
  }

  const drops = new Float32Array(dropStride * mostDrops)
  for (let s = 0; s < strands; s++) {
    const turn = 2 * Math.PI * (s + 0.9 * chance(s, seed)) / strands
    const height = rim + 1 + 14 * chance(s, seed + 1) ** 1.4
    const rise = 0.65 * chance(s, seed + 2) - 0.08
    const fast = 34 + 72 * chance(s, seed + 3) ** 1.6
    const thick = 0.32 + 0.34 * chance(s, seed + 4)
    for (let b = 0; b < beads; b++) {
      const t = b / (beads - 1)
      // The tip flies ahead, so the strand stretches until it breaks up.
      const off = 0.34 * (chance(s * beads + b, seed + 5) - 0.5)
      const v = fast * (0.3 + 0.7 * t) * (0.7 + 0.6 * chance(s * beads + b, seed + 7))
      const lift = rise + 0.3 * (chance(s * beads + b, seed + 8) - 0.5)
      point.set(Math.cos(turn) * (cavityRadius(height) + 0.8 * t), height - rim / 2 + 0.6 * t * rise, Math.sin(turn) * (cavityRadius(height) + 0.8 * t))
      speed.set(Math.cos(turn + off) * v, lift * v, Math.sin(turn + off) * v)
      const at = dropStride * (s * beads + b)
      point.applyQuaternion(rotation).add(middle).toArray(drops, at)
      speed.applyQuaternion(rotation).toArray(drops, at + 3)
      drops[at + 6] = thick * (1 - 0.4 * t) * (0.22 + 0.95 * chance(s * beads + b, seed + 6) ** 3)
    }
  }
  const count = points.length / 3
  return {
    x, y: surface, z, unit, age: 0, count, positions: Float32Array.from(points), velocities: Float32Array.from(speeds),
    left: new Float32Array(count).fill(1), dropCount: strands * beads, drops,
  }
}

const across = 24
const cells = across ** 3
const starts = new Int32Array(cells + 1)
let room = 0
let cellOf = new Int32Array(0), order = new Int32Array(0), pairs = new Int32Array(1 << 16)
let crowding = new Float32Array(0), close = new Float32Array(0), before = new Float32Array(0)
const slot = (value: number) => Math.min(across - 1, Math.max(0, Math.floor(value / reach) + across / 2))

/** Lists every two particles that feel each other, and returns the length of the list. */
function findPairs(p: Float32Array, count: number) {
  starts.fill(0)
  for (let i = 0; i < count; i++) {
    cellOf[i] = slot(p[3 * i]) + across * (slot(p[3 * i + 1]) + across * slot(p[3 * i + 2]))
    starts[cellOf[i]]++
  }
  for (let c = 1; c <= cells; c++) starts[c] += starts[c - 1]
  for (let i = count - 1; i >= 0; i--) order[--starts[cellOf[i]]] = i
  let found = 0
  for (let i = 0; i < count; i++) {
    const cell = cellOf[i]
    const cx = cell % across, cy = Math.floor(cell / across) % across, cz = Math.floor(cell / across ** 2)
    for (let z = Math.max(0, cz - 1); z <= Math.min(across - 1, cz + 1); z++) for (let y = Math.max(0, cy - 1); y <= Math.min(across - 1, cy + 1); y++) {
      const row = across * (y + across * z)
      const end = starts[row + Math.min(across - 1, cx + 1) + 1]
      for (let k = starts[row + Math.max(0, cx - 1)]; k < end; k++) {
        const j = order[k]
        if (j <= i) continue
        const dx = p[3 * i] - p[3 * j], dy = p[3 * i + 1] - p[3 * j + 1], dz = p[3 * i + 2] - p[3 * j + 2]
        if (dx * dx + dy * dy + dz * dz >= reach * reach) continue
        if (found === pairs.length) {
          const longer = new Int32Array(2 * found)
          longer.set(pairs)
          pairs = longer
        }
        pairs[found++] = i
        pairs[found++] = j
      }
    }
  }
  return found
}

/** Moves the liquid by one tick. `gap` is the height of the press head, and `base` the metal foot if it is still there. */
export function advancePour(pour: LampPour, base: RigidFragment | undefined, gap: number, head: PressHead, landing: Landing) {
  pour.age += fixedStep
  if (room < pour.count) {
    room = pour.count
    cellOf = new Int32Array(room)
    order = new Int32Array(room)
    crowding = new Float32Array(room)
    close = new Float32Array(room)
    before = new Float32Array(3 * room)
  }
  if (pour.count) flow(pour, base, gap, head, landing)
  fly(pour, gap, head, landing)
}

export const poured = ({ count, dropCount }: LampPour) => !count && !dropCount

const onBed = (x: number, z: number) => Math.abs(x) < plateHalfWidth && Math.abs(z) < plateHalfDepth

/** The height of the head above a point, or nothing where there is only air. */
function ceiling(gap: number, head: PressHead, x: number, z: number) {
  if (head === 'flat') return onBed(x, z) ? gap : Infinity
  const rise = headRise[head](x, z)
  return rise <= pressHeads[head].length ? gap + rise : Infinity
}

function throwDrop(pour: LampPour, x: number, y: number, z: number, vx: number, vy: number, vz: number, radius: number) {
  if (pour.dropCount === mostDrops) return false
  pour.drops.set([x, y, z, vx, vy, vz, radius], dropStride * pour.dropCount++)
  return true
}

/** Tears a particle into a few uneven drops that hold as much. */
function burst(pour: LampPour, i: number) {
  if (pour.dropCount + 4 > mostDrops) return false
  const { positions: p, velocities: v, left } = pour
  const a = 3 * i, first = pour.dropCount
  let whole = 0
  for (let k = 0; k < 4; k++) {
    const [x, y, z] = [0, 1, 2].map(axis => chance(first + k, axis + 11) - 0.5)
    const radius = 0.15 + 0.85 * chance(first + k, 14) ** 3
    whole += radius ** 3
    throwDrop(pour, p[a] + 0.9 * x, p[a + 1] + 0.9 * y, p[a + 2] + 0.9 * z, v[a] + 14 * x, v[a + 1] + 14 * y, v[a + 2] + 14 * z, radius)
  }
  const size = 0.62 * spacing * Math.cbrt(left[i] / whole)
  for (let k = first; k < pour.dropCount; k++) pour.drops[dropStride * k + 6] *= size
  return true
}

/** Math.hypot is several times slower. */
function apart(p: Float32Array, a: number, b: number) {
  const x = p[a] - p[b], y = p[a + 1] - p[b + 1], z = p[a + 2] - p[b + 2]
  return Math.sqrt(x * x + y * y + z * z)
}

function flow(pour: LampPour, base: RigidFragment | undefined, gap: number, head: PressHead, landing: Landing) {
  const { positions: p, velocities: v, left, unit, count } = pour
  const dt = fixedStep
  const deposit = pour.y === floorY ? landing.floor : landing.bed
  const found = findPairs(p, count)
  for (let k = 0; k < found; k += 2) {
    const a = 3 * pairs[k], b = 3 * pairs[k + 1]
    const near = 1 - apart(p, a, b) / reach
    const share = 0.5 * viscosity * near * dt
    for (let axis = 0; axis < 3; axis++) {
      const change = share * (v[b + axis] - v[a + axis])
      v[a + axis] += change
      v[b + axis] -= change
    }
  }
  for (let i = 0; i < 3 * count; i++) {
    before[i] = p[i]
    if (i % 3 === 1) v[i] -= pull * 9.81 / unit * dt
    p[i] += v[i] * dt
  }

  crowding.fill(0, 0, count)
  close.fill(0, 0, count)
  for (let k = 0; k < found; k += 2) {
    const i = pairs[k], j = pairs[k + 1], a = 3 * i, b = 3 * j
    const near = Math.max(0, 1 - apart(p, a, b) / reach)
    crowding[i] += near * near
    crowding[j] += near * near
    close[i] += near * near * near
    close[j] += near * near * near
  }
  for (let k = 0; k < found; k += 2) {
    const i = pairs[k], j = pairs[k + 1], a = 3 * i, b = 3 * j
    const dx = p[a] - p[b], dy = p[a + 1] - p[b + 1], dz = p[a + 2] - p[b + 2]
    const distance = Math.sqrt(dx * dx + dy * dy + dz * dz)
    const near = 1 - distance / reach
    if (near <= 0 || distance < 1e-6) continue
    const pressure = stiffness * Math.max(-cohesion, crowding[i] + crowding[j] - 2 * crowded) * near + spread * (close[i] + close[j]) * near * near
    const push = 0.5 * Math.min(0.12, dt * dt * pressure) / distance
    p[a] += push * dx
    p[a + 1] += push * dy
    p[a + 2] += push * dz
    p[b] -= push * dx
    p[b + 1] -= push * dy
    p[b + 2] -= push * dz
  }

  let tall = 1
  if (base) {
    inverse.copy(rotation.copy(base.body.rotation())).invert()
    middle.copy(base.body.translation())
    middle.x -= pour.x
    middle.y -= pour.y
    middle.z -= pour.z
    middle.divideScalar(unit)
    for (const step of base.squash ?? []) tall *= step.left
  }
  for (let i = count - 1; i >= 0; i--) {
    const a = 3 * i
    // The base is solid up to its rim, and the liquid runs down its outside.
    if (base) {
      point.fromArray(p, a).sub(middle).applyQuaternion(inverse)
      const level = (point.y + rim / 2) / tall
      const out = Math.sqrt(point.x ** 2 + point.z ** 2)
      const inside = level > -skin && level < rim + skin ? baseRadius(level) + skin - out : 0
      if (inside > 0) {
        if ((rim + skin - level) * tall < inside) {
          point.y = (rim + skin) * tall - rim / 2
          // What stays on top runs into the base.
          if (pour.age > 0.8) left[i] -= 2 * dt
        } else {
          point.x += inside * (point.x / out || 1)
          point.z += inside * (point.z / out || 0)
        }
        point.applyQuaternion(rotation).add(middle).toArray(p, a)
      }
    }
    // Some get stuck between the head and the wreck.
    if (pour.age > 1.5) left[i] -= 2 * dt
    const x = pour.x + p[a] * unit, z = pour.z + p[a + 2] * unit
    if (pour.y === 0) p[a + 1] = Math.min(p[a + 1], ceiling(gap, head, x, z) / unit - skin)
    const supported = pour.y === floorY || onBed(x, z)
    const landed = supported && p[a + 1] < skin
    if (landed) p[a + 1] = skin
    const fall = v[a + 1]
    for (let axis = 0; axis < 3; axis++) v[a + axis] = (p[a + axis] - before[a + axis]) / dt * (landed && axis !== 1 ? Math.exp(-rub * dt) : 1)
    if (landed) {
      const slide = Math.hypot(v[a], v[a + 2])
      // Liquid that hits the bed hard throws up drops, once.
      if (left[i] === 1 && fall < -45) {
        const [turn, high, size] = [2 * Math.PI * chance(i, pour.x), chance(i, 3), chance(i, 4)]
        throwDrop(pour, p[a], p[a + 1] + 0.3, p[a + 2], 0.55 * v[a] + 22 * Math.cos(turn), -fall * (0.2 + 0.45 * high * high), 0.55 * v[a + 2] + 22 * Math.sin(turn), 0.13 + 0.24 * size * size)
      }
      const stay = Math.min(left[i], left[i] * dt * (stays[0] + (stays[1] - stays[0]) * Math.min(1, slide / 60)))
      left[i] -= stay
      deposit(x, z, 0.8 * spacing * unit, stay * volume * unit ** 3)
      if (left[i] < 0.05) {
        deposit(x, z, 0.8 * spacing * unit, left[i] * volume * unit ** 3)
        left[i] = 0
      }
    }
    const alone = crowding[i] < 0.13 && left[i] === 1 && !landed && pour.age > 0.05
    const over = !supported && p[a + 1] < 0
    if ((alone || over) && left[i] > 0 && burst(pour, i)) left[i] = 0
    if (left[i] > 0) continue
    const last = --pour.count
    p.copyWithin(a, 3 * last, 3 * last + 3)
    v.copyWithin(a, 3 * last, 3 * last + 3)
    left[i] = left[last]
  }
}

function fly(pour: LampPour, gap: number, head: PressHead, landing: Landing) {
  const { drops: d, unit } = pour
  const slower = Math.exp(-air * fixedStep)
  for (let i = pour.dropCount - 1; i >= 0; i--) {
    const a = dropStride * i
    d[a + 4] -= pull * 9.81 / unit * fixedStep
    for (let axis = 0; axis < 3; axis++) {
      d[a + 3 + axis] *= slower
      d[a + axis] += d[a + 3 + axis] * fixedStep
    }
    const x = pour.x + d[a] * unit, z = pour.z + d[a + 2] * unit, radius = d[a + 6]
    const top = pour.y === floorY ? Infinity : ceiling(gap, head, x, z)
    if (d[a + 1] * unit > top && d[a + 4] > 0) {
      landing.head(x, top - gap, z, radius * unit)
      d[a + 1] = top / unit
      d[a + 4] *= -0.3
    }
    const y = pour.y + d[a + 1] * unit
    // Drops below the bed keep falling even if they drift back under it.
    const bed = pour.y === 0 && onBed(x, z) && y > -0.1
    if (y > (bed ? 0 : floorY)) continue
    const deposit = bed ? landing.bed : landing.floor
    deposit(x, z, 1.7 * radius * unit, 4.19 * (radius * unit) ** 3)
    d.copyWithin(a, dropStride * --pour.dropCount, dropStride * (pour.dropCount + 1))
  }
}
