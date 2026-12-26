import type { RigidBody, World } from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import type { ToolContact } from './contactFracture'
import { fragmentHullScale, type FragmentGeometry } from './cuboidFracture'
import { cutPlanes } from './curvedFracture'
import type { RigidFragment } from './fracturePhysics'
import type { WorkpieceDefinition } from './workpieceDefinitions'

type Size = WorkpieceDefinition['dimensions']
/** Where the stalk's end lies from its root, as a unit vector in the fruit's frame. */
export type StalkDirection = readonly [number, number, number]

/** Where the stalk leaves the core. */
export const stalkRoot = ({ width, height }: Size) => new Vector3(-0.026 * width, 0.295 * height, 0)
const stalkEnd = ({ width, height }: Size) => new Vector3(-0.099 * width, 0.497 * height, 0)

const upright = new Quaternion()

/** Bends points of the straight stalk, and turns their normals along. The lower part takes the curve. */
export function stalkBender(size: Size, direction: StalkDirection) {
  const root = stalkRoot(size)
  const along = stalkEnd(size).sub(root)
  const length = along.length()
  along.normalize()
  const full = new Quaternion().setFromUnitVectors(along, new Vector3().fromArray(direction))
  const turn = new Quaternion()
  return (point: Vector3, normal?: Vector3) => {
    const t = Math.min(1, Math.max(0, point.sub(root).dot(along) / length / 0.6))
    turn.slerpQuaternions(upright, full, t * t * (3 - 2 * t))
    point.applyQuaternion(turn).add(root)
    normal?.applyQuaternion(turn)
  }
}

const holders = new WeakMap<FragmentGeometry, boolean>()

/** Whether a piece of the broken fruit carries the stalk. */
function holdsStalk(cell: FragmentGeometry, size: Size) {
  let holds = holders.get(cell)
  if (holds === undefined) {
    const root = stalkRoot(size)
    holders.set(cell, holds = cutPlanes(cell).every(plane => plane.distanceToPoint(root) <= 0))
  }
  return holds
}

const thickness = 0.011
// Any lower, and it would sink into the fruit's shoulder.
const flattest = 0.3

/** Pushes the stalk out of whatever has moved into it. It stays where it was pushed. */
function pushStalk(
  world: World, body: RigidBody, pieces: readonly RigidFragment[] | undefined, cell: FragmentGeometry | undefined,
  size: Size, direction: StalkDirection | undefined,
): StalkDirection | undefined {
  // Folded over, it is held down.
  if (direction && direction[1] <= flattest) return direction
  const root = stalkRoot(size)
  const end = stalkEnd(size)
  const length = end.distanceTo(root)
  const radius = thickness * size.width / 0.76
  const position = new Vector3().copy(body.translation())
  const rotation = new Quaternion().copy(body.rotation())
  const inverse = rotation.clone().invert()
  const aim = direction ? new Vector3().fromArray(direction) : end.clone().sub(root).normalize()
  const own = pieces && new Set(pieces.map(({ collider }) => collider.handle))
  const point = new Vector3()
  let moved = false
  for (let pass = 0; pass < 4; pass++) {
    const bend = stalkBender(size, aim.toArray())
    let touched = false
    for (const share of [1, 0.75, 0.5]) {
      bend(point.lerpVectors(root, end, share))
      if (cell) point.sub(cell.center).multiplyScalar(fragmentHullScale)
      point.applyQuaternion(rotation).add(position)
      const hit = world.projectPoint(point, false, undefined, undefined, undefined, body, own && (({ handle }) => !own.has(handle)))
      if (!hit) continue
      const out = new Vector3().copy(hit.point).sub(point)
      const distance = out.length()
      if (!hit.isInside && distance >= radius || distance < 1e-6) continue
      out.multiplyScalar((hit.isInside ? distance + radius : distance - radius) / distance).applyQuaternion(inverse)
      aim.multiplyScalar(length).add(out).normalize()
      if (aim.y < flattest) {
        const level = Math.hypot(aim.x, aim.z) || 1
        const reach = Math.sqrt(1 - flattest ** 2) / level
        aim.set(aim.x * reach, flattest, aim.z * reach)
      }
      touched = true
      break
    }
    if (!touched) break
    moved = true
  }
  if (!moved || direction && aim.distanceTo(new Vector3().fromArray(direction)) < 1e-4) return direction
  return aim.toArray()
}

/** What an apple goes through besides its fracture. */
export class Apple {
  /** Where the stalk points once something has bent it. */
  stalk?: StalkDirection
  /** Ticks since the apple broke. */
  brokenFor = 0

  /** How much of its squeeze the apple still holds. Its pieces spring back within moments. */
  get squeezed() { return Math.max(0, 1 - this.brokenFor / 18) ** 2 }

  /** Bends the stalk out of the way of the press and of other objects, and lets the pieces spring back. */
  update(world: World, size: Size, whole: RigidBody | undefined, pieces: readonly RigidFragment[] | undefined) {
    if (pieces) this.brokenFor++
    const piece = pieces?.find(({ geometry }) => holdsStalk(geometry, size))
    const body = pieces ? piece?.body : whole
    if (body) this.stalk = pushStalk(world, body, pieces, piece?.geometry, size, this.stalk)
  }
}

/** The apple is so light that the head sinks in further than its collider gives. Remember how far. */
export function deepestContact(impact: ToolContact, contact: ToolContact | undefined): ToolContact {
  if (!contact?.tip) return impact
  const axis = new Vector3(0, 1, 0).applyQuaternion(new Quaternion().fromArray(impact.rotation))
  const depth = (at: ToolContact) => axis.dot(new Vector3().fromArray(at.tip ?? at.point))
  return !impact.tip || depth(contact) < depth(impact) ? { ...impact, tip: contact.tip } : impact
}
