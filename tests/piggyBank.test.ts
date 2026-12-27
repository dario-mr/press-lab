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
  const draft = simulation.beginCataloguePlacement('piggy')!
  const pose = simulation.alignDraft(draft, draft.initialPose)
  return simulation.applyPlacement(draft, { ...pose, position: { ...pose.position, x } })!
}

it('stays level and settles in place after placement and moving', () => {
  const pig = place()
  function checkLanding() {
    const start = pig.pose!.position
    let drift = 0, tilt = 0
    for (let i = 0; i < 120; i++) {
      run(1)
      const { position, orientation } = pig.pose!
      drift = Math.max(drift, Math.hypot(position.x - start.x, position.z - start.z))
      tilt = Math.max(tilt, Math.hypot(orientation.x, orientation.z))
    }
    expect(drift).toBeLessThan(0.002)
    expect(tilt).toBeLessThan(0.002)
    expect(pig.awake).toBe(false)
  }
  checkLanding()
  const draft = simulation.beginPlacement(pig.id)!
  const target = simulation.alignDraft(draft, {
    position: { ...draft.initialPose.position, x: 0.18 },
    orientation: { x: 0, y: Math.sin(0.4), z: 0, w: Math.cos(0.4) },
  })
  expect(simulation.applyPlacement(draft, target)).toBe(pig)
  checkLanding()
})

it.each(['flat', 'point', 'wedge', 'cylinder'] as const)('releases the coins only after the %s head breaks the bank', head => {
  simulation.setHead(head)
  const x = head === 'flat' ? 0 : 0.12
  const pig = place(x)
  run(160)
  expect(pig.lifecycle).toBe('active')
  expect(pig.fragments).toBeUndefined()
  expect(simulation.drainSoundEvents().some(event => event.kind === 'coin')).toBe(false)

  simulation.move('lower')
  for (let i = 0; i < 600 && !pig.fragments; i++) simulation.advance(fixedStep)
  const pieces = pig.fragments!
  const coins = pieces.filter(f => f.geometry.coin)
  const top = pieces.filter(f => !f.geometry.coin && f.geometry.center.y > 0.08)
  expect(top.length).toBeGreaterThan(0)
  expect(Math.max(...top.map(f => f.body.linvel().y))).toBeLessThan(0.25)
  expect(coins).toHaveLength(12)
  expect(pieces.length - coins.length).toBe(32)
  expect(new Set(pieces.map(f => f.body.handle)).size).toBe(pieces.length)
  expect(pieces.reduce((sum, f) => sum + f.body.mass(), 0)).toBeCloseTo(pig.definition.mass, 4)
  run(350)
  simulation.move('stop')
  run(80)
  simulation.move('raise')
  run(1000)
  expect(simulation.running).toBe(false)
  const scattered = coins.filter(({ body }) => {
    const pos = body.translation()
    return Math.hypot(pos.x - x, pos.z) > pig.definition.dimensions.width / 2
  })
  expect(scattered.length).toBeGreaterThanOrEqual(3)
  const sounds = simulation.drainSoundEvents().flatMap(shotsFor).map(shot => shot.group)
  expect(sounds.filter(name => name === 'ceramic-smash')).toHaveLength(1)
  expect(sounds.filter(name => name === 'coin-spill')).toHaveLength(1)
  expect(sounds).toContain('coin-ring')
  run(120)
  expect(simulation.drainSoundEvents()).toEqual([])
})

it('preserves coin poses and fragment identities through replay and scene restoration', () => {
  place()
  run(160)
  simulation.move('lower')
  run(500)
  simulation.move('stop')
  run(180)
  simulation.move('raise')
  run(1000)
  const coins = () => simulation.workpiece!.fragments?.filter(f => f.geometry.coin).map(f => f.body.translation())
  const end = coins()
  expect(end).toHaveLength(12)
  const scene = structuredClone(simulation.saveScene())
  simulation.startReplay()
  expect(simulation.replaying).toBe(true)
  expect(coins()).toBeUndefined()
  for (let i = 0; i < 12000 && !simulation.replayPaused; i++) simulation.advance(fixedStep)
  expect(simulation.replayPaused).toBe(true)
  simulation.stopReplay()
  expect(simulation.replaying).toBe(false)
  expect(coins()).toEqual(end)
  const fragments = simulation.workpiece!.fragments!
  expect(simulation.remove(simulation.workpiece!.id)).toBe(true)
  expect(fragments.every(f => !f.body.isValid())).toBe(true)
  expect(simulation.loadScene(scene)).toBe(true)
  expect(coins()).toEqual(end)
  run(10)
  expect(simulation.drainSoundEvents().some(event => event.kind === 'fracture')).toBe(false)
})

it('keeps duplicates and shared banks intact until each is broken', () => {
  const pig = place(-0.45)
  const duplicate = simulation.duplicateGroup([pig.id])
  expect(duplicate).toHaveLength(1)
  const shared = simulation.shareScene()
  simulation.travelHistory('undo')
  expect(simulation.workpieces.size).toBe(1)
  simulation.travelHistory('redo')
  expect(simulation.shareScene()).toEqual(shared)
  expect(simulation.loadSharedScene(shared)).toBe(true)
  const [first, second] = [...simulation.workpieces.values()]
  first.observeCompression(10000, 1)
  expect(first.fragments?.filter(f => f.geometry.coin)).toHaveLength(12)
  expect(second.fragments).toBeUndefined()
})
