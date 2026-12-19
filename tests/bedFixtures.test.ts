import { init } from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { workpieceDefinitions, type WorkpieceId } from '../src/objects/workpieceDefinitions'
import { bedFixtures, type BedFixture } from '../src/simulation/bedFixtures'
import { occupiedBounds } from '../src/simulation/placement'
import { closedGap } from '../src/simulation/PressController'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { fixedStep } from '../src/simulation/rig.mjs'

let sim: PressSimulation
beforeAll(async () => { await init() })
beforeEach(() => {
  sim = new PressSimulation()
  sim.resetExperiment()
})
afterEach(() => sim.dispose())

function run(ticks: number) {
  for (let i = 0; i < ticks; i++) sim.advance(fixedStep)
  return sim.snapshot()
}

function settle() {
  for (let i = 0; i < 4000 && sim.running; i++) sim.advance(fixedStep)
}

function place(fixture: BedFixture, id: WorkpieceId) {
  sim.setFixture(fixture)
  expect(sim.press.fixture).toBe(fixture)
  const piece = sim.spawn(id, { x: 0, z: 0 })!
  expect(piece).toBeDefined()
  settle()
  return piece
}

function lowerFully() {
  sim.move('lower')
  for (let i = 0; i < 1500 && !sim.press.atBottom && sim.snapshot().phase !== 'Force limited'; i++) run(1)
}

it('stops each head above the fixture unless it fits through the ring', () => {
  for (const [fixture, head, floor] of [
    ['spikes', 'flat', bedFixtures.spikes.top],
    ['vblock', 'flat', bedFixtures.vblock.top],
    ['vblock', 'point', bedFixtures.vblock.top - bedFixtures.vblock.grooveHalfWidth + 0.138],
    ['ring', 'flat', bedFixtures.ring.top],
    ['ring', 'cylinder', 0],
    ['ring', 'wedge', 0],
  ] as const) {
    sim.resetExperiment()
    sim.setHead(head)
    sim.setFixture(fixture)
    lowerFully()
    expect(sim.snapshot().gap, `${head} over ${fixture}`).toBeCloseTo(Math.max(floor + 0.005, closedGap), 2)
    sim.resetPress()
    settle()
  }
})

it.each<[BedFixture, boolean]>([['none', false], ['vblock', false], ['spikes', true]])(
  'concentrates 700 N from a %s below: brick breaks %s', (fixture, breaks) => {
    const brick = place(fixture, 'brick')
    sim.setMaxForce(700)
    lowerFully()
    run(60)
    expect(brick.fragments?.length ?? 0).toBe(breaks ? workpieceDefinitions.brick.fracturePattern.length : 0)
  })

it('punches a tile through the ring die with the cylinder head', () => {
  sim.setHead('cylinder')
  const tile = place('ring', 'tile')
  expect(occupiedBounds(tile).min.y).toBeGreaterThan(bedFixtures.ring.top - 0.01)
  lowerFully()
  run(240)
  expect(tile.fragments?.length).toBeGreaterThan(0)
  expect(sim.snapshot().gap).toBeLessThan(bedFixtures.ring.top)
})

it('cradles an egg in the bottom of the V-block groove', () => {
  const egg = place('vblock', 'egg')
  const { min, max } = occupiedBounds(egg)
  expect((min.x + max.x) / 2).toBeCloseTo(0, 1)
  expect(min.y).toBeLessThan(bedFixtures.vblock.top - 0.1)
})

it('fits a fixture only on a clear bed, and undoes it with the scene', () => {
  sim.spawn('brick', { x: 0, z: 0 })
  settle()
  expect(sim.snapshot().fittableFixtures).toEqual(['none'])
  sim.setFixture('spikes')
  expect(sim.press.fixture).toBe('none')

  sim.clear()
  sim.setFixture('spikes')
  const body = sim.press.fixtureBody!
  expect(body.numColliders()).toBe(26)
  sim.travelHistory('undo')
  expect(sim.press.fixture).toBe('none')
  expect(sim.press.fixtureBody).toBeUndefined()
  sim.travelHistory('redo')
  expect(sim.press.fixture).toBe('spikes')
  expect(sim.press.fixtureBody!.numColliders()).toBe(26)
  // Clearing the scene keeps the fixture, like the head.
  sim.clear()
  expect(sim.press.fixture).toBe('spikes')
})
