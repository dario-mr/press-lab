import type { Collider, RigidBody, Vector, World } from '@dimforge/rapier3d-compat'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import type { RigidFragment } from '../objects/fracturePhysics'
import { clockCase } from '../objects/alarmClock'
import { clockParts } from '../objects/clockModel'
import type { WorkpieceId } from '../objects/workpieceDefinitions'

// Intensities are normalised to 0..1 so the audio layer never needs solver units.
export interface SoundEvent {
  kind: 'coin' | 'place' | 'scatter' | 'impact' | 'crack' | 'fracture' | 'buckle' | 'squish' | 'spring' | 'swallow'
  material: WorkpieceId
  intensity: number
  fragment?: boolean
  mass?: number
  /** World position the sound comes from. */
  position: Vector
}

export interface MachineSound {
  /** Plate speed relative to the press's maximum travel speed. */
  motor: number
  /** How much of its force limit the press is using while it pushes. */
  strain: number
  returning?: boolean
  /** Sliding speed at the contact point on the bed, normalized to 0..1. */
  scrape?: number
  /** Growth of a crack before separation. */
  stress?: number
  timeScale?: number
}

const impactThreshold = 0.35 // m/s velocity change within one observation
const impactCooldown = 0.08
const fallSpeed = 0.65 // m/s a soft object's centre must be dropping to count as falling; the press pushes it slower
const deformingRate = 0.05 // m/s change in surface height that counts as being deformed
const rearmSeconds = 1 // an object held still this long takes its current height as its new rest
// Fraction of its resting height an object must give before it sounds, so solver jitter under a
// held load never counts as a new crush.
const crushFraction = 0.04
// Summed edge plastic strain a shell must gain over consecutive deforming frames to crunch.
// A real crush adds about 1 per step; a held load only creeps.
const crunchStrain = 0.5
const clockSounds = {
  handle: { kind: 'buckle', intensity: 0.4, fragment: true },
  bells: { kind: 'crack', intensity: 0.7 },
  glass: { kind: 'fracture', intensity: 0.8 },
  case: { kind: 'buckle', intensity: 0.75 },
  movement: { kind: 'spring', intensity: 0.7 },
} as const
const clamp = (value: number) => Math.min(1, Math.max(0, value))
// Copied, so a solver that reuses its vectors cannot move a queued sound.
const at = ({ x, y, z }: Vector): Vector => ({ x, y, z })
// A broken object no longer has a body of its own; its first piece stands in for it.
const positionOf = (piece: WorkpieceInstance) =>
  at(piece.pose?.position ?? piece.fragments?.[0]?.body.translation() ?? { x: 0, y: 0, z: 0 })

interface Tracked {
  vx: number
  vy: number
  vz: number
  quietFor: number
}

interface Surface {
  height: number
  /** Height when the object last came to rest. */
  rest: number
  stillFor: number
  armed: boolean
  /** Lowest height since the last crush sounded. */
  low?: number
  paste?: number
  plastic?: number
  sinceSound: number
}

export class SoundMonitor {
  scrape = 0
  stress = 0
  private readonly cracks = new WeakMap<WorkpieceInstance, number>()
  private events: SoundEvent[] = []
  private scattering = false
  private readonly bodies = new WeakMap<RigidBody, Tracked>()
  private falls = new WeakMap<WorkpieceInstance, { y: number; speed?: number; quietFor: number }>()
  private cracked = new WeakSet<WorkpieceInstance>()
  private surfaces = new Map<WorkpieceInstance, Surface>()
  private folded = new WeakSet<WorkpieceInstance | RigidBody>()
  private fragmentCounts = new WeakMap<WorkpieceInstance, number>()

  placed(piece: WorkpieceInstance, setDown: boolean) {
    // Moving an object discontinuously must not register as an impact.
    this.falls.delete(piece)
    this.surfaces.delete(piece)
    if (piece.physics?.kind === 'rigid') this.bodies.delete(piece.physics.body)
    if (setDown) this.emit({ kind: 'place', material: piece.definition.id, intensity: 0.65, position: positionOf(piece) })
  }

