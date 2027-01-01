import { init } from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import type { PressCommand } from '../src/simulation/PressController'
import { pressHeadIds } from '../src/simulation/pressHeads'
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

it('uses auto slow by default, holds the final frame and restores the scene on exit', () => {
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
  expect(simulation.snapshot()).toMatchObject({ replaying: true, simulationSpeed: 1, timeline: { autoSlow: true }, atTop: true, canSpawn: false, fragmentCount: 0 })
  expect(simulation.press.command).toBe('lower')
  simulation.move('raise')
  expect(simulation.press.command).toBe('lower')
  const replayed = runUntil(() => !!simulation.replayPaused)
  const { duration } = simulation.snapshot().timeline!
  expect(simulation.advance(1)).toBe(0)
  expect(simulation.snapshot()).toMatchObject({ replaying: true, simulationSpeed: 0.25, timeline: { position: duration, paused: true } })
  simulation.configureReplay({ paused: false })
  runUntil(() => !simulation.seeking)
  expect(simulation.snapshot()).toMatchObject({ simulationSpeed: 1, timeline: { position: 0, paused: false, autoSlow: true } })
  simulation.stopReplay()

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
  expect(simulation.snapshot().timeline?.contact).toBeGreaterThan(0)
  expect(positions()).toEqual(stack)
  runUntil(() => !!simulation.replayPaused)
  simulation.stopReplay()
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
  expect(simulation.snapshot().timeline?.contact).toBeGreaterThan(0)
  expect(amount()).toBe(0)
  runUntil(() => !!simulation.replayPaused || amount() > 0.1)
  expect(simulation.replaying).toBe(true)
  runUntil(() => !!simulation.replayPaused)
  simulation.stopReplay()
  expect(amount()).toBe(squeezed)
})

function seek(step: number) {
  simulation.seekReplay(step)
  runUntil(() => !simulation.seeking)
  return simulation.snapshot()
}

it('pauses on exact ticks and reproduces the fracture after a rewind without changing the saved crush', () => {
  simulation.spawn('brick', { x: 0, z: 0 })
  runUntil(() => !simulation.running)
  hold('lower', () => simulation.press.atBottom || simulation.snapshot().phase === 'Force limited')
  const crushed = simulation.saveScene()
  simulation.startReplay()
  const { duration, contact, fracture } = simulation.snapshot().timeline!
  expect(contact).toBeGreaterThan(0)
  expect(fracture).toBeGreaterThanOrEqual(contact!)
  simulation.configureReplay({ follow: true })
  expect(simulation.timeScale).toBe(1)
  expect(seek(fracture! - 1)).toMatchObject({ fragmentCount: 0, simulationSpeed: 0.25 })
  const broken = seek(fracture!)
  expect(broken.fragmentCount).toBeGreaterThan(0)
  expect(simulation.advance(1)).toBe(0)
  expect(simulation.machineSound).toEqual({ motor: 0, strain: 0 })
  expect(simulation.drainSoundEvents()).toHaveLength(0)
  expect(seek(-10).timeline).toMatchObject({ position: 0, paused: true, follow: true })
  expect(seek(fracture!)).toMatchObject({ gap: broken.gap, fragmentCount: broken.fragmentCount })
  expect(seek(duration + 100).timeline?.position).toBe(duration)
  simulation.configureReplay({ paused: false })
  runUntil(() => !simulation.seeking)
  expect(simulation.snapshot().timeline?.position).toBe(0)
  simulation.stopReplay()
  expect(simulation.saveScene().pieces).toEqual(crushed.pieces)
  runUntil(() => !simulation.running)
  simulation.startReplay()
  expect(simulation.snapshot().timeline?.duration).toBe(duration)
})

it('has no event markers on an empty stroke and can cancel a pending seek', () => {
  hold('lower', () => simulation.press.atBottom)
  simulation.startReplay()
  const { duration, contact, fracture } = simulation.snapshot().timeline!
  expect(contact).toBeUndefined()
  expect(fracture).toBeUndefined()
  simulation.seekReplay(duration)
  simulation.seekReplay(3)
  runUntil(() => !simulation.seeking)
  expect(simulation.snapshot().timeline?.position).toBe(3)
  simulation.seekReplay(duration)
  simulation.stopReplay()
  expect(simulation.seeking).toBe(false)
})

it.each(pressHeadIds)('repeats every tick of a crush with the %s head', head => {
  simulation.setHead(head)
  simulation.spawn('brick', { x: 0, z: 0 })
  runUntil(() => !simulation.running)
  const pose = () => JSON.stringify([...simulation.workpieces.values()].map(({ physics, fragments }) =>
    (fragments?.map(({ body }) => body) ?? (physics?.kind === 'rigid' ? [physics.body] : [])).map(body => [body.translation(), body.rotation()])))
  const live: string[] = []
  simulation.move('lower')
  while (!simulation.press.atBottom && live.length < 1500) {
    simulation.advance(fixedStep)
    live.push(pose())
  }
  simulation.move('stop')
  expect(simulation.snapshot().fragmentCount).toBeGreaterThan(0)

  simulation.startReplay(1)
  expect(live.findIndex(expected => {
    simulation.advance(fixedStep)
    return pose() !== expected
  })).toBe(-1)
})
