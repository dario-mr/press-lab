import { init, World } from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { PressSimulation } from '../src/simulation/PressSimulation'
import type { PlacementDraft } from '../src/simulation/placementDraft'
import { fixedStep } from '../src/simulation/rig.mjs'

let simulation: PressSimulation

function run(ticks: number) {
  for (let i = 0; i < ticks; i++) simulation.advance(fixedStep)
}

function start(target: Parameters<PressSimulation['beginPlacement']>[0], at?: { x: number; z: number }) {
  const draft = simulation.beginPlacement(target, at)
  if (!draft) throw new Error('Could not start placement')
  return draft
}

function position(draft: PlacementDraft, x: number, y: number, z: number) {
  return { ...draft.initialPose, position: { x, y, z } }
}

beforeAll(async () => { await init() })
beforeEach(() => {
  simulation = new PressSimulation()
  simulation.resetExperiment()
})
afterEach(() => simulation.dispose())

it('pauses the world during a preview, rejects unsafe placements, and cancels without edits', () => {
  const brick = simulation.spawn('brick', { x: 0, z: -0.55 })!
  const ball = simulation.spawn('ball', { x: 0, z: 0.48 })!
  run(45)
  const before = ball.surface!.positions.slice()
  const draft = start(ball.id)
  const overlapping = position(draft, 0, 0.45, -0.55)
  expect(simulation.snapshot()).toMatchObject({ placing: true, command: 'stop', canSpawn: false })
  expect(simulation.applyPlacement(draft, overlapping)).toBeUndefined()
  expect(simulation.validateDraft(draft, position(draft, 0, 2, 0))).toBe(false)
  expect(simulation.validateDraft(draft, position(draft, 0, -0.5, 0))).toBe(false)
  expect(simulation.validateDraft(draft, position(draft, 1.15, 0.5, 0))).toBe(false)
  expect(simulation.validateDraft(draft, { ...draft.initialPose, orientation: { x: 0, y: 0, z: 0, w: 0 } })).toBe(false)

  const step = vi.spyOn(World.prototype, 'step')
  try {
    simulation.move('lower')
    simulation.toggleRun()
    run(45)
    expect(step).not.toHaveBeenCalled()
  } finally {
    step.mockRestore()
  }
  expect(ball.surface!.positions).toEqual(before)
  simulation.cancelPlacement(draft)
  expect(simulation.snapshot().placing).toBe(false)
  expect(simulation.workpieces.get(brick.id)).toBe(brick)
  expect(simulation.workpieces.get(ball.id)).toBe(ball)
  expect(ball.surface!.positions).toEqual(before)
  simulation.move('lower')
  expect(simulation.beginPlacement(ball.id)).toBeUndefined()
})

it('creates an independent workpiece on a support and resumes physics after applying', () => {
  const first = simulation.spawn('brick', { x: 0, z: 0 })!
  run(80)
  const draft = start('brick', { x: 0, z: 0 })
  expect(draft.initialPose.position.y).toBeGreaterThan(0.7)
  const copy = simulation.applyPlacement(draft, draft.initialPose)!
  expect(copy.definition).toBe(first.definition)
  expect(simulation.workpieces.size).toBe(2)
  expect(copy.id).not.toBe(first.id)
  expect(copy.physics!.body.handle).not.toBe(first.physics!.body.handle)
  expect(simulation.snapshot().placing).toBe(false)
  run(110)
  expect(copy.pose!.position.y).toBeCloseTo(0.72, 1)
  expect(first.pose!.position.y).toBeCloseTo(0.24, 1)
  expect(simulation.remove(copy.id)).toBe(true)
  expect(simulation.workpieces.get(first.id)).toBe(first)
})

it('rotates a brick onto its side and uses the rotated footprint for validation', () => {
  const brick = simulation.spawn('brick', { x: 0, z: 0 })!
  run(90)
  const draft = start(brick.id)
  const rotation = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2)
  const rotated = simulation.alignDraft(draft, { ...draft.initialPose, orientation: rotation })
  expect(rotated.position.y).toBeCloseTo(0.55, 2)
  expect(simulation.applyPlacement(draft, rotated)).toBe(brick)
  expect(Math.abs(brick.pose!.orientation.z)).toBeCloseTo(Math.SQRT1_2, 4)
  run(100)
  expect(brick.pose!.position.y).toBeCloseTo(0.54, 1)
  expect(Math.abs(brick.pose!.orientation.z)).toBeCloseTo(Math.SQRT1_2, 2)
})

it('repositions a volumetric ball and immediately moves the skinned preview to the committed pose', () => {
  const ball = simulation.spawn('ball', { x: -0.48, z: 0 })!
  run(90)
  const draft = start(ball.id)
  const pose = position(draft, 0.45, draft.initialPose.position.y + 0.2, 0)
  const first = ball.surface!.positions[0]
  expect(simulation.applyPlacement(draft, pose)).toBe(ball)
  expect(ball.surface!.positions[0] - first).toBeCloseTo(pose.position.x - draft.initialPose.position.x, 4)
  expect(ball.pose!.position.x).toBeCloseTo(0.45, 4)
  run(70)
  expect(ball.pose!.position.x).toBeGreaterThan(0.38)
  expect(ball.pose!.position.y).toBeLessThan(pose.position.y)
  expect(ball.surface!.positions.every(Number.isFinite)).toBe(true)
})

it('moves and rotates a crushed can without replacing its body or clearing strain', () => {
  simulation.reset('can')
  simulation.move('lower')
  run(380)
  simulation.move('raise')
  run(450)
  const can = simulation.workpiece!
  const handle = can.physics!.body.handle
  const strain = can.damage!.maxPlasticStrain
  expect(strain).toBeGreaterThan(0.02)

  const draft = start(can.id)
  const rotation = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2)
  const target = simulation.alignDraft(draft, { ...position(draft, 0.28, 0.5, 0), orientation: rotation })
  expect(simulation.applyPlacement(draft, target)).toBe(can)
  expect(can.physics!.body.handle).toBe(handle)
  expect(can.damage!.maxPlasticStrain).toBe(strain)
  expect(can.pose!.position.x).toBeCloseTo(0.28, 3)
  run(20)
  expect(can.damage!.maxPlasticStrain).toBeGreaterThan(0.02)
  expect(can.surface!.positions.every(Number.isFinite)).toBe(true)
})
