import RAPIER from '@dimforge/rapier3d-compat'

export const fixedStep = 1 / 120
export const defaultSolverIterations = 4
export const plateHalfHeight = 0.1
export const openPlateY = 1.5
export const closedPlateY = 0.18
export const plateHalfWidth = 1
export const floorY = -0.65
export const defaultForce = 2500

export function createRig(minGap = closedPlateY - plateHalfHeight) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
  world.timestep = fixedStep
  world.numSolverIterations = defaultSolverIterations
  // Push soft skins out of narrow heads by their overlap volume, faster than the ram can drive in.
  const recovery = world.integrationParameters.softBodiesRecovery
  recovery.overlapSkinVolume = true
  recovery.recoveryPace = 5
  recovery.overlapConstraintPace = 4
  world.integrationParameters.softBodiesRecovery = recovery

  const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
  world.createCollider(RAPIER.ColliderDesc.cuboid(plateHalfWidth, 0.1, 1).setTranslation(0, -0.1, 0), ground)
  // Max outranks the Min rule on slippery fragments, so debris that reaches the floor stops.
  world.createCollider(RAPIER.ColliderDesc.cuboid(32.5, 0.1, 32.5).setTranslation(0, floorY - 0.1, 0)
    .setFriction(0.7).setFrictionCombineRule(RAPIER.CoefficientCombineRule.Max), ground)

  const plate = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
    .setTranslation(0, openPlateY, 0).setGravityScale(0).setAdditionalMass(8).setCanSleep(false))
  const plateCollider = world.createCollider(RAPIER.ColliderDesc.cuboid(plateHalfWidth, plateHalfHeight, 1)
    .setDensity(0).setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(0), plate)

  const joint = /** @type {RAPIER.PrismaticImpulseJoint} */ (world.createImpulseJoint(
    RAPIER.JointData.prismatic({ x: 0, y: openPlateY, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }),
    ground, plate, true,
  ))
  joint.setLimits(minGap + plateHalfHeight - openPlateY, 0)
  joint.configureMotorModel(RAPIER.MotorModel.ForceBased)
  joint.setMotorMaxForce(defaultForce)

  return { world, plate, plateCollider, joint, minGap }
}
