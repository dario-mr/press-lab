import { attractMagnets } from '../objects/magneticBalls'
import { ActiveHooks, SolverFlags, type PhysicsHooks, type Collider, type EventQueue } from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import type { ToolContact } from '../objects/contactFracture'
import type { RigidFragment } from '../objects/fracturePhysics'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import { printBladeContact, printContact, printMelonCut } from './contactPrints'
import { bedFixtures } from './bedFixtures'
import { occupiedBounds } from './placement'
import { pressHeads, wedgeEdge } from './pressHeads'
import { fixedStep, floorY, plateHalfHeight } from './rig.mjs'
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
  floorImpulse?: number
  direct?: boolean
  shard?: RigidFragment
}

// Read each manifold once, even when both bodies carry loads. Only the lower body
// receives compression. Tool impulses come from the force events instead.
function transmitLoads({ world, plateCollider, controller }: Trial, loads: Map<number, Load>) {
  const { narrowPhase, bodies } = world
  const head = controller.headCollider?.handle
  const normal = new Vector3()
  for (const [handle, load] of loads) {
    narrowPhase.contactPairsWith(handle, other => {
      if (other === plateCollider.handle || other === head) return
      const neighbour = loads.get(other)
      if (neighbour && other < handle) return
      narrowPhase.contactPair(handle, other, bodies, (manifold, flipped) => {
        const count = manifold.numContacts()
        if (!count) return
        const vertical = manifold.normal(normal).y * (flipped ? -1 : 1)
        const lower = vertical > 0 ? load : neighbour
        if (!lower || !vertical) return
        let impulse = 0
        for (let j = 0; j < count; j++) impulse += Math.abs(vertical) * manifold.contactImpulse(j)
        lower.impulse += impulse
        lower.stress += impulse
      })
    })
  }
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

// Only these can carry the whole edge of a wedge. Round and hollow objects meet it in a few points
// wherever it lands, and their thresholds already allow for that.
const flatFaced = new Set(['cuboid', 'cored-brick', 'crate', 'ice'])

/** A wedge resting on part of its edge presses harder there, until a corner feels the same as the point. */
function headConcentration({ world, controller }: Trial, { piece, collider, shard }: Load) {
  const { concentration } = pressHeads[controller.head]
  const { definition } = piece
  if (controller.head !== 'wedge' || shard || definition.representation !== 'rigid' || !flatFaced.has(definition.geometry)) return concentration
  // Hollow blocks touch it with several hulls, which report contact points but no solver contacts.
  const contacts: { along: number; distance: number }[] = []
  world.contactPair(collider, controller.headCollider!, (manifold, flipped) => {
    for (let i = 0; i < manifold.numContacts(); i++) {
      const point = flipped ? manifold.localContactPoint1(i) : manifold.localContactPoint2(i)
      if (point) contacts.push({ along: point.z, distance: manifold.contactDist(i) })
    }
  })
  if (!contacts.length) return concentration
  const closest = Math.min(...contacts.map(({ distance }) => distance))
  const touching = contacts.filter(({ distance }) => distance < closest + 0.005).map(({ along }) => along)
  const { min, max } = occupiedBounds(piece)
  // A short object is fully supported once the edge spans it.
  const supported = (Math.max(...touching) - Math.min(...touching)) / Math.min(wedgeEdge, max.z - min.z)
  return Math.min(pressHeads.point.concentration, concentration / Math.min(1, supported))
}

// Only the two colliders that were pressed into one another may overlap. Rapier cannot
// be queried inside a hook, so collect the pairs before stepping the world.
function contactFilter(pairs: Map<number, number>): PhysicsHooks {
  return {
    filterContactPair(a, b) {
      return pairs.get(a) === b || pairs.get(b) === a ? null : SolverFlags.COMPUTE_IMPULSE
    },
    filterIntersectionPair: () => true,
  }
}

/** Resolve one fixed tick before replacing any fractured bodies in the world. */
export function stepCompression(trial: Trial, events: EventQueue, substeps: number, detectContact: boolean) {
  const { world, workpieces, plateCollider, controller } = trial
  const head = controller.headCollider?.handle
  const tool = (handle: number) => handle === plateCollider.handle || handle === head
  controller.ramCollider?.setEnabled([...workpieces.values()].some(({ definition }) => definition.representation === 'wire' || definition.press?.solidRod))
  let contact = false
  const loads = new Map<number, Load>()
  let trapped: Map<number, number> | undefined
  for (const piece of workpieces.values()) {
    piece.load = 0
    piece.touchedByTool = false
    const collider = piece.loadCollider
    const { material } = piece.definition
    const everyShard = 'stiffContacts' in material && material.stiffContacts
    for (const shard of piece.fragments ?? []) {
      if (shard.trappedBy) {
        const { collider, trappedBy } = shard
        if (trappedBy.isValid() && collider.contactCollider(trappedBy, 0.002)) {
          trapped ??= new Map()
          trapped.set(collider.handle, trappedBy.handle)
        } else {
          collider.setActiveHooks(ActiveHooks.NONE)
          shard.trappedBy = undefined
        }
      }
      if (piece.canLoadShard(shard) || everyShard) loads.set(shard.collider.handle, { piece, collider: shard.collider, shard, impulse: 0, stress: 0, support: 0 })
    }
    if (collider) loads.set(collider.handle, { piece, collider, impulse: 0, stress: 0, support: 0 })
  }

  const hooks = trapped && contactFilter(trapped)
  for (let step = 0; step < substeps; step++) {
    attractMagnets(workpieces.values(), world.timestep)
    world.step(loads.size || detectContact ? events : undefined, hooks)
    if (!loads.size && !detectContact) continue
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
      if (!tool(a) && !tool(b)) {
        // Only the floor collider is fixed with its centre below the workshop floor.
        const entry = loads.get(a) ?? loads.get(b)
        if (!entry || entry.shard) return
        const other = world.getCollider(entry.collider.handle === a ? b : a)
        if (other.translation().y < floorY && other.parent()?.isFixed()) {
          entry.floorImpulse = (entry.floorImpulse ?? 0) + Math.abs(event.totalForce().y) * world.timestep
        }
        return
      }
      // Loose chips and detached fragments can touch the tool without carrying a fracture load.
      contact = true
      const entry = loads.get(tool(a) ? b : a)
      if (!entry) return
      const vertical = Math.abs(event.totalForce().y) * world.timestep
      entry.impulse += vertical
      entry.direct = true
      if (!entry.shard) entry.piece.touchedByTool = true
      // A head's sloped faces turn thrust into larger normal forces that wedge a piece apart, and in
      // a brick's core opposite sides cancel in the vector sum. The summed magnitudes keep them.
      entry.stress += a === head || b === head
        ? headConcentration(trial, entry) * event.totalForceMagnitude() * world.timestep
        : vertical
    })
    if (workpieces.size > 1 || loads.size > 1) transmitLoads(trial, loads)
  }

  let changed = 0
  let singleLoad = 0
  const tip = new Vector3().copy(trial.plate.translation()).setY(controller.gap)
  for (const { piece, impulse, stress, support, shard, direct, collider, floorImpulse } of loads.values()) {
    if (workpieces.size === 1) singleLoad += impulse / fixedStep
    // The load from above and the reaction from below are the same squeeze; count the harsher one.
    const force = Math.max(stress, support) / fixedStep
    piece.load += force
    if (shard) {
      const collapses = controller.command === 'lower' && controller.head !== 'flat'
        && piece.fracturePolicy?.collapsesAround?.(shard, tip)
      const load = collapses ? Math.max(force, controller.maxForce) : force
      if (force > 0 && controller.command === 'lower' && piece.definition.representation === 'rigid') {
        const { material, size, id } = piece.definition
        if (direct && controller.head === 'wedge') printBladeContact(trial, shard, id)
        if (force >= (material.fracture?.secondaryForce ?? Infinity) * (size?.factor ?? 1) ** 2) {
          printContact(trial, shard, id)
        }
      }
      if (piece.splitShard(shard, load, direct ? controller.head : undefined,
        // An edge or tip splits what it touches at once. Blunt heads crush by holding on.
        direct && (controller.head === 'wedge' || controller.head === 'point') ? Infinity : fixedStep, tip, controller.head)) changed++
      continue
    }
    // Shattering removes the intact collider, so take its centre while it still exists.
    const melon = direct && controller.head === 'wedge' && piece.definition.id === 'melon' ? collider.translation() : undefined
    const contactAtTool = direct ? () => toolContact(trial, collider, piece.definition.size?.factor ?? 1) : undefined
    piece.observeCompression(force, fixedStep, contactAtTool, floorImpulse)
    if (!piece.fragments) continue
    if (melon) printMelonCut(trial.residue.marks, melon, piece.definition.dimensions.width / 2, tip.y)
    changed++
    const pour = piece.fracturePolicy?.spill?.(piece.fragments, piece.definition.size?.factor ?? 1)
    if (pour) trial.residue.pours.push({ ...pour, piece: piece.id })
  }
  return { singleLoad, changed, contact }
}
