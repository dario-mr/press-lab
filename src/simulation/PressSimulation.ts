import {
  ColliderDesc, EventQueue, RigidBodyDesc, World,
  type Collider, type PrismaticImpulseJoint, type RigidBody, type SoftBody, type TempContactForceEvent,
} from '@dimforge/rapier3d-compat'
import { aluminiumCan, createCanRig } from '../objects/AluminiumCan.mjs'
import { openGap, PressController, type PressCommand } from './PressController'
import {
  createRig, defaultSolverIterations, fixedStep, openPlateY, plateHalfHeight, rubberBall, surfaceMeshIndex,
} from './rig.mjs'

export type Specimen = 'ball' | 'can' | 'block' | 'empty'
export const blockSize = { width: 0.78, height: 0.72, depth: 0.78 }

export const simulationSpeeds = [1, 0.5, 0.25] as const
type SimulationSpeed = typeof simulationSpeeds[number]

export const substepOptions = [1, 2, 3, 4] as const
export const iterationOptions = [4, 5, 6, 7, 8] as const
type Substeps = typeof substepOptions[number]
type SolverIterations = typeof iterationOptions[number]

export function isCrushable(specimen: Specimen): specimen is 'ball' | 'can' {
  return specimen === 'ball' || specimen === 'can'
}

export interface DeformableSurface {
  positions: Float32Array
  indices: Uint32Array
  revision: number
  minY: number
  maxY: number
}

type Cycle = 'lowering' | 'loaded' | 'raising' | 'recovering' | 'complete'
const settleSteps = 120
const holdSteps = 180
const stallSteps = 16

interface Trial extends ReturnType<typeof createRig> {
  controller: PressController
  softBody?: { body: SoftBody; mesh: number }
  block?: RigidBody
  blockCollider?: Collider
}

function createUnsettledTrial(specimen: Specimen): Trial {
  const rig = specimen === 'can' ? createCanRig() : createRig()
  try {
    const controller = new PressController(rig)
    if (isCrushable(specimen)) {
      const body = rig.world.createSoftBody(specimen === 'ball' ? rubberBall() : aluminiumCan())
      return { ...rig, controller, softBody: { body, mesh: surfaceMeshIndex(body) } }
    }

    if (specimen === 'block') {
      const { width, height, depth } = blockSize
      const block = rig.world.createRigidBody(RigidBodyDesc.dynamic()
        .setTranslation(0, height / 2, 0).setCanSleep(false))
      const blockCollider = rig.world.createCollider(ColliderDesc.cuboid(width / 2, height / 2, depth / 2)
        .setDensity(40 / (width * height * depth)).setFriction(0.7), block)
      return { ...rig, controller, block, blockCollider }
    }

    return { ...rig, controller }
  } catch (error) {
    rig.world.free()
    throw error
  }
}

function saveSettledTrial(trial: Trial): () => Trial {
  const { world, plate, plateCollider, joint, minGap, softBody, block, blockCollider } = trial
  const snapshot = world.takeSnapshot()
  const plateHandle = plate.handle
  const plateColliderHandle = plateCollider.handle
  const jointHandle = joint.handle
  const bodyHandle = softBody?.body.handle
  const mesh = softBody?.mesh
  const blockHandle = block?.handle
  const blockColliderHandle = blockCollider?.handle

  return () => {
    const restored = World.restoreSnapshot(snapshot)
    try {
      const rig = {
        world: restored,
        plate: restored.getRigidBody(plateHandle),
        plateCollider: restored.getCollider(plateColliderHandle),
        joint: restored.getImpulseJoint(jointHandle) as PrismaticImpulseJoint,
        minGap,
      }
      return {
        ...rig,
        controller: new PressController(rig),
        softBody: bodyHandle === undefined || mesh === undefined
          ? undefined
          : { body: restored.getSoftBody(bodyHandle), mesh },
        block: blockHandle === undefined ? undefined : restored.getRigidBody(blockHandle),
        blockCollider: blockColliderHandle === undefined ? undefined : restored.getCollider(blockColliderHandle),
      }
    } catch (error) {
      restored.free()
      throw error
    }
  }
}

const settledTrials = new Map<Specimen, () => Trial>()

