import { ColliderDesc, EventQueue, init, SoftBody, World } from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { measureShell } from '../scripts/shell-diagnostics.mjs'
import { workpieceDefinitions } from '../src/objects/workpieceDefinitions'
import { closedGap, openGap, PressController } from '../src/simulation/PressController'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { simulationSpeeds } from '../src/simulation/SimulationClock'
import { createRig, fixedStep } from '../src/simulation/rig.mjs'
import { returnRam } from './returnRam'

let simulation: PressSimulation

function run(steps: number) {
  for (let i = 0; i < steps; i++) simulation.advance(fixedStep)
  return simulation.snapshot()
}

beforeAll(async () => { await init() })
beforeEach(() => { simulation = new PressSimulation() })
afterEach(() => simulation.dispose())

describe('manual press', () => {
  it('drops overdue ticks after an expensive frame without changing the fixed timestep', () => {
    simulation.reset('empty')
    simulation.move('lower')
    let now = 0
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
    const originalStep = World.prototype.step
    const step = vi.spyOn(World.prototype, 'step').mockImplementation(function (this: World, queue, hooks) {
      now += 5
      originalStep.call(this, queue, hooks)
    })
    try {
      simulation.advance(0.05)
      expect(step).toHaveBeenCalledTimes(2)
      simulation.advance(fixedStep)
      expect(step).toHaveBeenCalledTimes(3)
      expect(simulation.snapshot().gap).toBeCloseTo(openGap - 3 * fixedStep * simulation.press.speed, 3)
    } finally {
      clock.mockRestore()
      step.mockRestore()
    }
  })

  it('caps catch-up after a long frame and ignores invalid frame deltas', () => {
    simulation.reset('empty')
    simulation.move('lower')
    // Test the delta cap independently of the solver's wall-clock budget.
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
    const step = vi.spyOn(World.prototype, 'step')
    try {
      for (const delta of [NaN, Infinity, -fixedStep, 0]) simulation.advance(delta)
      expect(step).not.toHaveBeenCalled()
      expect(simulation.snapshot().gap).toBeCloseTo(openGap, 5)

      simulation.advance(10)
      expect(step).toHaveBeenCalledTimes(6)
      expect(simulation.snapshot().gap).toBeCloseTo(openGap - simulation.press.speed * 0.05, 2)
      simulation.advance(fixedStep)
      expect(step).toHaveBeenCalledTimes(7)
    } finally {
      clock.mockRestore()
      step.mockRestore()
    }
  })

  it('subdivides each tick and preserves the solver settings across resets', () => {
    simulation.reset('empty')
    simulation.setSubsteps(2)
    simulation.setSolverIterations(6)
    simulation.reset()
    simulation.move('lower')

    const step = vi.spyOn(World.prototype, 'step')
    try {
      const progress = run(120)
      expect(step).toHaveBeenCalledTimes(240)
      const world = step.mock.contexts[0]
      if (!(world instanceof World)) throw new Error('Rapier did not step a world')
      expect(world.timestep).toBeCloseTo(fixedStep / 2, 8)
      expect(world.numSolverIterations).toBe(6)
      expect(progress).toMatchObject({ stepRate: 120, substeps: 2, solverIterations: 6 })
      expect(progress.gap).toBeCloseTo(openGap - progress.speed, 2)
    } finally {
      step.mockRestore()
    }
  })

  it.each(simulationSpeeds)('advances manual motion at %s× with fixed-sized steps', (rate) => {
    simulation.reset('empty')
    simulation.setSimulationSpeed(rate)
    simulation.move('lower')
    const readings = run(120)

    expect(readings.gap).toBeCloseTo(openGap - readings.speed * rate, 2)
    expect(readings.stepRate).toBe(Math.round(rate / fixedStep))
    expect(readings.solverStepMs).toBeGreaterThan(0)
    // At one wall-clock sample per fixed step, the ratio tracks the selected playback rate.
    expect(readings.solverStepMs).toBeCloseTo(readings.solverMs / rate, 6)
    expect(readings.compression).toBeUndefined()
  })

  it('respects speed, holds on Stop and stops at both ends of empty travel', () => {
    simulation.reset('empty')
    simulation.setSpeed(0.2)
    simulation.move('lower')
    const slow = run(60)
    expect(slow.gap).toBeCloseTo(openGap - 0.1, 2)

    simulation.setSpeed(0.65)
    const fast = run(60)
    expect(fast.gap).toBeCloseTo(slow.gap - 0.325, 2)
    simulation.move('stop')
    const held = run(180)
    expect(held.phase).toBe('Holding')
    expect(Math.abs(held.gap - fast.gap)).toBeLessThan(0.004)

    simulation.setSpeed(0.85)
    simulation.move('lower')
    let lowest = Infinity
    for (let i = 0; i < 360; i++) lowest = Math.min(lowest, run(1).gap)
    const bottom = simulation.snapshot()
    expect(bottom.atBottom).toBe(true)
    expect(bottom.command).toBe('stop')
    expect(bottom.gap).toBeCloseTo(closedGap, 3)
    expect(lowest).toBeGreaterThan(closedGap - 0.004)

    simulation.move('raise')
    let highest = -Infinity
    for (let i = 0; i < 360; i++) highest = Math.max(highest, run(1).gap)
    expect(simulation.snapshot().atTop).toBe(true)
    expect(simulation.press.command).toBe('stop')
    expect(highest).toBeLessThan(openGap + 0.004)
  })

  it('stalls on a rigid block and measures the configured load', () => {
    simulation.reset('block')
    simulation.setMaxForce(200)
    simulation.move('lower')

    const low = run(320)
    const blockTop = simulation.workpiece!.pose!.position.y + workpieceDefinitions.block.dimensions.height / 2
    expect(low.phase).toBe('Force limited')
    expect(low.gap).toBeGreaterThan(blockTop - 0.002)
    expect(low.contactLoad).toBeCloseTo(200, 1)
    expect(run(120).gap).toBeCloseTo(low.gap, 3)

    simulation.setMaxForce(1300)
    const high = run(120)
    expect(high.phase).toBe('Force limited')
    expect(high.contactLoad).toBeCloseTo(1300, 0)
    expect(high.gap).toBeGreaterThan(blockTop - 0.008)

    simulation.reset()
    const reset = run(150)
    expect(reset.specimen).toBe('block')
    expect(reset.command).toBe('stop')
    expect(reset.atTop).toBe(true)
    expect(reset.contactLoad).toBe(0)
    expect(reset.maxForce).toBe(1300)
  })
})

