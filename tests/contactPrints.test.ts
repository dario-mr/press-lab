import { init } from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { fixedStep } from '../src/simulation/rig.mjs'
import { markLimit } from '../src/simulation/trial'

let sim: PressSimulation
beforeAll(async () => { await init() })
beforeEach(() => { sim = new PressSimulation('empty') })
afterEach(() => sim.dispose())

function run(ticks: number) {
  for (let i = 0; i < ticks; i++) sim.advance(fixedStep)
}

function crush(id: 'brick' | 'melon') {
  const draft = sim.beginCataloguePlacement(id)!
  const piece = sim.applyPlacement(draft, sim.alignDraft(draft, draft.initialPose))!
  run(140)
  sim.move('lower')
  for (let i = 0; i < 700 && !sim.press.atBottom; i++) run(1)
  sim.move('stop')
  return piece
}

it('keeps compressed pulp, mass and both contact surfaces through replay and restore', () => {
  const fruit = crush('melon')
  const pulp = () => sim.workpiece!.fragments!.flatMap(f => f.compression ? [f.compression.determinant()] : [])
  const compressed = pulp()
  expect(compressed.length).toBeGreaterThan(0)
  expect(compressed.every(v => v > 0 && v < 1)).toBe(true)
  expect(fruit.fragments!.reduce((sum, f) => sum + f.body.mass(), 0)).toBeCloseTo(fruit.definition.mass, 4)
  const saved = structuredClone(sim.saveScene())
  const deposits = saved.residue.marks.filter(m => m.kind === 'pulp')
  expect(deposits.some(m => m.head === 'flat')).toBe(true)
  expect(deposits.some(m => !m.head)).toBe(true)
  sim.startReplay()
  expect(sim.replaying).toBe(true)
  expect(sim.residue.marks).toHaveLength(0)
  for (let i = 0; i < 12000 && !sim.replayPaused; i++) run(1)
  expect(sim.residue.marks).toEqual(saved.residue.marks)
  sim.stopReplay()
  sim.clear()
  run(600)
  expect(sim.loadScene(saved)).toBe(true)
  expect(pulp()).toEqual(compressed)
  expect(sim.residue.marks).toEqual(saved.residue.marks)
})

it('transfers earlier juice to new rubble, then cleans and restores the entire mess', () => {
  const fruit = crush('melon')
  sim.resetPress()
  run(800)
  sim.remove(fruit.id)
  run(140)
  expect(sim.soiled).toBe(true)
  const brick = crush('brick')
  expect(brick.fragments!.length).toBeGreaterThan(40)
  expect(sim.residue.marks.some(m => m.kind === 'powder')).toBe(true)
  expect(sim.residue.marks.length).toBeLessThanOrEqual(markLimit)
  sim.resetPress()
  run(1000)
  const pickups = () => sim.workpiece!.fragments!.filter(f => f.pickup?.wet).length
  const stained = pickups()
  expect(stained).toBeGreaterThan(0)
  const wet = () => sim.workpiece!.fragments!.find(f => f.pickup?.wet)!
  const damp = wet().collider.friction()
  const shard = wet()
  const marks = structuredClone(sim.residue.marks)
  sim.clean()
  expect(pickups()).toBe(0)
  expect(shard.collider.friction()).toBeGreaterThan(damp)
  expect(sim.soiled).toBe(false)
  sim.travelHistory('undo')
  expect(pickups()).toBe(stained)
  expect(wet().collider.friction()).toBe(damp)
  expect(sim.residue.marks).toEqual(marks)
})
