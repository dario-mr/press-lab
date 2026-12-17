import type { Collider, EventQueue } from '@dimforge/rapier3d-compat'
import type { RigidFragment } from '../objects/fracturePhysics'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import { fixedStep } from './rig.mjs'
import type { Trial } from './trial'

interface Load {
  piece: WorkpieceInstance
  collider: Collider
  impulse: number
  shard?: RigidFragment
}

// Only count contacts above the piece. Its supporting reaction below would
// otherwise count the same compression twice.
function transmittedImpulse({ world, plateCollider }: Trial, collider: Collider) {
  let impulse = 0
  world.contactPairsWith(collider, (other) => {
    if (other.handle === plateCollider.handle) return
    world.contactPair(collider, other, (manifold, flipped) => {
      const vertical = manifold.normal().y * (flipped ? -1 : 1)
      if (vertical <= 0) return
      for (let j = 0; j < manifold.numContacts(); j++) impulse += vertical * manifold.contactImpulse(j)
    })
  })
  return impulse
}

/** Resolve one fixed tick before replacing any fractured bodies in the world. */
export function stepCompression(trial: Trial, events: EventQueue, substeps: number) {
  const { world, workpieces, plateCollider } = trial
  const loads = new Map<number, Load>()
  for (const piece of workpieces.values()) {
    const collider = piece.loadCollider
    for (const shard of piece.fragments ?? []) {
      if (shard.geometry.children) loads.set(shard.collider.handle, { piece, collider: shard.collider, shard, impulse: 0 })
    }
    if (collider) loads.set(collider.handle, { piece, collider, impulse: 0 })
  }

  for (let step = 0; step < substeps; step++) {
    world.step(loads.size ? events : undefined)
    if (!loads.size) continue
    // Compound platen contacts can have zero manifold impulses after a coupled
    // soft/rigid solve. Use force events for the plate, manifolds for stacks.
    events.drainContactForceEvents((event) => {
      const a = event.collider1()
      const b = event.collider2()
      const entry = loads.get(a === plateCollider.handle ? b : b === plateCollider.handle ? a : -1)
      if (entry) entry.impulse += Math.abs(event.totalForce().y) * world.timestep
    })
    if (workpieces.size > 1 || loads.size > 1) {
      for (const load of loads.values()) load.impulse += transmittedImpulse(trial, load.collider)
    }
  }

  let fractured = 0
  let singleLoad = 0
  for (const { piece, impulse, shard } of loads.values()) {
    const force = impulse / fixedStep
    if (workpieces.size === 1) singleLoad += force
    if (shard) {
      if (piece.splitShard(shard, force)) fractured++
      continue
    }
    piece.observeCompression(force, fixedStep)
    if (piece.fragments) fractured++
  }
  return { singleLoad, fractured }
}
