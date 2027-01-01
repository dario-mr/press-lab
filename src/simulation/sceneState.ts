import { version, World, type PrismaticImpulseJoint } from '@dimforge/rapier3d-compat'
import { WorkpieceInstance } from '../objects/WorkpieceInstance'
import { scaledWorkpiece, workpieceDefinitions } from '../objects/workpieceDefinitions'
import { copyLiquid } from './bedLiquid'
import { copyPaint } from './bedPaint'
import type { ReplayController } from './ReplayController'
import { PressController } from './PressController'
import type { Residue, Trial } from './trial'

export const sceneFormat = 14

/** Pieces get new ids when they are restored, so a saved pour knows its lamp by its place among them. */
const copyResidue = (residue: Residue, lampOf: (piece: number) => number): Residue => ({
  juice: [...residue.juice], dust: [...residue.dust], marks: [...residue.marks], paint: residue.paint && copyPaint(residue.paint),
  ...copyLiquid(residue, lampOf),
})

export function captureScene(trial: Trial) {
  const { world, plate, plateCollider, joint, controller, workpieces, residue } = trial
  const ids = [...workpieces.keys()]
  return {
    format: sceneFormat, engine: version(), bytes: world.takeSnapshot(),
    plate: plate.handle, collider: plateCollider.handle, joint: joint.handle,
    minGap: controller.requestedMinGap, maxGap: controller.maxGap,
    speed: controller.speed, force: controller.maxForce, head: controller.head,
    fixture: controller.fixture, fixtureBody: controller.fixtureBody?.handle, preset: trial.preset,
    pieces: Array.from(workpieces.values(), piece => piece.saveState()),
    residue: copyResidue(residue, id => ids.indexOf(id)),
  }
}

export type SceneState = ReturnType<typeof captureScene>

// Build the replacement completely before disposing the visible scene.
export function restoreScene(state: SceneState): Trial {
  if (state.format !== sceneFormat || state.engine !== version()) throw new Error('Incompatible scene version')
  const world = World.restoreSnapshot(state.bytes)
  try {
    const rig = {
      world, plate: world.getRigidBody(state.plate), plateCollider: world.getCollider(state.collider),
      joint: world.getImpulseJoint(state.joint) as PrismaticImpulseJoint, minGap: state.minGap,
    }
    const controller = new PressController(rig)
    controller.fitHead(state.head, true)
    controller.fitFixture(state.fixture, state.fixtureBody === undefined ? undefined : world.getRigidBody(state.fixtureBody))
    controller.setTravelLimits(state.minGap, state.maxGap)
    controller.setSpeed(state.speed)
    controller.setMaxForce(state.force)
    controller.move('stop')
    const workpieces = new Map<number, WorkpieceInstance>()
    for (const saved of state.pieces) {
      const base = workpieceDefinitions[saved.id]
      const piece = WorkpieceInstance.fromState(world, scaledWorkpiece(base, saved.scale), saved)
      workpieces.set(piece.id, piece)
    }
    const ids = [...workpieces.keys()]
    return { ...rig, controller, workpieces, specimen: 'empty', preset: state.preset, residue: copyResidue(state.residue, place => ids[place] ?? -1) }
  } catch (error) {
    world.free()
    throw error
  }
}

type HistoryEntry = { scene: SceneState; recording?: ReplayController['recording'] }

export class SceneHistory {
  private past: HistoryEntry[] = []
  private future: HistoryEntry[] = []

  get canUndo() { return this.past.length > 0 }
  get canRedo() { return this.future.length > 0 }

  record(scene: SceneState, recording?: ReplayController['recording']) {
    this.future.length = 0
    this.past.push({ scene, recording })
    let size = 0
    for (let i = this.past.length - 1; i >= 0; i--) {
      const entry = this.past[i]
      size += entry.scene.bytes.byteLength + (entry.recording?.scene.bytes.byteLength ?? 0)
      if (i < this.past.length - 1 && (size > 48 * 1024 * 1024 || this.past.length - i > 40)) {
        this.past.splice(0, i + 1)
        break
      }
    }
  }

  step(direction: 'undo' | 'redo', current: Trial, recording: ReplayController['recording'], restore: (entry: HistoryEntry) => void) {
    const [from, to] = direction === 'undo' ? [this.past, this.future] : [this.future, this.past]
    const state = from.at(-1)
    if (!state) return
    const before = captureScene(current)
    restore(state)
    from.pop()
    to.push({ scene: before, recording })
  }
}
