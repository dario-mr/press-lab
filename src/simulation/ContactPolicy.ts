import type { World } from '@dimforge/rapier3d-compat'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import { occupiedBounds } from './placement'
import { pressHeads } from './pressHeads'
import { pressSettings, type PressController } from './PressController'
import { defaultSolverIterations, fixedStep } from './rig.mjs'

// Above this many stiff fragments the speculative contacts between small parts
// dominate the solver cost in the multi-clock benchmark.
const crowdedFragmentCount = 100

export type Substeps = 1 | 2 | 3 | 4
export type SolverIterations = 4 | 5 | 6 | 7 | 8

export function setCrossingRecovery(world: World, enabled: boolean, localPressure = false) {
  const recovery = world.integrationParameters.softBodiesRecovery
  // Plastic folds cannot spring apart like elastic cells. Keep their self
  // contacts active on release even after the platen stops guiding recovery.
  recovery.selfStandDown = false
  recovery.overlapMultiVolume = localPressure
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
  private contacts?: { world: World; localPressure: boolean; recovery: boolean; crowded: boolean }

  /** Apply the session's settings. A replaced world starts with its own. */
  configure(world: World) {
    world.timestep = fixedStep / this.substeps
    world.numSolverIterations = this.solverIterations
  }

  /** Adapt the solver to the objects before a tick. */
  update(world: World, workpieces: ReadonlyMap<number, WorkpieceInstance>, press: PressController) {
    this.updateRigid(world, workpieces)
    this.updateContacts(world, workpieces, press)
  }

  // Contacts give in proportion to a body's weight. Only a press pushes hard enough for that to show,
  // so a light object that nobody presses leaves the rest of the scene alone.
  private updateRigid(world: World, workpieces: ReadonlyMap<number, WorkpieceInstance>) {
    const stiff = [...workpieces.values()].some(({ definition, load }) =>
      definition.representation === 'rigid' && definition.material.stiffContacts && load >= pressSettings.force.min)
    if (this.rigid?.world === world && this.rigid.stiff === stiff) return
    world.integrationParameters.contact_natural_frequency = stiff ? 120 : 30
    // Soft bodies multiply the same frequency. Keep theirs.
    world.integrationParameters.softBodiesContactStiffening = stiff ? 1 : 4
    this.rigid = { world, stiff }
  }

  // Recovery untangles a shell while the platen folds or holds it. Elsewhere it can keep fighting
  // a crossing it cannot resolve, which shows as endless vibration, so it only runs under contact.
  private updateContacts(world: World, workpieces: ReadonlyMap<number, WorkpieceInstance>, press: PressController) {
    const loadGap = press.gap - 0.03
    const [halfX, halfZ] = pressHeads[press.head].footprint
    const sharp = press.head === 'point' || press.head === 'wedge'
    let localPressure = false
    let loaded = false
    let shells = 0
    let piles = 0
    let fragments = 0
    for (const piece of workpieces.values()) {
      const { definition, surface } = piece
      if (definition.representation === 'rigid' && definition.material.stiffContacts && piece.fragments?.length) {
        piles++
        fragments += piece.fragments.length
      }
      const plasticSolid = sharp && definition.representation === 'volumetric' && definition.material.plasticity
      if (!plasticSolid && (definition.representation !== 'thin-shell' || !definition.crossingRecovery)) continue
      if (!surface) continue
      // A tall shell beside the tool can reach its height without carrying any of its load.
      const { min, max } = occupiedBounds(piece)
      const skin = definition.material.particleRadius
      if (max.x < -halfX - skin || min.x > halfX + skin || max.z < -halfZ - skin || min.z > halfZ + skin) continue
      // A shell under another one takes its load before the tool reaches it.
      if (!plasticSolid) shells++
      if (surface.maxY < loadGap) continue
      // One average reaction across the whole contact patch lets a tip slip through
      // clay. Resolve pressure separately across the patch while the tool touches it.
      if (plasticSolid) localPressure = true
      else loaded = true
    }
    const recovery = loaded
    // Predict one tick of platen travel for crowded shells and large piles of stiff debris.
    // The usual 20 mm margin creates many speculative contacts between small parts.
    const crowded = (loaded && shells > 1) || (piles > 1 && fragments >= crowdedFragmentCount)
    const previous = this.contacts
    if (previous?.world === world && previous.crowded === crowded && previous.recovery === recovery && previous.localPressure === localPressure) return
    world.integrationParameters.normalizedPredictionDistance = crowded ? pressSettings.speed.initial * fixedStep : 0.02
    setCrossingRecovery(world, recovery, localPressure)
    this.contacts = { world, recovery, crowded, localPressure }
  }
}