it('recovers flow after sustained resistance and lets the frame and hoses settle', () => {
  const rig = createRig()
  try {
    const press = new PressController(rig)
    press.setSpeed(0.85)
    const stop = rig.world.createCollider(ColliderDesc.cuboid(0.3, 0.1, 0.3).setTranslation(0, 1, 0))
    const step = () => {
      rig.world.step()
      press.measureThrust()
    }
    press.move('lower')
    for (let i = 0; i < 160; i++) step()
    expect(press.thrust).toBe(press.maxForce)
    expect(press.flex).toBeGreaterThan(0.7)
    expect(press.hose).toBeGreaterThan(0.7)
    rig.world.removeCollider(stop, true)
    for (let i = 0; i < 3; i++) step()
    expect(-rig.plate.linvel().y).toBeLessThan(press.speed * 0.85)
    expect(press.flex).toBeLessThan(press.hose)
    for (let i = 0; i < 110; i++) step()
    expect(-rig.plate.linvel().y).toBeCloseTo(press.speed, 3)
    expect(press.thrust).toBeLessThan(1)
    expect(press.flex).toBeCloseTo(0, 2)
    expect(press.hose).toBeCloseTo(0, 2)
  } finally {
    rig.world.free()
  }
})

describe('force reading', () => {
  it('stays at zero through an empty stroke, both ways', () => {
    simulation.reset('empty')
    simulation.move('lower')
    for (let i = 0; i < 400; i++) {
      run(1)
      expect(simulation.press.thrust).toBeLessThan(20)
    }
    expect(simulation.snapshot().atBottom).toBe(true)
    simulation.move('raise')
    run(60)
    expect(simulation.press.thrust).toBe(0)
  })

  it('climbs as the ball is squeezed, holds after a stop and drops on the way up', () => {
    simulation.reset('ball')
    simulation.setMaxForce(2500)
    simulation.move('lower')
    const readings: number[] = []
    for (let i = 0; i < 40; i++) {
      run(10)
      readings.push(simulation.press.thrust)
    }
    const rising = readings.filter(force => force > 100 && force < 2400)
    expect(rising.length).toBeGreaterThan(4)
    expect(rising).toEqual([...rising].sort((a, b) => a - b))
    expect(readings.at(-1)).toBe(2500)

    simulation.move('stop')
    run(120)
    expect(simulation.press.thrust).toBeGreaterThan(1500)
    simulation.reset() // brings the ram back faster than any manual stroke
    run(10)
    expect(simulation.press.thrust).toBe(0)
  })

  it('agrees with the measured contact force on a rigid block', () => {
    simulation.reset('block')
    simulation.setMaxForce(200)
    simulation.move('lower')
    run(320)
    expect(simulation.press.thrust).toBeCloseTo(simulation.snapshot().contactLoad!, -2)
    expect(simulation.press.thrust).toBeCloseTo(200, 0)
  })
})

