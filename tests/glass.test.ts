import { init } from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { fixedStep } from '../src/simulation/rig.mjs'

let simulation: PressSimulation
beforeAll(async () => { await init() })
beforeEach(() => { simulation = new PressSimulation('empty') })
afterEach(() => simulation.dispose())

function run(ticks: number) {
  for (let i = 0; i < ticks; i++) simulation.advance(fixedStep)
}

it.each(['flat', 'point', 'wedge', 'cylinder'] as const)('loads the glass rim under the %s head', head => {
  for (const x of [0, 0.065]) {
    simulation.clear()
    simulation.setHead(head)
    const draft = simulation.beginCataloguePlacement('glass')!
    const pose = simulation.alignDraft(draft, draft.initialPose)
    const bottle = simulation.applyPlacement(draft, { ...pose, position: { ...pose.position, x } })!
    run(140)
    expect(bottle.awake).toBe(false)
    const height = bottle.definition.dimensions.height
    simulation.move('lower')
    for (let i = 0; i < 600 && !bottle.fragments; i++) run(1)
    const first = bottle.fragments!
    // Off-centre release gives each shard its own spin even before the next collision.
    const turns = first.map(f => f.body.angvel())
    expect(turns.some(v => Math.hypot(v.x - turns[0].x, v.y - turns[0].y, v.z - turns[0].z) > 0.1)).toBe(true)
    // A solid cap would stop a centered cone at the same height as the platen.
    const penetration = height - simulation.press.gap
    if (head === 'point' && x === 0) expect(penetration).toBeGreaterThan(0.12)
    if (head !== 'point') expect(Math.abs(penetration)).toBeLessThan(0.04)
    expect(first.length).toBeGreaterThan(1)
    simulation.move('stop')
    run(30)
    simulation.move('raise')
    run(100)
    simulation.move('lower')
    run(540)
    simulation.move('raise')
    run(1100)
    simulation.move('stop')
    run(420)
    const pieces = bottle.fragments!
    expect(simulation.running).toBe(false)
    if (head === 'flat') expect(pieces.length).toBeGreaterThan(first.length)
    expect(pieces.reduce((sum, f) => sum + f.body.mass(), 0)).toBeCloseTo(bottle.definition.mass, 4)
    simulation.drainSoundEvents()
    run(120)
    expect(simulation.drainSoundEvents()).toEqual([])
  }
})
