import { Compound } from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import model from '../assets/models/toy-car.json'
import { pressHeads, type PressHead } from '../simulation/pressHeads'
import { fixedStep } from '../simulation/rig.mjs'
import { CollisionHull } from './CollisionHull'
import type { Collider } from './colliders'
import type { ToolContact } from './contactFracture'
import type { FragmentGeometry } from './cuboidFracture'
import type { RigidFragment } from './fracturePhysics'
import type { BrokenPiece, FracturePolicy } from './fracturePolicy'
import { hinge } from './keyboard'

export interface CarPart {
  /** Its mesh in the model. */
  readonly piece?: number
  /** Collision hulls of the casting, before scaling. Loose glass and wheels have none. */
  readonly hulls?: readonly (readonly number[])[]
  /** What still holds on to the casting. */
  readonly has?: 'glass and wheels' | 'wheels'
  /** Half of a folded car: which end it is, and where it bends against the other one. */
  readonly half?: { readonly side: -1 | 1; readonly crease: number }
  /** How a wheel or a splinter leaves: its speed and its spin. */
  readonly pop?: { readonly speed: Vector3; readonly spin: Vector3 }
}

type Triple = [number, number, number]

/** Where a tool has pushed the bodywork in. Everything is in the unscaled frame of the car. */
export interface Dent {
  readonly head: PressHead
  /** The tip of the tool where it first touched, the way up from it, and one side of it. */
  readonly tip: Triple
  readonly up: Triple
  readonly side: Triple
  /** The heights along `up` that the dent started at and that it cannot pass. */
  readonly top: number
  readonly base: number
  readonly depth: number
}

/** What the press has done to a casting so far: how far its springs are down, and its dents in the order they came. */
export interface Crush {
  readonly sag: number
  readonly dents: readonly Dent[]
  /** The last dent has gone as far as it can, so the next thing has to break. */
  readonly spent: boolean
}

const [width, height, depth] = model.size
export const toyCarSize = Object.freeze({ width, height, depth })
const { belt, floor, stations, sections, roof, wheels, splinters } = model

/** How far the springs go down before the wheels touch the body. */
export const springTravel = 0.0255
/** How far the floor is crushed up at the crease. */
const sink = 0.06

const at = (values: readonly number[]) => new Vector3().fromArray(values)

function wheelHull([x, y, z]: number[]) {
  const sides = 20
  return Array.from({ length: 2 * sides }, (_, i) => {
    // Flat at the bottom, so that a car stands level.
    const angle = (Math.floor(i / 2) + 0.5) * 2 * Math.PI / sides
    return [x + wheels.radius * Math.sin(angle), y - wheels.radius * Math.cos(angle) / Math.cos(Math.PI / sides), z + (i % 2 ? 1 : -1) * wheels.half]
  }).flat()
}
const wheelHulls = wheels.centers.map(wheelHull)

/** The casting between two stations, with the cabin cut into cells that can sink one by one. */
function shell(first: number, last: number) {
  const between = (x: number) => x > stations[first] - 0.001 && x < stations[last] + 0.001
  const middle = sections.slice(first, last + 1).flat()
  const cells = roof.x.slice(1).flatMap((to, i) => {
    const from = roof.x[i]
    const cabin = first === 0 && to < stations[0] + 0.001 || last === stations.length - 1 && from > stations.at(-1)! - 0.001
    if (!cabin && !(between(from) && between(to))) return []
    return roof.z.slice(1).map((side, j) => [i, i + 1].flatMap(k => [j, j + 1].flatMap(n =>
      [roof.x[k], belt, roof.z[n], roof.x[k], Math.max(belt + 0.004, roof.top[k][n]), roof.z[n]])))
  })
  return [middle, ...first === 0 ? model.tail : [], ...last === stations.length - 1 ? model.nose : [], ...cells]
}

const loose = (center: Vector3, vertices: number[], volume: number, toyCar: CarPart): FragmentGeometry =>
  ({ center, vertices, volume, toyCar, indices: [], exteriorIndexCount: 0 })

/** The casting keeps the origin of the whole car, so its dents stay where they are as pieces come off. */
function casting(toyCar: CarPart, volume: number, children?: readonly FragmentGeometry[]): FragmentGeometry {
  const hulls = [...toyCar.hulls!, ...toyCar.has ? wheelHulls : []]
  const parts = hulls.map(points => {
    const center = [0, 1, 2].map(axis => points.filter((_, i) => i % 3 === axis).reduce((sum, v) => sum + v, 0) / (points.length / 3))
    return loose(at(center), points.map((v, i) => v - center[i % 3]), 0, {})
  })
  return { ...loose(new Vector3(), hulls.flat(), volume, toyCar), parts, children }
}

