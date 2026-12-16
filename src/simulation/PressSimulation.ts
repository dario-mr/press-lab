import { EventQueue, type TempContactForceEvent } from '@dimforge/rapier3d-compat'
import { defaultWorkpiece } from '../objects/workpieceDefinitions'
import { openGap, type PressCommand } from './PressController'
import { defaultSolverIterations, fixedStep, openPlateY, plateHalfHeight } from './rig.mjs'
import { createTrial, disposeTrial, settleSteps, type Specimen } from './trial'

export const simulationSpeeds = [1, 0.5, 0.25] as const
type SimulationSpeed = typeof simulationSpeeds[number]

export const substepOptions = [1, 2, 3, 4] as const
export const iterationOptions = [4, 5, 6, 7, 8] as const
type Substeps = typeof substepOptions[number]
type SolverIterations = typeof iterationOptions[number]

type Cycle = 'lowering' | 'loaded' | 'raising' | 'recovering' | 'complete'
const holdSteps = 180
const stallSteps = 16

export class PressSimulation {
  private trial: ReturnType<typeof createTrial>
  private readonly events: EventQueue
  private cycle?: Cycle
  private idleSteps = 0
  private stillSteps = 0
  private cycleTravel = 0
  private accumulator = 0
  private simulationSpeed: SimulationSpeed = 1
  private substeps: Substeps = 1
  private solverIterations: SolverIterations = defaultSolverIterations
  private referenceHeight?: number
  private disposed = false
  private performance = { frames: 0, steps: 0, solverMs: 0, elapsed: 0 }
  private metrics = { fps: 0, stepRate: 0, solverMs: 0, solverStepMs: undefined as number | undefined }
  paused = false
  plateY = openPlateY
  contactLoad = 0

  constructor() {
    this.trial = createTrial(defaultWorkpiece.id)
    let events: EventQueue | undefined
    try {
      events = new EventQueue(true)
      this.events = events
      this.refreshGeometry()
    } catch (error) {
      events?.free()
      disposeTrial(this.trial)
      throw error
    }
  }

  get specimen() { return this.trial.specimen }
  get workpiece() { return this.trial.workpiece }
  get surface() { return this.workpiece?.surface }

  get press() {
    return this.trial.controller
  }

  get cycleActive() {
    return this.cycle !== undefined && this.cycle !== 'complete'
  }

  private get canPauseOrResume() {
    return this.paused || this.cycleActive || this.press.command !== 'stop'
  }

  private get stalled() {
    return this.press.command === 'lower' && !this.press.atBottom && this.stillSteps >= stallSteps
  }

  get phase() {
    switch (this.cycle) {
      case 'lowering': return 'Compressing'
      case 'loaded': return 'Under load'
      case 'raising': return 'Releasing'
      case 'recovering': return 'Recovering'
      case 'complete': return 'Complete'
    }
    if (this.press.command === 'lower') return this.stalled ? 'Force limited' : 'Lowering'
    if (this.press.command === 'raise') return 'Raising'
    if (this.press.atBottom) return 'Lower limit'
    return this.press.atTop ? 'Ready' : 'Holding'
  }

  private get running() {
    return !this.paused && (this.cycleActive || this.idleSteps > 0 || this.press.command !== 'stop')
  }

  private get height() { return this.workpiece?.height }

  reset(specimen = this.specimen) {
    if (this.disposed) return

    const next = createTrial(specimen)
    let plateY: number
    try {
      next.controller.setSpeed(this.press.speed)
      next.controller.setMaxForce(this.press.maxForce)
      next.world.timestep = fixedStep / this.substeps
      next.world.numSolverIterations = this.solverIterations
      plateY = next.plate.translation().y
      if (next.workpiece && this.workpiece && specimen === this.specimen) {
        next.workpiece.reuseSurfaceFrom(this.workpiece)
      } else {
        next.workpiece?.synchronise()
      }
    } catch (error) {
      disposeTrial(next)
      throw error
    }
    const previous = this.trial
    this.trial = next
    this.plateY = plateY
    disposeTrial(previous)
    this.cycle = undefined
    this.paused = false
    this.idleSteps = 0
    this.stillSteps = 0
    this.cycleTravel = 0
    this.accumulator = 0
    this.referenceHeight = undefined
    this.contactLoad = 0
    this.resetTiming()
  }

  move(command: PressCommand) {
    this.cycle = undefined
    this.stillSteps = 0
    this.idleSteps = holdSteps
    if (command === 'lower') this.referenceHeight ??= this.height
    this.press.move(command)
  }

  setSpeed(speed: number) {
    this.press.setSpeed(speed)
  }

  setMaxForce(force: number) {
    this.press.setMaxForce(force)
    this.idleSteps = holdSteps
  }

  setSimulationSpeed(speed: SimulationSpeed) {
    if (speed === this.simulationSpeed) return
    this.simulationSpeed = speed
    this.resetTiming()
  }

