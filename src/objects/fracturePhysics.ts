import {
  ActiveHooks, Ball, CoefficientCombineRule, ColliderDesc, Compound, JointData, RigidBodyDesc,
  type Collider, type RevoluteImpulseJoint, type RigidBody, type World,
} from '@dimforge/rapier3d-compat'
import { Matrix4, Quaternion, Vector3 } from 'three'
import type { Bent } from './clockDeformation'
import { CollisionHull } from './CollisionHull'
import { discoShellCollider } from './discoBall'
import { fragmentHullScale, type FragmentGeometry } from './cuboidFracture'
import { hingeLid, laptopBurst } from './laptop'
import type { Squash } from './lavaLamp'
import type { RigidMaterial } from './materials'
import type { Crush } from './toyCar'

export interface RigidFragment {
  readonly geometry: FragmentGeometry
  readonly body: RigidBody
  readonly collider: Collider
  /** A surface overlapping this piece after a shape change. Contact resumes once they separate. */
  trappedBy?: Collider
  compression?: Matrix4
  /** Last position at which this fragment rubbed material onto the steel. */
  rub?: { x: number; y: number; z: number }
  /** A dab picked up from an earlier crush, in the fragment's local frame. */
  pickup?: { color: number; wet: boolean; size: number; point: number[]; rotation: number[] }
  /** How a casting of the toy car is dented. */
  crush?: Crush
  /** How a piece of the lava lamp was pressed flat. */
  squash?: readonly Squash[]
  /** How a part of the alarm clock is bent. */
  bent?: Bent
  /** The corners of the collider, once the piece has bent. */
  points?: Float32Array
}

/** A stain stays on the newly exposed piece nearest its original contact.
 * Children inherit the parent rotation and can have slightly smaller hulls. */
export function inheritPickup(parent: RigidFragment, parts: readonly RigidFragment[]) {
  const { pickup, body } = parent
  if (!pickup) return
  const turn = new Quaternion().copy(body.rotation())
  const contact = new Vector3().fromArray(pickup.point).applyQuaternion(turn).add(body.translation())
  let nearest: RigidFragment | undefined
  let distance = Infinity
  const hit = new Vector3()
  for (const part of parts) {
    const point = part.collider.projectPoint(contact, false)?.point
    if (!point) continue
    const d = contact.distanceToSquared(point)
    if (d >= distance) continue
    distance = d
    nearest = part
    hit.copy(point)
  }
  if (nearest) {
    hit.sub(nearest.body.translation()).applyQuaternion(turn.invert())
    nearest.pickup = { ...pickup, point: hit.toArray() }
    if (pickup.wet) lubricate(nearest)
  }
}

/** A patch of transferred pulp lowers sliding friction until the shard is cleaned. */
export function lubricate(shard: RigidFragment) {
  shard.collider.setFriction(shard.collider.friction() * 0.6)
}

export function allowOverlap(part: RigidFragment, surface: Collider) {
  part.trappedBy = surface
  part.collider.setActiveHooks(ActiveHooks.FILTER_CONTACT_PAIRS)
}

/** Placement and physics must leave the same clearance around each unbent piece. */
export function fragmentClearance(geometry: FragmentGeometry, material: RigidMaterial, pattern?: readonly FragmentGeometry[]) {
  const hinged = pattern?.[0]?.laptop === 'deck' && pattern.includes(geometry)
  if (hinged || geometry.dollScale !== undefined || geometry.lamp) return 1
  if (geometry.clearance !== undefined) return geometry.clearance
  return material.fracture?.pieceScale ?? fragmentHullScale
}

// Rapier holds a resting face at five points. Corners almost on top of each other can take up most of
// them and leave the block rocking on the rest, so pieces of an object with round corners merge theirs.
function weld(vertices: Float32Array, share = 0) {
  if (!share) return vertices
  const reach = share * vertices.reduce((most, v) => Math.max(most, Math.abs(v)), 0) * 2
  const kept: number[] = []
  for (let i = 0; i < vertices.length; i += 3) {
    let close = false
    for (let j = 0; j < kept.length && !close; j += 3) {
      close = Math.hypot(kept[j] - vertices[i], kept[j + 1] - vertices[i + 1], kept[j + 2] - vertices[i + 2]) < reach
    }
    if (!close) kept.push(vertices[i], vertices[i + 1], vertices[i + 2])
  }
  return Float32Array.from(kept)
}

const corners = new WeakMap<FragmentGeometry, readonly number[]>()

/** The corners of a piece, each once. Cells with a triangulated skin list them again for every triangle. */
function cornersOf(geometry: FragmentGeometry) {
  let unique = corners.get(geometry)
  if (!unique) {
    const { vertices } = geometry
    const points = new Map<string, readonly number[]>()
    for (let i = 0; i < vertices.length; i += 3) {
      const point = vertices.slice(i, i + 3)
      const key = point.join()
      if (!points.has(key)) points.set(key, point)
    }
    corners.set(geometry, unique = [...points.values()].flat())
  }
  return unique
}