const wheelShare = 0.045
const glassShare = 0.0012

const wheelPieces = wheels.centers.map((center, i) =>
  loose(at(center), wheelHulls[i].map((v, j) => v - center[j % 3]), wheelShare, { piece: 1 + i }))
const glassPieces = splinters.map(({ center, vertices }, i) => loose(at(center), vertices, glassShare, { piece: 6 + i }))
const whole = shell(0, stations.length - 1)
const castingShare = 1 - 4 * wheelShare - splinters.length * glassShare

/** In the order of the model's meshes: the casting, four wheels, the whole panes, then their splinters. */
export const toyCarPieces = [casting({ piece: 0, hulls: whole }, 1), ...wheelPieces, casting({ piece: 5, hulls: whole }, 1), ...glassPieces]

/**
 * The springs give first, then the roof caves in and its windows burst. The wheels come off once the roof
 * is down, and the floor folds at the station nearest to the tool.
 */
export function toyCarPattern({ head, point }: ToolContact): readonly FragmentGeometry[] {
  const hit = head === 'flat' ? 0 : point[0]
  const inner = stations.slice(1, -1)
  const crease = inner.reduce((best, x) => Math.abs(x - hit) < Math.abs(best - hit) ? x : best)
  const fold = stations.indexOf(crease)
  const random = (i: number, n: number) => Math.sin([997, 1511, 2203][n] * (i + 1) + 31 * hit)
  const halves = ([-1, 1] as const).map(side => {
    const hulls = side < 0 ? shell(0, fold) : shell(fold, stations.length - 1)
    const share = (side < 0 ? crease + width / 2 : width / 2 - crease) / width
    return casting({ hulls, half: { side, crease } }, castingShare * share)
  })
  const bare = casting({ hulls: whole }, castingShare, halves)
  const wheeled = casting({ hulls: whole, has: 'wheels' }, castingShare + 4 * wheelShare, [...wheelPieces.map((wheel, i) => {
    const out = Math.sign(wheel.center.z)
    const roll = 0.55 * random(i, 0)
    return { ...wheel, toyCar: { ...wheel.toyCar, pop: {
      speed: new Vector3(roll, 0.15, out * (1.7 + 0.25 * random(i, 1))),
      // It rolls the way it goes, and starts to tip over.
      spin: new Vector3(out * (2.2 + 1.8 * random(i, 2)), 0, -roll / wheels.radius),
    } } }
  }), bare])
  return [casting({ hulls: whole, has: 'glass and wheels' }, 1, [...glassPieces.map((pane, i) => {
    const [x, , z] = splinters[i].out
    const [a, b, c] = [0, 1, 2].map(n => random(i + 7, n))
    return { ...pane, toyCar: { ...pane.toyCar, pop: {
      speed: new Vector3(x, 0, z).multiplyScalar(1.15 + 0.5 * a).add(new Vector3(0.3 * b, 0.25 + 0.35 * c, 0.3 * a)),
      spin: new Vector3(b, c, a).multiplyScalar(7),
    } } }
  }), wheeled])]
}

const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value))

/** How close a point is to a narrow tool: 1 right under it, falling to 0 away from it. */
function nearness(dent: Dent, x: number, y: number, z: number, scale: number) {
  if (dent.head === 'flat') return 1
  const { tip, up, side } = dent
  const [dx, dy, dz] = [x - tip[0], y - tip[1], z - tip[2]]
  const rise = dx * up[0] + dy * up[1] + dz * up[2]
  const across = dx * side[0] + dy * side[1] + dz * side[2]
  const away2 = Math.max(0, dx * dx + dy * dy + dz * dz - rise * rise - across * across)
  const distance = dent.head === 'wedge' ? Math.hypot(across, Math.max(0, Math.sqrt(away2) - pressHeads.wedge.halfLength / scale))
    : Math.max(0, Math.hypot(across, Math.sqrt(away2)) - (dent.head === 'cylinder' ? pressHeads.cylinder.radius / scale : 0))
  return Math.exp(-((distance / 0.11) ** 2))
}

/**
 * Moves a point of the casting to where its dents have left it. Collisions and the model on screen both use
 * this. `near` holds how close each tool is, for hulls that sink as one.
 */
