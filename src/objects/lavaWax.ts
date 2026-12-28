import type { Vector3 } from 'three'
import model from '../assets/models/lava-lamp.json' with { type: 'json' }
import states from '../assets/models/lava-wax.json' with { type: 'json' }

// The wax is a small fluid: particles that push apart when crowded and pull together when not, which gives it its
// surface tension. The bulb warms it from below until it is lighter than the liquid, and it cools on the way up.
// Everything is in centimetres and seconds, in the frame of the lamp, with y up from its foot.

export const count = 190
export const stride = 8 // position, velocity, warmth, lift
const step = 1 / 60
/** How far a particle feels others, and how many it likes to have around. */
const reach = 1.95
const crowded = 3.1
const stiffness = 20
const spread = 80
const viscosity = 8
/** The upward pull on molten wax, and the downward one on wax that has set. */
const buoyancy = 15
/** Drag from the liquid: on all wax, and on its skin. */
const thick = 2.2
const rub = 9
/** Melting and setting points, on a scale where the bulb keeps wax near 1. It takes a moment to swell or shrink. */
const hot = 0.7
const set = 0.3
const swell = 1
/** The bulb warms a small spot at the bottom of the bottle. */
const power = 3
const focus = 1.8
const conduction = 0.05
/** Wax loses heat through its skin, and a little from within. The liquid is cooler towards the top. */
const chill = 0.17
const seep = 0.02
const cold = 0.75
const fade = 0.04
/** Wax below this height covers the bulb. Heat escapes past a pool that holds no more than this share of it. */
const pooled = 15.6
const keep = 0.55
/** The middle of a particle stays this far from the glass. */
export const margin = 0.6

const { cavity, fill } = model
export const floor = cavity[0][0]
const spacing = cavity[1][0] - floor

/** The size of one particle on its own. */
export const waxRadius = 0.64

/** The inside of the bottle: its radius at a height. */
export function cavityRadius(y: number) {
  const at = Math.min(cavity.length - 1.001, Math.max(0, (y - floor) / spacing))
  const i = Math.floor(at)
  return cavity[i][1] + (cavity[i + 1][1] - cavity[i][1]) * (at - i)
}

export interface WaxState {
  /** Stored in single precision while it runs too, so that a restored lamp carries on exactly as the first one did. */
  readonly particles: Float32Array
  /** Time that has passed since the last step. */
  readonly pending: number
}

export class LavaWax {
  readonly particles: Float32Array
  /** Counts the steps, so the display knows when to draw the wax again. */
  revision = 0
  private pending: number

  constructor({ particles, pending }: WaxState) {
    this.particles = particles.slice()
    this.pending = pending
  }

  save(): WaxState {
    return { particles: this.particles.slice(), pending: this.pending }
  }

  /** A lamp that has been on for a while. Two of them at different places don't move alike. */
  static warm({ x, z }: { readonly x: number; readonly z: number }) {
    const { length } = states
    const pick = Math.round(Math.abs(Math.sin(12.9898 * x + 78.233 * z) * 43758.5453)) % length
    return new LavaWax({ particles: Float32Array.from(states[pick]), pending: 0 })
  }

  /** Lets the wax move for a while. `up` is the way up in the frame of the lamp. */
  flow(seconds: number, up: Pick<Vector3, 'x' | 'y' | 'z'>) {
    this.pending += seconds
    while (this.pending >= step - 1e-9) {
      this.pending -= step
      advance(this.particles, up)
      this.revision++
    }
  }
}

const before = new Float64Array(3 * count)
const crowding = new Float64Array(count)
const close = new Float64Array(count)
const pairs = new Uint16Array(count * count)

/** How much of the bulb's heat reaches a particle. */
const warming = (p: Float32Array, a: number) =>
  Math.exp(floor + margin - p[a + 1] - (p[a] * p[a] + p[a + 2] * p[a + 2]) / (focus * focus))

