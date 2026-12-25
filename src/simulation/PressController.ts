import RAPIER, { type Collider, type RigidBody } from '@dimforge/rapier3d-compat'
import { createFixtureBody, fixtureFloor, type BedFixture } from './bedFixtures'
import { headColliderDesc, pressHeads, ramRadius, type PressHead } from './pressHeads'
import { closedPlateY, defaultForce, openPlateY, plateHalfHeight, type createRig } from './rig.mjs'

export type PressCommand = 'lower' | 'raise' | 'stop'

export const pressSettings = {
  speed: { min: 0.1, max: 0.85, step: 0.05, initial: 0.6 },
  force: { min: 100, max: 3000, step: 100, initial: defaultForce },
}

/** How fast a reset returns the ram, well above any manual speed. */
const returnSpeed = 3

/** Taller than any coil that fits under the open press. */
const ramReach = 1.6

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
  fixture: BedFixture = 'none'
  fixtureBody?: RigidBody
  private fixtureColliders = new Set<number>()
  /** The lower limit asked for; the applied one also keeps the tool clear of the fixture. */
  requestedMinGap: number
  private lowerGap: number
  private upperGap = openGap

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

  fitHead(head: PressHead) {
    const { world, plate, plateCollider } = this.rig
    // A restored world already carries a head; replace whatever hangs below the platen.
    for (let i = plate.numColliders() - 1; i >= 0; i--) {
      const collider = plate.collider(i)
      if (collider.handle !== plateCollider.handle) world.removeCollider(collider, false)
    }
    // A head replaces the flat plate and its carriage.
    plateCollider.setEnabled(head === 'flat')
    const desc = headColliderDesc(head)
    this.headCollider = desc && world.createCollider(desc.setDensity(0)
      .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(0), plate)
    this.ramCollider = desc && world.createCollider(RAPIER.ColliderDesc.cylinder(ramReach / 2, ramRadius)
      .setTranslation(0, pressHeads[head].depth + plateHalfHeight + ramReach / 2, 0).setDensity(0).setEnabled(false), plate)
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

  move(command: PressCommand) {
    this.command = command
    if (command === 'stop') {
      const currentY = this.rig.plate.translation().y
      const holdY = Math.min(this.maxGap + plateHalfHeight, Math.max(this.minGap + plateHalfHeight, currentY))
      this.rig.joint.configureMotorPosition(holdY - openPlateY, 300_000, 3000)
    } else {
      this.drive()
    }
  }

  home() {
    this.command = 'raise'
    this.rig.joint.configureMotorVelocity(returnSpeed, 100_000)
  }

  setTravelLimits(minGap: number, maxGap: number) {
    this.requestedMinGap = minGap
    // A small margin keeps the tool from grinding on the fixture's fixed body at the bottom stop.
    if (this.fixture !== 'none') minGap = Math.max(minGap, this.fixtureFloor + 0.005)
    this.lowerGap = minGap
    this.upperGap = maxGap
    this.rig.joint.setLimits(minGap - openGap, maxGap - openGap)
  }

  setSpeed(speed: number) {
    this.speed = Math.min(pressSettings.speed.max, Math.max(pressSettings.speed.min, speed))
    if (this.command !== 'stop') this.drive()
  }

  setMaxForce(force: number) {
    this.maxForce = Math.min(pressSettings.force.max, Math.max(pressSettings.force.min, force))
    this.rig.joint.setMotorMaxForce(this.maxForce)
  }

  private drive() {
    const target = this.command === 'lower' ? -this.speed : this.speed
    this.rig.joint.configureMotorVelocity(target, 100_000)
  }
}
