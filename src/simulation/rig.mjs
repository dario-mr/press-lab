import RAPIER from '@dimforge/rapier3d-compat'
import { IcosahedronGeometry } from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'

export const fixedStep = 1 / 120
export const defaultSolverIterations = 4
export const plateHalfHeight = 0.1
export const openPlateY = 1.5
export const closedPlateY = 0.18
export const plateHalfWidth = 1
export const ballDiameter = 0.9
export const floorY = -0.65
export const defaultForce = 2500

/** @param {RAPIER.SoftBody} body */
export function surfaceMeshIndex(body) {
  for (let i = 0; i < body.numMeshes(); i++) {
    if (body.isMeshSkinned(i)) return i
  }
  return 0
}

export function createRig(minGap = closedPlateY - plateHalfHeight) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
  world.timestep = fixedStep
  world.numSolverIterations = defaultSolverIterations

  const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
  world.createCollider(RAPIER.ColliderDesc.cuboid(plateHalfWidth, 0.1, 1).setTranslation(0, -0.1, 0), ground)
  world.createCollider(RAPIER.ColliderDesc.cuboid(32.5, 0.1, 32.5).setTranslation(0, floorY - 0.1, 0), ground)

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

export function rubberBall() {
  const surface = new IcosahedronGeometry(ballDiameter / 2, 4)
  surface.deleteAttribute('normal')
  surface.deleteAttribute('uv')
  const indexed = mergeVertices(surface)
  const index = indexed.getIndex()
  const descriptor = index && RAPIER.SoftBodyDesc.volumetric(
    Float32Array.from(indexed.attributes.position.array), Uint32Array.from(index.array), 0.22, true,
  )
  indexed.dispose()
  surface.dispose()
  if (!descriptor) throw new Error('Rapier could not generate the tetrahedral lattice')

  const material = RAPIER.SoftBodyMaterial.uniform(22, 1)
  material.youngModulus = 24_000
  material.poissonRatio = 0.43
  material.elasticDampingRatio = 1
  return descriptor.setSkinCollision(true)
    .setCellModel(RAPIER.SoftBodyCellModel.NeoHookean)
    .setCanSleep(false)
    .setMass(2.5)
    .setTranslation({ x: 0, y: 0.49, z: 0 })
    .setMaterial(material)
    .setParticleRadius(0.012)
}
