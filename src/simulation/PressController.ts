import RAPIER, { RigidBodyType, type Collider, type RigidBody } from '@dimforge/rapier3d-compat'
import { createFixtureBody, fixtureFloor, type BedFixture } from './bedFixtures'
import { headBorder, pressHeads, ramRadius, type PressHead } from './pressHeads'
import { closedPlateY, defaultForce, fixedStep, openPlateY, plateHalfHeight, type createRig } from './rig.mjs'

export type PressCommand = 'lower' | 'raise' | 'stop'

export const pressSettings = {
  speed: { min: 0.1, max: 0.85, step: 0.05, initial: 0.6 },
  force: { min: 100, max: 3000, step: 100, initial: defaultForce },
}

/** How fast a reset returns the ram, well above any manual speed. */
const returnSpeed = 3

/** The joint motor that drives the ram: a stiff speed control, and a spring that holds it where it stops. */
const driveGain = 100_000
// Equivalent hydraulic power at the piston, in simulation units (force × speed).
const pumpPower = pressSettings.speed.initial * defaultForce
const hold = { stiffness: 300_000, damping: 3000 }

/** Taller than any coil that fits under the open press. */
const ramReach = 1.6

/** Keeps a tool from grinding on what lies right under it, such as a fixture's fixed body at the bottom stop. */
export const toolClearance = 0.005

export const openGap = openPlateY - plateHalfHeight
export const closedGap = closedPlateY - plateHalfHeight

export class PressController {
  command: PressCommand = 'stop'
  speed = pressSettings.speed.initial
  maxForce = pressSettings.force.initial
  head: PressHead = 'flat'
  headCollider?: Collider
  /** The ram above a head: solid only for a coil, which can slip past the head and hang from its back. */
  ramCollider?: Collider
  /**
   * How hard the ram pushes down, in newtons. The solver reports no force for soft bodies or joints,
   * so this repeats its motor model from the speed and height it settled on.
   */
  thrust = 0
  private driveSpeed = pressSettings.speed.initial
  private filteredLoad = 0
  // Normalized elastic deflection. Fixed ticks keep release and replay in phase.
  gauge = 0
  flex = 0
  private flexVelocity = 0
  hose = 0
  private hoseVelocity = 0
  fixture: BedFixture = 'none'
  fixtureBody?: RigidBody
  private fixtureColliders = new Set<number>()
  /** The lower limit asked for; the applied one also keeps the tool clear of the fixture. */
  requestedMinGap: number
  private lowerGap: number
  private upperGap = openGap
  private holdY = openPlateY
  locked = false

  constructor(private readonly rig: ReturnType<typeof createRig>) {
    this.lowerGap = this.requestedMinGap = rig.minGap
    this.move('stop')
  }

  get gap() {
    return this.rig.plate.translation().y - plateHalfHeight
  }

  get stopped() {
    return Math.abs(this.rig.plate.linvel().y) < 0.012
  }

  get minGap() {
    return this.lowerGap
  }

  get maxGap() { return this.upperGap }

  get headDepth() { return pressHeads[this.head].depth }

  /** Read the ram's force once per step. Between steps, a command that has yet to move the plate would look like a jam. */
  measureThrust() {
    // A locked ram no longer gives under its load. Keep the last reading.
    if (!this.locked) this.readMotor()
    const load = this.thrust / pressSettings.force.max
    // A pressure-compensated pump rolls off flow near relief. Filter out brief
    // collision spikes and recover flow gradually when the specimen breaks.
    if (this.command === 'lower') {
      this.filteredLoad += (this.thrust - this.filteredLoad) * 0.05
      if (this.filteredLoad * this.speed > pumpPower || this.driveSpeed !== this.speed) this.drive()
    }
    // The needle lags the measured force, including in single-step and slow replay.
    this.gauge += (this.thrust - this.gauge) * (1 - Math.exp(-14 * fixedStep))
    if (Math.abs(this.gauge - this.thrust) < 1) this.gauge = this.thrust
    // The steel unloads first. The longer rubber loops settle over several cycles.
    this.flexVelocity += ((load - this.flex) * 3600 - 42 * this.flexVelocity) * fixedStep
    this.flex += this.flexVelocity * fixedStep
    this.hoseVelocity += ((load - this.hose) * 520 - 12 * this.hoseVelocity) * fixedStep
    this.hose += this.hoseVelocity * fixedStep
  }

  private readMotor() {
    const velocity = this.rig.plate.linvel().y
    const force = this.command === 'raise' ? 0
      : this.command === 'lower' ? driveGain * (velocity + this.driveSpeed)
      : hold.stiffness * (this.rig.plate.translation().y - this.holdY) + hold.damping * velocity
    this.thrust = Math.min(this.maxForce, Math.max(0, force))
  }