it('releases each world once across 100 resets and keeps the event queue until disposal', () => {
  simulation.reset('can')
  const settledCan = simulation.surface!.positions.slice()
  simulation.reset('ball')
  const settledBall = simulation.surface!.positions.slice()
  const free = vi.spyOn(World.prototype, 'free')
  const freeEvents = vi.spyOn(EventQueue.prototype, 'free')
  try {
    for (let i = 0; i < 100; i++) {
      const specimen = i % 4 < 2 ? 'ball' : 'can'
      const previous = simulation.workpiece!
      const previousSurface = previous.surface
      const sameSpecimen = specimen === simulation.specimen
      simulation.reset(specimen)
      expect(previous.lifecycle).toBe('disposed')
      expect(previous.surface).toBeUndefined()
      expect(simulation.workpiece?.id).not.toBe(previous.id)
      if (sameSpecimen) expect(simulation.surface).toBe(previousSurface)
      else expect(simulation.surface).not.toBe(previousSurface)
      expect(simulation.surface!.positions).toEqual(specimen === 'ball' ? settledBall : settledCan)
    }
    expect(free).toHaveBeenCalledTimes(100)
    expect(new Set(free.mock.contexts).size).toBe(100)
    expect(freeEvents).not.toHaveBeenCalled()

    simulation.dispose()
    simulation.dispose()
    simulation.reset('can')
    simulation.advance(fixedStep)
    expect(free).toHaveBeenCalledTimes(101)
    expect(new Set(free.mock.contexts).size).toBe(101)
    expect(freeEvents).toHaveBeenCalledTimes(1)
  } finally {
    free.mockRestore()
    freeEvents.mockRestore()
  }
})

it('keeps the active trial if binding a replacement surface fails', () => {
  simulation.reset('can')
  simulation.reset('ball')
  simulation.move('lower')
  const surface = simulation.surface
  const gap = run(30).gap
  const free = vi.spyOn(World.prototype, 'free')
  const indices = vi.spyOn(SoftBody.prototype, 'meshIndices').mockImplementationOnce(() => {
    throw new Error('Surface unavailable')
  })
  try {
    expect(() => simulation.reset('can')).toThrow('Surface unavailable')
    expect(free).toHaveBeenCalledTimes(1)
    expect(simulation.surface).toBe(surface)
    expect(run(30)).toMatchObject({ specimen: 'ball', command: 'lower' })
    expect(simulation.snapshot().gap).toBeLessThan(gap)
  } finally {
    indices.mockRestore()
    free.mockRestore()
  }
})