export function crushPoint(p: Vector3, { dents }: Crush, scale: number, half?: CarPart['half'], near?: readonly number[]) {
  for (let i = 0; i < dents.length; i++) {
    const dent = dents[i]
    const { up: [ux, uy, uz], top, base, depth: sunk } = dent
    const level = p.x * ux + p.y * uy + p.z * uz
    if (level <= base || !sunk) continue
    const share = clamp((level - base) / (top - base))
    const strain = sunk / (top - base)
    const flat = dent.head === 'flat'
    // Under a plate the roof buckles into the cabin first, and ends up lying on the seats. A narrow tool drags the rest of it down a little.
    const inner = flat ? Math.max(0, 1 - ((p.x + 0.075) / 0.32) ** 2 - (p.z / 0.2) ** 2 - (uy * uy < 0.5 ? (p.y / 0.2) ** 2 : 0)) : 0
    let drop = flat ? sunk * share * (1 + 0.75 * (0.96 - strain) * inner)
      : sunk * (0.78 * share * (near ? near[i] : nearness(dent, p.x, p.y, p.z, scale)) + 0.22 * Math.max(0, 2 * share - 1))
    if (flat) drop += 0.006 * strain * share * (1 + Math.sin(31 * p.x + 17 * p.z))
    // The pillars bow out.
    const wider = 0.12 * strain * Math.sin(Math.PI * share)
    p.x += (p.x - level * ux) * wider - ux * drop
    p.y += (p.y - level * uy) * (Math.abs(uy) > 0.7 ? 0 : wider) - uy * drop
    p.z += (p.z - level * uz) * wider - uz * drop
  }
  if (half) {
    // Most of a half slopes up to the crease, so that it lies on that slope and doesn't rock on the end of it.
    const support = 0.75 * (width / 2 - half.side * half.crease)
    p.y += sink * Math.max(0, 1 - Math.abs(p.x - half.crease) / support) * clamp(1 - (p.y - floor) / 0.28)
  }
  return p
}

/** How close each tool came to a hull. The cell under a narrow one sinks whole, or its corners would hold the tool up. */
function reached(points: readonly number[], { dents }: Crush, scale: number) {
  return dents.map(dent => {
    if (dent.head === 'flat') return 1
    const nearest = dent.tip.map((value, axis) => {
      const along = points.filter((_, i) => i % 3 === axis)
      return clamp(value, Math.min(...along), Math.max(...along))
    })
    return nearness(dent, nearest[0], nearest[1], nearest[2], scale)
  })
}

/** The collision hulls of a casting at its size, wheels included. */
function crushedHulls({ hulls, has, half }: CarPart, crush: Crush, scale: number) {
  const p = new Vector3()
  const bent = hulls!.map(points => {
    const near = reached(points, crush, scale)
    const shape = new Float32Array(points.length)
    for (let i = 0; i < shape.length; i += 3) crushPoint(p.fromArray(points, i), crush, scale, half, near).multiplyScalar(scale).toArray(shape, i)
    return shape
  })
  return has ? [...bent, ...wheelHulls.map(points => Float32Array.from(points, (v, i) => (i % 3 === 1 ? v + crush.sag : v) * scale))] : bent
}

const compound = (hulls: Float32Array[]) =>
  new Compound(hulls.map(points => new CollisionHull(points)), hulls.map(() => new Vector3()), hulls.map(() => new Quaternion()))

const untouched: Crush = { sag: 0, dents: [], spent: false }

export const toyCarCollider: Collider = size =>
  compound(crushedHulls({ hulls: whole, has: 'wheels' }, untouched, size.width / width))

/** Marks how far a casting is crushed. A restored one already has its collider. */
export function crushToyCar(piece: RigidFragment, crush: Crush, scale: number, restored = false) {
  const hulls = crushedHulls(piece.geometry.toyCar!, crush, scale)
  piece.crush = crush
  piece.points = Float32Array.from(hulls.flatMap(points => [...points]))
  if (restored) return
  piece.collider.setShape(compound(hulls))
  piece.body.recomputeMassPropertiesFromColliders()
}

/** The height along `up` that the bodywork folds down to. The stiff frame of the car stays as it is. */
function frameTop(up: Vector3, flat: boolean, half: boolean) {
  const [x, y, z] = up.toArray().map(Math.abs)
  if (x > y && x > z) return 0.5
  if (z > y) return 0.19
  if (up.y < 0) return 0.16
  return flat ? half ? 0 : belt : half ? -0.14 : -0.1
}

const reach = (dent: Dent) => (dent.top - dent.base) * (dent.head === 'flat' ? 0.83 : 0.9)

