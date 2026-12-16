import { World, type PrismaticImpulseJoint } from '@dimforge/rapier3d-compat'
import { WorkpieceInstance } from '../objects/WorkpieceInstance'
import { findWorkpiece, type WorkpieceDefinition, type WorkpieceId } from '../objects/workpieceDefinitions'
import { PressController } from './PressController'
import { createRig } from './rig.mjs'

export type Specimen = WorkpieceId | 'empty'
export const settleSteps = 120

interface Trial extends ReturnType<typeof createRig> {
  specimen: Specimen
  controller: PressController
  workpiece?: WorkpieceInstance
}

export function createWorkpieceRig(definition?: WorkpieceDefinition) {
  const rig = createRig(definition?.press?.minGap)
  if (definition?.representation === 'thin-shell' && definition.crossingRecovery) {
    try {
      const recovery = rig.world.integrationParameters.softBodiesRecovery
      recovery.crossingRepulsion = true
      recovery.crossingRepulsionSelfGuide = true
      rig.world.integrationParameters.softBodiesRecovery = recovery
    } catch (error) {
      rig.world.free()
      throw error
    }
  }
  return rig
}

function saveSettledTrial(trial: Trial, definition: WorkpieceDefinition): () => Trial {
  const { world, plate, plateCollider, joint, minGap, specimen, workpiece } = trial
  const snapshot = world.takeSnapshot()
  const plateHandle = plate.handle
  const plateColliderHandle = plateCollider.handle
  const jointHandle = joint.handle
  const handles = workpiece?.handles
  if (!handles) throw new Error('Cannot save a trial without its workpiece')

  return () => {
    const restored = World.restoreSnapshot(snapshot)
    try {
      const rig = {
        world: restored,
        plate: restored.getRigidBody(plateHandle),
        plateCollider: restored.getCollider(plateColliderHandle),
        joint: restored.getImpulseJoint(jointHandle) as PrismaticImpulseJoint,
        minGap,
      }
      return {
        ...rig,
        specimen,
        controller: new PressController(rig),
        workpiece: WorkpieceInstance.restore(restored, definition, handles),
      }
    } catch (error) {
      restored.free()
      throw error
    }
  }
}

const settledTrials = new Map<Specimen, () => Trial>()

export function createTrial(specimen: Specimen): Trial {
  const restore = settledTrials.get(specimen)
  if (restore) return restore()

  const definition = findWorkpiece(specimen)
  const rig = createWorkpieceRig(definition)
  let workpiece: WorkpieceInstance | undefined
  try {
    const controller = new PressController(rig)
    if (!definition) return { ...rig, specimen, controller }

    workpiece = WorkpieceInstance.spawn(rig.world, definition)
    workpiece.activate()
    // Settle the workpiece on the plate before publishing render data.
    for (let i = 0; i < settleSteps; i++) rig.world.step()
    workpiece.clearVelocity()
    const trial = { ...rig, specimen, controller, workpiece }
    settledTrials.set(specimen, saveSettledTrial(trial, definition))
    return trial
  } catch (error) {
    disposeTrial({ world: rig.world, workpiece })
    throw error
  }
}

export function disposeTrial({ world, workpiece }: Pick<Trial, 'world' | 'workpiece'>) {
  try {
    workpiece?.dispose()
  } finally {
    world.free()
  }
}
