import { init } from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { shotsFor } from '../src/audio/soundPalette'
import { crackEdges } from '../src/rendering/crackEdges'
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
  const draft = simulation.beginCataloguePlacement('ice')!
  const pose = simulation.alignDraft(draft, draft.initialPose)
  return simulation.applyPlacement(draft, { ...pose, position: { ...pose.position, x } })!
}

it.each(['flat', 'point', 'wedge', 'cylinder'] as const)('cracks before breaking under the %s head', head => {
  simulation.setHead(head)
  const cube = place()
  run(150)
  expect(cube.cracking).toBe(0)
  expect(cube.awake).toBe(false)
  simulation.move('lower')
  const sounds: string[] = []
  let crackingTicks = 0
  let first = 0
  for (let i = 0; i < 600; i++) {
    run(1)
    sounds.push(...simulation.drainSoundEvents().flatMap(shotsFor).map(shot => shot.group))
    if (cube.cracking && !cube.fragments) {
      expect(cube.crackContact?.head).toBe(head)
      expect(cube.rindContact).toBeUndefined()
      crackingTicks++
    }
    if (cube.fragments && !first) first = cube.fragments.length
  }
  expect(crackingTicks).toBeGreaterThan(20)
  expect(first).toBeGreaterThan(5)
  expect(sounds.filter(group => group === 'ice-snap')).toHaveLength(1)
  expect(sounds.indexOf('ice-break')).toBeGreaterThan(sounds.indexOf('ice-snap'))
  const chunks = cube.fragments!
  if (head === 'flat') expect(chunks.length).toBeGreaterThan(first)
  expect(chunks.reduce((sum, f) => sum + f.body.mass(), 0)).toBeCloseTo(cube.definition.mass, 4)
  simulation.move('raise')
  run(1200)
  expect(simulation.running).toBe(false)
  simulation.drainSoundEvents()
  run(120)
  expect(simulation.drainSoundEvents()).toEqual([])
})

it('preserves the first crack after unloading and restores the crushed pieces after replay', () => {
  simulation.setHead('cylinder')
  const cube = place(.10)
  run(150)
  simulation.move('lower')
  for (let tick = 0; tick < 500 && cube.cracking < .36; tick++) run(1)
  const hit = cube.crackContact
  expect(hit?.point[0]).toBeLessThan(-.06)
  simulation.move('raise')
  run(500)
  expect(cube.fragments).toBeUndefined()
  const progress = cube.cracking
  expect(progress).toBeGreaterThan(.3)
  const seams = crackEdges(cube.fractureDefinition)
  expect(seams.length).toBeGreaterThan(0)
  const partial = structuredClone(simulation.saveScene())
  expect(simulation.loadScene(partial)).toBe(true)
  expect(simulation.workpiece!.crackContact).toEqual(hit)
  expect(crackEdges(simulation.workpiece!.fractureDefinition)).toEqual(seams)
  expect(simulation.workpiece!.cracking).toBe(progress)
  simulation.move('lower')
  run(600)
  simulation.move('raise')
  run(1200)
  const poses = () => simulation.workpiece!.fragments?.map(f => f.body.translation())
  const pile = poses()
  expect(pile!.length).toBeGreaterThan(5)
  simulation.startReplay()
  expect(simulation.replaying).toBe(true)
  for (let i = 0; i < 12000 && !simulation.replayPaused; i++) run(1)
  expect(simulation.replayPaused).toBe(true)
  simulation.stopReplay()
  expect(simulation.replaying).toBe(false)
  expect(poses()).toEqual(pile)
})

it('keeps duplicates independent through editing, sharing and removal', () => {
  const first = place(-.45)
  expect(simulation.duplicateGroup([first.id])).toHaveLength(1)
  const shared = simulation.shareScene()
  simulation.travelHistory('undo')
  expect(simulation.workpieces.size).toBe(1)
  simulation.travelHistory('redo')
  expect(simulation.shareScene()).toEqual(shared)
  expect(simulation.loadSharedScene(shared)).toBe(true)
  const [left, right] = [...simulation.workpieces.values()]
  left.observeCompression(10000, 1)
  expect(left.fragments).toBeDefined()
  expect(right.fragments).toBeUndefined()
  expect(simulation.remove(left.id)).toBe(true)
  expect(right.lifecycle).toBe('active')
})

it('only plays settling sounds for distinct ice fragment impacts', () => {
  const hit = { kind: 'impact', material: 'ice', fragment: true } as const
  expect(shotsFor({ ...hit, intensity: 0.15 })).toEqual([])
  expect(shotsFor({ ...hit, intensity: 0.6 }).map(shot => shot.group)).toEqual(['ice-clink'])
})