/** The collider of a piece, stretched by `matrix` apart from its shift. */
function hullOf(geometry: FragmentGeometry, clearance: number, share?: number, matrix?: Matrix4) {
  const vertices = Float32Array.from(share ? cornersOf(geometry) : geometry.vertices, v => v * clearance)
  if (matrix) {
    const point = new Vector3()
    const offset = new Vector3().setFromMatrixPosition(matrix)
    for (let i = 0; i < vertices.length; i += 3) {
      point.fromArray(vertices, i).applyMatrix4(matrix).sub(offset).toArray(vertices, i)
    }
  }
  return new CollisionHull(weld(vertices, share))
}

/** Keep a flowing piece in the original body frame so its children inherit the same origin. */
export function compressFragment(shard: RigidFragment, matrix: Matrix4, material: RigidMaterial) {
  const { geometry, body, collider } = shard
  collider.setShape(hullOf(geometry, fragmentClearance(geometry, material), material.fracture?.weldShare, matrix))
  collider.setTranslationWrtParent(new Vector3().setFromMatrixPosition(matrix))
  body.recomputeMassPropertiesFromColliders()
  shard.compression = matrix
}

/**
 * Pieces of a squeezed body start out in the shape they had inside it. `squeeze` works about the middle of what
 * breaks, which is `parentCell` if that is a piece itself.
 */
