import { init } from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { contactFracture } from '../src/objects/contactFracture'
import { workpieceDefinitions } from '../src/objects/workpieceDefinitions'
import { usesPieceWorker } from '../src/rendering/fractureDisplay'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { keepDraftBottom } from '../src/simulation/placementDraft'
import { fixedStep } from '../src/simulation/rig.mjs'

let simulation: PressSimulation
beforeAll(async () => { await init() })
beforeEach(() => { simulation = new PressSimulation('empty') })
afterEach(() => simulation.dispose())

function run(ticks: number) {
  for (let i = 0; i < ticks; i++) simulation.advance(fixedStep)
}

it('prepares the worker meshes under load and reuses the same pattern at rupture', () => {
  const melon = simulation.spawn('melon', { x: 0, z: 0 })!
  run(140)
  simulation.move('lower')
  for (let i = 0; i < 600 && melon.fractureDefinition === melon.definition; i++) run(1)
  const cut = melon.fractureDefinition
  expect(usesPieceWorker(cut)).toBe(true)
  expect(cut).not.toBe(melon.definition)
  expect(melon.fragments).toBeUndefined()
  run(15)
  expect(melon.fragments).toBeUndefined()
  for (let i = 0; i < 300 && !melon.fragments; i++) run(1)
  expect(melon.fragments).toBeDefined()
  expect(melon.fractureDefinition).toBe(cut)
})

it('separates the heart from the rind and lets plate-clipped chunks tear again', () => {
  const cut = contactFracture(workpieceDefinitions.melon, {
    head: 'flat', point: [0.76, 0.4, 0], rotation: [0, 0, 0, 1],
  })
  if (cut.representation !== 'rigid') throw Error('Expected rigid fruit')
  const pieces = cut.fracturePattern!
  expect(pieces.some(part => !part.exteriorIndexCount && part.children)).toBe(true)
  expect(pieces.some(part => part.freshCutIndex !== undefined && part.children)).toBe(true)
  for (const part of pieces) {
    if (!part.children) continue
    expect(part.children.reduce((sum, child) => sum + child.volume, 0)).toBeCloseTo(part.volume, 7)
  }
})

it.each(['flat', 'point', 'wedge', 'cylinder'] as const)('opens sideways under a centered or offset %s and settles after a second stroke', head => {
  for (const x of [0, 0.1]) {
    simulation.clear()
    simulation.setHead(head)
    const draft = simulation.beginCataloguePlacement('melon')!
    const pose = simulation.alignDraft(draft, draft.initialPose)
    const melon = simulation.applyPlacement(draft, { ...pose, position: { ...pose.position, x } })!
    run(140)
    simulation.move('lower')
    for (let i = 0; i < 600 && !melon.fragments; i++) run(1)
    const first = melon.fragments!
    expect(first.length).toBeGreaterThan(1)
    const peak = Math.max(...first.map(f => f.body.linvel().y))
    expect(peak).toBeLessThan(0.1)
    simulation.move('stop')
    run(30)
    simulation.move('raise')
    run(100)
    simulation.move('lower')
    run(500)
    simulation.move('raise')
    run(1000)
    simulation.move('stop')
    run(480)
    expect(simulation.running).toBe(false)
    const pieces = melon.fragments!
    if (head === 'flat') expect(pieces.length).toBeGreaterThan(first.length)
    expect(pieces.reduce((sum, f) => sum + f.body.mass(), 0)).toBeCloseTo(melon.definition.mass, 4)
    simulation.drainSoundEvents()
    run(120)
    expect(simulation.drainSoundEvents()).toEqual([])
  }
})

it('preserves the split of a resized, rotated melon through replay and restore', () => {
  const melon = simulation.spawn('melon', { x: 0, z: 0 })!
  run(140)
  const draft = simulation.beginResize(melon.id)!
  const pose = keepDraftBottom(draft, draft.initialPose, 0, 0.85)
  expect(simulation.applyPlacement(draft, pose, 0.85)).toBe(melon)
  const move = simulation.beginPlacement(melon.id)!
  const rotated = simulation.alignDraft(move, {
    position: { ...move.initialPose.position, x: 0.08 },
    orientation: { x: 0, y: Math.sin(0.4), z: 0, w: Math.cos(0.4) },
  })
  expect(simulation.applyPlacement(move, rotated)).toBe(melon)
  run(140)
  expect(melon.awake).toBe(false)
  const shared = simulation.shareScene()
  expect(simulation.loadSharedScene(shared)).toBe(true)
  simulation.move('lower')
  for (let i = 0; i < 600 && !simulation.workpiece!.fragments; i++) run(1)
  simulation.move('stop')
  run(60)
  const positions = () => simulation.workpiece!.fragments!.map(f => f.body.translation())
  const split = positions()
  const scene = structuredClone(simulation.saveScene())
  simulation.startReplay()
  expect(simulation.replaying).toBe(true)
  for (let i = 0; i < 12000 && !simulation.replayPaused; i++) run(1)
  expect(simulation.replayPaused).toBe(true)
  simulation.stopReplay()
  expect(simulation.replaying).toBe(false)
  expect(positions()).toEqual(split)
  expect(simulation.remove(simulation.workpiece!.id)).toBe(true)
  expect(simulation.loadScene(scene)).toBe(true)
  expect(positions()).toEqual(split)
})
