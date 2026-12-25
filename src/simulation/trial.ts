import { World, type PrismaticImpulseJoint } from '@dimforge/rapier3d-compat'
import { stackParts } from '../objects/stackParts'
import { WorkpieceInstance } from '../objects/WorkpieceInstance'
import { findWorkpiece, type WorkpieceDefinition, type WorkpieceId, type WorkpiecePose } from '../objects/workpieceDefinitions'
import { PressController } from './PressController'
import { createRig } from './rig.mjs'

export type Specimen = WorkpieceId | 'empty'
export const settleSteps = 120

interface Splat { x: number; y: number; z: number; size: number; turn: number; color: number }

/** What crushed objects leave on the bench until the scene is cleared, even if they are deleted. */
export interface Residue { juice: Splat[]; dust: Splat[] }

export interface Trial extends ReturnType<typeof createRig> {
  specimen: Specimen
  controller: PressController
  workpieces: Map<number, WorkpieceInstance>
  residue: Residue
}

export function setCrossingRecovery(world: World, enabled: boolean) {
  const recovery = world.integrationParameters.softBodiesRecovery
  // Plastic folds cannot spring apart like elastic cells. Keep their self
  // contacts active on release even after the platen stops guiding recovery.
  recovery.selfStandDown = false
  recovery.crossingRepulsion = enabled
  recovery.crossingRepulsionSelfGuide = enabled
  world.integrationParameters.softBodiesRecovery = recovery
}

export function createWorkpieceRig(definition?: WorkpieceDefinition) {
  const rig = createRig(definition?.press?.minGap)
  if (definition?.representation === 'thin-shell' && definition.crossingRecovery) {
    try {
      setCrossingRecovery(rig.world, true)
    } catch (error) {
      rig.world.free()
      throw error
    }
  }
  return rig
}

function saveSettledTrial(trial: Trial, workpiece: WorkpieceInstance): () => Trial {
  const { world, plate, plateCollider, joint, minGap, specimen } = trial
  const { definition, handles } = workpiece
  const snapshot = world.takeSnapshot()
  const plateHandle = plate.handle
  const plateColliderHandle = plateCollider.handle
  const jointHandle = joint.handle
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
      const instance = WorkpieceInstance.restore(restored, definition, handles)
      return {
        ...rig,
        specimen,
        controller: new PressController(rig),
        workpieces: new Map([[instance.id, instance]]),
        residue: { juice: [], dust: [] },
      }
    } catch (error) {
      restored.free()
      throw error
    }
  }
}

/** Publish the stack together, so a failed placement cannot leave a partial pile. */
export function spawnStack(trial: Trial, stack: WorkpieceDefinition, pose: WorkpiecePose) {
  const pieces: WorkpieceInstance[] = []
  try {
    for (const part of stackParts(stack, pose)) {
      const piece = WorkpieceInstance.spawn(trial.world, part.definition, part.pose)
      pieces.push(piece)
      piece.activate()
    }
  } catch (error) {
    for (const piece of pieces) piece.dispose()
    throw error
  }
  for (const piece of pieces) trial.workpieces.set(piece.id, piece)
  return pieces
}

const settledTrials = new Map<Specimen, () => Trial>()

export function createTrial(specimen: Specimen): Trial {
  const restore = settledTrials.get(specimen)
  if (restore) return restore()

  const definition = findWorkpiece(specimen)
  const rig = createWorkpieceRig(definition)
  const workpieces = new Map<number, WorkpieceInstance>()
  try {
    const controller = new PressController(rig)
    const trial: Trial = { ...rig, specimen, controller, workpieces, residue: { juice: [], dust: [] } }
    if (!definition) return trial

    if (definition.stackCount) {
      spawnStack(trial, definition, definition.defaultPose)
      return trial
    }
    const workpiece = WorkpieceInstance.spawn(rig.world, definition)
    workpieces.set(workpiece.id, workpiece)
    workpiece.activate()
    // Settle the workpiece on the plate before publishing render data.
    for (let i = 0; i < settleSteps * 3 && workpiece.awake; i++) rig.world.step()
    workpiece.clearVelocity()
    settledTrials.set(specimen, saveSettledTrial(trial, workpiece))
    return trial
  } catch (error) {
    disposeTrial({ world: rig.world, workpieces })
    throw error
  }
}

export function disposeTrial({ world, workpieces }: Pick<Trial, 'world' | 'workpieces'>) {
  try {
    for (const workpiece of workpieces.values()) workpiece.dispose()
  } finally {
    workpieces.clear()
    world.free()
  }
}
