import { Compound, type Shape } from '@dimforge/rapier3d-compat'
import { Matrix4, Quaternion, Vector3 } from 'three'
import { headBorder, pressHeads, ramRadius, type PressHead } from '../simulation/pressHeads'
import { CollisionHull } from './CollisionHull'
import type { ToolContact } from './contactFracture'
import type { FragmentGeometry } from './cuboidFracture'
import { randomSequence, splitSolid, trimSolid } from './curvedFracture'
import type { FracturePolicy } from './fracturePolicy'

type Size = { width: number; height: number; depth: number }
/** The most marks a bar can carry. The last one breaks it. */
export const soapMarks = 4
export const soapSize = Object.freeze({ width: 0.96, height: 0.34, depth: 0.62 })

/** Milled soap flows at about 390 kPa. One unit is 10 cm, so this is newtons per square unit. */
const flow = 3900
/** A narrow tool has to push the soap around it aside, which takes about three times that. */
const indentation = 3 * flow

/** What one tool pressed into the bar, in the frame of the normal size. */
export interface Dent {
  readonly head: PressHead
  /** The tool's lowest point. */
  readonly tip: readonly [number, number, number]
  readonly rotation: ToolContact['rotation']
  /** The bar's scale at the time. The mark keeps its share of the bar when the bar is resized. */
  readonly scale: number
}
/** Flattening along the press, standing on the same base. */
export interface Squash { readonly up: readonly number[]; readonly base: number; readonly share: number }

/** How deep each head goes before the bar cracks through, as a share of its height, and how fast. */
const limits = {
  flat: { depth: 0.07, speed: 0.1 }, cylinder: { depth: 0.14, speed: 0.15 },
  wedge: { depth: 0.27, speed: 0.28 }, point: { depth: 0.42, speed: 0.4 },
}

/** A bar with eased edges from any convex outline, given anticlockwise from above as distances to the sides. */
function solid({ height }: Size, outline: (inset: number) => (readonly [number, number])[]): FragmentGeometry {
  const points = ([[-height / 2, 0.045], [-height / 2 + 0.07, 0], [height / 2 - 0.07, 0], [height / 2, 0.045]] as const)
    .flatMap(([y, inset]) => outline(inset).map(([x, z]) => new Vector3(x, y, z)))
  const n = points.length / 4
  const indices: number[] = []
  for (let r = 0; r < 3; r++) for (let i = 0; i < n; i++) {
    const [a, b] = [r * n + i, r * n + (i + 1) % n]
    indices.push(a, a + n, b, b, a + n, b + n)
  }
  for (let i = 1; i < n - 1; i++) indices.push(0, i, i + 1, 3 * n, 3 * n + i + 1, 3 * n + i)
  let volume = 0
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [points[indices[i]], points[indices[i + 1]], points[indices[i + 2]]]
    volume += a.dot(new Vector3().crossVectors(b, c)) / 6
  }
  return { center: { x: 0, y: 0, z: 0 }, volume, indices, exteriorIndexCount: indices.length, vertices: points.flatMap(p => p.toArray()) }
}

/** The bar as one convex cell. Eight points round its outline: more leave its pieces rocking, see `weld`. */
export function soapBar(size: Size) {
  const corner = 0.13
  return solid(size, inset => Array.from({ length: 8 }, (_, i) => {
    // Drawn out so that the flats, not the corners' circle, reach the sides.
    const [c, s] = [Math.cos, Math.sin].map(f => f((i + 0.5) * Math.PI / 4) / Math.cos(Math.PI / 8))
    return [Math.sign(c) * (size.width / 2 - corner - inset) + c * corner, Math.sign(s) * (size.depth / 2 - corner - inset) + s * corner]
  }))
}

/** The same bar as two crossed slabs. Each rests on four corners, so bars stand in a stack. */
function crossed(size: Size) {
  return [[0, 0.08], [0.08, 0]].map(([x, z]) => solid(size, inset =>
    [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([a, b]) => [a * (size.width / 2 - x - inset), b * (size.depth / 2 - z - inset)] as const)))
}