  /** Bolt on a head, or adopt the colliders a restored world already carries for it. New ones would touch a tick later in a replay. */
  fitHead(head: PressHead, restored = false) {
    const { world, plate, plateCollider } = this.rig
    const fitted = Array.from({ length: plate.numColliders() }, (_, i) => plate.collider(i))
      .filter(({ handle }) => handle !== plateCollider.handle)
    if (restored) [this.headCollider, this.ramCollider] = fitted
    else {
      for (const collider of fitted) world.removeCollider(collider, false)
      // A head replaces the flat plate and its carriage.
      plateCollider.setEnabled(head === 'flat')
      const desc = headColliderDesc(head)
      this.headCollider = desc && world.createCollider(desc.setDensity(0)
        .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(0), plate)
      this.ramCollider = desc && world.createCollider(RAPIER.ColliderDesc.cylinder(ramReach / 2, ramRadius)
        .setTranslation(0, pressHeads[head].depth + plateHalfHeight + ramReach / 2, 0).setDensity(0).setEnabled(false), plate)
    }
    this.head = head
    this.setTravelLimits(this.requestedMinGap, this.upperGap)
  }

  /** Bolt a fixture to the bed, or adopt the body a restored world already carries for it. */
  fitFixture(fixture: BedFixture, body?: RigidBody) {
    const { world } = this.rig
    if (!body) {
      if (this.fixtureBody) world.removeRigidBody(this.fixtureBody)
      body = createFixtureBody(world, fixture)
    }
    this.fixture = fixture
    this.fixtureBody = body
    this.fixtureColliders = new Set(Array.from({ length: body?.numColliders() ?? 0 }, (_, i) => body!.collider(i).handle))
    this.setTravelLimits(this.requestedMinGap, this.upperGap)
  }

  isFixture(handle: number) {
    return this.fixtureColliders.has(handle)
  }

  /** How low the fitted head can go before it meets the fixture. */
  get fixtureFloor() {
    const { footprint: [halfX, halfZ] } = pressHeads[this.head]
    return fixtureFloor(this.fixture, halfX, halfZ)
  }

  get atTop() {
    return this.gap >= this.maxGap - 0.001 && this.stopped
  }

  get atBottom() {
    return this.gap <= this.minGap + 0.001 && this.stopped
  }

  /** Holds the ram rigidly. Squashed clay and trapped debris can kick the hold's spring for good. */
  lock() {
    this.rig.plate.setLinvel({ x: 0, y: 0, z: 0 }, true)
    this.setLocked(true)
  }

  private setLocked(locked: boolean) {
    this.locked = locked
    // Locking only its translation would let the load tip a narrow head over.
    this.rig.plate.setBodyType(locked ? RigidBodyType.Fixed : RigidBodyType.Dynamic, true)
  }

  move(command: PressCommand) {
    this.setLocked(false)
    if (command !== 'lower') this.filteredLoad = 0
    this.command = command
    if (command === 'stop') {
      const currentY = this.rig.plate.translation().y
      this.holdY = Math.min(this.maxGap + plateHalfHeight, Math.max(this.minGap + plateHalfHeight, currentY))
      this.rig.joint.configureMotorPosition(this.holdY - openPlateY, hold.stiffness, hold.damping)
    } else {
      this.drive()
    }
  }

  home() {
    this.command = 'raise'
    this.rig.joint.configureMotorVelocity(returnSpeed, driveGain)
  }

  setTravelLimits(minGap: number, maxGap: number) {
    this.requestedMinGap = minGap
    if (this.fixture !== 'none') minGap = Math.max(minGap, this.fixtureFloor + toolClearance)
    this.lowerGap = minGap
    this.upperGap = maxGap
    this.rig.joint.setLimits(minGap - openGap, maxGap - openGap)
    // Limits are set again after every edit, which can take the load away.
    this.setLocked(false)
  }

  setSpeed(speed: number) {
    this.speed = Math.min(pressSettings.speed.max, Math.max(pressSettings.speed.min, speed))
    if (this.command !== 'stop') this.drive()
  }

  setMaxForce(force: number) {
    this.maxForce = Math.min(pressSettings.force.max, Math.max(pressSettings.force.min, force))
    this.rig.joint.setMotorMaxForce(this.maxForce)
    // A weaker hold may have to give way.
    this.setLocked(false)
  }

  private drive() {
    this.driveSpeed = Math.min(this.speed, pumpPower / Math.max(1, this.filteredLoad))
    const target = this.command === 'lower' ? -this.driveSpeed : this.speed
    this.rig.joint.configureMotorVelocity(target, driveGain)
  }
}

function headColliderDesc(head: PressHead) {
  const tip = -plateHalfHeight
  switch (head) {
    case 'flat': return undefined
    case 'point': {
      const { length, radius } = pressHeads.point
      // A cone's apex is at +Y; a half turn about X points it down.
      return RAPIER.ColliderDesc.roundCone(length / 2 - headBorder, radius - headBorder, headBorder)
        .setTranslation(0, tip + length / 2, 0).setRotation({ x: 1, y: 0, z: 0, w: 0 })
    }
    case 'wedge': {
      const { length, halfWidth, halfLength } = pressHeads.wedge
      const [w, l, top] = [halfWidth - headBorder, halfLength - headBorder, length - headBorder]
      const points = new Float32Array([-w, top, -l, w, top, -l, -w, top, l, w, top, l, 0, headBorder, -l, 0, headBorder, l])
      return RAPIER.ColliderDesc.roundConvexHull(points, headBorder)!.setTranslation(0, tip, 0)
    }
    case 'cylinder': {
      const { length, radius } = pressHeads.cylinder
      return RAPIER.ColliderDesc.roundCylinder(length / 2 - headBorder, radius - headBorder, headBorder)
        .setTranslation(0, tip + length / 2, 0)
    }
  }
}
