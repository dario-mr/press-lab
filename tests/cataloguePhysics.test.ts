import { init } from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import type { WorkpieceInstance } from '../src/objects/WorkpieceInstance'
import { bottleSegments } from '../src/objects/catalogueGeometry'
import { workpieceCatalogue, workpieceDefinitions, type WorkpieceId } from '../src/objects/workpieceDefinitions'
import { boundsFor } from '../src/simulation/placementDraft'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { pressSettings } from '../src/simulation/PressController'
import { fixedStep } from '../src/simulation/rig.mjs'

let simulation: PressSimulation

beforeAll(async () => { await init() })
beforeEach(() => {
  simulation = new PressSimulation('empty')
  simulation.setSpeed(0.65)
})
afterEach(() => simulation.dispose())

function place(id: WorkpieceId) {
  const draft = simulation.beginCataloguePlacement(id)!
  const workpiece = simulation.applyPlacement(draft, simulation.alignDraft(draft, draft.initialPose))!
  for (let i = 0; i < 120; i++) simulation.advance(fixedStep)
  return workpiece
}

function runCycle(workpiece: WorkpieceInstance, underLoad?: () => void) {
  const initial = workpiece.height!
  let loaded = initial
  simulation.toggleRun()
  for (let i = 0; i < 1600 && simulation.cycleActive; i++) {
    simulation.advance(fixedStep)
    if (simulation.phase === 'Under load') {
      loaded = workpiece.height ?? loaded
      underLoad?.()
    }
  }
  expect(simulation.phase).toBe('Complete')
  if (workpiece.surface) expect(workpiece.surface.positions.every(Number.isFinite)).toBe(true)
  return { initial, loaded, recovered: workpiece.height ?? 0 }
}

it('offers seven crushable catalogue objects', () => {
  expect(workpieceCatalogue.map(({ id }) => id)).toEqual([
    'can', 'ball', 'brick', 'sponge', 'spring', 'bottle', 'tile',
  ])
})

it.each([
  { label: 'upright', angle: 0 },
  { label: 'on its rim', angle: 0.2 },
  { label: 'on its side', angle: Math.PI / 2 },
])('drops the catalogue can $label without permanent strain', ({ angle }) => {
  const draft = simulation.beginCataloguePlacement('can')!
  const orientation = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), angle)
  const pose = simulation.alignDraft(draft, { ...draft.initialPose, orientation })
  const dropHeight = 0.075
  const can = simulation.applyPlacement(draft, {
    ...pose, position: { ...pose.position, y: pose.position.y + dropHeight },
  })!
  const surface = can.surface!
  const initialBottom = surface.minY
  const initialHeight = can.height!
  const skin = workpieceDefinitions.can.material.particleRadius * 0.75
  let contactedBed = false
  let rebound = 0

  for (let i = 0; i < 120; i++) {
    simulation.advance(fixedStep)
    const gap = surface.minY - skin
    contactedBed ||= gap < 0.003
    if (contactedBed) rebound = Math.max(rebound, gap)
  }

  expect(contactedBed).toBe(true)
  expect(surface.minY).toBeLessThan(initialBottom - dropHeight * 0.7)
  expect(can.damage!.maxPlasticStrain).toBe(0)
  expect(can.canResize).toBe(true)
  if (angle === 0) {
    expect(rebound).toBeLessThan(0.006)
    expect(can.height!).toBeCloseTo(initialHeight, 2)
  }
})

it.each(['sponge', 'spring'] as const)('compresses and rebounds over consecutive %s cycles', (id) => {
  const workpiece = place(id)
  for (let cycle = 0; cycle < 2; cycle++) {
    const { initial, loaded, recovered } = runCycle(workpiece)
    expect(loaded).toBeLessThan(initial * 0.8)
    expect(recovered).toBeGreaterThan(initial * 0.9)
    expect(recovered).toBeLessThan(initial * 1.07)
  }
})

