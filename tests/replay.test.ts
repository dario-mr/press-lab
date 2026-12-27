import { init } from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import type { PressCommand } from '../src/simulation/PressController'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { fixedStep } from '../src/simulation/rig.mjs'

let simulation: PressSimulation

// Track the deepest stroke and most fragments seen, to compare a replay with the original crush.
function runUntil(done: () => boolean, seen = { gap: Infinity, fragments: 0 }) {
  for (let i = 0; i < 20000 && !done(); i++) {
    simulation.advance(fixedStep)
    const { gap, fragmentCount } = simulation.snapshot()
    seen.gap = Math.min(seen.gap, gap)
    seen.fragments = Math.max(seen.fragments, fragmentCount)
  }
  expect(done()).toBe(true)
  return seen
}

function hold(command: PressCommand, until: () => boolean, seen?: { gap: number; fragments: number }) {
  simulation.move(command)
  runUntil(until, seen)
  simulation.move('stop')
  return runUntil(() => !simulation.running, seen)
}

beforeAll(async () => { await init() })
beforeEach(() => {
  simulation = new PressSimulation()
  simulation.resetExperiment()
})
afterEach(() => simulation.dispose())

it('replays the last crush in slow motion and puts the scene back as it was', () => {
  simulation.spawn('brick', { x: 0, z: 0 })
  runUntil(() => !simulation.running)
  expect(simulation.canReplay).toBe(false)

  const original = { gap: Infinity, fragments: 0 }
  hold('lower', () => simulation.press.atBottom || simulation.snapshot().phase === 'Force limited', original)
  hold('raise', () => simulation.press.atTop, original)
  const before = simulation.snapshot()
  expect(before.fragmentCount).toBeGreaterThan(0)
  expect(before.canReplay).toBe(true)
  const scene = simulation.saveScene()

  simulation.startReplay()
  expect(simulation.snapshot()).toMatchObject({ replaying: true, simulationSpeed: 0.25, atTop: true, canSpawn: false, fragmentCount: 0 })
  expect(simulation.press.command).toBe('lower')
  simulation.move('raise')
  expect(simulation.press.command).toBe('lower')
  const replayed = runUntil(() => !simulation.replaying)

  expect(replayed.gap).toBeCloseTo(original.gap, 2)
  expect(replayed.fragments).toBe(original.fragments)
  expect(simulation.snapshot()).toMatchObject({
    simulationSpeed: 1, fragmentCount: before.fragmentCount, canUndo: before.canUndo, canRedo: before.canRedo, canReplay: true,
  })
  expect(simulation.saveScene().pieces).toEqual(scene.pieces)

  runUntil(() => !simulation.running)
  expect(simulation.spawn('can')).toBeDefined()
  expect(simulation.canReplay).toBe(false)
})

it('stops a replay part way and restores the crushed scene', () => {
  simulation.spawn('brick', { x: 0, z: 0 })
  runUntil(() => !simulation.running)
  hold('lower', () => simulation.press.atBottom || simulation.snapshot().phase === 'Force limited')
  const crushed = simulation.snapshot()

  simulation.startReplay()
  for (let i = 0; i < 200; i++) simulation.advance(fixedStep)
  simulation.stopReplay()
  expect(simulation.snapshot()).toMatchObject({ replaying: false, simulationSpeed: 1, fragmentCount: crushed.fragmentCount })
  expect(simulation.snapshot().gap).toBeCloseTo(crushed.gap, 3)
})

it('replays the loose stack and restores the scattered chip poses', () => {
  const draft = simulation.beginCataloguePlacement('chips')!
  simulation.applyPlacement(draft, simulation.alignDraft(draft, draft.initialPose))
  runUntil(() => !simulation.running)
  const positions = () => [...simulation.workpieces.values()].map(piece => piece.pose!.position)
  const stack = positions()
  hold('lower', () => simulation.press.atBottom || simulation.snapshot().phase === 'Force limited')
  hold('raise', () => simulation.press.atTop)
  const scattered = positions()
  expect(scattered.some(({ x, z }) => Math.hypot(x, z) > 0.6)).toBe(true)
  simulation.startReplay()
  expect(positions()).toEqual(stack)
  runUntil(() => !simulation.replaying)
  expect(positions()).toEqual(scattered)
})

it('replays the squeeze from an empty nozzle and returns the expelled paste', () => {
  const draft = simulation.beginCataloguePlacement('toothpaste')!
  simulation.applyPlacement(draft, simulation.alignDraft(draft, draft.initialPose))
  runUntil(() => !simulation.running)
  hold('lower', () => simulation.press.atBottom)
  hold('raise', () => simulation.press.atTop)
  const amount = () => simulation.workpiece!.surface!.paste ?? 0
  const squeezed = amount()
  expect(squeezed).toBeGreaterThan(0.3)
  simulation.startReplay()
  expect(amount()).toBe(0)
  runUntil(() => !simulation.replaying || amount() > 0.1)
  expect(simulation.replaying).toBe(true)
  runUntil(() => !simulation.replaying)
  expect(amount()).toBe(squeezed)
})
