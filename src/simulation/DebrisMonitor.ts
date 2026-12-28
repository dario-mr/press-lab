import type { RigidBody } from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import { fixedStep } from './rig.mjs'

const quietSamples = 5

function looseBodies({ definition, physics, fragments }: WorkpieceInstance) {
  return definition.settling?.whole && physics?.kind === 'rigid' ? [physics] : fragments
}

export class DebrisMonitor {
  private debrisTicks = 0
  private surfaces = new WeakMap<WorkpieceInstance, { positions: Float32Array; samples: number }>()
  private resting = new WeakMap<RigidBody, { position: Vector3; rotation: Quaternion; samples: number }>()

  hasMotion(pieces: Iterable<WorkpieceInstance>) {
    for (const workpiece of pieces) {
      const loose = looseBodies(workpiece)
      if (loose) {
        for (const { body } of loose) {
          if (!body.isSleeping() && (this.resting.get(body)?.samples ?? 0) < quietSamples) return true
        }
      } else if (workpiece.awake && (this.surfaces.get(workpiece)?.samples ?? 0) < quietSamples) return true
    }
    return false
  }

  // Contact jitter can keep a pile awake indefinitely. Sample net motion at 10 Hz.
  // Stop demand frames only when every shard has settled for half a second.
  // Leave the bodies untouched so the next stroke or edit resumes the pile.
  observe(pieces: Iterable<WorkpieceInstance>, pressing: boolean) {
    if (pressing) {
      if (this.debrisTicks) {
        this.resting = new WeakMap()
        this.surfaces = new WeakMap()
      }
      this.debrisTicks = 0
      return
    }
    if (++this.debrisTicks % Math.round(0.1 / fixedStep)) return
    for (const piece of pieces) {
      const { whole, travel = 0.012, turn = 0.15, creeps } = piece.definition.settling ?? {}
      // Require every vertex to stay near its anchor so recovery and rolling still drive frames.
      if (piece.surface && (whole === 'always' || (whole && piece.damaged))) {
        const { positions } = piece.surface
        const anchor = this.surfaces.get(piece)
        if (!anchor) this.surfaces.set(piece, { positions: positions.slice(), samples: 0 })
        else if (positions.some((value, i) => Math.abs(value - anchor.positions[i]) > 0.004)) {
          anchor.positions.set(positions)
          anchor.samples = 0
        } else anchor.samples++
        continue
      }
      for (const part of looseBodies(piece) ?? []) {
        const { body } = part
        if (body.isSleeping()) {
          this.resting.delete(body)
          continue
        }
        // A bent sheet keeps its parent's origin. That point can swing widely as the sheet rocks in place.
        const position = 'points' in part && part.points ? body.worldCom() : body.translation()
        const rotation = new Quaternion().copy(body.rotation())
        const anchor = this.resting.get(body)
        if (!anchor || anchor.position.distanceToSquared(position) > travel ** 2 ||
            Math.abs(anchor.rotation.dot(rotation)) < Math.cos(turn)) {
          this.resting.set(body, { position: new Vector3().copy(position), rotation, samples: 0 })
        } else {
          if (creeps) {
            anchor.position.copy(position)
            anchor.rotation.copy(rotation)
          }
          anchor.samples++
        }
      }
    }
  }
}
