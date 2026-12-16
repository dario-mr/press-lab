import { closedPlateY, defaultForce, openPlateY, plateHalfHeight, type createRig } from './rig.mjs'

export type PressCommand = 'lower' | 'raise' | 'stop'

export const pressSettings = {
  speed: { min: 0.1, max: 0.85, step: 0.05, initial: 0.55 },
  force: { min: 100, max: 3000, step: 100, initial: defaultForce },
}

export const openGap = openPlateY - plateHalfHeight
export const closedGap = closedPlateY - plateHalfHeight

export class PressController {
  command: PressCommand = 'stop'
  speed = pressSettings.speed.initial
  maxForce = pressSettings.force.initial
  private lowerGap: number
  private upperGap = openGap

  constructor(private readonly rig: ReturnType<typeof createRig>) {
    this.lowerGap = rig.minGap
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

  setTravelLimits(minGap: number, maxGap: number) {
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