it('replaces an active cycle with a settled workpiece and keeps the actuator settings', () => {
  simulation.setSpeed(0.7)
  simulation.setMaxForce(1800)
  simulation.startCycle()
  run(100)
  expect(simulation.cycleActive).toBe(true)

  simulation.reset('can')
  expect(run(120)).toMatchObject({
    specimen: 'can', atTop: true, phase: 'Ready', cycleActive: false,
    command: 'stop', compression: 0, speed: 0.7, maxForce: 1800, stepRate: 0,
  })
})

it.each(['ball', 'can'] as const)('starts and resets the %s on a settled plate contact', (specimen) => {
  simulation.reset(specimen)
  const settled = simulation.surface!
  const initialPositions = settled.positions.slice()
  run(30)
  expect(settled.positions).toEqual(initialPositions)
  expect(simulation.snapshot().stepRate).toBe(0)

  simulation.startCycle()
  const starting = simulation.surface!
  expect(starting.positions).toEqual(initialPositions)
  expect(simulation.snapshot().phase).toBe('Compressing')
  const initialBottom = starting.minY
  for (let i = 0; i < 24; i++) {
    run(1)
    expect(Math.abs(starting.minY - initialBottom)).toBeLessThan(0.001)
  }
  expect(simulation.snapshot().gap).toBeLessThan(openGap - 0.05)

  simulation.reset()
  expect(simulation.surface?.positions).toEqual(initialPositions)
  expect(simulation.snapshot()).toMatchObject({ atTop: true, phase: 'Ready', compression: 0 })
})

it('preserves the ball test, including compression and recovery', () => {
  const ready = run(120)
  const initial = ready.height!
  const surface = simulation.surface!
  function width() {
    let minX = Infinity
    let maxX = -Infinity
    for (let i = 0; i < surface.positions.length; i += 3) {
      minX = Math.min(minX, surface.positions[i])
      maxX = Math.max(maxX, surface.positions[i])
    }
    return maxX - minX
  }
  const initialWidth = width()
  expect(ready.compression).toBe(0)
  simulation.startCycle()
  let phase = simulation.snapshot().phase
  let loadedHeight = initial
  for (let i = 0; i < 800 && phase !== 'Under load'; i++) {
    const current = run(1)
    phase = current.phase
    loadedHeight = current.height!
  }
  expect(phase).toBe('Under load')
  expect(loadedHeight).toBeLessThan(initial * 0.8)
  expect(width()).toBeGreaterThan(initialWidth * 1.05)
  expect(surface.minY).toBeGreaterThan(-0.02)
  expect(surface.maxY).toBeLessThan(simulation.snapshot().gap + 0.02)

  expect(simulation.snapshot().compression).toBeCloseTo(100 * (1 - loadedHeight / initial), 1)
  const recovered = run(850)
  expect(recovered.phase).toBe('Complete')
  expect(recovered.atTop).toBe(true)
  expect(recovered.height!).toBeGreaterThan(initial * 0.95)
  expect(recovered.compression!).toBeLessThan(5)
  expect(simulation.surface!.positions.every(Number.isFinite)).toBe(true)
})

