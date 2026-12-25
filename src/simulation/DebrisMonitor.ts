import type { RigidBody } from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import { fixedStep } from './rig.mjs'

const quietSamples = 5

// A loose chip pinned under the platen can jitter just like a shard.
function looseBodies(piece: WorkpieceInstance) {
  if (piece.definition.id === 'chips' && piece.physics?.kind === 'rigid') return [piece.physics]
  return piece.fragments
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
      // Self-contact can keep a folded PET wall or a caught coil awake. Require every
      // vertex to stay near its anchor so recovery and rolling still drive frames.
      if (piece.surface && (piece.definition.id === 'spring' || (piece.definition.id === 'bottle' && piece.damaged))) {
        const { positions } = piece.surface
        const anchor = this.surfaces.get(piece)
        if (!anchor) this.surfaces.set(piece, { positions: positions.slice(), samples: 0 })
        else if (positions.some((value, i) => Math.abs(value - anchor.positions[i]) > 0.004)) {
          anchor.positions.set(positions)
          anchor.samples = 0
        } else anchor.samples++
        continue
      }
      for (const { body } of looseBodies(piece) ?? []) {
        if (body.isSleeping()) {
          this.resting.delete(body)
          continue
        }
        const position = body.translation()
        const rotation = new Quaternion().copy(body.rotation())
        const anchor = this.resting.get(body)
        // Smooth balls can spin in place and creep as their neighbours tug.
        // Measure travel per sample so tiny corrections don't accumulate.
        const ball = piece.definition.id === 'magnets'
        // Thin mirror strips also make small corrections as the pile settles.
        const strips = piece.definition.id === 'disco'
        if (!anchor || anchor.position.distanceToSquared(position) > (ball || strips ? 0.004 : 0.012) ** 2 ||
            (!ball && Math.abs(anchor.rotation.dot(rotation)) < Math.cos(strips ? 0.07 : 0.15))) {
          this.resting.set(body, { position: new Vector3().copy(position), rotation, samples: 0 })
        } else {
          if (ball || strips) anchor.position.copy(position)
          if (strips) anchor.rotation.copy(rotation)
          anchor.samples++
        }
      }
    }
  }
}
