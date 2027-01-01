import { init, World } from '@dimforge/rapier3d-compat'
import { beforeAll, beforeEach, afterEach, expect, it, vi } from 'vitest'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { fixedStep } from '../src/simulation/rig.mjs'
import { returnRam } from './returnRam'

let sim: PressSimulation
beforeAll(async () => { await init() })
beforeEach(() => { sim = new PressSimulation('empty') })
afterEach(() => sim.dispose())

function run(ticks: number) {
  for (let i = 0; i < ticks; i++) sim.advance(fixedStep)
}

it('follows the active preset through edits, undo, redo and clearing', () => {
  const preset = () => sim.snapshot().preset
  const scene = sim.shareScene()
  sim.loadSharedScene(scene, { preset: 'first' })
  sim.spawn('tile')
  sim.loadScene(sim.saveScene(), { preset: 'second' })
  expect(preset()).toBe('second')
  sim.travelHistory('undo')
  expect(preset()).toBe('first')
  sim.travelHistory('undo')
  expect(sim.workpieces.size).toBe(0)
  expect(preset()).toBe('first')
  sim.travelHistory('undo')
  expect(preset()).toBeUndefined()
  for (const id of ['first', 'first', 'second']) {
    sim.travelHistory('redo')
    expect(preset()).toBe(id)
  }

  const saved = sim.saveScene()
  for (const leave of [() => sim.clear(), () => sim.loadScene(saved), () => sim.loadSharedScene(scene)]) {
    leave()
    expect(preset()).toBeUndefined()
    returnRam(sim)
    sim.travelHistory('undo')
    expect(preset()).toBe('second')
  }
})

it('undoes a group copy and deletion as single edits and drops stale redo entries', () => {
  const first = sim.spawn('tile', { x: 0, z: 0 })!
  const second = sim.spawn('brick', { stackOn: first.id })!
  const copies = sim.duplicateGroup([first.id, second.id])!
  expect(copies).toHaveLength(2)
  const [a, b] = copies.map(id => sim.workpieces.get(id)!.pose!.position)
  expect(b.y - a.y).toBeCloseTo(second.pose!.position.y - first.pose!.position.y)
  expect(sim.workpieces.size).toBe(4)
  sim.travelHistory('undo')
  expect(sim.workpieces.size).toBe(2)
  sim.travelHistory('redo')
  expect(sim.workpieces.size).toBe(4)
  sim.removeMany([...sim.workpieces.keys()])
  expect(sim.workpieces.size).toBe(0)
  sim.travelHistory('undo')
  expect(sim.workpieces.size).toBe(4)
  sim.clear()
  expect(sim.snapshot().canRedo).toBe(false)
})

it.each(['tile', 'can', 'glass', 'carton', 'brick', 'apple', 'soap', 'toothpaste', 'keyboard', 'toycar', 'alarmclock', 'lavalamp', 'crayons'] as const)('restores a crushed %s and can undo the entire stroke', id => {
  const draft = sim.beginCataloguePlacement(id)!
  const piece = sim.applyPlacement(draft, sim.alignDraft(draft, draft.initialPose))!
  run(120)
  const height = piece.height!
  sim.move('lower')
  run(560)
  sim.move('stop')
  run(120)
  const state = structuredClone(sim.saveScene())
  const fragments = piece.fragments?.length
  const rest = piece.surface?.restPositions.slice()
  const folds = piece.surface?.folds?.weights.slice()
  if (id === 'can' || id === 'carton') expect(Math.max(...folds!)).toBeGreaterThan(1.05)
  const compressed = piece.height
  sim.travelHistory('undo')
  expect(sim.workpiece?.height).toBeCloseTo(height, 3)
  expect(sim.workpiece?.fragments).toBeUndefined()
  if (folds) expect(Math.max(...sim.workpiece!.surface!.folds!.weights)).toBe(0)
  sim.travelHistory('redo')
  expect(sim.workpiece?.surface?.folds?.weights).toEqual(folds)
  expect(sim.workpiece?.fragments?.length).toBe(fragments)
  sim.clear()
  returnRam(sim)
  expect(sim.loadScene(state)).toBe(true)
  expect(sim.workpiece?.height).toBe(compressed)
  expect(sim.workpiece?.surface?.restPositions).toEqual(rest)
  expect(sim.workpiece?.surface?.folds?.weights).toEqual(folds)
  expect(sim.workpiece?.fragments?.length).toBe(fragments)
  sim.resetPress()
  run(100)
  expect(sim.workpiece?.awake).toBeDefined()
})

it('moves a selection together and rejects a collision on the second piece', () => {
  const d = sim.beginCataloguePlacement('brick')!
  const a = sim.applyPlacement(d, sim.alignDraft(d, { ...d.initialPose, position: { x: -0.5, y: 0, z: 0.4 } }))!
  const e = sim.beginCataloguePlacement('brick')!
  const b = sim.applyPlacement(e, sim.alignDraft(e, { ...e.initialPose, position: { x: 0.5, y: 0, z: 0.4 } }))!
  const move = sim.beginGroupMove(a.id, [a.id, b.id])!
  const position = { ...move.initialPose.position, z: 0 }
  expect(sim.validateDraft(move, { ...move.initialPose, position: { ...position, x: -0.1 } })).toBe(false)
  expect(sim.applyPlacement(move, { ...move.initialPose, position })).toBe(a)
  expect(b.pose!.position.z).toBeCloseTo(0)
  sim.travelHistory('undo')
  for (const piece of sim.workpieces.values()) expect(piece.pose!.position.z).toBeCloseTo(0.4)
})

