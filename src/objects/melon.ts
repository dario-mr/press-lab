import { IcosahedronGeometry, Matrix4, Quaternion, Vector3 } from 'three'
import type { PressHead } from '../simulation/pressHeads'
import type { ToolContact } from './contactFracture'
import type { FragmentGeometry } from './cuboidFracture'
import { randomSequence, skinnedSolid, splitSolid, trimSolid } from './curvedFracture'

export const melonSize = Object.freeze({ width: 0.94, height: 0.94, depth: 0.94 })
const radius = melonSize.width / 2

/** How much the belt spreads for each share of its height that a melon loses. */
export const melonBulge = (head: PressHead) => head === 'flat' ? 0.62 : 0.22

/** The stretch about its centre of a melon squeezed to a share of its height, just before it bursts. */
export function melonSqueeze({ head, rotation }: ToolContact, height: number, share: number) {
  // A narrow head only dents the crown, so there just the foot is flat.
  const tall = head === 'flat' ? share : (1 + share) / 2
  const wide = 1 + 0.7 * melonBulge(head) * (1 - share)
  const turn = new Matrix4().makeRotationFromQuaternion(new Quaternion().fromArray(rotation))
  return turn.clone().multiply(new Matrix4().makeScale(wide, tall, wide).setPosition(0, (tall - share) * height / 2, 0)).multiply(turn.transpose())
}

/** Bare flesh lies nearer the core than any piece of rind. */
export const isPulp = ({ center: { x, y, z } }: FragmentGeometry, scale: number) => Math.hypot(x, y, z) < 0.7 * radius * scale

/**
 * A squeezed melon stretches most around its belt, so the rind splits from pole to pole and the fruit opens
 * like petals. Under more load a petal snaps across the belt, its flesh tears off the rind, and both crumble.
 */
export function melonPattern(head: PressHead, point: Vector3, rotation: Quaternion, seed: number) {
  const random = randomSequence(seed)
  const around = (spread: number) => (2 * random() - 1) * spread
  const axis = new Vector3(0, 1, 0).applyQuaternion(rotation)
  const across = (angle: number) => new Vector3(Math.cos(angle), 0, Math.sin(angle)).applyQuaternion(rotation)
  const direction = () => new Vector3(around(1), around(1), around(1)).normalize()

  const split = (cell: FragmentGeometry, normal: Vector3, distance: number, next: (part: FragmentGeometry) => FragmentGeometry) => {
    const parts = splitSolid(cell, normal, distance)
    return parts ? { ...cell, children: parts.map(next) } : next(cell)
  }
  /** Breaks a piece across the longest of a few directions, off its middle. */
  function snap(cell: FragmentGeometry, smallest: number, along?: Vector3): FragmentGeometry {
    if (cell.volume < smallest) return cell
    const { vertices } = cell
    const vertex = new Vector3()
    let longest = 0
    const normal = new Vector3()
    for (let i = 0; i < 8; i++) {
      const way = direction()
      if (along) way.projectOnPlane(along).normalize()
      let low = 0, high = 0
      for (let v = 0; v < vertices.length; v += 3) {
        const at = way.dot(vertex.fromArray(vertices, v))
        low = Math.min(low, at)
        high = Math.max(high, at)
      }
      if (high - low <= longest) continue
      longest = high - low
      normal.copy(way)
    }
    return split(cell, normal, normal.dot(cell.center) + around(0.1) * longest, part => part === cell ? cell : snap(part, smallest, along))
  }
  const peel = (cell: FragmentGeometry) => {
    const outward = new Vector3().copy(cell.center).normalize()
    return split(cell, outward, radius * (0.75 + around(0.03)), part => isPulp(part, 1) ? snap(part, 0.016) : snap(part, 0.013, outward))
  }
  const belt = (cell: FragmentGeometry) => {
    const normal = axis.clone().addScaledVector(across(random() * 7), 0.4).normalize()
    return split(cell, normal, normal.dot(cell.center) + around(0.12) * radius, peel)
  }

  const mesh = new IcosahedronGeometry(radius, 3)
  const { position } = mesh.attributes
  const whole = skinnedSolid(Array.from({ length: position.count / 3 }, (_, i) =>
    [0, 1, 2].map(j => new Vector3().fromBufferAttribute(position, 3 * i + j))))
  mesh.dispose()
  const middle = point.clone().projectOnPlane(axis).clampLength(0, radius * 0.45)

  if (head === 'wedge') {
    // The blade opens one crack, and each half gives way somewhere along its belt.
    const blade = across(0)
    return (splitSolid(whole, blade, blade.dot(middle)) ?? [whole]).flatMap(half => {
      const normal = across(Math.PI / 2 + around(0.6)).addScaledVector(axis, around(0.3)).normalize()
      return splitSolid(half, normal, normal.dot(middle) + around(0.25) * radius) ?? [half]
    }).map(belt)
  }
  const count = head === 'point' ? 5 : 6
  const start = random() * Math.PI
  const petals = Array.from({ length: count }, (_, i) => across(start + (i + around(0.27)) * 2 * Math.PI / count)
    .multiplyScalar(radius * (0.42 + around(0.1))).addScaledVector(axis, around(0.16) * radius).add(middle))
  return petals.map(seed => belt(petals.reduce((cell, other) => {
    if (other === seed) return cell
    const normal = other.clone().sub(seed).normalize()
    return trimSolid(cell, normal, normal.dot(seed.clone().lerp(other, 0.5)))
  }, whole)))
}