/** Lets the springs and the bodywork give under the force of one tick. `head` is the tool on it, if one touches it, with its `tip` in the world. */
function give({ piece, scale, head = 'flat', tip }: BrokenPiece & { readonly head?: PressHead; readonly tip?: Vector3 }, force: number) {
  const { geometry: { toyCar }, body, crush = untouched } = piece
  if (!toyCar?.hulls) return
  const { has, half } = toyCar
  const load = force / scale ** 2
  const turn = new Quaternion().copy(body.rotation()).invert()
  const up = new Vector3(0, 1, 0).applyQuaternion(turn)

  // The contact force flickers while the roof gives way, so the springs only come back slowly.
  const sprung = has && up.y > 0.7
  const target = sprung ? springTravel * Math.min(1, load / 300) : 0
  const sag = !has || Math.abs(target - crush.sag) < 2e-4 ? crush.sag : crush.sag + (target - crush.sag) * (target > crush.sag ? 0.2 : 0.03)

  const flat = head === 'flat'
  const base = frameTop(up, flat, !!half)
  let { dents, spent } = crush
  let dent = dents.at(-1)
  const strain = dent && !spent ? dent.depth / reach(dent) : 0
  const over = load - (half ? 900 : 260 + 340 * strain)
  // The bodywork only takes the load once the springs are down.
  if (over > 0 && (!sprung || sag > 0.8 * springTravel)) {
    const at = tip && force ? new Vector3().copy(tip).sub(body.translation()).applyQuaternion(turn).divideScalar(scale) : new Vector3()
    const moved = dent && at.clone().sub(new Vector3().fromArray(dent.tip)).projectOnPlane(up).length() > 0.07
    const fresh = !dent || dent.head !== head || up.dot(new Vector3().fromArray(dent.up)) < 0.95 || !flat && moved
      || dent.base > base + 0.01 && dent.depth >= reach(dent)
    if (fresh) {
      const points = piece.points ?? crushedHulls(toyCar, crush, scale).reduce((all, hull) => Float32Array.from([...all, ...hull]), new Float32Array())
      let highest = -Infinity
      for (let i = 0; i < points.length; i += 3) highest = Math.max(highest, (points[i] * up.x + points[i + 1] * up.y + points[i + 2] * up.z) / scale)
      const top = flat ? highest : Math.min(highest, at.dot(up))
      dent = {
        head, tip: at.toArray(), up: up.toArray(), side: new Vector3(1, 0, 0).applyQuaternion(turn).toArray(), top, base: Math.min(base, top - 0.002), depth: 0,
      }
      dents = [...dents, dent]
    }
    // Sheet metal gives faster the harder it is pushed.
    const next = { ...dent!, depth: Math.min(reach(dent!), dent!.depth + Math.min(1, over / 2200) * fixedStep / scale) }
    spent = next.depth >= reach(next)
    if (fresh || next.depth > dent!.depth) dents = [...dents.slice(0, -1), next]
  }
  // A new collider loses its contacts, so one that is held down has to keep the one it has.
  if (sag !== crush.sag || dents !== crush.dents || spent !== crush.spent) crushToyCar(piece, { sag, dents, spent }, scale)
}

export const toyCarFracture: FracturePolicy = {
  give,
  splitForce({ piece: { geometry: { toyCar, children }, crush, body }, scale }) {
    if (!children || !crush) return
    // The windows burst as soon as the roof moves.
    if (toyCar!.has === 'glass and wheels') return crush.spent || crush.dents.some(({ depth }) => depth > 0.004) ? -1 : undefined
    if (!crush.spent) return
    if (toyCar!.has) return 900
    // It has to lie on something before its floor can fold.
    return body.linvel().y > -0.45 * Math.sqrt(scale) ? 1400 : undefined
  },
  afterSplit(world, { piece, scale }, parts) {
    const crush = piece.crush ?? untouched
    const turn = new Quaternion().copy(parts[0].body.rotation())
    for (const part of parts) {
      const { toyCar } = part.geometry
      if (toyCar!.hulls) crushToyCar(part, { ...crush, spent: false }, scale)
      // Its wheels were up in their arches.
      else if (piece.geometry.toyCar!.has === 'wheels') {
        part.body.setTranslation(new Vector3(0, crush.sag * scale, 0).applyQuaternion(turn).add(part.body.translation()), true)
      }
    }
    const crease = parts[0].geometry.toyCar!.half?.crease
    if (crease !== undefined) hinge(world, parts, [-0.15, 0.15].map(z => new Vector3(crease, floor + sink, z)), scale)
    return undefined
  },
}
