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
  const draft = simulation.beginCataloguePlacement('disco')!
  const pose = simulation.alignDraft(draft, draft.initialPose)
  return simulation.applyPlacement(draft, { ...pose, position: { ...pose.position, x } })!
}

it.each(['flat', 'point', 'wedge', 'cylinder'] as const)('folds the ring before shedding bands under the %s head', head => {
  simulation.setHead(head)
  const ball = place()
  run(150)
  expect(ball.fragments).toBeUndefined()
  expect(ball.pose!.position.x).toBeCloseTo(0, 2)
  simulation.move('lower')
  const stages: number[] = []
  let tilt = 0
  let clicks = 0
  let crunches = 0
  for (let tick = 0; tick < 580; tick++) {
    run(1)
    const groups = simulation.drainSoundEvents().flatMap(shotsFor).map(s => s.group)
    if (groups.includes('coin-ring')) clicks++
    if (groups.includes('glass-crunch')) crunches++
    const pieces = ball.fragments
    if (!pieces) continue
    if (pieces.length === 2) tilt = Math.max(tilt, Math.abs(pieces[0].body.rotation().x))
    if (pieces.length === stages.at(-1)) continue
    stages.push(pieces.length)
    expect(pieces.reduce((sum, f) => sum + f.body.mass(), 0)).toBeCloseTo(ball.definition.mass, 4)
    if (stages.length === 1) expect(pieces.map(p => p.geometry.disco)).toEqual(['eye', 'shell'])
  }
  expect(tilt).toBeGreaterThan(0.15)
  expect(stages.length).toBeGreaterThanOrEqual(5)
  expect(clicks).toBe(1)
  expect(crunches).toBe(stages.length - 1)
  simulation.move('raise')
  run(1200)
  expect(simulation.running).toBe(false)
  const glass = ball.fragments!.filter(f => f.geometry.disco === 'mirror')
  expect(glass.some(({ body }) => {
    const { x, z } = body.translation()
    return Math.hypot(x, z) > ball.definition.dimensions.width / 2
  })).toBe(true)
  simulation.drainSoundEvents()
  run(120)
  expect(simulation.drainSoundEvents()).toEqual([])
}, 20000)

it('restores a partially peeled off-centre ball and lets a second stroke crush the remaining shell', () => {
  simulation.setHead('cylinder')
  const ball = place(.045)
  run(150)
  simulation.move('lower')
  for (let tick = 0; tick < 500 && (ball.fragments?.length ?? 0) < 20; tick++) run(1)
  simulation.move('raise')
  run(1200)
  expect(simulation.running).toBe(false)
  const poses = () => simulation.workpiece!.fragments?.map(f => [f.geometry.disco, f.body.translation()])
  const partial = poses()!
  expect(partial.length).toBeLessThan(108)
  const scene = structuredClone(simulation.saveScene())
  simulation.startReplay()
  expect(poses()).toBeUndefined()
  for (let tick = 0; tick < 12000 && !simulation.replayPaused; tick++) run(1)
  expect(simulation.replayPaused).toBe(true)
  simulation.stopReplay()
  expect(simulation.replaying).toBe(false)
  expect(poses()).toEqual(partial)
  expect(simulation.remove(simulation.workpiece!.id)).toBe(true)
  expect(simulation.loadScene(scene)).toBe(true)
  expect(poses()).toEqual(partial)
  simulation.move('lower')
  run(600)
  expect(poses()!.length).toBeGreaterThan(partial.length)
}, 20000)

it('edits and restores two disco balls independently', () => {
  const first = place(-.45)
  expect(simulation.duplicateGroup([first.id])).toHaveLength(1)
  const shared = simulation.shareScene()
  simulation.travelHistory('undo')
  expect(simulation.workpieces.size).toBe(1)
  simulation.travelHistory('redo')
  expect(simulation.shareScene()).toEqual(shared)
  expect(simulation.loadSharedScene(shared)).toBe(true)
  const [a, b] = [...simulation.workpieces.values()]
  a.observeCompression(1000, 1)
  expect(a.fragments).toHaveLength(2)
  expect(b.fragments).toBeUndefined()
  expect(simulation.remove(a.id)).toBe(true)
  expect(b.lifecycle).toBe('active')
})

it('settles upright after placement and repeated moves on the bed', () => {
  const ball = place()
  function settlesAt(x: number) {
    for (let tick = 0; tick < 150; tick++) {
      run(1)
      const pose = ball.pose!
      expect(Math.hypot(pose.orientation.x, pose.orientation.z)).toBeLessThan(.005)
      expect(Math.abs(pose.position.x - x)).toBeLessThan(.003)
    }
    expect(ball.awake).toBe(false)
  }
  settlesAt(0)
  for (const x of [.24, -.45]) {
    const draft = simulation.beginPlacement(ball.id)!
    const pose = simulation.alignDraft(draft, { ...draft.initialPose, position: { x, y: .34, z: 0 } })
    expect(simulation.applyPlacement(draft, pose)).toBe(ball)
    settlesAt(x)
  }
})

it.each([20, 60, 108])('lets debris fall and settle inside the shell when paused at %i pieces', count => {
  simulation.setHead('cylinder')
  const ball = place()
  run(150)
  simulation.move('lower')
  for (let tick = 0; tick < 500 && (ball.fragments?.length ?? 0) < count; tick++) run(1)
  simulation.move('stop')
  run(300)
  expect(ball.fragments).toHaveLength(count)
  const shell = ball.fragments!.find(f => f.geometry.disco === 'shell')!
  const center = shell.body.translation()
  const inside = ball.fragments!.filter(({ body }) => {
    const p = body.translation()
    return Math.hypot(p.x - center.x, p.z - center.z) < .24 && p.y < center.y
  })
  expect(inside.length).toBeGreaterThan(2)
  for (const { body } of inside) {
    const v = body.linvel(), spin = body.angvel()
    expect(Math.hypot(v.x, v.y, v.z)).toBeLessThan(.01)
    expect(Math.hypot(spin.x, spin.y, spin.z)).toBeLessThan(.25)
  }
  expect(simulation.running).toBe(false)
})
