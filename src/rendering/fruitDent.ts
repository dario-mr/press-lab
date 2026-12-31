import { Quaternion, Vector3, type BufferAttribute, type BufferGeometry, type InterleavedBufferAttribute } from 'three'
import type { ToolContact } from '../objects/contactFracture'
import { stalkBender, type StalkDirection } from '../objects/apple'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import { pressHeads, type PressHead } from '../simulation/pressHeads'
import { findSeams, joinSeams } from './seams'

// Work in tool space, always from the undeformed skin so the texture stays
// attached and the dent is independent of the display frame rate.
export function dentFruit(geometry: BufferGeometry, contact: ToolContact, radius: number, height: number, scale: number) {
  const { position } = geometry.attributes
  if (!geometry.hasAttribute('restPosition')) geometry.setAttribute('restPosition', position.clone())
  const { restPosition } = geometry.attributes
  geometry.userData.seams ??= findSeams(geometry)
  const move = rindDeformation(contact, radius, height, scale)
  const point = new Vector3()
  for (let i = 0; i < position.count; i++) {
    move(point.fromBufferAttribute(restPosition, i))
    position.setXYZ(i, point.x, point.y, point.z)
  }
  position.needsUpdate = true
  geometry.computeVertexNormals()
  joinSeams(geometry, geometry.userData.seams)
  geometry.computeBoundingSphere()
}

// The split follows the bulge of the intact fruit until the pieces detach.
export function rindDeformation(contact: ToolContact, radius: number, height: number, scale: number) {
  const rotation = new Quaternion().fromArray(contact.rotation)
  const inverse = rotation.clone().invert()
  const tip = new Vector3().fromArray(contact.point).multiplyScalar(scale).applyQuaternion(inverse)
  const depth = radius - height / 2
  // The widest part of a squeezed rind spreads as the two contact patches grow.
  const expansion = (contact.head === 'flat' ? 0.62 : 0.22) * depth / radius
  const width = (contact.head === 'cylinder' ? 0.48 : 0.24) + depth / radius
  return (point: Vector3) => {
    point.applyQuaternion(inverse)
    const latitude = point.y / radius
    const bulge = 1 + expansion * (1 - latitude ** 2)
    point.x *= bulge
    point.z *= bulge
    if (latitude < 0 || contact.head === 'flat') {
      // The bed and platen spread load over a broad patch.
      point.y = Math.sign(latitude) * Math.min(height / 2, Math.abs(point.y) - depth * 0.42 * latitude ** 4)
    } else {
      const dx = (point.x - tip.x) / radius
      const dz = (point.z - tip.z) / radius
      const distance = contact.head === 'wedge' ? dx ** 2 + 0.1 * dz ** 2 : dx ** 2 + dz ** 2
      point.y -= depth * latitude ** 2 * Math.exp(-distance / width ** 2)
    }
    point.applyQuaternion(rotation)
  }
}

/** Bends the stalk of the whole model or of one piece. `normals` are those of the straight stalk. */
export function bendStalk(
  geometry: BufferGeometry, size: WorkpieceDefinition['dimensions'], direction: StalkDirection,
  normals: BufferAttribute | InterleavedBufferAttribute, first = 0, last = geometry.attributes.position.count - 1,
) {
  const { position, normal, restPosition } = geometry.attributes
  const bend = stalkBender(size, direction)
  const point = new Vector3()
  const facing = new Vector3()
  for (let i = first; i <= last; i++) {
    bend(point.fromBufferAttribute(restPosition, i), facing.fromBufferAttribute(normals, i))
    position.setXYZ(i, point.x, point.y, point.z)
    normal.setXYZ(i, facing.x, facing.y, facing.z)
  }
  position.needsUpdate = normal.needsUpdate = true
}

// How far a head's surface rises above its tip, off to the side.
const rise: Record<PressHead, (x: number, z: number) => number> = {
  flat: () => 0,
  point: (x, z) => Math.hypot(x, z) * pressHeads.point.length / pressHeads.point.radius,
  wedge: (x, z) => Math.max(Math.abs(x) * pressHeads.wedge.length / pressHeads.wedge.halfWidth, (Math.abs(z) - pressHeads.wedge.halfLength) * 6),
  cylinder: (x, z) => Math.max(0, Math.hypot(x, z) - pressHeads.cylinder.radius) * 6,
}

/** The overall stretch of a squeezed fruit, across and along the press. */
export interface Squeeze { rotation: ToolContact['rotation']; wide: number; tall: number; shift: number }