export function createFragments(
  world: World, parent: RigidBody, pattern: readonly FragmentGeometry[], material: RigidMaterial,
  parentCell?: FragmentGeometry, squeeze?: Matrix4,
): readonly RigidFragment[] {
  const rotation = new Quaternion().copy(parent.rotation())
  const origin = new Vector3().copy(parent.translation())
  if (parentCell) origin.sub(new Vector3().copy(parentCell.center).applyQuaternion(rotation))
  const linear = parent.linvel()
  const angular = new Vector3().copy(parent.angvel())
  const volume = pattern.reduce((sum, geometry) => sum + geometry.volume, 0)
  const density = parent.mass() / volume
  // Compound collision proxies can have a different centre from the hollow wall.
  const centerOfMass = pattern.reduce((sum, cell) => sum.addScaledVector(cell.center, cell.volume), new Vector3())
    .divideScalar(volume).applyQuaternion(rotation).add(origin)
  const hinged = !parentCell && pattern[0]?.laptop === 'deck'
  const shell = pattern.some(cell => cell.dollScale !== undefined)
  const release = parentCell ? material.fracture?.secondaryReleaseRate ?? material.fracture?.releaseRate
    : material.fracture?.releaseRate
  const middle = parentCell ? new Vector3().copy(parentCell.center) : new Vector3()
  const created: RigidBody[] = []

  try {
    const fragments = pattern.map((geometry) => {
      const position = new Vector3().copy(geometry.center).applyQuaternion(rotation).add(origin)
      const offset = position.clone().sub(centerOfMass)
      const velocity = new Vector3().crossVectors(angular, offset).add(linear)

      const spin = angular.clone()
      const intactDoll = geometry.dollScale !== undefined
      if (geometry.disco === 'mirror') {
        // The backing caves in while the released glass slides out along the bed.
        offset.y = 0
        velocity.addScaledVector(offset, 3.2)
      } else if (intactDoll) {
        // The inner doll falls out of the seat without the shell's outward kick.
        velocity.copy(linear)
      } else if (geometry.release) {
        if (geometry.release !== 'inherit') {
          const kick = geometry.release
          velocity.add(kick.velocity.clone().applyQuaternion(rotation))
          spin.add(kick.spinSpace === 'world' ? kick.spin : kick.spin.clone().applyQuaternion(rotation))
        }
      } else if (geometry.lamp) {
        // The metal stays where it was, and the wax only drifts apart.
        if (geometry.lamp.kind === 'wax') velocity.addScaledVector(offset.setY(0), 0.9)
      } else if (geometry.laptop) {
        // The cracked display stays on its hinge.
        if (!hinged && !(geometry.laptop === 'screen' && geometry.children)) {
          const [out, rise, turn] = laptopBurst[geometry.laptop]
          const { x, z } = geometry.center
          const scatter = [997, 1511, 2203].map(n => Math.sin(n * (x + 2.3 * z)))
          velocity.addScaledVector(offset, out)
          velocity.x += out * 0.15 * scatter[0]
          velocity.y += rise * (1 + scatter[1]) / 2
          velocity.z += out * 0.15 * scatter[2]
          spin.add(new Vector3().fromArray(scatter).multiplyScalar(turn))
        }
      } else if (!hinged && !geometry.magnet && !geometry.bulbBase) {
        // Smaller shells have less time to clear the next face. Keep the
        // release speed proportional to the square root of the radius.
        if (shell) offset.divideScalar(Math.sqrt(parentCell?.dollScale ?? 1))
        if (shell || parentCell?.dollScale !== undefined) offset.y = 0
        if (!geometry.coin && offset.y > 0) offset.y *= material.fracture?.upwardReleaseScale ?? 1
        velocity.addScaledVector(offset, release ?? 0)
        // The break kicks an irregular shell at its projecting corner. A longer
        // lever also means more inertia, so small flakes turn faster than slabs.
        const tumble = material.fracture?.tumble
        if (tumble && release) {
          const arm = new Vector3(), vertex = new Vector3()
          for (let i = 0; i < geometry.vertices.length; i += 3) {
            vertex.fromArray(geometry.vertices, i)
            if (vertex.lengthSq() > arm.lengthSq()) arm.copy(vertex)
          }
          const radius2 = Math.max(arm.lengthSq(), 0.0004)
          spin.add(arm.applyQuaternion(rotation).cross(offset).multiplyScalar(tumble * release / radius2).clampLength(0, 8))
        }
      }
      const body = world.createRigidBody(RigidBodyDesc.dynamic()
        .setTranslation(position.x, position.y, position.z).setRotation(rotation)
        .setLinvel(velocity.x, velocity.y, velocity.z).setAngvel(spin).setCcdEnabled(true))
      if ((geometry.children || geometry.crayon) && material.fracture?.largePieceDamping) {
        body.setAngularDamping(material.fracture.largePieceDamping)
        body.setAdditionalSolverIterations(geometry.crayon ? 2 : 4)
      }
      if ((geometry.soap?.squash.length || geometry.crayon?.pressed) && material.fracture?.crumbDamping) body.setLinearDamping(material.fracture.crumbDamping)
      if (geometry.disco) {
        body.setLinearDamping(geometry.disco === 'shell' ? 8 : 1.4)
        body.setAngularDamping(geometry.disco === 'shell' ? 16 : 4)
      }
      if (geometry.damping?.linear !== undefined) body.setLinearDamping(geometry.damping.linear)
      if (geometry.damping?.angular !== undefined) body.setAngularDamping(geometry.damping.angular)
      if (geometry.lamp) body.setAngularDamping(geometry.lamp.kind === 'wax' ? 9 : 1.5)
      if (geometry.magnet) {
        body.setLinearDamping(2.2)
        body.setAngularDamping(18)
      }
      created.push(body)
      const clearance = fragmentClearance(geometry, material, pattern)
      const { x, y, z } = middle.clone().sub(geometry.center)
      const compression = squeeze && new Matrix4().makeTranslation(x, y, z).multiply(squeeze).multiply(new Matrix4().makeTranslation(-x, -y, -z))
      const hull = (part: FragmentGeometry) => hullOf(part, clearance, material.fracture?.weldShare, compression)
      const shape = geometry.disco === 'shell' ? discoShellCollider(geometry)
        : geometry.magnet ? new Ball(geometry.magnet.radius) : geometry.parts ? new Compound(
        geometry.parts.map(hull),
        geometry.parts.map(part => new Vector3().copy(part.center).sub(geometry.center).multiplyScalar(clearance)),
        geometry.parts.map(() => new Quaternion()),
      ) : hull(geometry)
      const descriptor = new ColliderDesc(shape)
      if (material.fracture?.releaseRate && !intactDoll) descriptor.setFrictionCombineRule(CoefficientCombineRule.Min)
      const friction = intactDoll ? material.friction : material.fracture?.fragmentFriction ?? material.friction
      descriptor.setMass(density * geometry.volume)
        .setFriction(geometry.coin ? 0.095 : friction)
        .setRestitution(material.restitution ?? 0)
      if (compression) descriptor.setTranslation(compression.elements[12], compression.elements[13], compression.elements[14])
      const collider = world.createCollider(descriptor, body)
      body.recomputeMassPropertiesFromColliders()
      return { geometry, body, collider, compression }
    })
    if (pattern[0]?.disco === 'eye') {
      const [eye, core] = fragments
      // The slight eccentricity of the stem makes a vertical load fold the eye.
      const pivot = new Vector3().copy(eye.geometry.center)
      pivot.y += Math.min(...eye.geometry.vertices.filter((_, i) => i % 3 === 1))
      pivot.z += (eye.geometry.center.y - pivot.y) * 0.3
      const joint = world.createImpulseJoint(JointData.revolute(
        pivot.clone().sub(core.geometry.center), pivot.clone().sub(eye.geometry.center), { x: 1, y: 0, z: 0 },
      ), core.body, eye.body, true) as RevoluteImpulseJoint
      joint.setContactsEnabled(false)
      joint.setLimits(-1.55, 1.55)
    }
    if (hinged) hingeLid(world, fragments[0], fragments[1])
    return fragments
  } catch (error) {
    for (const body of created) world.removeRigidBody(body)
    throw error
  }
}

/**
 * A creased plate still joins two halves at these points, before scaling. A real hinge would fight the press as it
 * squeezes them apart, and throw them when it lifts, so a damped spring at either end of the crease gives a little instead.
 */
export function hinge(world: World, [left, right]: readonly RigidFragment[], points: readonly Vector3[], scale: number) {
  const mass = (left.body.mass() + right.body.mass()) / 8
  const rate = 40
  for (const point of points) {
    const [from, to] = [left, right].map(({ geometry }) => point.clone().multiplyScalar(scale).sub(geometry.center))
    world.createImpulseJoint(JointData.spring(0, rate ** 2 * mass, 2 * rate * mass, from, to), left.body, right.body, true)
      .setContactsEnabled(false)
  }
}