function advance(p: Float32Array, up: Pick<Vector3, 'x' | 'y' | 'z'>) {
  // Pairs that can touch during this step.
  let found = 0
  for (let i = 0; i < count; i++) {
    const a = stride * i
    for (let j = i + 1; j < count; j++) {
      const b = stride * j
      const dx = p[a] - p[b]
      if (dx > reach || dx < -reach) continue
      const dy = p[a + 1] - p[b + 1]
      if (dy > reach || dy < -reach) continue
      const dz = p[a + 2] - p[b + 2]
      if (dx * dx + dy * dy + dz * dz < reach * reach) {
        pairs[found++] = i
        pairs[found++] = j
      }
    }
  }

  crowding.fill(0)
  for (let k = 0; k < found; k += 2) {
    const [a, b] = [stride * pairs[k], stride * pairs[k + 1]]
    const [dx, dy, dz] = [p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2]]
    const near = 1 - Math.sqrt(dx * dx + dy * dy + dz * dz) / reach
    crowding[pairs[k]] += near * near
    crowding[pairs[k + 1]] += near * near
    // Heat evens out, and the wax drags itself along.
    const heat = conduction * step * near * (p[a + 6] - p[b + 6])
    p[a + 6] -= heat
    p[b + 6] += heat
    const drag = 0.5 * Math.min(1, step * viscosity * near)
    for (let axis = 3; axis < 6; axis++) {
      const pull = drag * (p[a + axis] - p[b + axis])
      p[a + axis] -= pull
      p[b + axis] += pull
    }
  }

  // The bulb gives off the same heat all the time, so less wax near it gets hot sooner. Heat escapes past a thin pool.
  let exposed = 1
  let pool = 0
  for (let i = 0; i < count; i++) {
    exposed += warming(p, stride * i)
    if (p[stride * i + 1] < pooled) pool += 1 / count
  }
  const heat = power * Math.max(0, pool - keep) / (1 - keep) / exposed

  for (let i = 0; i < count; i++) {
    const a = stride * i
    const skin = Math.max(0, 1 - crowding[i] / crowded)
    const height = p[a + 1] - floor
    // The bulb heats the bottom of the bottle. The liquid is cooler towards the top.
    const heating = p[a + 6] > 1 ? 0 : heat * warming(p, a)
    const cooling = (seep + chill * skin) * (p[a + 6] - (cold - fade * height))
    p[a + 6] += step * (heating - cooling)
    // Wax swells as it melts and shrinks as it sets, and it sets at a lower temperature than it melts at.
    const target = p[a + 6] > hot ? 1 : p[a + 6] < set ? -1 : Math.sign(p[a + 7])
    p[a + 7] += step * swell * (target - p[a + 7])
    const lift = step * buoyancy * p[a + 7]
    // Only the skin of a blob rubs against the liquid, so a big one moves faster than a small one.
    const slow = Math.exp(-step * (thick + rub * skin))
    p[a + 3] = (p[a + 3] + lift * up.x) * slow
    p[a + 4] = (p[a + 4] + lift * up.y) * slow
    p[a + 5] = (p[a + 5] + lift * up.z) * slow
    for (let axis = 0; axis < 3; axis++) {
      before[3 * i + axis] = p[a + axis]
      p[a + axis] += step * p[a + axis + 3]
    }
  }

  // Double density relaxation (Clavet, Beaudoin and Poulin, 2005).
  crowding.fill(0)
  close.fill(0)
  for (let k = 0; k < found; k += 2) {
    const [a, b] = [stride * pairs[k], stride * pairs[k + 1]]
    const [dx, dy, dz] = [p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2]]
    const near = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy + dz * dz) / reach)
    for (const i of [pairs[k], pairs[k + 1]]) {
      crowding[i] += near * near
      close[i] += near * near * near
    }
  }
  for (let k = 0; k < found; k += 2) {
    const [i, j] = [pairs[k], pairs[k + 1]]
    const [a, b] = [stride * i, stride * j]
    const [dx, dy, dz] = [p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2]]
    const distance = Math.sqrt(dx * dx + dy * dy + dz * dz)
    const near = 1 - distance / reach
    if (near <= 0 || distance < 1e-6) continue
    const pressure = stiffness * (crowding[i] + crowding[j] - 2 * crowded) * near + spread * (close[i] + close[j]) * near * near
    const push = 0.5 * Math.min(0.12, step * step * pressure) / distance
    p[a] += push * dx
    p[a + 1] += push * dy
    p[a + 2] += push * dz
    p[b] -= push * dx
    p[b + 1] -= push * dy
    p[b + 2] -= push * dz
  }

  for (let i = 0; i < count; i++) {
    const a = stride * i
    p[a + 1] = Math.min(fill - margin, Math.max(floor + margin, p[a + 1]))
    const wide = cavityRadius(p[a + 1]) - margin
    const out = Math.sqrt(p[a] * p[a] + p[a + 2] * p[a + 2])
    if (out > wide) {
      p[a] *= wide / out
      p[a + 2] *= wide / out
    }
    for (let axis = 0; axis < 3; axis++) p[a + axis + 3] = (p[a + axis] - before[3 * i + axis]) / step
  }
}