// Clones share their user data, so what belongs to one apple is kept here.
const resting = new WeakMap<BufferGeometry, {
  normals: BufferAttribute | InterleavedBufferAttribute; seams: number[][]; first: number; last: number
}>()

/** Shapes the whole apple: the stalk as it was bent, and the fruit squeezed between the bed and the head. */
export function shapeApple(
  geometry: BufferGeometry, definition: WorkpieceDefinition, height: number, contact?: ToolContact, direction?: StalkDirection,
): Squeeze | undefined {
  const { position, normal } = geometry.attributes
  const { dimensions: size } = definition
  let rest = resting.get(geometry)
  if (!rest) {
    if (!geometry.hasAttribute('restPosition')) geometry.setAttribute('restPosition', position.clone())
    const { start, count } = geometry.groups[1]
    const stalk = Array.from({ length: count }, (_, i) => geometry.index!.getX(start + i))
    rest = { normals: normal.clone(), seams: findSeams(geometry), first: Math.min(...stalk), last: Math.max(...stalk) }
    resting.set(geometry, rest)
  }
  const { restPosition } = geometry.attributes
  const { first, last } = rest
  if (direction) bendStalk(geometry, size, direction, rest.normals, first, last)
  if (!contact) return

  const toBody = new Quaternion().fromArray(contact.rotation)
  const toTool = toBody.clone().invert()
  const tip = new Vector3().fromArray(contact.tip ?? contact.point).multiplyScalar(definition.size?.factor ?? 1).applyQuaternion(toTool)
  const point = new Vector3()
  let crown = 0
  let foot = 0
  for (let i = 0; i < position.count; i++) {
    if (i >= first && i <= last) continue
    const { y } = point.fromBufferAttribute(restPosition, i).applyQuaternion(toTool)
    crown = Math.max(crown, y)
    foot = Math.min(foot, y)
  }
  // The collider shortens along the core, so a fruit on its side keeps its girth.
  const shrink = 1 - (1 - height / size.height) * new Vector3(0, 1, 0).applyQuaternion(toTool).y ** 2
  const top = contact.head === 'flat' ? Math.min(shrink * crown, tip.y) : shrink * crown
  const tall = (top - shrink * foot) / (crown - foot)
  const shift = top - tall * crown
  const bulge = (1 - tall) * 0.73
  const soft = 0.03 * size.width / 0.76
  for (let i = 0; i < position.count; i++) {
    const stalk = i >= first && i <= last
    point.fromBufferAttribute(stalk ? position : restPosition, i).applyQuaternion(toTool)
    const latitude = point.y / (point.y > 0 ? crown : foot)
    const belt = Math.max(0, 1 - latitude * latitude)
    const wider = 1 + bulge * belt
    point.x *= wider
    point.z *= wider
    // Keep the middle round. Most of the shortening happens in the shoulders
    // and at the foot, where the skin rolls out onto the steel.
    point.y *= tall + (1 - tall) * 0.65 * belt
    point.y += shift
    if (point.y > 0) {
      // The head presses its own shape into the flesh, which follows it in at the edge.
      const surface = tip.y + rise[contact.head](point.x - tip.x, point.z - tip.z)
      const near = Math.max(0, 1 - Math.abs(point.y - surface) / soft)
      point.y = Math.min(point.y, surface) - near * near * soft / 4
    }
    point.applyQuaternion(toBody)
    position.setXYZ(i, point.x, point.y, point.z)
  }
  position.needsUpdate = true
  geometry.computeVertexNormals()
  joinSeams(geometry, rest.seams)
  return { rotation: contact.rotation, wide: 1 + bulge * 0.7, tall, shift }
}

/** Keeps a fruit's mesh in step with its squeeze, frame by frame. Returns the last stretch of an apple. */
export function fruitShaper(geometry: BufferGeometry, definition: WorkpieceDefinition) {
  const radius = definition.dimensions.height / 2
  let shown: { height: number; contact?: ToolContact; stalk?: StalkDirection } = { height: 2 * radius }
  let squeeze: Squeeze | undefined
  return ({ height, rindContact: contact, apple }: WorkpieceInstance) => {
    if (!height) return squeeze
    const stalk = apple?.stalk
    if (apple && (contact !== shown.contact || stalk !== shown.stalk || height !== shown.height)) {
      squeeze = shapeApple(geometry, definition, height, contact, stalk)
      shown = { height, contact, stalk }
    } else if (!apple && contact && height !== shown.height) {
      dentFruit(geometry, contact, radius, height, definition.size?.factor ?? 1)
      shown = { height }
    }
    return squeeze
  }
}
