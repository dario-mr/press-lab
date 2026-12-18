import {
  CoefficientCombineRule, ColliderDesc, JointData, RigidBodyDesc,
  type Collider, type RevoluteImpulseJoint, type RigidBody, type World,
} from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import { fragmentHullScale, type FragmentGeometry } from './cuboidFracture'
import type { RigidMaterial } from './materials'

export interface RigidFragment {
  readonly geometry: FragmentGeometry
  readonly body: RigidBody
  readonly collider: Collider
}

export function createFragments(
  world: World, parent: RigidBody, pattern: readonly FragmentGeometry[], material: RigidMaterial,
  parentCell?: FragmentGeometry,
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
  const hinged = !parentCell && pattern[0]?.panel === 'deck'
  const created: RigidBody[] = []

  try {
    const fragments = pattern.map((geometry) => {
      const position = new Vector3().copy(geometry.center).applyQuaternion(rotation).add(origin)
      const offset = position.clone().sub(centerOfMass)
      const velocity = new Vector3().crossVectors(angular, offset).add(linear)

      // Release stored compression radially. The mass-weighted offsets
      // cancel and each additional velocity is parallel to its offset.
      if (!hinged) velocity.addScaledVector(offset, material.fracture?.releaseRate ?? 0)
      const hull = Float32Array.from(geometry.vertices, (coordinate) => coordinate * (hinged ? 1 : fragmentHullScale))
      const descriptor = ColliderDesc.convexHull(hull)
      if (!descriptor) throw new Error('Could not create a convex fragment')
      if (material.fracture?.releaseRate) descriptor.setFrictionCombineRule(CoefficientCombineRule.Min)
      descriptor.setMass(density * geometry.volume)
        .setFriction(material.fracture?.fragmentFriction ?? material.friction)
        .setRestitution(material.restitution ?? 0)
      const body = world.createRigidBody(RigidBodyDesc.dynamic()
        .setTranslation(position.x, position.y, position.z).setRotation(rotation)
        .setLinvel(velocity.x, velocity.y, velocity.z).setAngvel(angular).setCcdEnabled(true))
      created.push(body)
      const collider = world.createCollider(descriptor, body)
      body.recomputeMassPropertiesFromColliders()
      return { geometry, body, collider }
    })
    if (hinged) {
      // Both bodies retain the original coordinate axes. Their vertices
      // already include the inclination of the open lid.
      const [deck, lid] = fragments
      lid.collider.setFriction(0.06)
      deck.collider.setFriction(0.85)
      const pivot = new Vector3().copy(deck.geometry.center)
      pivot.z += Math.min(...deck.geometry.vertices.filter((_, i) => i % 3 === 2))
      const hinge = world.createImpulseJoint(JointData.revolute(
        pivot.clone().sub(deck.geometry.center), pivot.clone().sub(lid.geometry.center), { x: 1, y: 0, z: 0 },
      ), deck.body, lid.body, true) as RevoluteImpulseJoint
      hinge.setContactsEnabled(false)
      hinge.setLimits(-0.55, 0.08)
      hinge.configureMotorVelocity(0, 3)
    }
    return fragments
  } catch (error) {
    for (const body of created) world.removeRigidBody(body)
    throw error
  }
}