it('buckles the can under manual pressure and leaves folds after unloading', () => {
  simulation.reset('can')
  const initial = run(120)
  const surface = simulation.surface!
  const initialShell = measureShell(surface.positions, surface.indices)
  expect(initial.height).toBeGreaterThan(1)
  expect(initialShell).toEqual({ creases: 0, crossings: 0 })

  simulation.move('lower')
  let maxPenetration = 0
  for (let i = 0; i < 80; i++) {
    const snapshot = run(5)
    expect(surface.positions.every(Number.isFinite)).toBe(true)
    maxPenetration = Math.max(maxPenetration, -surface.minY, surface.maxY - snapshot.gap)
  }
  const loaded = simulation.snapshot()
  const loadedShell = measureShell(surface.positions, surface.indices)
  expect(loaded.atBottom).toBe(true)
  expect(loaded.gap).toBeCloseTo(workpieceDefinitions.can.press.minGap, 2)
  expect(loaded.height!).toBeLessThan(initial.height! * 0.4)
  expect(loadedShell.creases).toBeGreaterThan(20)
  expect(loadedShell.crossings).toBeLessThan(12)
  expect(maxPenetration).toBeLessThan(0.025)

  simulation.move('raise')
  const released = run(450)
  const unloadedShell = measureShell(surface.positions, surface.indices)
  expect(released.atTop).toBe(true)
  expect(released.height!).toBeLessThan(initial.height! * 0.5)
  expect(released.compression!).toBeGreaterThan(50)
  expect(simulation.workpiece?.damage?.maxPlasticStrain).toBeGreaterThan(0.02)
  // Most folds should stay sharp without excessive permanent edge stretch.
  expect(unloadedShell.creases).toBeGreaterThan(loadedShell.creases * 0.8)
  expect(simulation.workpiece?.damage?.maxPlasticStrain).toBeLessThan(0.65)
  expect(unloadedShell.crossings).toBeLessThan(12)

  simulation.reset()
  const reset = run(120)
  expect(reset.height).toBeCloseTo(initial.height!, 2)
  expect(reset.compression).toBe(0)
})

it('completes the automatic can cycle and retains the deformation with the press open', () => {
  simulation.reset('can')
  const initialHeight = simulation.snapshot().height!
  simulation.startCycle()
  const phases = new Set<string>()
  for (let i = 0; i < 1400 && simulation.cycleActive; i += 5) {
    phases.add(run(5).phase)
    expect(simulation.surface!.positions.every(Number.isFinite)).toBe(true)
  }

  expect([...phases]).toEqual(['Compressing', 'Under load', 'Releasing', 'Recovering', 'Complete'])
  const unloaded = simulation.snapshot()
  expect(unloaded).toMatchObject({ atTop: true, command: 'stop' })
  expect(unloaded.height!).toBeLessThan(initialHeight * 0.5)
})

