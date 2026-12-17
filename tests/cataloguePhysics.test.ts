import { init } from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import { measureShell } from '../scripts/shell-diagnostics.mjs'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import type { WorkpieceInstance } from '../src/objects/WorkpieceInstance'
import { bottleSegments, springCage, springCageVertices } from '../src/objects/catalogueGeometry'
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
  simulation.startCycle()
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

function expectRebound({ initial, loaded, recovered }: ReturnType<typeof runCycle>) {
  expect(loaded).toBeLessThan(initial * 0.8)
  expect(recovered).toBeGreaterThan(initial * 0.9)
  expect(recovered).toBeLessThan(initial * 1.07)
}

it('compresses and rebounds over consecutive sponge cycles', () => {
  const sponge = place('sponge')
  for (let cycle = 0; cycle < 2; cycle++) expectRebound(runCycle(sponge))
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
  const target = bottle.definition.press!.minGap! - 0.1
  simulation.move('lower')
  // Stop once past the clearance: crushing on to the bed adds nothing but solver time.
  for (let i = 0; i < 900 && simulation.snapshot().gap >= target; i++) simulation.advance(fixedStep)
  expect(simulation.snapshot().gap).toBeLessThan(target)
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

it('compresses and rebounds over consecutive spring cycles, keeping each turn round and in order', () => {
  const spring = place('spring')
  const { positions, restPositions } = spring.surface!
  const { rings, levels } = springCage
  const order = springCageVertices(restPositions)
  const at = (source: Float32Array, level: number, ring: number) =>
    new Vector3().fromArray(source, order[level * rings + ring] * 3)
  const ringCenter = (source: Float32Array, level: number) => {
    const center = new Vector3()
    for (let ring = 0; ring < rings; ring++) center.add(at(source, level, ring))
    return center.divideScalar(rings)
  }
  const restRadius = at(restPositions, 0, 0).distanceTo(ringCenter(restPositions, 0))
  let roundness = 1
  let evenness = 1
  let maxCompression = 0
  const underLoad = () => {
    const centers = Array.from({ length: levels + 1 }, (_, level) => ringCenter(positions, level))
    for (const [level, center] of centers.entries()) {
      for (let ring = 0; ring < rings; ring++) {
        const radius = at(positions, level, ring).distanceTo(center)
        roundness = Math.min(roundness, radius / restRadius, restRadius / radius)
      }
      const meanGap = (centers[levels].y - centers[0].y) / levels
      if (level > 0) evenness = Math.min(evenness, (center.y - centers[level - 1].y) / meanGap)
    }
    maxCompression = Math.max(maxCompression, 1 - spring.height! / spring.definition.dimensions.height)
  }
  for (let cycle = 0; cycle < 2; cycle++) expectRebound(runCycle(spring, underLoad))
  expect(maxCompression).toBeGreaterThan(0.2)
  expect(roundness).toBeGreaterThan(0.85)
  // No level collapses onto its neighbor while others stay open.
  expect(evenness).toBeGreaterThan(0.4)
})

it('ignores a spring parked on the floor when pressing a tile', () => {
  const draft = simulation.beginCataloguePlacement('spring')!
  const pose = simulation.alignDraft(draft, { ...draft.initialPose, position: { x: 3, y: 0, z: 0 } })
  expect(simulation.applyPlacement(draft, pose)).toBeDefined()
  expect(simulation.snapshot().canStartCycle).toBe(false)
  simulation.startCycle()
  expect(simulation.cycleActive).toBe(false)
  const tile = place('tile')
  expect(simulation.snapshot().canStartCycle).toBe(true)
  runCycle(tile)
  expect(tile.lifecycle).toBe('fractured')
})

it.each(['manual', 'automatic'])('limits shell crossings on a full %s catalogue can crush', (mode) => {
  simulation.setSpeed(pressSettings.speed.initial)
  const can = place('can')
  const surface = can.surface!
  const crossings = () => measureShell(surface.positions, surface.indices).crossings
  const run = (ticks: number) => {
    for (let i = 0; i < ticks; i++) simulation.advance(fixedStep)
  }
  run(120)
  if (mode === 'manual') simulation.move('lower')
  else simulation.startCycle()
  run(525)
  expect(can.height!).toBeLessThan(can.definition.dimensions.height * 0.4)
  expect(crossings()).toBeLessThan(12)
  if (mode === 'manual') simulation.move('raise')
  run(840)
  expect(simulation.press.atTop).toBe(true)
  expect(crossings()).toBeLessThan(12)
  expect(can.awake).toBe(false)
}, 20_000)
