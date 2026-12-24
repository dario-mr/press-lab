import { Quaternion, Vector3 } from 'three'
import type { RigidBody, World } from '@dimforge/rapier3d-compat'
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
export function holdsStalk(cell: FragmentGeometry, size: Size) {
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
export function pushStalk(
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