function axes({ rotation }: Pick<Dent, 'rotation'>) {
  const turn = new Quaternion().fromArray(rotation)
  return {
    across: new Vector3(1, 0, 0).applyQuaternion(turn), up: new Vector3(0, 1, 0).applyQuaternion(turn),
    along: new Vector3(0, 0, 1).applyQuaternion(turn),
  }
}

function range({ vertices: v, center }: FragmentGeometry, axis: Vector3) {
  let [min, max] = [Infinity, -Infinity]
  const offset = axis.dot(center as Vector3)
  for (let i = 0; i < v.length; i += 3) {
    const at = v[i] * axis.x + v[i + 1] * axis.y + v[i + 2] * axis.z + offset
    if (at < min) min = at
    if (at > max) max = at
  }
  return { min, max, length: max - min }
}

function below(cell: FragmentGeometry, normal: Vector3, distance: number): FragmentGeometry[] {
  const { min, max } = range(cell, normal)
  if (max <= distance) return [cell]
  return min > distance - 0.002 ? [] : [trimSolid(cell, normal, distance)]
}

/** Tangent planes around the tool, with clearance for its rounded edge. */
function walls(dent: Dent) {
  if (dent.head === 'flat') return []
  const { across, along, up } = axes(dent)
  const { head, scale } = dent
  const tip = vector(dent.tip)
  const plane = (normal: Vector3, offset: number) => {
    normal.normalize()
    return { normal, distance: normal.dot(tip) + (offset + headBorder) / scale }
  }
  if (head === 'wedge') {
    const { halfWidth, length, halfLength } = pressHeads.wedge
    return [1, -1].flatMap(sign => [
      plane(across.clone().multiplyScalar(sign).addScaledVector(up, -halfWidth / length), 0),
      plane(along.clone().multiplyScalar(sign), halfLength),
    ])
  }
  const slope = head === 'point' ? ramRadius / pressHeads.point.length : 0
  return Array.from({ length: 8 }, (_, i) => {
    const angle = i * Math.PI / 4
    const normal = across.clone().multiplyScalar(Math.cos(angle)).addScaledVector(along, Math.sin(angle))
    return plane(normal.addScaledVector(up, -slope), head === 'cylinder' ? ramRadius : 0)
  })
}

/** Clip to the tool, optionally keeping the surrounding soap for the collider.
 * Fracture cuts reject small slivers, but even a shallow mark needs a tip. */
function underTool(cell: FragmentGeometry, planes: ReturnType<typeof walls>, outside?: FragmentGeometry[]) {
  let plug: FragmentGeometry | undefined = cell
  for (const { normal, distance } of planes) {
    if (!plug) break
    outside?.push(...below(plug, normal.clone().negate(), -distance))
    plug = below(plug, normal, distance)[0]
  }
  return plug
}

function dented(cells: FragmentGeometry[], dents: readonly Dent[]) {
  for (const dent of dents) {
    const { up } = axes(dent)
    const level = up.dot(vector(dent.tip))
    const planes = walls(dent)
    cells = cells.flatMap(cell => {
      if (range(cell, up).max <= level) return [cell]
      const outside: FragmentGeometry[] = []
      const plug = underTool(cell, planes, outside)
      return plug ? [...outside, ...below(plug, up, level)] : [cell]
    })
  }
  return cells
}

/** The bar with its dents, at its placed size. */
export function soapCollider(size: Size, dents: readonly Dent[] = []): Shape {
  const scale = size.width / soapSize.width
  const cells = dented(crossed(soapSize), dents)
  const hull = (cell: FragmentGeometry) => new CollisionHull(Float32Array.from(cell.vertices, v => v * scale))
  return new Compound(cells.map(hull), cells.map(({ center: { x, y, z } }) => ({ x: x * scale, y: y * scale, z: z * scale })),
    cells.map(() => ({ x: 0, y: 0, z: 0, w: 1 })))
}

/** The force, in newtons, that drives a head this deep into a bar of any size. Depths are at the placed size. */
function resistance(head: PressHead, depth: number, face: number) {
  switch (head) {
    case 'flat': return flow * face
    case 'cylinder': return indentation * Math.PI * ramRadius ** 2 * (1 + depth / ramRadius)
    case 'wedge': {
      const { halfWidth, halfLength, length } = pressHeads.wedge
      return indentation * 2 * halfLength * 2 * depth * halfWidth / length
    }
    case 'point': return indentation * Math.PI * (depth * pressHeads.point.radius / pressHeads.point.length) ** 2
  }
}