/** A loose lump of wax: its middle, and how far it reaches in each of `lumpDirections`. */
export interface Lump {
  readonly center: readonly number[]
  readonly reach: readonly number[]
  /** How many particles it holds. */
  readonly size: number
}

const sides = [-1, 0, 1]
export const lumpDirections = sides.flatMap(x => sides.flatMap(y => sides.map(z => [x, y, z])))
  .filter(d => d.some(Boolean)).map(d => d.map(v => v / Math.hypot(...d)))

/** The lumps that fall out of a broken bottle. The wax below this height stays in the base. */
export function looseWax(p: Float32Array, above: number): Lump[] {
  const loose = Array.from({ length: count }, (_, i) => stride * i).filter(a => p[a + 1] > above)
  const apart = (a: number, b: number) => Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2])
  const bodies: number[][] = []
  const left = new Set(loose)
  for (const seed of loose) {
    if (!left.delete(seed)) continue
    const body = [seed]
    for (const a of body) for (const b of left) if (apart(a, b) < 0.85 * reach) {
      left.delete(b)
      body.push(b)
    }
    bodies.push(body)
  }
  return bodies.filter(body => body.length > 2).flatMap(body => {
    // A long column breaks up. Its lumps start at its lowest particle, each as far as possible from the others.
    const middles = [body.reduce((low, a) => p[a + 1] < p[low + 1] ? a : low)].map(a => [p[a], p[a + 1], p[a + 2]])
    const distance = (a: number, m: number[]) => Math.hypot(p[a] - m[0], p[a + 1] - m[1], p[a + 2] - m[2])
    const nearest = (a: number) => middles.reduce((best, m, i) => distance(a, m) < distance(a, middles[best]) ? i : best, 0)
    while (middles.length < Math.round(body.length / 24)) {
      const a = body.reduce((far, b) => distance(b, middles[nearest(b)]) > distance(far, middles[nearest(far)]) ? b : far)
      middles.push([p[a], p[a + 1], p[a + 2]])
    }
    let parts: number[][] = []
    for (let round = 0; round < 6; round++) {
      parts = middles.map(() => [])
      for (const a of body) parts[nearest(a)].push(a)
      parts.forEach((part, i) => {
        if (part.length) middles[i] = [0, 1, 2].map(axis => part.reduce((sum, a) => sum + p[a + axis], 0) / part.length)
      })
    }
    return parts.flatMap((part, i) => part.length < 3 ? [] : [{
      center: middles[i], size: part.length,
      reach: lumpDirections.map(d => waxRadius + Math.max(...part.map(a =>
        (p[a] - middles[i][0]) * d[0] + (p[a + 1] - middles[i][1]) * d[1] + (p[a + 2] - middles[i][2]) * d[2]))),
    }])
  })
}

/** Every lump uses the same sampling directions. Compute the weights once per sphere vertex. */
export function radiusAlong({ x, y, z }: Vector3) {
  const weights = lumpDirections.map(([a, b, c]) => Math.max(0, x * a + y * b + z * c) ** 8)
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  return ({ reach }: Lump) => {
    let radius = 0
    for (let i = 0; i < weights.length; i++) radius += weights[i] * reach[i]
    return radius / total
  }
}