  private emit(event: SoundEvent) {
    // A stalled renderer must not accumulate an unbounded backlog.
    if (this.events.length < 64) this.events.push(event)
  }

  drain() {
    const events = this.events
    this.events = []
    return events
  }

  // Sample velocity every fixed tick. A slow render frame can contain enough
  // free-fall acceleration to exceed the impact threshold all by itself.
  observeMotion(workpieces: Iterable<WorkpieceInstance>, dt: number, pressing: boolean, world?: World) {
    // At most one contact query per tick, even when a whole pile is moving.
    let fastest: Collider | undefined
    let speed2 = 0.12 ** 2
    const sliding = (v: Vector, collider: Collider) => {
      const lateral = v.x * v.x + v.z * v.z
      if (lateral > speed2 && Math.abs(v.y) < 0.14) {
        fastest = collider
        speed2 = lateral
      }
    }
    this.scrape *= Math.exp(-dt * 22)
    this.stress = 0
    let fastChips = 0
    for (const workpiece of workpieces) {
      const id = workpiece.definition.id
      if (!workpiece.fragments && workpiece.cracking > 0) {
        const extent = workpiece.cracking
        if (extent > (this.cracks.get(workpiece) ?? 0)) this.stress = Math.max(this.stress, extent)
        this.cracks.set(workpiece, extent)
      }
      if (!workpiece.fragments && workpiece.cracking > 0.15 && !this.cracked.has(workpiece)) {
        this.cracked.add(workpiece)
        this.emit({ kind: 'crack', material: id, intensity: 0.7, position: positionOf(workpiece) })
      }
      if (workpiece.fragments) {
        // The base of a bulb, the case of a keyboard or the floor of a car gives way once, some time after the first break.
        const isFolded = ({ geometry }: RigidFragment) => geometry.bulbBase === 'folded' || geometry.keyboard?.crease !== undefined || geometry.toyCar?.half !== undefined
        let folds = false
        if (!this.folded.has(workpiece) && workpiece.fragments.some(isFolded)) {
          this.folded.add(workpiece)
          folds = !workpiece.restoredFragments?.some(isFolded)
        }
        if (folds && id === 'bulb') this.emit({ kind: 'buckle', material: id, intensity: 0.73, position: positionOf(workpiece) })
        const previous = this.fragmentCounts.get(workpiece) ?? workpiece.restoredFragments?.length
        const count = workpiece.fragments.length
        if (count > (previous ?? 0)) {
          // The clock's first fragment is the handle once it flies off.
          const clock = id === 'alarmclock' ? clockCase(workpiece.fragments) : undefined
          const position = clock ? at(clock.core.body.translation()) : positionOf(workpiece)
          if (id === 'laptop' && count === 2) this.emit({ kind: 'buckle', material: id, intensity: 0.66, position })
          // A car creaks on its springs before its windows burst.
          else if (id === 'toycar' && !previous) this.emit({ kind: 'spring', material: id, intensity: 0.6, position })
          else if (clock) this.emit({ ...clockSounds[clock.stage], material: id, position })
          else if (id === 'toycar' && folds) this.emit({ kind: 'buckle', material: id, intensity: 0.75, position })
          // The case holds most of a laptop's parts, and its burst is the main break. The glass only cracks.
          // Caps pop off a keyboard before its case snaps.
          else if (id === 'keyboard' ? folds : !previous || ((id === 'laptop' || id === 'toycar') && count - previous > 30)) {
            this.emit({ kind: 'fracture', material: id, mass: workpiece.definition.mass, intensity: clamp(workpiece.definition.mass / 2.5 + 0.4), position })
          } else this.emit({ kind: 'crack', material: id, intensity: 0.55, fragment: true, position })
          this.fragmentCounts.set(workpiece, count)
        }
      }

      const physics = workpiece.physics
      if (physics?.kind === 'rigid') {
        const velocity = physics.body.linvel()
        // The press arriving is silent; an object sounds once it cracks, breaks or folds.
        sliding(velocity, physics.collider)
        this.observeBody(physics.body, id, dt, velocity, false, false, pressing && workpiece.load > 0)
        // One rattle as several chips escape together. A vertical drop only makes impact sounds.
        if (id === 'chips' && Math.hypot(velocity.x, velocity.z) > 0.75) {
          if (++fastChips === 3 && !this.scattering) {
            this.emit({ kind: 'scatter', material: id, intensity: 0.9, position: positionOf(workpiece) })
            this.scattering = true
          }
        }
      }
      if (physics?.kind === 'deformable') this.observeFall(workpiece, id, physics.body.centerOfMass(), dt)
      for (const { body, collider, geometry, squash, pickup } of workpiece.fragments ?? []) {
        // The metal and the wax of a lamp each give way once. Pieces that a scene restored flat stay silent.
        const { lamp, clock } = geometry
        if (lamp && squash?.some(({ left }) => left < 0.92) && !this.folded.has(body)) {
          this.folded.add(body)
          if (this.bodies.has(body)) {
            this.emit({ kind: lamp.kind === 'wax' ? 'squish' : 'buckle', material: id, intensity: 0.7, position: at(body.translation()) })
          }
        }
        // The wheels and the body of a car land with the weight of the whole. Only its glass tinkles. Soft wax lands without a sound.
        // The bells of a clock ring, its small parts tinkle, and its glass is only heard as it bursts.
        const kind = clock && clockParts[clock.piece].kind
        const small = !lamp && (!geometry.toyCar || geometry.toyCar.piece! > 5) && kind !== 'sheet'
        const silent = lamp?.kind === 'wax' || kind === 'splinter'
        const velocity = body.linvel()
        if (!silent && !pickup?.wet && id !== 'apple' && id !== 'melon') sliding(velocity, collider)
        this.observeBody(body, id, dt, velocity, small, geometry.coin || kind === 'bell', silent)
      }
    }
    if (!fastChips) this.scattering = false
    if (fastest && world) this.observeSlide(world, fastest)
    if (this.scrape < 0.01) this.scrape = 0
  }