it('buckles the bottle, then recovers some length and keeps permanent strain', () => {
  const bottle = place('bottle')
  const { positions } = bottle.surface!
  const neck = new Vector3()
  const point = new Vector3()
  function bottleLength() {
    neck.set(0, 0, 0)
    for (let i = 0; i < bottleSegments; i++) neck.add(point.fromArray(positions, positions.length - (i + 2) * 3))
    neck.divideScalar(bottleSegments)
    return neck.distanceTo(point.fromArray(positions, positions.length - 3))
  }
  const initialLength = bottleLength()
  let loadedLength = initialLength
  const { initial, loaded } = runCycle(bottle, () => { loadedLength = bottleLength() })
  expect(loaded).toBeLessThan(initial * 0.58)
  expect(bottleLength()).toBeGreaterThan(loadedLength * 1.12)
  expect(bottleLength()).toBeLessThan(initialLength * 0.9)
  expect(bottle.damage!.maxPlasticStrain).toBeGreaterThan(0.05)
})

it('leaves the tile intact under light load and breaks it into removable shards under higher load', () => {
  const tile = place('tile')
  simulation.setMaxForce(200)
  runCycle(tile)
  expect(tile.lifecycle).toBe('active')
  simulation.setMaxForce(1100)
  runCycle(tile)
  expect(tile.lifecycle).toBe('fractured')
  const fragments = tile.fragments!
  expect(fragments).toHaveLength(15)
  expect(fragments.reduce((sum, { body }) => sum + body.mass(), 0)).toBeCloseTo(tile.definition.mass, 4)
  expect(simulation.remove(tile.id)).toBe(true)
  expect(fragments.every(({ body }) => !body.isValid())).toBe(true)
})

it('transfers platen motion through a tile supported by the spring', () => {
  const spring = place('spring')
  const tile = simulation.spawn('tile', { stackOn: spring.id })!
  for (let i = 0; i < 120; i++) simulation.advance(fixedStep)
  const before = boundsFor(tile).min.y
  simulation.setMaxForce(140)
  const tileStart = tile.pose!.position.y
  let tileUnderLoad = Infinity
  const { initial, loaded, recovered } = runCycle(spring, () => {
    tileUnderLoad = Math.min(tileUnderLoad, tile.pose!.position.y)
  })
  expect(before).toBeGreaterThan(spring.definition.dimensions.height * 0.8)
  expect(loaded).toBeLessThan(initial * 0.9)
  expect(recovered).toBeGreaterThan(loaded)
  expect(tileUnderLoad).toBeLessThan(tileStart - 0.02)
  expect(boundsFor(tile).min.y).toBeGreaterThan(spring.definition.dimensions.height * 0.7)
  expect(tile.lifecycle).toBe('active')
})

it('keeps the bottle in shape while it stands on the bed', () => {
  const bottle = place('bottle')
  const { positions, restPositions } = bottle.surface!
  const center = (values: Float32Array) => {
    const sum = new Vector3()
    for (let i = 0; i < values.length; i += 3) sum.add(new Vector3().fromArray(values, i))
    return sum.divideScalar(values.length / 3)
  }
  const offset = center(positions).sub(center(restPositions))
  let deformation = 0
  for (let i = 0; i < positions.length; i += 3) {
    const moved = new Vector3().fromArray(positions, i).sub(offset)
    deformation = Math.max(deformation, moved.distanceTo(new Vector3().fromArray(restPositions, i)))
  }
  expect(deformation).toBeLessThan(0.03)
})

it('lowers the press manually past the clearance that protects a run', () => {
  const bottle = place('bottle')
  simulation.move('lower')
  for (let i = 0; i < 900; i++) simulation.advance(fixedStep)
  expect(simulation.snapshot().gap).toBeLessThan(bottle.definition.press!.minGap! - 0.1)
})

it('lets a crushed can come to rest after the run, even while the press moves', () => {
  // At the default speed this crush leaves a crossing that recovery cannot resolve.
  simulation.setSpeed(pressSettings.speed.initial)
  const can = place('can')
  runCycle(can)

  // Moving the press without touching the can must not stir it.
  for (let i = 0; i < 60; i++) simulation.advance(fixedStep)
  let previous = can.surface!.positions.slice()
  let largestStep = 0
  for (const command of ['lower', 'raise'] as const) {
    simulation.move(command)
    for (let i = 0; i < 90; i++) {
      simulation.advance(fixedStep)
      const positions = can.surface!.positions
      for (let k = 0; k < positions.length; k++) largestStep = Math.max(largestStep, Math.abs(positions[k] - previous[k]))
      previous = positions.slice()
    }
  }
  expect(largestStep).toBeLessThan(1e-3)

  simulation.move('stop')
  for (let i = 0; i < 1200 && can.awake; i++) simulation.advance(fixedStep)
  expect(can.awake).toBe(false)
})
