import type { World } from '@dimforge/rapier3d-compat'
import { Matrix4, Quaternion, Vector3 } from 'three'
import bundle from '../assets/models/crayons.json'
import { pressHeads, type PressHead } from '../simulation/pressHeads'
import { CollisionHull } from './CollisionHull'
import type { Collider } from './colliders'
import { scaleFragment, type FragmentGeometry } from './cuboidFracture'
import { randomSequence } from './curvedFracture'
import type { FracturePolicy } from './fracturePolicy'
import type { RigidFragment } from './fracturePhysics'

const [width, height, depth] = bundle.size
export const crayonSize = Object.freeze({ width, height, depth })
export const crayonRadius = bundle.cells[0].vertices[2]
export const crayonEnd = -bundle.cells[0].vertices[0]
// The Blender contact hull has ten vertices per ring, from tail to tip.
const shoulder = bundle.cells[0].vertices[10 * 3]
export const waxColors = bundle.cells.map(cell => cell.wax)

// Distances along the original stick, before scaling. This is also the entire
// save record for a cut, so a loose end can roll and be cut again on another axis.
export interface CrayonPart {
  stick: number
  lo: number
  hi: number
  pressed?: { roll: number; thickness: number; seed: number }
}

export function radiusAt(x: number) {
  return crayonRadius * (1 - .71 * Math.max(0, (x - shoulder) / (crayonEnd - shoulder)))
}

export function crayonCell(part: CrayonPart, scale: number): FragmentGeometry {
  const { stick, lo, hi, pressed } = part
  const center = new Vector3().fromArray(bundle.cells[stick].center)
  const middle = (lo + hi) / 2
  center.x += middle
  const vertices: number[] = []
  if (pressed) {
    const c = Math.cos(pressed.roll), s = Math.sin(pressed.roll)
    // A flat, inset contact face keeps the torn lips from hooking adjacent flakes.
    for (let i = 0; i < 8; i++) {
      const angle = (i + .5) * Math.PI / 4
      const x = (hi - lo) * .49 * Math.cos(angle)
      const z = crayonRadius * .94 * Math.sin(angle)
      for (const y of [-pressed.thickness, pressed.thickness]) {
        vertices.push(x, c * y - s * z, s * y + c * z)
      }
    }
  } else {
    const rings = lo < shoulder && hi > shoulder ? [lo, shoulder, hi] : [lo, hi]
    for (const x of rings) for (let i = 0; i < 10; i++) {
      const angle = Math.PI * i / 5
      vertices.push(x - middle, radiusAt(x) * Math.sin(angle), radiusAt(x) * Math.cos(angle))
    }
  }
  // Integrate the tapered tip as a frustum. Flattening redistributes the same mass.
  const taper = Math.max(lo, shoulder)
  const a = radiusAt(taper), b = radiusAt(hi)
  const volume = Math.PI * (Math.max(0, Math.min(hi, shoulder) - lo) * crayonRadius ** 2
    + Math.max(0, hi - taper) * (a * a + a * b + b * b) / 3)
  return scaleFragment({ crayon: part, center, vertices, volume, indices: [], exteriorIndexCount: 0 }, scale)
}

export const crayonPieces = bundle.cells.map((_, stick) => crayonCell({ stick, lo: -crayonEnd, hi: crayonEnd }, 1))
const hull = bundle.cells.flatMap(({ center, vertices }) => vertices.map((v, i) => v + center[i % 3]))
export const crayonCollider: Collider = size =>
  new CollisionHull(Float32Array.from(hull, value => value * size.width / width))

// Intersect the live stick axis with the tool's footprint in the bed plane.
// The tip projects onto a point, the blade onto an edge, the piston onto a disk.
function contactSpan(shard: RigidFragment, tip: Vector3, head: PressHead, scale: number) {
  const { lo, hi } = shard.geometry.crayon!
  const axis = new Vector3(1, 0, 0).applyQuaternion(shard.body.rotation()).multiplyScalar(scale)
  const p = new Vector3().copy(shard.body.translation()).sub(tip)
  const mid = (lo + hi) / 2
  let left = lo, right = hi
  function clip(offset: number, along: number, radius: number) {
    if (Math.abs(along) < 1e-6) {
      if (Math.abs(offset) > radius) left = Infinity
      return
    }
    const at = mid - offset / along
    const reach = radius / Math.abs(along)
    left = Math.max(left, at - reach)
    right = Math.min(right, at + reach)
  }
  if (head === 'flat' || head === 'wedge') {
    const [x, z] = pressHeads[head].footprint
    clip(p.x, axis.x, head === 'flat' ? x : .026 * scale)
    clip(p.z, axis.z, z + crayonRadius * scale)
  } else {
    const speed = Math.max(.00001, Math.hypot(axis.x, axis.z))
    const across = (p.x * axis.z - p.z * axis.x) / speed
    const radius = (head === 'cylinder' ? pressHeads.cylinder.radius : .032 * scale) + crayonRadius * scale
    if (Math.abs(across) > radius) return
    const reach = Math.sqrt(radius ** 2 - across ** 2) * (head === 'point' ? .43 : .86)
    clip((p.x * axis.x + p.z * axis.z) / speed, speed, reach)
  }
  return right > left ? { left, right } : undefined
}