const vector = (values: readonly number[]) => new Vector3().fromArray(values)

/** What the tools have pressed into a bar that is still whole. */
export class Soap {
  dents: readonly Dent[] = []

  /**
   * Presses a tool into the bar with its real force. If the tool sinks in, returns how far that takes the
   * bar towards cracking, up to 1, the marks it will have by then, and the point on the underside where
   * its cracks open.
   */
  press(size: Size, contact: ToolContact, force: number, dt: number) {
    const scale = size.width / soapSize.width
    const { head, rotation } = contact
    const { up } = axes(contact)
    const bar = soapBar(soapSize)
    const tip = contact.tip ?? contact.point
    const tool = vector(tip)
    // The same tool in the same place goes on where it stopped.
    const previous = this.dents.at(-1)
    const same = previous && previous.head === head && previous.scale === scale
      && Math.abs(new Quaternion().fromArray(previous.rotation).dot(new Quaternion().fromArray(rotation))) > 0.985
      && (head === 'flat' || vector(previous.tip).sub(tool).projectOnPlane(up).length() * scale < headBorder)
    const before = same ? this.dents.slice(0, -1) : this.dents
    const planes = walls({ head, rotation, tip, scale })
    let top = -Infinity
    for (const cell of dented([bar], before)) {
      const under = underTool(cell, planes)
      if (under) top = Math.max(top, range(under, up).max)
    }
    if (top === -Infinity) return
    const depth = same ? top - up.dot(vector(previous.tip)) : 0
    // Project the three pairs of faces onto the plate. Turning about the ram leaves this area unchanged.
    const { width, height: h, depth: d } = size
    const face = Math.abs(up.x) * h * d + Math.abs(up.y) * width * d + Math.abs(up.z) * width * h
    if (force < resistance(head, depth * scale, face)) return
    const next = Math.min(depth + limits[head].speed * dt / scale, top - up.dot(tool) + 0.004 / scale)
    if (next <= depth) return
    // Keep a continuing mark anchored despite small lateral motion of a resting bar.
    const anchor = same && head !== 'flat' ? vector(previous.tip) : tool
    const at = (depth: number): Dent => ({
      head, rotation: same ? previous.rotation : rotation, scale,
      tip: anchor.clone().addScaledVector(up, top - depth - up.dot(anchor)).toArray(),
    })
    this.dents = [...before, at(next)]
    const { min, length: height } = range(bar, up)
    const foot = tool.clone().addScaledVector(up, min - up.dot(tool)).toArray()
    // A bar with this many marks has nothing left to hold it together.
    if (this.dents.length === soapMarks) return { share: 1, last: this.dents, foot }
    const limit = limits[head].depth * height
    return { share: Math.min(1, next / limit), last: [...before, at(limit)], foot }
  }
}

/** Whether the last mark has moved away from where the cracks were worked out for. */
export function strays(planned: readonly Dent[], dents: readonly Dent[]) {
  return planned.length !== dents.length || vector(planned.at(-1)!.tip).distanceTo(vector(dents.at(-1)!.tip)) > 0.03
}

/** The plate spreads a broken bar over several ticks before the next tear.
 * The next generation already includes this deformation, in the unscaled bar frame. */
export const soapFlowSeconds = 0.1

export function soapFlow(cell: FragmentGeometry, scale: number, seconds: number) {
  const step = cell.children![0].soap!.squash.at(-1)!
  const up = vector(step.up)
  const share = 1 - (1 - step.share) * seconds / soapFlowSeconds
  const wide = 1 / Math.sqrt(share)
  const center = new Vector3().copy(cell.center)
  const offset = center.clone().multiplyScalar(wide - 1)
    .addScaledVector(up, (share - wide) * center.dot(up) + (1 - share) * step.base * scale)
  // Stretch along the local tool axis and equally in both transverse directions.
  const rotation = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), up)
  return new Matrix4().makeRotationFromQuaternion(rotation).scale(new Vector3(wide, share, wide))
    .multiply(new Matrix4().makeRotationFromQuaternion(rotation.invert())).setPosition(offset)
}

