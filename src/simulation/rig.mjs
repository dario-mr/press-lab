import RAPIER from '@dimforge/rapier3d-compat'

export const fixedStep = 1 / 120
export const defaultSolverIterations = 4
export const plateHalfHeight = 0.1
export const openPlateY = 1.5
export const closedPlateY = 0.18
// The bed and the flat plate share one footprint.
export const plateHalfWidth = 1
export const plateHalfDepth = 1
/** Each side of the bed's flat top, inside its rounded edge. */
export const bedTop = 1.97
export const floorY = -0.65
/** How far the workshop floor reaches from the press, and so where objects can stand. */
export const workshopReach = 32.5
export const defaultForce = 2500
export const columnX = 1.19

// Full sizes and centres of the solid frame parts; columns and collars are mirrored at ±columnX.
// Colliders and placement obstacles both come from these.
export const pressFrame = {
  bed: part([2 * plateHalfWidth, 0.2, 2 * plateHalfDepth], [0, -0.1, 0]),
  plinth: part([3.06, 0.17, 2.14], [0, -0.56, -0.04]),
  base: part([2.84, 0.325, 2], [0, -0.3425, 0]),
  column: part([0.3, 2.67, 0.49], [0, 1.15, 0]),
  collar: part([0.39, 0.16, 0.62], [0, -0.1, 0]),
  crossbeam: part([2.78, 0.33, 0.68], [0, 2.54, 0]),
}

// The beam that joins the flat plate to the ram, measured from the plate's middle. It is only drawn, so nothing collides with it.
export const carriage = part([2.38, 0.27, 0.45], [0, 0.235, 0])

/** @param {[number, number, number]} size @param {[number, number, number]} at */
function part(size, at) {
  return { size, at }
}

/** @param {ReturnType<typeof part>} part @param {number} [x] */
function frameCollider({ size: [w, h, d], at: [px, py, pz] }, x = 0) {
  return RAPIER.ColliderDesc.cuboid(w / 2, h / 2, d / 2).setTranslation(px + x, py, pz)
}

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
  world.createCollider(frameCollider(pressFrame.bed), ground)
  // Max outranks the Min rule on slippery fragments, so debris that reaches the floor stops.
  world.createCollider(RAPIER.ColliderDesc.cuboid(workshopReach, 0.1, workshopReach).setTranslation(0, floorY - 0.1, 0)
    .setFriction(0.7).setFrictionCombineRule(RAPIER.CoefficientCombineRule.Max), ground)
  world.createCollider(frameCollider(pressFrame.plinth)
    .setFriction(0.7).setFrictionCombineRule(RAPIER.CoefficientCombineRule.Max), ground)
  world.createCollider(frameCollider(pressFrame.base), ground)
  world.createCollider(frameCollider(pressFrame.crossbeam), ground)
  for (const side of [-1, 1]) {
    world.createCollider(frameCollider(pressFrame.column, side * columnX), ground)
    world.createCollider(frameCollider(pressFrame.collar, side * columnX), ground)
  }

  const plate = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
    .setTranslation(0, openPlateY, 0).setGravityScale(0).setAdditionalMass(8).setCanSleep(false))
  const plateCollider = world.createCollider(RAPIER.ColliderDesc.cuboid(plateHalfWidth, plateHalfHeight, plateHalfDepth)
    .setDensity(0).setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(0), plate)

  const joint = /** @type {RAPIER.PrismaticImpulseJoint} */ (world.createImpulseJoint(
    RAPIER.JointData.prismatic({ x: 0, y: openPlateY, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }),
    ground, plate, true,
  ))
  // The ram slides through the crossbeam.
  joint.setContactsEnabled(false)
  joint.setLimits(minGap + plateHalfHeight - openPlateY, 0)
  joint.configureMotorModel(RAPIER.MotorModel.ForceBased)
  joint.setMotorMaxForce(defaultForce)

  return { world, plate, plateCollider, joint, minGap }
}