describe('brittle brick', () => {
  const fragmentCount = 40
  it('resists a low load and fractures under sustained higher force', () => {
    simulation.reset('brick')
    simulation.setMaxForce(700)
    simulation.move('lower')
    const low = run(360)
    expect(low).toMatchObject({ phase: 'Force limited', fragmentCount: 0 })
    expect(low.contactLoad).toBeCloseTo(700, 0)
    expect(low.gap).toBeCloseTo(workpieceDefinitions.brick.dimensions.height, 1)

    simulation.setMaxForce(2500)
    for (let i = 0; i < 120 && !simulation.workpiece?.fragments; i++) run(1)
    expect(simulation.snapshot().fragmentCount).toBe(fragmentCount)
    const initial = simulation.workpiece!.fragments!
    const gapAtFracture = simulation.snapshot().gap
    const positions = initial.map(({ body }) => body.translation())
    const step = vi.spyOn(World.prototype, 'step')
    let world: World
    try {
      run(1)
      world = step.mock.contexts[0] as World
    } finally {
      step.mockRestore()
    }

    const loaded = run(160)
    expect(loaded.gap).toBeLessThan(gapAtFracture - 0.025)
    const fragments = simulation.workpiece!.fragments!
    expect(fragments.length).toBeGreaterThan(initial.length)
    expect(initial.some(({ body }) => !body.isValid())).toBe(true)
    expect(initial.some(({ body }, i) => body.isValid() && body.translation().y !== positions[i].y)).toBe(true)
    const brickColliders = new Set(fragments.map(({ collider }) => collider.handle))
    let touchingRig = false
    let touchingFragments = false
    for (const { collider } of fragments) {
      world.contactPairsWith(collider, (other) => {
        world.contactPair(collider, other, (manifold) => {
          if (manifold.numSolverContacts() === 0) return
          if (brickColliders.has(other.handle)) touchingFragments = true
          else touchingRig = true
        })
      })
    }
    expect(touchingRig).toBe(true)
    expect(touchingFragments).toBe(true)

    simulation.move('raise')
    expect(run(450).atTop).toBe(true)
    const remaining = simulation.workpiece!.fragments!
    expect(remaining.length).toBeGreaterThanOrEqual(fragments.length)

    const remove = vi.spyOn(world, 'removeRigidBody')
    simulation.reset()
    for (const { body } of remaining) expect(remove).toHaveBeenCalledWith(body)
    expect(simulation.snapshot()).toMatchObject({ atTop: true, phase: 'Ready', fragmentCount: 0 })
  })

  it('produces repeatable, bounded fragment motion across automatic cycles and resets', () => {
    simulation.reset('brick')
    let firstRun: number[] | undefined
    for (let repeat = 0; repeat < 4; repeat++) {
      simulation.startCycle()
      let fastest = 0
      let minimumGap = Infinity
      for (let i = 0; i < 1200 && simulation.cycleActive; i++) {
        simulation.advance(fixedStep)
        minimumGap = Math.min(minimumGap, simulation.press.gap)
        for (const { body } of simulation.workpiece?.fragments ?? []) {
          const position = body.translation()
          const linear = body.linvel()
          const angular = body.angvel()
          expect([position, linear, angular].flatMap(({ x, y, z }) => [x, y, z]).every(Number.isFinite)).toBe(true)
          expect(position.y).toBeGreaterThan(-0.75)
          fastest = Math.max(fastest, Math.hypot(linear.x, linear.y, linear.z))
        }
      }
      expect(simulation.snapshot()).toMatchObject({ phase: 'Complete', atTop: true })
      expect(simulation.snapshot().fragmentCount).toBeGreaterThan(fragmentCount)
      expect(fastest).toBeLessThan(5)
      expect(minimumGap).toBeLessThan(workpieceDefinitions.brick.dimensions.height * 0.8)
      const positions = simulation.workpiece!.fragments!.flatMap(({ body }) => {
        const { x, y, z } = body.translation()
        return [x, y, z]
      })
      if (firstRun) {
        expect(positions).toHaveLength(firstRun.length)
        positions.forEach((value, i) => expect(value).toBeCloseTo(firstRun![i], 4))
      } else firstRun = positions
    }
  })
})

it('returns quickly during manual travel without replacing objects or changing settings', () => {
  simulation.resetExperiment()
  const brick = simulation.spawn('brick', { x: 0, z: 0 })!
  const top = simulation.press.gap
  simulation.setSimulationSpeed(0.25)
  simulation.setSpeed(0.1)
  simulation.move('lower')
  run(120)
  expect(simulation.press.gap).toBeLessThan(top)
  simulation.resetPress()
  // The ram travels back faster than any manual speed instead of jumping there.
  expect(simulation.press.gap).toBeLessThan(top)
  expect(simulation.press.command).toBe('raise')
  returnRam(simulation)
  expect(simulation.snapshot()).toMatchObject({
    atTop: true, command: 'stop', speed: 0.1, simulationSpeed: 0.25, workpieceCount: 1,
  })
  expect(simulation.press.gap).toBeCloseTo(top, 5)
  expect(simulation.workpiece).toBe(brick)
  expect(run(120).gap).toBeCloseTo(top, 4)
})

it('clears at once and then opens the press during manual travel', () => {
  simulation.resetExperiment()
  simulation.spawn('brick', { x: 0, z: 0 })
  simulation.move('lower')
  expect(run(90).atTop).toBe(false)
  simulation.clear()
  expect(simulation.snapshot()).toMatchObject({ workpieceCount: 0, command: 'raise', atTop: false })
  returnRam(simulation)
  expect(simulation.snapshot()).toMatchObject({ workpieceCount: 0, command: 'stop', atTop: true })
})