/** Flattens a cell along the press without changing its volume. */
function flattened(cell: FragmentGeometry, up: Vector3, base: number, share: number): FragmentGeometry {
  const wide = 1 / Math.sqrt(share)
  const map = (p: Vector3, origin: number) => {
    const height = p.dot(up)
    return p.multiplyScalar(wide).addScaledVector(up, (height - origin) * share + origin - height * wide)
  }
  const middle = new Vector3().copy(cell.center as Vector3)
  return {
    ...cell, center: map(middle, base),
    vertices: Array.from({ length: cell.vertices.length / 3 }, (_, i) => map(new Vector3().fromArray(cell.vertices, i * 3), 0).toArray()).flat(),
  }
}

/** The cracks one tool drives through a bar that it has dented. */
export function soapPattern(dents: readonly Dent[]): readonly FragmentGeometry[] {
  const dent = dents.at(-1)!
  const { head, scale } = dent
  const { up, across } = axes(dent)
  const tip = vector(dent.tip)
  const random = randomSequence([...dent.tip, ...dent.rotation, scale].reduce((state, v) => Math.imul(state ^ Math.round(v * 1000), 16777619), 7) >>> 0)
  const jitter = (reach: number) => (random() - 0.5) * 2 * reach
  const bar = soapBar(soapSize)
  // Cracks take the shortest way out, so they run across the longest side the tool can see.
  const sides = [new Vector3(1, 0, 0), new Vector3(0, 0, 1), new Vector3(0, 1, 0)]
    .map(axis => axis.addScaledVector(up, -axis.dot(up))).filter(axis => axis.length() > 0.5).map(axis => axis.normalize())
    .sort((a, b) => range(bar, b).length - range(bar, a).length)
  const long = sides[0]
  const short = new Vector3().crossVectors(up, long)
  const { min: base, max: top, length: height } = range(bar, up)
  const radius = ramRadius / scale

  const cut = (cells: FragmentGeometry[], normal: Vector3, distance: number) => cells.flatMap(cell => splitSolid(cell, normal, distance) ?? [cell])
  /** A crack through two points, given across the bar and up it. */
  function crack(axis: Vector3, side: Vector3, high: number, low: number) {
    const normal = axis.clone().multiplyScalar(top - base).addScaledVector(up, low - high).normalize()
      .addScaledVector(side, jitter(0.09)).normalize()
    const through = tip.clone().addScaledVector(up, top - tip.dot(up)).addScaledVector(axis, high)
    return { normal, distance: normal.dot(through) }
  }

  // Pressed on, a piece breaks in two and smears flatter, down to thin flakes.
  function crumble(source: FragmentGeometry, levels: number, squash: readonly Squash[] = []): FragmentGeometry {
    const cell = { ...source, soap: { dents, squash } }
    const { min, length: tall } = range(cell, up)
    const [a, b] = [range(cell, long).length, range(cell, short).length]
    if (tall < 0.035 || levels <= 0) return cell
    const share = 0.74
    const axis = tall > 1.5 * Math.max(a, b) ? up : a > b ? long : short
    const normal = axis.clone().addScaledVector(up, axis === up ? 0 : jitter(0.8)).addScaledVector(long, jitter(0.45)).addScaledVector(short, jitter(0.45)).normalize()
    const halves = cell.volume > 0.0011 ? splitSolid(cell, normal, normal.dot(cell.center as Vector3) + jitter(0.12) * Math.min(a, b)) : undefined
    const steps = [...squash, { up: up.toArray(), base: min, share }]
    return { ...cell, children: (halves ?? [cell]).map(part => crumble(flattened(part, up, min, share), levels - 1, steps)) }
  }

  let cells: FragmentGeometry[] = [bar]
  if (head === 'wedge') {
    const main = crack(across, new Vector3().crossVectors(up, across), 0, jitter(0.05))
    cells = cut(cells, main.normal, main.distance)
    // The edge pries slabs off the lips of the notch.
    const notch = (top - tip.dot(up)) * pressHeads.wedge.halfWidth / pressHeads.wedge.length
    cells = cells.flatMap(half => {
      const side = Math.sign(half.center.x * across.x + half.center.y * across.y + half.center.z * across.z - across.dot(tip))
      const reach = notch + 0.045 + 0.035 * random()
      const lip = crack(across.clone().multiplyScalar(side), up.clone().cross(across), reach, reach * (0.1 + 0.25 * random()) - 0.05)
      const parts = splitSolid(half, lip.normal, lip.distance)
      if (!parts) return [half]
      const slab = crack(up.clone().cross(across), across, jitter(0.12), jitter(0.12))
      return [parts[1], ...cut([parts[0]], slab.normal, slab.distance)]
    })
  } else if (head === 'point') {
    const main = crack(long, short, 0, jitter(0.06))
    const [one, two] = [splitSolid(bar, main.normal, main.distance)].flatMap(parts => parts ?? [bar])
    const side = crack(short, long, 0, jitter(0.08))
    cells = two ? [one, ...cut([two], side.normal, side.distance)] : [one]
  } else if (head === 'cylinder') {
    // The punch drives a wedge of soap down between two blocks.
    const planes = [1, -1].map(side => crack(long.clone().multiplyScalar(side), short, radius * (0.88 + 0.1 * random()), radius * (0.15 + 0.45 * random())))
    let middle: FragmentGeometry[] = [bar]
    const blocks: FragmentGeometry[] = []
    for (const { normal, distance } of planes) {
      middle = middle.flatMap(cell => {
        const parts = splitSolid(cell, normal, distance)
        if (parts) blocks.push(parts[1])
        return parts ? [parts[0]] : [cell]
      })
    }
    for (const side of [1, -1]) {
      const { normal, distance } = crack(short.clone().multiplyScalar(side), long, radius * 0.95, radius * (0.75 + 0.4 * random()))
      middle = cut(middle, normal, distance)
    }
    cells = [...blocks, ...middle]
  } else {
    const { min, length } = range(bar, long)
    const count = Math.max(1, Math.round(length / 0.42))
    for (let i = 1; i <= count; i++) {
      const at = min + length * (i + jitter(0.16)) / (count + 1) - tip.dot(long)
      const { normal, distance } = crack(long, short, at, at + jitter(0.07))
      cells = cut(cells, normal, distance)
    }
    // Both ends spall off along their rounded edges.
    for (const side of [1, -1]) {
      const end = range(bar, long.clone().multiplyScalar(side)).max - tip.dot(long) * side
      const { normal, distance } = crack(long.clone().multiplyScalar(side), short, end - 0.05 - 0.03 * random(), end - 0.13 - 0.05 * random())
      cells = cut(cells, normal, distance)
    }
  }
  // Whatever the dents took off the top is gone from the pieces too.
  for (const { rotation, tip: at, head: tool } of dents) if (tool === 'flat') {
    const { up: axis } = axes({ rotation })
    cells = cells.flatMap(cell => below(cell, axis, axis.dot(new Vector3().fromArray(at))))
  }
  if (head === 'cylinder') cells = cells.flatMap(cell => {
    const under = new Vector3().copy(cell.center as Vector3).sub(tip).projectOnPlane(up).length() < radius * 0.8
    return under ? below(cell, up, tip.dot(up)) : [cell]
  })
  return cells.map(cell => crumble(cell, 4))
}

const area = new WeakMap<FragmentGeometry, number>()

export const soapFracture: FracturePolicy = {
  // A piece gives way once the load on it passes the pressure at which soap flows.
  splitForce({ piece: { geometry }, head, scale }) {
    let face = area.get(geometry)
    if (face === undefined) {
      const up = new Vector3().fromArray(geometry.soap?.squash.at(-1)?.up ?? [0, 1, 0])
      const x = Math.abs(up.x) > 0.7 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)
      const side = x.addScaledVector(up, -x.dot(up)).normalize()
      area.set(geometry, face = 0.7 * range(geometry, side).length * range(geometry, new Vector3().crossVectors(up, side)).length)
    }
    // The flanks of a cone push large pieces aside. Only what is small enough to be caught gets crushed.
    if (head === 'point' && geometry.volume > 0.01) return undefined
    // splitShard applies the placement scale to a normal-size threshold.
    return flow * face / scale ** 2
  },
}