// Only material still trapped between the head and its support spreads.
// Work in the plane where this piece was pinched, even if it has rolled.
export const waxFlowSeconds = .075
export function waxFlow(part: CrayonPart, seconds: number) {
  const { roll } = part.pressed!
  const t = seconds / waxFlowSeconds
  // Wax displaced vertically escapes mostly across the barrel. Keep
  // the volume constant throughout the stroke, including partial presses.
  const length = 1 + .11 * t
  const spread = 1 + .65 * t
  return new Matrix4().makeRotationX(roll).scale(new Vector3(length, 1 / (length * spread), spread))
    .multiply(new Matrix4().makeRotationX(-roll))
}

// Under the plate, a crayon bridges others in the pile. At each contact,
// measure the bending moment of the forces on either side of that section.
// Directly opposed contacts give compression instead of a bending load.
function bendingSite(world: World, shard: RigidFragment, scale: number) {
  const loads: { x: number; force: number }[] = []
  world.contactPairsWith(shard.collider, other => {
    world.contactPair(shard.collider, other, (manifold, flipped) => {
      const vertical = manifold.normal().y * (flipped ? -1 : 1)
      for (let i = 0; i < manifold.numContacts(); i++) {
        const force = vertical * manifold.contactImpulse(i)
        const point = flipped ? manifold.localContactPoint2(i) : manifold.localContactPoint1(i)
        if (force && point) loads.push({ x: point.x / scale, force })
      }
    })
  })
  let best = 0, site: number | undefined
  for (const { x } of loads) {
    let left = 0, right = 0
    for (const load of loads) {
      if (load.x < x) left += (x - load.x) * load.force
      else right += (load.x - x) * load.force
    }
    const moment = left * right > 0 ? Math.min(Math.abs(left), Math.abs(right)) : 0
    if (moment > best) {
      best = moment
      site = x
    }
  }
  return site
}

export function breakCrayon(world: World, shard: RigidFragment, tip: Vector3, head: PressHead, scale: number) {
  const { stick, lo, hi } = shard.geometry.crayon!
  const span = contactSpan(shard, tip, head, scale)
  if (!span) return
  const random = randomSequence(Math.imul(stick + 1, 2654435761) ^ Math.round(lo * 10000 + hi * 734))
  const up = new Vector3(0, 1, 0).applyQuaternion(new Quaternion().copy(shard.body.rotation()).invert())
  const roll = Math.atan2(up.z, up.y)
  const parts: FragmentGeometry[] = []
  const stub = (lo: number, hi: number) => parts.push(crayonCell({ stick, lo, hi }, scale))
  let { left, right } = span
  const length = right - left
  if (head === 'flat' && length > .82) {
    // Uneven support between rows breaks the long beam first. Only the
    // sections that keep carrying the plate will be mashed on later ticks.
    const support = bendingSite(world, shard, scale)
    const weakSpot = left + length * (.23 + .54 * random())
    const crack = support === undefined ? weakSpot
      : Math.max(left + .22, Math.min(right - .22, (lo + hi) / 2 + support))
    stub(lo, crack)
    stub(crack, hi)
    return parts
  }
  const minimum = .083
  if (left - lo < minimum) left = lo
  if (hi - right < minimum) right = hi
  if (right - left < .037) return
  if (left > lo) stub(lo, left)
  if (right < hi) stub(right, hi)
  const count = Math.max(parts.length ? 1 : 2, Math.round((right - left) / (.27 + .21 * random())))
  for (let i = 0; i < count; i++) {
    const step = (right - left) / (count - i)
    const next = i === count - 1 ? right : left + step * (.47 + .99 * random())
    const thickness = crayonRadius * (.4 + random() * .18)
    const pressed = { roll, thickness, seed: Math.floor(random() * 2 ** 32) }
    parts.push(crayonCell({ stick, lo: left, hi: next, pressed }, scale))
    left = next
  }
  return parts
}

export const crayonFracture: FracturePolicy = {
  afterSplit(_world, _broken, parts) {
    // Uneven torn edges twist the two ends apart. Keep the sideways
    // impulses equal and opposite, allowing the shorter end to move more.
    const [first, second] = parts
    if (!second || first.geometry.crayon!.pressed || second.geometry.crayon!.pressed) return
    const a = first.body, b = second.body
    const axis = new Vector3(1, 0, 0).applyQuaternion(a.rotation())
    const side = axis.cross(new Vector3(0, 1, 0))
    const { hi, stick } = first.geometry.crayon!
    const impulse = side.multiplyScalar(Math.sin(hi * 27 + stick * 1.8) * .75 * Math.min(a.mass(), b.mass()))
    const at = new Vector3().copy(a.translation()).lerp(b.translation(), a.mass() / (a.mass() + b.mass()))
    a.applyImpulseAtPoint(impulse, at, true)
    b.applyImpulseAtPoint(impulse.negate(), at, true)
    return undefined
  },
}
