import { init } from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { attractMagnets } from '../src/objects/magneticBalls'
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
  const draft = simulation.beginCataloguePlacement('magnets')!
  const pose = simulation.alignDraft(draft, draft.initialPose)
  return simulation.applyPlacement(draft, { ...pose, position: { ...pose.position, x } })!
}

it.each(['flat', 'point', 'wedge', 'cylinder'] as const)('slides apart and settles under the %s head', head => {
  simulation.setHead(head)
  const cube = place()
  run(150)
  expect(cube.fragments).toBeUndefined()
  simulation.move('lower')
  let clicks = 0
  for (let i = 0; i < 600 && !cube.fragments; i++) {
    run(1)
    clicks += simulation.drainSoundEvents().flatMap(shotsFor).filter(s => s.group === 'poker-clink').length
  }
  expect(clicks).toBe(1)
  const balls = cube.fragments!
  expect(new Set(balls.map(f => f.body.handle)).size).toBe(216)
  expect(balls.reduce((sum, f) => sum + f.body.mass(), 0)).toBeCloseTo(cube.definition.mass, 4)
  for (let layer = 0; layer < 6; layer++) {
    expect(balls.filter(f => f.geometry.magnet?.layer === layer)).toHaveLength(36)
  }
  run(350)
  const outside = balls.filter(f => {
    const { x, z } = f.body.translation()
    return Math.max(Math.abs(x), Math.abs(z)) > cube.definition.dimensions.width / 2
  })
  expect(outside.length).toBeGreaterThan(36)
  simulation.move('raise')
  run(1200)
  expect(simulation.running).toBe(false)
}, 15000)

it('pulls separated neighbours together across cubes only within capture range', () => {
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
  expect(right.fragments).toBeUndefined()
  right.observeCompression(10000, 1)
  const a = left.fragments![0], b = right.fragments![180]
  const diameter = a.geometry.magnet!.radius * 2
  for (const f of [a, b]) f.body.setLinvel({ x: 0, y: 0, z: 0 }, true)
  a.body.setTranslation({ x: 0, y: 3, z: 0 }, true)
  b.body.setTranslation({ x: 2 * diameter, y: 3, z: 0 }, true)
  attractMagnets(simulation.workpieces.values(), fixedStep)
  expect(a.body.linvel().x).toBe(0)
  b.body.setTranslation({ x: 1.1 * diameter, y: 3, z: 0 }, true)
  attractMagnets(simulation.workpieces.values(), fixedStep)
  expect(a.body.linvel().x).toBeGreaterThan(0)
  expect(a.body.linvel().x).toBeCloseTo(-b.body.linvel().x)

  // Equal X coordinates across a strip boundary must still give exactly one pull.
  const pull = a.body.linvel().x
  for (const f of [a, b]) f.body.setLinvel({ x: 0, y: 0, z: 0 }, true)
  a.body.setTranslation({ x: 0, y: 3, z: -0.55 * diameter }, true)
  b.body.setTranslation({ x: 0, y: 3, z: 0.55 * diameter }, true)
  attractMagnets(simulation.workpieces.values(), fixedStep)
  expect(a.body.linvel().z).toBeCloseTo(pull, 6)
  expect(b.body.linvel().z).toBeCloseTo(-pull, 6)
})

it('preserves individual positions and layers through replay and scene restore', () => {
  place(0.08)
  run(150)
  simulation.move('lower')
  run(550)
  simulation.move('raise')
  run(1200)
  const poses = () => simulation.workpiece!.fragments?.map(f => [f.geometry.magnet, f.body.translation()])
  const pile = poses()
  expect(pile).toHaveLength(216)
  const scene = structuredClone(simulation.saveScene())
  simulation.startReplay()
  expect(poses()).toBeUndefined()
  for (let i = 0; i < 12000 && !simulation.replayPaused; i++) run(1)
  expect(simulation.replayPaused).toBe(true)
  simulation.stopReplay()
  expect(simulation.replaying).toBe(false)
  expect(poses()).toEqual(pile)
  expect(simulation.remove(simulation.workpiece!.id)).toBe(true)
  expect(simulation.loadScene(scene)).toBe(true)
  expect(poses()).toEqual(pile)
}, 15000)

it('resists a tap and recovers its grid after a shallow cylinder stroke', () => {
  simulation.setHead('cylinder')
  const cube = place()
  run(150)
  cube.observeCompression(2500, 0.1)
  expect(cube.fragments).toBeUndefined()
  cube.observeCompression(0, fixedStep)
  simulation.move('lower')
  for (let i = 0; i < 600 && !cube.fragments; i++) run(1)
  const balls = cube.fragments!
  const start = balls.map(f => f.body.translation())
  run(6)
  simulation.move('raise')
  run(1200)
  expect(simulation.running).toBe(false)
  const diameter = balls[0].geometry.magnet!.radius * 2
  for (const [i, f] of balls.entries()) {
    const { x, y, z } = f.body.translation()
    expect(Math.hypot(x - start[i].x, y - start[i].y, z - start[i].z)).toBeLessThan(diameter / 3)
  }
})
