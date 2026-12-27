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
  const draft = simulation.beginCataloguePlacement('geode')!
  const pose = simulation.alignDraft(draft, draft.initialPose)
  return simulation.applyPlacement(draft, { ...pose, position: { ...pose.position, x } })!
}

function split(x = 0) {
  const stone = place(x)
  run(160)
  expect(stone.fragments).toBeUndefined()
  simulation.move('lower')
  for (let i = 0; i < 600 && !stone.fragments; i++) run(1)
  expect(stone.fragments).toHaveLength(2)
  return stone
}

it.each(['flat', 'point', 'wedge', 'cylinder'] as const)('crushes in stages under the %s head', head => {
  simulation.setHead(head)
  const stone = split()
  const halves = stone.fragments!
  run(350)
  const pieces = stone.fragments!
  expect(pieces.length).toBeGreaterThan(2)
  expect(pieces.length).toBeLessThanOrEqual(32)
  expect(halves.some(f => !f.body.isValid())).toBe(true)
  expect(new Set(pieces.map(f => f.body.handle)).size).toBe(pieces.length)
  expect(pieces.reduce((sum, f) => sum + f.body.mass(), 0)).toBeCloseTo(stone.definition.mass, 4)
  simulation.move('raise')
  run(1200)
  expect(simulation.running).toBe(false)
  const sounds = simulation.drainSoundEvents().flatMap(shotsFor).map(shot => shot.group)
  expect(sounds).toContain('glass-chip')
  expect(sounds).toContain('glass-crunch')
  run(120)
  expect(simulation.drainSoundEvents()).toEqual([])
})

it('settles after placement and repositioning', () => {
  const stone = place()
  run(150)
  expect(stone.awake).toBe(false)
  const draft = simulation.beginPlacement(stone.id)!
  const target = simulation.alignDraft(draft, {
    ...draft.initialPose, position: { ...draft.initialPose.position, x: 0.4 },
  })
  expect(simulation.applyPlacement(draft, target)).toBe(stone)
  run(150)
  expect(stone.awake).toBe(false)
  expect(stone.pose!.position.x).toBeCloseTo(0.4, 2)
})

it('leaves the halves intact until the plate descends again', () => {
  const stone = split()
  simulation.move('stop')
  run(240)
  expect(simulation.running).toBe(false)
  for (const { body } of stone.fragments!) {
    const { x, y, z } = body.angvel()
    expect(Math.hypot(x, y, z)).toBeLessThan(0.01)
  }
  expect(stone.fragments).toHaveLength(2)
  simulation.move('lower')
  for (let i = 0; i < 300 && stone.fragments!.length === 2; i++) run(1)
  expect(stone.fragments!.length).toBeGreaterThan(2)
  expect(stone.fragments!.some(f => f.geometry.children)).toBe(true)
  run(300)
  expect(stone.fragments).toHaveLength(32)
})

it('restores mixed fragment sizes after an offset crush and replay', () => {
  simulation.setHead('cylinder')
  split(0.13)
  run(350)
  simulation.move('raise')
  run(1400)
  expect(simulation.running).toBe(false)
  const poses = () => simulation.workpiece!.fragments?.map(f => [f.geometry.volume, f.body.translation()])
  const end = poses()!
  expect(end.length).toBeGreaterThan(2)
  expect(end.length).toBeLessThan(32)
  const scene = structuredClone(simulation.saveScene())
  simulation.startReplay()
  expect(simulation.replaying).toBe(true)
  expect(poses()).toBeUndefined()
  for (let i = 0; i < 12000 && !simulation.replayPaused; i++) run(1)
  expect(simulation.replayPaused).toBe(true)
  simulation.stopReplay()
  expect(simulation.replaying).toBe(false)
  expect(poses()).toEqual(end)
  expect(simulation.remove(simulation.workpiece!.id)).toBe(true)
  expect(simulation.loadScene(scene)).toBe(true)
  expect(poses()).toEqual(end)
})