  setSubsteps(substeps: Substeps) {
    this.substeps = substeps
    this.trial.world.timestep = fixedStep / substeps
    this.resetTiming()
  }

  setSolverIterations(iterations: SolverIterations) {
    this.solverIterations = iterations
    this.trial.world.numSolverIterations = iterations
    this.resetTiming()
  }

  toggleRun() {
    if (this.canPauseOrResume) {
      this.paused = !this.paused
      this.accumulator = 0
      this.resetTiming()
      return
    }

    if (!this.workpiece?.definition.press?.cycle) return
    this.reset()
    this.referenceHeight = this.height
    this.cycle = 'lowering'
    this.press.move('lower')
  }

  private readonly collectForce = (event: TempContactForceEvent) => {
    const plate = this.trial.plateCollider.handle
    const workpiece = this.workpiece?.loadCollider?.handle
    const a = event.collider1()
    const b = event.collider2()
    if ((a === plate && b === workpiece) || (a === workpiece && b === plate)) {
      this.contactLoad += Math.abs(event.totalForce().y)
    }
  }

  private step() {
    const { world } = this.trial
    const workpiece = this.workpiece
    const observeLoad = workpiece?.loadCollider !== undefined
    this.contactLoad = 0
    for (let i = 0; i < this.substeps; i++) {
      world.step(observeLoad ? this.events : undefined)
      if (observeLoad) this.events.drainContactForceEvents(this.collectForce)
    }
    this.contactLoad /= this.substeps
    if (observeLoad) workpiece?.observeCompression(this.contactLoad, fixedStep)

    const press = this.press
    this.stillSteps = press.stopped ? this.stillSteps + 1 : 0
    if (this.idleSteps > 0) this.idleSteps--
    // Measure the requested stroke so a slowly yielding specimen cannot delay the test indefinitely.
    if (this.cycle === 'lowering') this.cycleTravel += press.speed * fixedStep

    if (this.cycle === 'lowering' && (
      press.atBottom || this.stalled || this.cycleTravel >= openGap - press.minGap + 0.05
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
    } else if (!this.cycleActive && (
      (press.command === 'lower' && press.atBottom) || (press.command === 'raise' && press.atTop)
    )) {
      press.move('stop')
      this.idleSteps = settleSteps
    }
  }

  advance(delta: number) {
    if (this.disposed || !Number.isFinite(delta) || delta <= 0) return

    const sample = this.performance
    sample.frames++
    sample.elapsed += delta
    if (!this.running) {
      this.accumulator = 0
      return
    }

    this.accumulator += Math.min(delta, 0.05) * this.simulationSpeed
    if (this.accumulator < fixedStep) return
    const started = performance.now()

    while (this.accumulator >= fixedStep && this.running) {
      this.step()
      this.accumulator -= fixedStep
      sample.steps++
    }

    sample.solverMs += performance.now() - started
    this.refreshGeometry()
  }

  private refreshGeometry() {
    this.plateY = this.trial.plate.translation().y
    this.workpiece?.synchronise()
  }

  private resetTiming() {
    const sample = this.performance
    sample.frames = sample.steps = sample.solverMs = sample.elapsed = 0
    this.metrics.stepRate = this.metrics.solverMs = 0
    this.metrics.solverStepMs = undefined
  }

  snapshot() {
    const sample = this.performance
    if (sample.elapsed >= 0.45) {
      this.metrics = {
        fps: Math.round(sample.frames / sample.elapsed),
        stepRate: Math.round(sample.steps / sample.elapsed),
        solverMs: sample.solverMs / sample.frames,
        solverStepMs: sample.steps > 0 ? sample.solverMs / sample.steps : undefined,
      }
      sample.frames = sample.steps = sample.solverMs = sample.elapsed = 0
    }

    const height = this.height
    const reference = this.referenceHeight ?? height
    const compression = height !== undefined && reference !== undefined && reference > 0
      ? 100 * Math.max(0, 1 - height / reference)
      : undefined
    return {
      ...this.metrics,
      stepRate: this.running ? this.metrics.stepRate : 0,
      solverMs: this.running ? this.metrics.solverMs : 0,
      solverStepMs: this.running ? this.metrics.solverStepMs : undefined,
      phase: this.phase,
      paused: this.paused,
      simulationSpeed: this.simulationSpeed,
      substeps: this.substeps,
      solverIterations: this.solverIterations,
      height,
      compression,
      gap: this.plateY - plateHalfHeight,
      contactLoad: this.workpiece?.loadCollider ? this.contactLoad : undefined,
      fragmentCount: this.workpiece?.fragments?.length ?? 0,
      specimen: this.specimen,
      cycleActive: this.cycleActive,
      canPauseOrResume: this.canPauseOrResume,
      command: this.press.command,
      speed: this.press.speed,
      maxForce: this.press.maxForce,
      atTop: this.press.atTop,
      atBottom: this.press.atBottom,
    }
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.events.free()
    disposeTrial(this.trial)
  }
}
