import type { World } from '@dimforge/rapier3d-compat'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import { pressSettings } from './PressController'
import { defaultSolverIterations, fixedStep } from './rig.mjs'

export type Substeps = 1 | 2 | 3 | 4
export type SolverIterations = 4 | 5 | 6 | 7 | 8

export function setCrossingRecovery(world: World, enabled: boolean) {
  const recovery = world.integrationParameters.softBodiesRecovery
  // Plastic folds cannot spring apart like elastic cells. Keep their self
  // contacts active on release even after the platen stops guiding recovery.
  recovery.selfStandDown = false
  recovery.crossingRepulsion = enabled
  recovery.crossingRepulsionSelfGuide = enabled
  world.integrationParameters.softBodiesRecovery = recovery
}

/**
 * Owns every solver setting that changes after a world is built. Rapier applies them to the whole
 * world, so what one object needs here also reaches the objects beside it.
 */
export class ContactPolicy {
  substeps: Substeps = 1
  solverIterations: SolverIterations = defaultSolverIterations
  private rigid?: { world: World; stiff: boolean }
  private shells?: { world: World; mode: 'idle' | 'single' | 'crowded' }

  /** Apply the session's settings. A replaced world starts with its own. */
  configure(world: World) {
    world.timestep = fixedStep / this.substeps
    world.numSolverIterations = this.solverIterations
  }

  /** Adapt the solver to the objects before a tick. */
  update(world: World, workpieces: ReadonlyMap<number, WorkpieceInstance>, gap: number) {
    this.updateRigid(world, workpieces)
    this.updateShells(world, workpieces, gap)
  }

  // Contacts give in proportion to a body's weight.
  private updateRigid(world: World, workpieces: ReadonlyMap<number, WorkpieceInstance>) {
    const stiff = [...workpieces.values()].some(({ definition }) =>
      definition.representation === 'rigid' && definition.material.stiffContacts)
    if (this.rigid?.world === world && this.rigid.stiff === stiff) return
    world.integrationParameters.contact_natural_frequency = stiff ? 120 : 30
    // Soft bodies multiply the same frequency. Keep theirs.
    world.integrationParameters.softBodiesContactStiffening = stiff ? 1 : 4
    this.rigid = { world, stiff }
  }

  // Recovery untangles a shell while the platen folds or holds it. Elsewhere it can keep fighting
  // a crossing it cannot resolve, which shows as endless vibration, so it only runs under contact.
  private updateShells(world: World, workpieces: ReadonlyMap<number, WorkpieceInstance>, gap: number) {
    const loadGap = gap - 0.03
    let shells = 0
    let loaded = false
    for (const { definition, surface } of workpieces.values()) {
      if (definition.representation !== 'thin-shell' || !definition.crossingRecovery) continue
      if (!surface) continue
      shells++
      if (surface.maxY >= loadGap) loaded = true
    }
    const mode = !loaded ? 'idle' : shells > 1 ? 'crowded' : 'single'
    if (this.shells?.world === world && this.shells.mode === mode) return
    // Predict one tick of nominal platen travel when several shells can fold together.
    // The usual 20 mm margin generates many speculative contacts between nearby folds.
    world.integrationParameters.normalizedPredictionDistance = mode === 'crowded'
      ? pressSettings.speed.initial * fixedStep
      : 0.02
    setCrossingRecovery(world, loaded)
    this.shells = { world, mode }
  }
}