function createTrial(specimen: Specimen): Trial {
  const restore = settledTrials.get(specimen)
  if (restore) return restore()

  const trial = createUnsettledTrial(specimen)
  if (specimen === 'empty') return trial

  // Let the workpiece settle on the plate before publishing any geometry.
  try {
    for (let i = 0; i < settleSteps; i++) trial.world.step()
    const zero = { x: 0, y: 0, z: 0 }
    const body = trial.softBody?.body
    if (body) {
      for (let i = 0; i < body.numParticles(); i++) body.setParticleVelocity(i, zero)
    }
    trial.block?.setLinvel(zero, false)
    trial.block?.setAngvel(zero, false)
    settledTrials.set(specimen, saveSettledTrial(trial))
    return trial
  } catch (error) {
    trial.world.free()
    throw error
  }
}

export class PressSimulation {
  specimen: Specimen = 'ball'
  private trial: Trial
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
  surface?: DeformableSurface
  paused = false
  plateY = openPlateY
  contactLoad = 0

  constructor() {
    this.trial = createTrial(this.specimen)
    let events: EventQueue | undefined
    try {
      events = new EventQueue(true)
      this.events = events
      this.surface = this.createSurface(this.trial)
      this.refreshGeometry()
    } catch (error) {
      events?.free()
      this.trial.world.free()
      throw error
    }
  }

  get block() {
    return this.trial.block
  }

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

  private get height() {
    if (this.surface) return this.surface.maxY - this.surface.minY
    if (this.trial.block) return blockSize.height
  }

  reset(specimen = this.specimen) {
    if (this.disposed) return

    const next = createTrial(specimen)
    let surface = this.surface
    try {
      next.controller.setSpeed(this.press.speed)
      next.controller.setMaxForce(this.press.maxForce)
      next.world.timestep = fixedStep / this.substeps
      next.world.numSolverIterations = this.solverIterations
      if (specimen !== this.specimen) surface = this.createSurface(next)
    } catch (error) {
      next.world.free()
      throw error
    }
    this.trial.world.free()
    this.trial = next
    this.surface = surface
    this.specimen = specimen
    this.cycle = undefined
    this.paused = false
    this.idleSteps = 0
    this.stillSteps = 0
    this.cycleTravel = 0
    this.accumulator = 0
    this.referenceHeight = undefined
    this.contactLoad = 0
    this.resetTiming()
    this.refreshGeometry()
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

    if (!isCrushable(this.specimen)) return
    this.reset()
    this.referenceHeight = this.height
    this.cycle = 'lowering'
    this.press.move('lower')
  }

  private readonly collectForce = (event: TempContactForceEvent) => {
    const plate = this.trial.plateCollider.handle
    const block = this.trial.blockCollider?.handle
    const a = event.collider1()
    const b = event.collider2()
    if ((a === plate && b === block) || (a === block && b === plate)) {
      this.contactLoad += Math.abs(event.totalForce().y)
    }
  }

  private step() {
    const { world, block } = this.trial
    this.contactLoad = 0
    for (let i = 0; i < this.substeps; i++) {
      world.step(block ? this.events : undefined)
      if (block) this.events.drainContactForceEvents(this.collectForce)
    }
    this.contactLoad /= this.substeps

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

  private createSurface({ softBody }: Trial): DeformableSurface | undefined {
    return softBody && {
      positions: softBody.body.meshVertices(softBody.mesh),
      indices: softBody.body.meshIndices(softBody.mesh),
      revision: 0,
      minY: 0,
      maxY: 0,
    }
  }

  private refreshGeometry() {
    this.plateY = this.trial.plate.translation().y
    const { softBody } = this.trial
    const surface = this.surface
    if (!softBody || !surface) return
    const positions = softBody.body.meshVertices(softBody.mesh)
    let minY = Infinity
    let maxY = -Infinity
    let changed = false
    for (let i = 0; i < positions.length; i += 3) {
      minY = Math.min(minY, positions[i + 1])
      maxY = Math.max(maxY, positions[i + 1])
      changed ||= positions[i] !== surface.positions[i]
        || positions[i + 1] !== surface.positions[i + 1]
        || positions[i + 2] !== surface.positions[i + 2]
    }
    surface.minY = minY
    surface.maxY = maxY
    if (changed) {
      surface.positions.set(positions)
      surface.revision++
    }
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
      contactLoad: this.specimen === 'block' ? this.contactLoad : undefined,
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
    this.trial.world.free()
  }
}