it('restores a partially folded laptop and lets the screen fail under further pressure', () => {
  const laptop = sim.spawn('laptop', { x: 0, z: 0 })!
  run(120)
  sim.move('lower')
  for (let i = 0; i < 500 && !laptop.fragments; i++) run(1)
  run(10)
  sim.move('stop')
  const saved = structuredClone(sim.saveScene())
  sim.clear()
  returnRam(sim)
  expect(sim.loadScene(saved)).toBe(true)
  expect(sim.workpiece?.fragments).toHaveLength(2)
  sim.move('lower')
  run(520)
  expect(sim.workpiece!.fragments!.length).toBeGreaterThan(10)
})

it('restores a shattered brick at its last edited pose and scale after reload', () => {
  const draft = sim.beginCataloguePlacement('brick')!
  const brick = sim.applyPlacement(draft, sim.alignDraft(draft, draft.initialPose))!
  const edit = sim.beginPlacement(brick.id)!
  const pose = { position: { x: 0.2, y: 0.226, z: 0.3 }, orientation: { x: 0, y: 1, z: 0, w: 0 } }
  expect(sim.applyPlacement(edit, pose)).toBe(brick)
  expect(sim.restoreDamaged(brick.id)).toBeUndefined()
  brick.observeCompression(1e6, 1)
  sim.loadScene(structuredClone(sim.saveScene()))
  const broken = sim.workpiece!
  const fresh = sim.restoreDamaged(broken.id)!
  expect(sim.workpieces.size).toBe(1)
  expect(fresh.pose).toMatchObject({ orientation: pose.orientation })
  expect(fresh.pose!.position.z).toBeCloseTo(pose.position.z)
  expect(fresh.definition.size?.factor).toBe(brick.definition.size?.factor)
  expect(fresh.damaged).toBe(false)
  sim.travelHistory('undo')
  expect(sim.workpiece?.lifecycle).toBe('fractured')
  sim.travelHistory('redo')
  expect(sim.workpiece?.lifecycle).toBe('active')
})

it('keeps a crushed can until there is room for a fresh one', () => {
  const can = sim.spawn('can', { x: 0, z: 0 })!
  const height = can.height!
  run(120)
  sim.move('lower')
  run(560)
  sim.move('stop')
  run(120)
  expect(sim.canSpawn).toBe(true)
  expect(can.damaged).toBe(true)
  expect(sim.restoreDamaged(can.id)).toBeUndefined()
  expect(sim.workpiece).toBe(can)
  sim.resetPress()
  returnRam(sim)
  const fresh = sim.restoreDamaged(can.id)!
  expect(fresh.height).toBeCloseTo(height)
  expect(fresh.damage?.totalPlasticStrain).toBe(0)
  expect(sim.workpieces.size).toBe(1)
})

it.each(['melon', 'apple'] as const)('restores a dented %s before the first split', id => {
  const fruit = sim.spawn(id, { x: 0, z: 0 })!
  fruit.observeCompression(600, 0.2, () => ({
    head: 'wedge', point: [0.04, 0.46, 0], rotation: [0, 0, 0, 1],
  }))
  const height = fruit.height!
  expect(height).toBeLessThan(fruit.definition.dimensions.height)
  const scene = structuredClone(sim.saveScene())
  sim.clear()
  expect(sim.loadScene(scene)).toBe(true)
  expect(sim.workpiece?.rindContact).toEqual(fruit.rindContact)
  expect(sim.workpiece?.height).toBe(height)
  if (id === 'melon') expect(sim.workpiece?.loadCollider?.radius()).toBeCloseTo(height / 2, 5)
})

it('keeps the solver settings through undo, redo, loading, sharing and replay', () => {
  sim.spawn('tile', { x: 0, z: 0 })
  sim.setSubsteps(3)
  sim.setSolverIterations(8)
  const step = vi.spyOn(World.prototype, 'step')
  function expectSettings() {
    step.mockClear()
    sim.move('lower')
    run(2)
    expect(step).toHaveBeenCalledTimes(6)
    const world = step.mock.contexts[0] as World
    expect(world.timestep).toBeCloseTo(fixedStep / 3, 8)
    expect(world.numSolverIterations).toBe(8)
    sim.move('stop')
    run(20)
  }
  try {
    const scene = sim.saveScene()
    const shared = sim.shareScene()
    sim.travelHistory('undo')
    expectSettings()
    sim.travelHistory('undo')
    sim.travelHistory('redo')
    expectSettings()
    // Scenes saved under other settings still run under the current ones.
    sim.setSubsteps(1)
    const plain = sim.saveScene()
    sim.setSubsteps(3)
    for (const saved of [scene, plain]) {
      expect(sim.loadScene(saved)).toBe(true)
      expectSettings()
    }
    expect(sim.loadSharedScene(shared)).toBe(true)
    expectSettings()
    sim.startReplay()
    expect(sim.replaying).toBe(true)
    step.mockClear()
    sim.advance(fixedStep * 4)
    expect((step.mock.contexts[0] as World).timestep).toBeCloseTo(fixedStep / 3, 8)
    sim.stopReplay()
    expectSettings()
  } finally {
    step.mockRestore()
  }
})
