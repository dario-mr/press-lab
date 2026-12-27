import { init } from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { shotsFor } from '../src/audio/soundPalette'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { fixedStep } from '../src/simulation/rig.mjs'

let simulation: PressSimulation
beforeAll(async () => { await init() })
beforeEach(() => { simulation = new PressSimulation('empty') })
afterEach(() => simulation.dispose())

function run(ticks: number) {
  for (let i = 0; i < ticks; i++) simulation.advance(fixedStep)
}

function place(x = 0) {
  const draft = simulation.beginCataloguePlacement('dolls')!
  const pose = simulation.alignDraft(draft, draft.initialPose)
  return simulation.applyPlacement(draft, { ...pose, position: { ...pose.position, x } })!
}

it.each(['flat', 'point', 'wedge', 'cylinder'] as const)('breaks five separate dolls under the %s head', head => {
  simulation.setHead(head)
  const doll = place()
  run(150)
  expect(doll.fragments).toBeUndefined()
  simulation.move('lower')
  const breaks: number[] = []
  let splits = 0
  let previousTick = 0
  for (let tick = 0; tick < 600; tick++) {
    run(1)
    const shots = simulation.drainSoundEvents().flatMap(shotsFor)
    splits += shots.filter(shot => shot.group === 'wood-split').length
    const pieces = doll.fragments
    if (!pieces || pieces.length === breaks.at(-1)) continue
    expect(tick - previousTick).toBeGreaterThan(10)
    previousTick = tick
    breaks.push(pieces.length)
    const nested = pieces.filter(f => f.geometry.dollScale !== undefined)
    expect(nested).toHaveLength(breaks.length < 5 ? 1 : 0)
    expect(pieces.reduce((sum, f) => sum + f.body.mass(), 0)).toBeCloseTo(doll.definition.mass, 4)
    expect(new Set(pieces.map(f => f.body.handle)).size).toBe(pieces.length)
  }
  expect(breaks).toEqual([17, 33, 49, 65, 68])
  expect(splits).toBe(5)
  simulation.move('raise')
  run(1200)
  expect(simulation.running).toBe(false)
  simulation.drainSoundEvents()
  run(120)
  expect(simulation.drainSoundEvents()).toEqual([])
})

it('leaves each revealed doll whole while the ram is stopped', () => {
  const doll = place()
  run(150)
  let height = doll.definition.dimensions.height
  for (const count of [17, 33, 49, 65, 68]) {
    simulation.move('lower')
    for (let i = 0; i < 600 && (doll.fragments?.length ?? 0) < count; i++) run(1)
    simulation.move('stop')
    const pieces = doll.fragments!
    expect(pieces).toHaveLength(count)
    run(300)
    expect(doll.fragments).toBe(pieces)
    const next = pieces.find(f => f.geometry.dollScale !== undefined)
    if (count === 68) {
      expect(next).toBeUndefined()
      break
    }
    const size = doll.definition.dimensions.height * next!.geometry.dollScale!
    expect(size).toBeLessThan(height)
    expect(next!.body.translation().y).toBeCloseTo(size / 2, 2)
    expect(Math.abs(next!.body.rotation().w)).toBeGreaterThan(0.99)
    height = size
  }
})

it('restores a partly crushed set after replay and continues from the exposed doll', () => {
  const doll = place(0.08)
  run(150)
  simulation.move('lower')
  for (let i = 0; i < 600 && (doll.fragments?.length ?? 0) < 33; i++) run(1)
  simulation.move('stop')
  run(500)
  const poses = () => simulation.workpiece!.fragments?.map(f => [f.geometry.dollScale, f.body.translation()])
  const partial = poses()
  expect(partial).toHaveLength(33)
  const scene = structuredClone(simulation.saveScene())
  simulation.startReplay()
  expect(simulation.replaying).toBe(true)
  expect(poses()).toBeUndefined()
  for (let i = 0; i < 12000 && !simulation.replayPaused; i++) run(1)
  expect(simulation.replayPaused).toBe(true)
  simulation.stopReplay()
  expect(simulation.replaying).toBe(false)
  expect(poses()).toEqual(partial)
  expect(simulation.remove(simulation.workpiece!.id)).toBe(true)
  expect(simulation.loadScene(scene)).toBe(true)
  expect(poses()).toEqual(partial)
  simulation.move('lower')
  run(450)
  expect(poses()).toHaveLength(68)
})

it('keeps duplicates independent through editing, sharing and removal', () => {
  const first = place(-0.45)
  expect(simulation.duplicateGroup([first.id])).toHaveLength(1)
  const shared = simulation.shareScene()
  simulation.travelHistory('undo')
  expect(simulation.workpieces.size).toBe(1)
  simulation.travelHistory('redo')
  expect(simulation.shareScene()).toEqual(shared)
  expect(simulation.loadSharedScene(shared)).toBe(true)
  const [left, right] = [...simulation.workpieces.values()]
  left.observeCompression(10000, 1)
  expect(left.fragments).toHaveLength(17)
  expect(right.fragments).toBeUndefined()
  expect(simulation.remove(left.id)).toBe(true)
  expect(right.lifecycle).toBe('active')
})
