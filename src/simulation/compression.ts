import { attractMagnets } from '../objects/magneticBalls'
import type { Collider, EventQueue } from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import type { ToolContact } from '../objects/contactFracture'
import type { RigidFragment } from '../objects/fracturePhysics'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import { bedFixtures } from './bedFixtures'
import { pressHeads } from './pressHeads'
import { fixedStep, plateHalfHeight } from './rig.mjs'
import type { Trial } from './trial'

interface Load {
  piece: WorkpieceInstance
  collider: Collider
  /** Vertical impulse from above: the load reading. */
  impulse: number
  /** What the fracture checks feel: the same load, with the head's share concentrated. */
  stress: number
  /** The fixture's reaction from below, concentrated the same way. */
  support: number
  direct?: boolean
  shard?: RigidFragment
}

// Only count contacts above the piece. Its supporting reaction below would
// otherwise count the same compression twice.
function transmittedImpulse({ world, plateCollider, controller }: Trial, collider: Collider) {
  let impulse = 0
  world.contactPairsWith(collider, (other) => {
    if (other.handle === plateCollider.handle || other.handle === controller.headCollider?.handle) return
    world.contactPair(collider, other, (manifold, flipped) => {
      const vertical = manifold.normal().y * (flipped ? -1 : 1)
      if (vertical <= 0) return
      for (let j = 0; j < manifold.numContacts(); j++) impulse += vertical * manifold.contactImpulse(j)
    })
  })
  return impulse
}

// Read the contact patch when a rind yields or a tool breaks a body.
// Rapier solver contacts are world-space, including contacts inside compound cores.
function toolContact({ world, controller, plate }: Trial, collider: Collider, scale: number): ToolContact | undefined {
  const { head, headCollider } = controller
  const body = collider.parent()
  if (!body) return
  const point = new Vector3()
  let count = 0
  if (headCollider && head !== 'cylinder') world.contactPair(collider, headCollider, manifold => {
    for (let i = 0; i < manifold.numSolverContacts(); i++) {
      const p = manifold.solverContactPoint(i)
      if (!p) continue
      point.add(p)
      count++
    }
  })
  const tool = new Quaternion().copy(plate.rotation())
  const tip = new Vector3(0, -plateHalfHeight, 0).applyQuaternion(tool).add(plate.translation())
  // Perimeter cuts stay centred on the tool even in partial contact.
  if (count) point.divideScalar(count)
  else point.copy(tip)
  const inverse = new Quaternion().copy(body.rotation()).invert()
  point.sub(body.translation()).applyQuaternion(inverse).divideScalar(scale)
  tip.sub(body.translation()).applyQuaternion(inverse).divideScalar(scale)
  return { head, point: point.toArray(), tip: tip.toArray(), rotation: inverse.multiply(tool).toArray() }
}

/** Resolve one fixed tick before replacing any fractured bodies in the world. */
export function stepCompression(trial: Trial, events: EventQueue, substeps: number) {
  const { world, workpieces, plateCollider, controller } = trial
  const head = controller.headCollider?.handle
  const tool = (handle: number) => handle === plateCollider.handle || handle === head
  controller.ramCollider?.setEnabled([...workpieces.values()].some(({ definition }) => definition.representation === 'wire'))
  const loads = new Map<number, Load>()
  for (const piece of workpieces.values()) {
    const collider = piece.loadCollider
    for (const shard of piece.fragments ?? []) {
      if (shard.geometry.children) loads.set(shard.collider.handle, { piece, collider: shard.collider, shard, impulse: 0, stress: 0, support: 0 })
    }
    if (collider) loads.set(collider.handle, { piece, collider, impulse: 0, stress: 0, support: 0 })
  }

  for (let step = 0; step < substeps; step++) {
    attractMagnets(workpieces.values(), world.timestep)
    world.step(loads.size ? events : undefined)
    if (!loads.size) continue
    // Compound platen contacts can have zero manifold impulses after a coupled
    // soft/rigid solve. Use force events for the plate, manifolds for stacks.
    events.drainContactForceEvents((event) => {
      const a = event.collider1()
      const b = event.collider2()
      if (controller.isFixture(a) || controller.isFixture(b)) {
        const entry = loads.get(controller.isFixture(a) ? b : a)
        if (entry) entry.support += bedFixtures[controller.fixture].concentration * event.totalForceMagnitude() * world.timestep
        return
      }
      const entry = loads.get(tool(a) ? b : tool(b) ? a : -1)
      if (!entry) return
      const vertical = Math.abs(event.totalForce().y) * world.timestep
      entry.impulse += vertical
      entry.direct = true
      // A head's sloped faces turn thrust into larger normal forces that wedge a piece apart, and in
      // a brick's core opposite sides cancel in the vector sum. The summed magnitudes keep them.
      entry.stress += a === head || b === head
        ? pressHeads[controller.head].concentration * event.totalForceMagnitude() * world.timestep
        : vertical
    })
    if (workpieces.size > 1 || loads.size > 1) {
      for (const load of loads.values()) {
        const transmitted = transmittedImpulse(trial, load.collider)
        load.impulse += transmitted
        load.stress += transmitted
      }
    }
  }

  let changed = 0
  let singleLoad = 0
  for (const { piece, impulse, stress, support, shard, direct, collider } of loads.values()) {
    if (workpieces.size === 1) singleLoad += impulse / fixedStep
    // The load from above and the reaction from below are the same squeeze; count the harsher one.
    const force = Math.max(stress, support) / fixedStep
    if (shard) {
      // Falling splinters and the landing impact must not open the next doll.
      if (shard.geometry.dollScale !== undefined && !direct) continue
      // A narrow punch fits inside the exposed rim. Let the weakened band
      // buckle when the descending tip passes its midpoint, without adding a
      // solid collision surface that would trap the loose glass above it.
      let load = force
      if (shard.geometry.disco === 'shell' && shard.geometry.parts && controller.command === 'lower' &&
          controller.head !== 'flat') {
        const tip = new Vector3().copy(trial.plate.translation())
        tip.y = controller.gap
        tip.sub(shard.body.translation()).applyQuaternion(new Quaternion().copy(shard.body.rotation()).invert())
          .add(shard.geometry.center)
        const rim = shard.geometry.parts[0].center
        if (tip.y <= rim.y && Math.hypot(tip.x, tip.z) < Math.hypot(rim.x, rim.z)) load = Math.max(load, controller.maxForce)
      }
      if (piece.splitShard(shard, load, direct && controller.head !== 'flat',
        // An edge or tip splits what it touches at once. Blunt heads crush by holding on.
        direct && (controller.head === 'wedge' || controller.head === 'point') ? Infinity : fixedStep)) changed++
      continue
    }
    piece.observeCompression(force, fixedStep, direct
      ? () => toolContact(trial, collider, piece.definition.size?.factor ?? 1) : undefined)
    if (piece.fragments) changed++
  }
  return { singleLoad, changed }
}