  private observeSlide(world: World, collider: Collider) {
    const body = collider.parent()!
    world.contactPairsWith(collider, other => {
      if (!other.parent()?.isFixed()) return
      world.contactPair(collider, other, manifold => {
        if (!manifold.numSolverContacts()) return
        const point = manifold.solverContactPoint(0)
        if (!point || Math.abs(point.y) > 0.015) return
        // At rolling contact this is close to zero even when the centre moves fast.
        const v = body.velocityAtPoint(point)
        this.scrape = Math.max(this.scrape, clamp((Math.hypot(v.x, v.z) - 0.08) / 1.5))
      })
    })
  }

  // Elastic bodies stop over several ticks. Use their incoming speed for
  // loudness and the first rapid deceleration for the timing of the hit.
  private observeFall(piece: WorkpieceInstance, material: WorkpieceId, centre: Vector, dt: number) {
    const { y } = centre
    const last = this.falls.get(piece)
    const speed = last && (last.y - y) / dt
    let quietFor = (last?.quietFor ?? impactCooldown) + dt
    if (last?.speed !== undefined && speed !== undefined && last.speed > fallSpeed &&
        last.speed - speed > 0.18 && quietFor >= impactCooldown) {
      this.emit({ kind: 'impact', material, mass: piece.definition.mass, intensity: clamp(last.speed / 4), position: at(centre) })
      quietFor = 0
    }
    this.falls.set(piece, { y, speed, quietFor })
  }

  observeSurfaces(workpieces: Iterable<WorkpieceInstance>, dt: number, lowering: boolean) {
    const seenSurfaces = new Map<WorkpieceInstance, Surface>()
    for (const workpiece of workpieces) {
      // Plastic solids can rock as the load comes off. Only arm a fresh squeeze on the downstroke.
      const { definition } = workpiece
      if (!lowering && (definition.tube || definition.representation === 'volumetric' && definition.material.plasticity)) continue
      if (workpiece.surface) this.observeSurface(workpiece, workpiece.definition.id, dt, seenSurfaces)
    }
    this.surfaces = seenSurfaces
  }

