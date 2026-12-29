import type { PressController } from './PressController'
import { fixedStep } from './rig.mjs'
import { settleSteps } from './trial'

type Cycle = 'lowering' | 'loaded' | 'raising' | 'recovering' | 'complete'
const holdSteps = 180
const stallSteps = 16

export class PressCycle {
  private cycle?: Cycle
  private idleSteps = 0
  private stillSteps = 0
  private stillGap = 0
  private locked = false
  private cycleTravel = 0

  get settling() { return this.idleSteps > 0 }

  reset() {
    this.cycle = undefined
    this.stillSteps = this.idleSteps = this.cycleTravel = 0
  }

  settle() {
    this.idleSteps = settleSteps
  }

  manual() {
    this.reset()
    this.hold()
  }

  hold() {
    this.idleSteps = holdSteps
  }

  start(press: PressController) {
    this.cycleTravel = 0
    this.stillSteps = 0
    this.cycle = 'lowering'
    press.move('lower')
  }

  get active() {
    return this.cycle !== undefined && this.cycle !== 'complete'
  }

  private stalled(press: PressController) {
    return press.command === 'lower' && !press.atBottom && this.stillSteps >= stallSteps
  }

  phase(press: PressController) {
    switch (this.cycle) {
      case 'lowering': return 'Compressing'
      case 'loaded': return 'Under load'
      case 'raising': return 'Releasing'
      case 'recovering': return 'Recovering'
      case 'complete': return 'Complete'
    }
    if (press.command === 'lower') return this.stalled(press) ? 'Force limited' : 'Lowering'
    if (press.command === 'raise') return 'Raising'
    if (press.atBottom) return 'Lower limit'
    return press.atTop ? 'Ready' : 'Holding'
  }

  step(press: PressController) {
    // A freed ram has to settle against its new load before it can lock again.
    if (this.locked && !press.locked) this.stillSteps = 0
    // A soft stack can vibrate around a fixed height. Measure net travel over
    // the stall window instead of requiring perfectly quiet consecutive ticks.
    const gap = press.gap
    if (!this.stillSteps || Math.abs(gap - this.stillGap) > 0.012 * stallSteps * fixedStep) {
      this.stillGap = gap
      this.stillSteps = 1
    } else {
      this.stillSteps++
    }
    if (press.command === 'stop' && !press.stopped && this.stillSteps >= stallSteps) press.lock()
    this.locked = press.locked
    if (this.idleSteps > 0) this.idleSteps--
    // Measure the requested stroke so a slowly yielding specimen cannot delay the test indefinitely.
    if (this.cycle === 'lowering') this.cycleTravel += press.speed * fixedStep

    if (this.cycle === 'lowering' && (
      press.atBottom || this.stalled(press) || this.cycleTravel >= press.maxGap - press.minGap + 0.05
    )) {
      this.cycle = 'loaded'
      this.idleSteps = holdSteps
    } else if (this.cycle === 'loaded' && this.idleSteps === 0) {
      this.cycle = 'raising'
      press.move('raise')
    } else if (this.cycle === 'raising' && press.atTop) {
      this.cycle = 'recovering'
      this.idleSteps = holdSteps
      press.move('stop')
    } else if (this.cycle === 'recovering' && this.idleSteps === 0) {
      this.cycle = 'complete'
    } else if (!this.active && (
      (press.command === 'lower' && press.atBottom) || (press.command === 'raise' && press.atTop)
    )) {
      press.move('stop')
      this.idleSteps = settleSteps
    }
  }
}