  private observeBody(body: RigidBody, material: WorkpieceId, dt: number, { x, y, z }: Vector, fragment = false, coin = false, pressed = false) {
    const previous = this.bodies.get(body)
    const tracked = { vx: x, vy: y, vz: z, quietFor: pressed ? 0 : (previous?.quietFor ?? impactCooldown) + dt }
    this.bodies.set(body, tracked)
    if (!previous || body.isSleeping()) return
    const change = Math.hypot(x - previous.vx, y - previous.vy, z - previous.vz)
    if (change < impactThreshold || tracked.quietFor < impactCooldown) return
    tracked.quietFor = 0
    // Heavier bodies sound louder for the same velocity change.
    const mass = body.mass()
    const intensity = clamp((change / 3) * Math.min(1.5, 0.5 + Math.sqrt(mass)))
    this.emit({ kind: coin ? 'coin' : 'impact', material, mass, intensity, fragment, position: at(body.translation()) })
  }

  // Shells crunch for as long as they keep folding. Elastic objects sound once when a crush
  // begins. Neither sounds while a load is merely held.
  private observeSurface(workpiece: WorkpieceInstance, material: WorkpieceId, dt: number, seen: Map<WorkpieceInstance, Surface>) {
    const height = workpiece.height ?? 0
    const previous = this.surfaces.get(workpiece)
    // Settling after placement moves far less than the crush threshold, so new objects start armed.
    const crunchInterval = material === 'bottle' ? 0.19 : 0.12
    const tracked: Surface = previous ? { ...previous, height, sinceSound: previous.sinceSound + dt } : { height, rest: height, stillFor: 0, armed: true, sinceSound: crunchInterval }
    seen.set(workpiece, tracked)
    if (!previous || dt <= 0) return

    // A narrow tool can empty part of the tube without changing its overall height.
    if (workpiece.definition.tube) {
      const amount = workpiece.surface?.paste ?? 0
      tracked.paste ??= amount
      if (amount - tracked.paste >= 0.018 && tracked.sinceSound >= 0.19) {
        this.emit({ kind: 'buckle', material, intensity: clamp(0.55 + amount), position: positionOf(workpiece) })
        tracked.paste = amount
        tracked.sinceSound = 0
      }
      return
    }
    const rate = Math.abs(height - previous.height) / dt
    if (rate < deformingRate) {
      tracked.stillFor += dt
      // Strain must accumulate while moving; creep during a hold never adds up to a crunch.
      tracked.plastic = undefined
      if (tracked.stillFor >= rearmSeconds) {
        tracked.armed = true
        tracked.rest = height
        tracked.low = undefined
      }
      return
    }
    tracked.stillFor = 0

    const { behaviours } = workpiece.definition
    if (workpiece.definition.representation === 'thin-shell' && behaviours.includes('plastic')) {
      // Only scan edges while moving; the scan is linear in edge count.
      const plastic = workpiece.damage?.totalPlasticStrain ?? 0
      tracked.plastic ??= plastic
      if (plastic - tracked.plastic < crunchStrain || tracked.sinceSound < crunchInterval) return
      tracked.plastic = plastic
      tracked.sinceSound = 0
      this.emit({ kind: 'buckle', material, intensity: clamp(0.5 + rate), position: positionOf(workpiece) })
      return
    }

    const jitter = crushFraction * tracked.rest
    if (!tracked.armed) {
      // Springing back re-arms at once, so pressing again sounds without a pause.
      tracked.low = Math.min(tracked.low ?? height, height)
      if (height - tracked.low < jitter) return
      tracked.armed = true
      tracked.low = undefined
      // A partial rebound counts from here, not from the height before the last crush.
      tracked.rest = height
    }
    // Only compression sounds; springing back after unloading is silent.
    tracked.rest = Math.max(tracked.rest, height)
    if (tracked.rest - height < jitter) return
    const kind = behaviours.includes('mechanical') ? 'spring' : 'squish'
    // Landing already plays the material's impact. A coil goes on squashing for a while after it.
    const fall = this.falls.get(workpiece)
    const landing = fall && ((fall.speed ?? 0) > fallSpeed || fall.quietFor < (kind === 'spring' ? 0.4 : impactCooldown))
    if (!landing) {
      this.emit({ kind, material, intensity: clamp(rate / 0.8), position: positionOf(workpiece) })
    }
    tracked.armed = false
    tracked.low = height
  }
}
