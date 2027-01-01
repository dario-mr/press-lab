import { dentFruit } from '../src/rendering/fruitDent'
import { rigidDisplayGeometry } from '../src/rendering/workpieceVisual'
import { cartonModel } from '../src/rendering/carton'
import { init, SoftBodyDesc } from '@dimforge/rapier3d-compat'
import { Box3, type BufferAttribute, Quaternion, Ray, Vector3 } from 'three'
import { measureShell } from '../scripts/shell-diagnostics.mjs'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { WorkpieceInstance } from '../src/objects/WorkpieceInstance'
import { bottleCapRings } from '../src/objects/catalogueGeometry'
import { scaledWorkpiece, workpieceCatalogue, workpieceDefinitions, type WorkpieceId } from '../src/objects/workpieceDefinitions'
import { boundsFor, keepDraftBottom } from '../src/simulation/placementDraft'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { pressSettings } from '../src/simulation/PressController'
import { fixedStep, plateHalfHeight } from '../src/simulation/rig.mjs'

let simulation: PressSimulation

beforeAll(async () => { await init() })
beforeEach(() => {
  simulation = new PressSimulation('empty')
  simulation.setSpeed(0.65)
})
afterEach(() => simulation.dispose())

function advance(ticks: number) {
  for (let i = 0; i < ticks; i++) simulation.advance(fixedStep)
}

function place(id: WorkpieceId) {
  const draft = simulation.beginCataloguePlacement(id)!
  const workpiece = simulation.applyPlacement(draft, simulation.alignDraft(draft, draft.initialPose))!
  advance(120)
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

it('offers the crushable objects in catalogue order', () => {
  expect(workpieceCatalogue.map(({ id }) => id)).toEqual([
    'can', 'ball', 'brick', 'spring', 'bottle', 'tile', 'glass', 'crate', 'carton', 'melon', 'egg', 'bulb', 'mug', 'apple', 'laptop', 'keyboard', 'toycar', 'alarmclock', 'lavalamp', 'concrete', 'shiba', 'chips', 'piggy', 'geode', 'dolls', 'magnets', 'disco', 'ice', 'clay', 'soap', 'toothpaste', 'paint', 'crayons',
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
  const skin = workpieceDefinitions.can.material.particleRadius * can.definition.size!.factor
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

it('stiffens the edges of the bottle neck and no others', () => {
  const stiffen = vi.spyOn(SoftBodyDesc.prototype, 'setEdgeSoftness')
  const { definition, physics, surface } = place('bottle')
  const [stiffened, softness] = stiffen.mock.calls.at(-1)!
  stiffen.mockRestore()
  if (physics?.kind !== 'deformable' || definition.representation !== 'thin-shell') throw new Error('Expected a shell')
  const { restPositions } = surface!
  const heights = restPositions.filter((_, i) => i % 3 === 1)
  const neck = Math.min(...heights) + definition.material.neckReinforcement!.start * definition.dimensions.height
  const edges = physics.body.edges()
  const expected = Array.from({ length: edges.length / 2 }, (_, i) => i)
    .filter(i => !physics.body.isEdgeBend(i) && heights[edges[i * 2]] >= neck && heights[edges[i * 2 + 1]] >= neck)
  expect(expected.length).toBeGreaterThan(0)
  expect([...stiffened].sort((a, b) => a - b)).toEqual(expected)
  expect(softness).toHaveLength(expected.length)
})

it('buckles the bottle, then recovers some length and keeps permanent strain', () => {
  const bottle = place('bottle')
  const { positions } = bottle.surface!
  const { segments: bottleSegments } = bottleCapRings(positions.length / 3)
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

it('lets a twice-folded PET bottle settle between point strokes', () => {
  simulation.setSpeed(0.6)
  simulation.setHead('point')
  const bottle = place('bottle')
  advance(430)
  simulation.move('lower')
  for (let i = 0; i < 580 && bottle.damage!.maxPlasticStrain <= 0.015; i++) advance(1)
  simulation.move('stop')
  advance(30)
  simulation.move('raise')
  advance(100)
  simulation.move('lower')
  advance(550)
  expect(bottle.damaged).toBe(true)
  simulation.move('raise')
  advance(480)
  simulation.move('stop')
  for (let i = 0; i < 1200 && simulation.running; i++) advance(1)
  expect(simulation.running).toBe(false)
  simulation.move('lower')
  expect(simulation.running).toBe(true)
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
  expect(fragments.length).toBeGreaterThanOrEqual(24)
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
  expect(loaded).toBeLessThan(initial - 0.02)
  expect(recovered).toBeGreaterThan(loaded)
  expect(tileUnderLoad).toBeLessThan(tileStart - 0.02)
  expect(boundsFor(tile).min.y).toBeGreaterThan(spring.definition.dimensions.height * 0.7)
  expect(tile.lifecycle).toBe('active')
})

it.each([[0, 0], [0, 0.3], [-0.4, -0.2], [2.5, 1]])('keeps a light bulb placed at %f, %f standing on its cap', (x, z) => {
  const draft = simulation.beginCataloguePlacement('bulb')!
  const pose = simulation.alignDraft(draft, { ...draft.initialPose, position: { ...draft.initialPose.position, x, z } })
  const bulb = simulation.applyPlacement(draft, pose)!
  for (let i = 0; i < 1200; i++) {
    simulation.advance(fixedStep)
    expect(Math.abs(bulb.pose!.orientation.w)).toBeGreaterThan(Math.cos(0.5 * Math.PI / 180))
  }
})

it.each([
  { label: 'standing', angle: 0, limit: 0.004 },
  { label: 'on its side', angle: Math.PI / 2, limit: 0.04 },
])('keeps the bottle in shape $label on the bed', ({ angle, limit }) => {
  const draft = simulation.beginCataloguePlacement('bottle')!
  const orientation = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), angle)
  // It turns about its base, so move it back to the middle of the bed.
  const position = { ...draft.initialPose.position, x: Math.sin(angle) * draft.definition.dimensions.height / 2 }
  const bottle = simulation.applyPlacement(draft, simulation.alignDraft(draft, { position, orientation }))!
  for (let i = 0; i < 480; i++) simulation.advance(fixedStep)
  const { positions, restPositions } = bottle.surface!
  // Compare spans between vertices, so rolling or sliding does not count as sagging.
  const a = new Vector3()
  const b = new Vector3()
  const span = (values: Float32Array, i: number, j: number) => a.fromArray(values, i).distanceTo(b.fromArray(values, j))
  let deformation = 0
  for (let i = 0; i < positions.length; i += 9) {
    for (let j = i + 9; j < positions.length; j += 9) {
      deformation = Math.max(deformation, Math.abs(span(positions, i, j) - span(restPositions, i, j)))
    }
  }
  expect(deformation).toBeLessThan(limit * bottle.definition.dimensions.height)
  expect(bottle.damage!.maxPlasticStrain).toBeLessThan(0.005)
  expect(bottle.awake).toBe(false)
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

/** The smallest distance between two turns of the wire, in wire thicknesses. */
function turnGap({ surface, definition }: WorkpieceInstance) {
  const { positions } = surface!
  if (definition.representation !== 'wire') throw new Error('Expected a wire')
  const a = new Vector3()
  const b = new Vector3()
  let gap = Infinity
  for (let i = 0; i < positions.length; i += 3) {
    a.fromArray(positions, i)
    // Neighbours along the wire always touch.
    for (let j = i + 15; j < positions.length; j += 3) gap = Math.min(gap, a.distanceTo(b.fromArray(positions, j)))
  }
  return gap / (2 * definition.material.particleRadius)
}

it.each([0.5, 0.75])('closes the spring at %fx without its turns passing through each other, then rebounds', (scale) => {
  const spring = place('spring')
  if (scale !== 0.75) {
    const draft = simulation.beginResize(spring.id)!
    simulation.applyPlacement(draft, keepDraftBottom(draft, draft.initialPose, 0.01, scale / 0.75), scale / 0.75)
    for (let i = 0; i < 120; i++) simulation.advance(fixedStep)
  }
  expect(spring.definition.size!.factor).toBeCloseTo(scale)
  let gap = Infinity
  for (let cycle = 0; cycle < 2; cycle++) {
    const heights = runCycle(spring, () => { gap = Math.min(gap, turnGap(spring)) })
    expectRebound(heights)
    expect(heights.loaded).toBeLessThan(heights.initial * 0.5)
  }
  expect(gap).toBeGreaterThan(0.8)
})

it.each(['cylinder', 'wedge', 'point'] as const)('catches the %s on the spring and leaves it standing', (head) => {
  simulation.setSpeed(0.6)
  simulation.setHead(head)
  const spring = place('spring')
  const { initial, loaded, recovered } = runCycle(spring)
  expect(loaded).toBeLessThan(initial * 0.75)
  expect(recovered).toBeGreaterThan(initial * 0.9)
  const { min, max } = boundsFor(spring)
  expect(min.y).toBeGreaterThan(-0.01)
  // A coil that slipped past the head would be carried up with it.
  expect(min.y).toBeLessThan(0.02)
  expect(Math.hypot(min.x + max.x, min.z + max.z) / 2).toBeLessThan(0.2)
})

it.each(['point', 'cylinder'] as const)('comes to rest at full size after the %s has worked its crown loose', (head) => {
  simulation.setSpeed(0.6)
  simulation.setHead(head)
  const spring = place('spring')
  const draft = simulation.beginResize(spring.id)!
  simulation.applyPlacement(draft, keepDraftBottom(draft, draft.initialPose, 0.01, 1 / 0.75), 1 / 0.75)
  simulation.move('lower')
  for (let i = 0; i < 480; i++) simulation.advance(fixedStep)
  simulation.move('raise')
  for (let i = 0; i < 400; i++) simulation.advance(fixedStep)
  simulation.move('stop')
  for (let i = 0; i < 1200 && simulation.running; i++) simulation.advance(fixedStep)
  expect(simulation.running).toBe(false)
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
  // The count jumps from run to run. Over ten press speeds it averaged 11 while held and 18 after release, 24 at most.
  expect(crossings()).toBeLessThan(30)
  if (mode === 'manual') simulation.move('raise')
  run(1020)
  expect(simulation.press.atTop).toBe(true)
  expect(crossings()).toBeLessThan(30)
  expect(can.awake).toBe(false)
})

it('splits loaded tile shards a second time and releases debris beyond the original footprint', () => {
  simulation.setSpeed(0.55)
  const tile = place('tile')
  simulation.move('lower')
  for (let i = 0; i < 540 && !tile.fragments; i++) simulation.advance(fixedStep)
  const initial = tile.fragments!
  expect(initial).toHaveLength(24)
  for (let i = 0; i < 150; i++) simulation.advance(fixedStep)
  simulation.resetPress()
  for (let i = 0; i < 180; i++) simulation.advance(fixedStep)
  const shards = tile.fragments!
  expect(shards.length).toBeGreaterThan(initial.length)
  expect(shards.length).toBeLessThanOrEqual(90)
  expect(shards.reduce((sum, shard) => sum + shard.body.mass(), 0)).toBeCloseTo(tile.definition.mass, 4)
  expect(initial.some(shard => !shard.body.isValid())).toBe(true)
  expect(shards.some(({ body, geometry: { vertices } }) => {
    const point = new Vector3()
    for (let i = 0; i < vertices.length; i += 3) {
      point.fromArray(vertices, i).applyQuaternion(new Quaternion().copy(body.rotation())).add(body.translation())
      if (Math.max(Math.abs(point.x), Math.abs(point.z)) > tile.definition.dimensions.width / 2 + 0.02) return true
    }
    return false
  })).toBe(true)
})

it('keeps breaking a tile with each further stroke, even beside a shard on the floor', () => {
  simulation.setHead('cylinder')
  const tile = place('tile')
  const stroke = (head: 'cylinder' | 'wedge' | 'flat') => {
    simulation.setHead(head)
    simulation.move('lower')
    // The press stays down for a moment, but not until everything is crushed.
    for (let i = 0, held = 0; i < 540 && held < 100; i++) {
      simulation.advance(fixedStep)
      if (simulation.contactLoad > 50 || held) held++
    }
    simulation.move('raise')
    for (let i = 0; i < 400; i++) simulation.advance(fixedStep)
    return tile.fragments!.length
  }
  const first = stroke('cylinder')
  const second = stroke('wedge')
  expect(second).toBeGreaterThan(first)
  tile.fragments!.reduce((a, b) => a.body.translation().x > b.body.translation().x ? a : b).body
    .setTranslation({ x: 2.5, y: -0.55, z: 0 }, true)
  const third = stroke('flat')
  expect(third).toBeGreaterThan(second + 10)
  expect(stroke('flat')).toBeGreaterThan(third)
})

it('snaps stacked tiles before they sink into each other', () => {
  const stack = Array.from({ length: 6 }, () => place('tile'))
  const { height } = stack[0].definition.dimensions
  let overlap = 0
  simulation.setHead('cylinder')
  simulation.move('lower')
  for (let i = 0; i < 540 && stack.some(tile => !tile.fragments); i++) {
    simulation.advance(fixedStep)
    for (let j = 1; j < stack.length; j++) {
      const [below, above] = [stack[j - 1].pose, stack[j].pose]
      if (below && above) overlap = Math.max(overlap, height - above.position.y + below.position.y)
    }
  }
  expect(stack.every(tile => tile.fragments)).toBe(true)
  expect(overlap / height).toBeLessThan(0.2)
})

it.each(['glass', 'crate', 'melon', 'egg', 'bulb', 'mug', 'apple', 'laptop', 'keyboard', 'toycar', 'alarmclock', 'lavalamp', 'concrete', 'soap', 'crayons'] as const)('breaks a manually pressed %s into independent pieces', id => {
  const piece = place(id)
  expect(piece.lifecycle).toBe('active')
  simulation.move('lower')
  for (let i = 0; i < 520; i++) simulation.advance(fixedStep)
  expect(piece.lifecycle).toBe('fractured')
  simulation.resetPress()
  for (let i = 0; i < 180; i++) simulation.advance(fixedStep)
  const shards = piece.fragments!
  expect(shards.length).toBeGreaterThan(10)
  expect(shards.reduce((sum, shard) => sum + shard.body.mass(), 0)).toBeCloseTo(piece.definition.mass, 4)
  for (const { body, geometry } of shards) {
    expect(geometry.volume).toBeGreaterThan(0)
    expect(new Vector3().copy(body.translation()).length()).toBeLessThan(12)
  }
  expect(simulation.remove(piece.id)).toBe(true)
  expect(shards.every(shard => !shard.body.isValid())).toBe(true)
})

it('folds a cardboard box permanently under manual compression', () => {
  const box = place('carton')
  const height = box.height!
  const { restPositions, positions, indices, folds } = box.surface!
  const model = cartonModel(restPositions, indices, folds!.weights)
  model.update(positions)
  const restTop = new Box3().setFromBufferAttribute(model.geometry.attributes.position as BufferAttribute).max.y
  simulation.move('lower')
  for (let i = 0; i < 520; i++) simulation.advance(fixedStep)
  expect(box.height!).toBeLessThan(height * 0.4)
  simulation.resetPress()
  for (let i = 0; i < 240; i++) simulation.advance(fixedStep)
  expect(box.damage!.totalPlasticStrain).toBeGreaterThan(0)
  expect(box.height!).toBeLessThan(height * 0.65)
  expect(box.surface!.positions.every(Number.isFinite)).toBe(true)
  model.update(positions)
  const crushedTop = new Box3().setFromBufferAttribute(model.geometry.attributes.position as BufferAttribute).max.y
  expect(crushedTop).toBeLessThan(restTop * 0.65)
  expect(model.geometry.attributes.position.array.every(Number.isFinite)).toBe(true)
  expect(model.geometry.attributes.normal.array.every(Number.isFinite)).toBe(true)
  model.geometry.dispose()
})

it('keeps cardboard panels upright after a drop and while the press is idle', () => {
  const draft = simulation.beginCataloguePlacement('carton')!
  const box = simulation.applyPlacement(draft, {
    ...draft.initialPose, position: { x: 0, y: 1.1, z: 0 },
  })!
  const height = box.height!
  for (let i = 0; i < 600; i++) simulation.advance(fixedStep)
  expect(box.height).toBeCloseTo(height, 2)
  expect(box.damage!.maxPlasticStrain).toBe(0)
  expect(box.awake).toBe(false)
  // Corrugated board spans the lid without sagging under its own weight.
  const { positions, restPositions, skin } = box.surface!
  const lid: number[] = []
  for (let i = 1; i < skin; i += 3) if (restPositions[i] > height - 0.001) lid.push(positions[i])
  expect(lid.length).toBeGreaterThan(20)
  expect(Math.max(...lid) - Math.min(...lid)).toBeLessThan(0.005)
})

it.each(['flat', 'point', 'wedge', 'cylinder'] as const)('compresses the apple by about 12% under the %s before splitting', head => {
  simulation.setHead(head)
  const apple = place('apple')
  const height = apple.height!
  let compressed = height
  simulation.move('lower')
  for (let i = 0; i < 500 && !apple.fragments; i++) {
    simulation.advance(fixedStep)
    if (!apple.rindContact) continue
    expect(apple.rindContact.head).toBe(head)
    expect(apple.height!).toBeLessThanOrEqual(compressed)
    compressed = apple.height!
  }
  expect(1 - compressed / height).toBeCloseTo(0.12, 1)
  expect(apple.lifecycle).toBe('fractured')
  expect(apple.fragments!.reduce((mass, part) => mass + part.body.mass(), 0)).toBeCloseTo(apple.definition.mass, 4)
})

it.each(['flat', 'point', 'wedge', 'cylinder'] as const)('indents the melon under the %s before it splits', head => {
  simulation.setHead(head)
  const piece = place('melon')
  const diameter = piece.definition.dimensions.height
  const skin = rigidDisplayGeometry(piece.definition)
  piece.observeCompression(100, 1)
  expect(piece.height).toBe(diameter)
  let yieldingTicks = 0
  simulation.move('lower')
  for (let i = 0; i < 500 && !piece.fragments; i++) {
    simulation.advance(fixedStep)
    const contact = piece.rindContact
    if (!contact) continue
    yieldingTicks++
    expect(contact.head).toBe(head)
    expect(piece.loadCollider!.radius() * 2).toBeCloseTo(piece.height!, 5)
    dentFruit(skin, contact, diameter / 2, piece.height!, 1)
  }
  expect(yieldingTicks * fixedStep).toBeGreaterThan(0.2)
  skin.computeBoundingBox()
  const bounds = skin.boundingBox!
  expect(bounds.min.y).toBeGreaterThan(-diameter * 0.46)
  expect(bounds.max.y).toBeLessThan(diameter * 0.49)
  expect(bounds.max.x).toBeGreaterThan(diameter / 2)
  expect(piece.lifecycle).toBe('fractured')
  skin.dispose()
})

it.each(['glass', 'melon'] as const)('breaks %s pieces again under continued pressure', id => {
  simulation.setSpeed(0.55)
  simulation.resetExperiment()
  const piece = place(id)
  simulation.move('lower')
  const counts = new Set<number>()
  for (let i = 0; i < 550; i++) {
    simulation.advance(fixedStep)
    if (piece.fragments) counts.add(piece.fragments.length)
  }
  const cut = piece.fractureDefinition
  if (cut.representation !== 'rigid') throw Error('Expected rigid body')
  const primary = cut.fracturePattern!
  expect([...counts][0]).toBe(primary.length)
  expect(counts.size).toBeGreaterThan(2)
  const fragments = piece.fragments!
  expect(fragments.length).toBeGreaterThan(primary.length)
  expect(fragments.length).toBeLessThanOrEqual(primary.length * 4)
  expect(fragments.reduce((sum, item) => sum + item.body.mass(), 0)).toBeCloseTo(piece.definition.mass, 4)
  expect(fragments.every(item => Number.isFinite(item.body.translation().y))).toBe(true)
})

it.each(['flat', 'point'] as const)('keeps the ball full and in place under the %s head', (head) => {
  simulation.setHead(head)
  simulation.setSpeed(pressSettings.speed.initial)
  const ball = place('ball')
  const { positions, indices } = ball.surface!
  const volume = () => {
    const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()]
    let sum = 0
    for (let i = 0; i < indices.length; i += 3) {
      a.fromArray(positions, indices[i] * 3)
      sum += a.dot(b.fromArray(positions, indices[i + 1] * 3).cross(c.fromArray(positions, indices[i + 2] * 3))) / 6
    }
    return sum
  }
  const full = volume()
  const height = ball.height!
  simulation.move('lower')
  for (let tick = 0; tick < 700; tick++) simulation.advance(fixedStep)
  expect(ball.height!).toBeLessThan(height * 0.7)
  expect(volume()).toBeGreaterThan(full * 0.9)
  expect(Math.hypot(ball.pose!.position.x, ball.pose!.position.z)).toBeLessThan(0.1)
})

it('lets two half-size balls settle in a stack before pressing', () => {
  const scale = 0.5
  const { orientation } = scaledWorkpiece(workpieceDefinitions.ball, scale).defaultPose
  simulation.loadSharedScene({
    ...simulation.shareScene(),
    pieces: [0.24, 0.71].map(y => ({
      id: 'ball' as const, scale, pose: { position: { x: 0, y, z: 0 }, orientation },
    })),
  })
  const [, top] = simulation.workpieces.values()
  advance(240)
  expect(simulation.running).toBe(false)
  expect(top.surface!.minY).toBeGreaterThan(0.42)
})

it.each([0.5, 0.75])('recovers the ball at %s times size after a full-force stroke', scale => {
  const { position, orientation } = scaledWorkpiece(workpieceDefinitions.ball, scale).defaultPose
  simulation.loadSharedScene({
    ...simulation.shareScene(), speed: pressSettings.speed.max, force: pressSettings.force.max,
    pieces: [{ id: 'ball', scale, pose: { position, orientation } }],
  })
  const ball = simulation.workpiece!
  advance(120)
  const height = ball.height!
  simulation.move('lower')
  advance(700)
  expect(ball.height!).toBeLessThan(height * 0.7)
  expect(ball.surface!.minY).toBeGreaterThan(-0.02)
  expect(ball.surface!.maxY).toBeLessThan(simulation.press.gap + 0.02)
  simulation.resetPress()
  for (let tick = 0; tick < 720 && simulation.running; tick++) simulation.advance(fixedStep)
  expect(simulation.running).toBe(false)
  expect(Math.abs(ball.height! - height)).toBeLessThan(0.01)
}, 15_000)

it('holds the squashed ball still under the wedge', () => {
  simulation.setHead('wedge')
  simulation.setSpeed(pressSettings.speed.initial)
  const ball = place('ball')
  simulation.move('lower')
  for (let tick = 0; tick < 400; tick++) simulation.advance(fixedStep)
  expect(ball.height!).toBeLessThan(0.45)
  const frames = Array.from({ length: 200 }, () => {
    simulation.advance(fixedStep)
    return ball.surface!.positions.slice()
  })
  // A point that flips back and forth every tick reads as shaking.
  const shake = Math.max(...frames.slice(2).map((now, i) => Math.max(...now.map((value, axis) =>
    Math.abs(value - 2 * frames[i + 1][axis] + frames[i][axis])))))
  expect(shake).toBeLessThan(0.015)
})

it.each([
  ['ball', 'point'], ['clay', 'point'], ['clay', 'wedge'], ['clay', 'cylinder'],
] as const)('dents the %s around the %s instead of letting its tip through', (id, head) => {
  simulation.setHead(head)
  simulation.setSpeed(pressSettings.speed.initial)
  const piece = place(id)
  simulation.move('lower')
  for (let tick = 0; tick < 700; tick++) simulation.advance(fixedStep)
  const { positions, indices } = piece.surface!
  const down = new Ray(new Vector3(0, 2, 0), new Vector3(0, -1, 0))
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()]
  let top = 0
  for (let i = 0; i < indices.length; i += 3) {
    const hit = down.intersectTriangle(a.fromArray(positions, indices[i] * 3),
      b.fromArray(positions, indices[i + 1] * 3), c.fromArray(positions, indices[i + 2] * 3), false, new Vector3())
    if (hit) top = Math.max(top, hit.y)
  }
  const tip = simulation.plateY - plateHalfHeight
  expect(top).toBeGreaterThan(0)
  expect(tip).toBeLessThan(piece.height!)
  expect(top).toBeLessThan(tip + 0.02)
})

it('leaves the punched clay dented and supported by the bed after release', () => {
  simulation.setHead('cylinder')
  const { positions, restPositions } = place('clay').surface!
  simulation.move('lower')
  advance(700)
  simulation.resetPress()
  advance(240)
  const heights = restPositions.filter((_, i) => i % 3 === 1)
  const bottom = Math.min(...heights)
  const top = Math.max(...heights)
  const layer = (y: number) => positions.filter((_, i) => i % 3 === 1 && restPositions[i] === y)
  expect(Math.max(...layer(bottom))).toBeLessThan(0.1)
  expect(Math.max(...layer(top)) - Math.min(...layer(top))).toBeGreaterThan(0.08)
})

it('squashes the rubber Shiba and recovers its shape after a manual stroke', () => {
  simulation.setSpeed(pressSettings.speed.initial)
  const toy = place('shiba')
  const surface = toy.surface!
  const original = surface.positions.slice()
  const height = toy.height!
  simulation.move('lower')
  for (let tick = 0; tick < 530; tick++) simulation.advance(fixedStep)
  expect(toy.height!).toBeLessThan(height * 0.25)
  expect(simulation.drainSoundEvents()).toContainEqual(expect.objectContaining({ kind: 'squish', material: 'shiba' }))
  simulation.move('raise')
  for (let tick = 0; tick < 900 && simulation.running; tick++) simulation.advance(fixedStep)
  expect(toy.awake).toBe(false)
  expect(surface.positions.every(Number.isFinite)).toBe(true)
  // Compare distances rather than world height since the toy can roll on release.
  const a = new Vector3()
  const b = new Vector3()
  let maxChange = 0
  for (let i = 0; i < original.length; i += 3) {
    for (let j = 0; j < i; j += 3) {
      const before = a.fromArray(original, i).distanceTo(b.fromArray(original, j))
      const after = a.fromArray(surface.positions, i).distanceTo(b.fromArray(surface.positions, j))
      maxChange = Math.max(maxChange, Math.abs(after - before))
    }
  }
  expect(maxChange).toBeLessThan(0.02)
}, 30_000)

it.each([0.5, 0.52, 0.65])('keeps a Shiba at %s times size under the flat plate at full force', scale => {
  simulation.setSpeed(pressSettings.speed.max)
  simulation.setMaxForce(pressSettings.force.max)
  const { position, orientation } = scaledWorkpiece(workpieceDefinitions.shiba, scale).defaultPose
  simulation.loadSharedScene({ ...simulation.shareScene(), pieces: [{ id: 'shiba', scale, pose: { position, orientation } }] })
  const toy = simulation.workpiece!
  advance(120)
  const height = toy.height!
  simulation.move('lower')
  advance(500)
  expect(toy.height!).toBeLessThan(height * 0.3)
  expect(toy.surface!.maxY).toBeLessThan(simulation.press.gap + 0.05)
  // A prolonged hold can leave enough energy to eject the toy on release.
  advance(340)
  simulation.move('raise')
  for (let tick = 0; tick < 900 && simulation.running; tick++) simulation.advance(fixedStep)
  expect(toy.awake).toBe(false)
  const { x, z } = toy.pose!.position
  expect(Math.hypot(x, z)).toBeLessThan(0.25)
  expect(toy.height!).toBeCloseTo(height, 2)
})

it.each(['egg', 'bulb', 'apple', 'mug', 'laptop', 'concrete'] as const)(
  'builds valid collision hulls for %s under compression', id => {
    simulation.resetExperiment()
    const piece = simulation.spawn(id, { x: 0, z: 0 })!
    piece.observeCompression(1e5, 1)
    if (id === 'laptop') {
      expect(piece.fragments).toHaveLength(2)
      simulation.move('lower')
      for (let i = 0; i < 600; i++) simulation.advance(fixedStep)
      simulation.resetPress()
      for (let i = 0; i < 450; i++) simulation.advance(fixedStep)
    }
    expect(piece.fragments!.length).toBeGreaterThan(10)
    for (const shard of piece.fragments!) {
      expect(shard.geometry.volume).toBeGreaterThan(0)
      expect(shard.body.mass()).toBeGreaterThan(0)
      expect(shard.collider.isValid()).toBe(true)
    }
    simulation.remove(piece.id)
  },
)

it.each([0, 0.45])('settles an upright apple placed at x=%s and wakes it on contact', x => {
  const apple = simulation.spawn('apple', { x, z: 0 })!
  for (let i = 0; i < 300; i++) simulation.advance(fixedStep)
  expect(apple.awake).toBe(false)
  expect(apple.pose!.position.x).toBeCloseTo(x, 2)
  expect(apple.pose!.position.z).toBeCloseTo(0, 2)
  expect(apple.pose!.orientation.w).toBeCloseTo(1, 3)
  simulation.move('lower')
  for (let i = 0; i < 500 && !apple.fragments; i++) simulation.advance(fixedStep)
  expect(apple.lifecycle).toBe('fractured')
})

it.each(['brick', 'apple', 'egg', 'bulb', 'mug', 'crate', 'soap'] as const)(
  'breaks loaded %s pieces further while preserving mass', id => {
    const piece = place(id)
    simulation.move('lower')
    for (let i = 0; i < 540 && !piece.fragments; i++) simulation.advance(fixedStep)
    const first = piece.fragments!
    const shard = first.find(f => f.geometry.children)!
    expect(piece.splitShard(shard, 0)).toBe(false)
    for (let i = 0; i < 240; i++) simulation.advance(fixedStep)
    const debris = piece.fragments!
    expect(debris.length).toBeGreaterThan(first.length)
    expect(debris.reduce((mass, f) => mass + f.body.mass(), 0)).toBeCloseTo(piece.definition.mass, 4)
    expect(debris.every(f => f.body.isValid() && f.body.mass() > 0)).toBe(true)
  },
)

it.each(['flat', 'wedge', 'point', 'cylinder'] as const)('settles loose chips, then ejects them sideways under the %s head', head => {
  simulation.setHead(head)
  simulation.setSpeed(pressSettings.speed.initial)
  place('chips')
  const pieces = [...simulation.workpieces.values()]
  const bodies = pieces.map(piece => {
    if (piece.physics?.kind !== 'rigid') throw Error('Expected a rigid poker chip')
    return piece.physics.body
  })
  expect(new Set(bodies.map(body => body.handle)).size).toBe(11)
  const radius = pieces[0].definition.dimensions.width / 2
  const distance = () => bodies.map(body => {
    const { x, z } = body.translation()
    return Math.hypot(x, z)
  })
  expect(Math.max(...distance())).toBeLessThan(radius / 8)
  for (let i = 1; i < bodies.length; i++) {
    expect(bodies[i].translation().y - bodies[i - 1].translation().y).toBeGreaterThan(pieces[0].definition.dimensions.height * 0.7)
  }

  simulation.move('lower')
  let peak = 0
  for (let i = 0; i < 540; i++) {
    simulation.advance(fixedStep)
    for (const body of bodies) {
      const { x, z } = body.linvel()
      peak = Math.max(peak, Math.hypot(x, z))
    }
  }
  simulation.move('stop')
  expect(peak).toBeGreaterThan(1)
  expect(distance().filter(r => r > radius * 2).length).toBeGreaterThanOrEqual(3)
})

it('undoes a whole stack and restores each chip exactly once from a shared scene', () => {
  place('chips')
  const scene = simulation.shareScene()
  expect(scene.pieces).toHaveLength(11)
  simulation.travelHistory('undo')
  expect(simulation.workpieces.size).toBe(0)
  simulation.travelHistory('redo')
  expect(simulation.shareScene()).toEqual(scene)
  expect(simulation.loadSharedScene(scene)).toBe(true)
  expect(simulation.shareScene()).toEqual(scene)
})

it.each(['point', 'cylinder'] as const)('reaches the mug floor with the %s through its open rim', head => {
  simulation.setHead(head)
  const draft = simulation.beginCataloguePlacement('mug')!
  const pose = simulation.alignDraft(draft, draft.initialPose)
  // Center the bowl, accounting for the handle in the catalogue bounds.
  const { width, depth } = draft.definition.dimensions
  const mug = simulation.applyPlacement(draft, { ...pose, position: { ...pose.position, x: (width - depth) / 2 } })!
  for (let tick = 0; tick < 140; tick++) simulation.advance(fixedStep)
  simulation.move('lower')
  for (let tick = 0; tick < 550 && !mug.fragments; tick++) simulation.advance(fixedStep)
  expect(mug.fragments).toBeDefined()
  expect(simulation.press.gap).toBeLessThan(0.08)
  expect(simulation.press.gap).toBeGreaterThan(0.025)
})

it('breaks the bulb stem separately and buckles a single metal base under renewed load', () => {
  const bulb = place('bulb')
  const stages = new Set<string>()
  simulation.move('lower')
  for (let tick = 0; tick < 540; tick++) {
    simulation.advance(fixedStep)
    if (!bulb.fragments) continue
    const bases = bulb.fragments.filter(f => f.geometry.bulbBase)
    expect(bases).toHaveLength(1)
    stages.add(bases[0].geometry.bulbBase!)
  }
  expect([...stages]).toEqual(['stem', 'bare', 'folded'])
  expect(simulation.drainSoundEvents().filter(e => e.kind === 'buckle')).toHaveLength(1)
  expect(bulb.fragments!.reduce((mass, f) => mass + f.body.mass(), 0)).toBeCloseTo(bulb.definition.mass, 4)
})

it.each([0.5, 0.52])('keeps clay at %s times size between the plate and bed under sustained full load', scale => {
  const { position, orientation } = scaledWorkpiece(workpieceDefinitions.clay, scale).defaultPose
  simulation.loadSharedScene({
    ...simulation.shareScene(), speed: pressSettings.speed.max, force: pressSettings.force.max,
    pieces: [{ id: 'clay', scale, pose: { position, orientation } }],
  })
  const clay = simulation.workpiece!
  advance(120)
  const height = clay.height!
  simulation.move('lower')
  const surface = clay.surface!
  for (let tick = 0; tick < 650; tick++) {
    simulation.advance(fixedStep)
    expect(surface.minY).toBeGreaterThan(-0.02)
    expect(surface.maxY).toBeLessThan(simulation.press.gap + 0.02)
  }
  simulation.move('raise')
  for (let tick = 0; tick < 600 && simulation.running; tick++) simulation.advance(fixedStep)
  expect(clay.height!).toBeLessThan(height * 0.65)
  expect(simulation.running).toBe(false)
}, 15_000)

it('keeps the first clay dent through a save and spreads further on the next stroke', () => {
  let clay = place('clay')
  const height = clay.height!
  const width = () => new Box3().setFromArray(clay.surface!.positions).getSize(new Vector3()).x
  const initialWidth = width()
  const release = () => {
    simulation.resetPress()
    for (let i = 0; i < 720 && simulation.running; i++) simulation.advance(fixedStep)
    expect(simulation.running).toBe(false)
  }
  expect(clay.damaged).toBe(false)
  simulation.move('lower')
  for (let i = 0; i < 600 && clay.height! > height * 0.74; i++) simulation.advance(fixedStep)
  release()
  const dent = clay.height!
  expect(dent).toBeLessThan(height * 0.94)
  expect(simulation.loadScene(simulation.saveScene())).toBe(true)
  clay = [...simulation.workpieces.values()][0]
  expect(clay.height).toBeCloseTo(dent)
  expect(clay.damaged).toBe(true)
  expect(clay.canResize).toBe(false)
  simulation.move('lower')
  for (let i = 0; i < 600; i++) simulation.advance(fixedStep)
  release()
  expect(clay.height).toBeLessThan(dent * 0.9)
  expect(width()).toBeGreaterThan(initialWidth * 1.3)
  expect(clay.fragments).toBeUndefined()
}, 20_000)

it.each((['toothpaste', 'yellowpaint'] as const).flatMap(id => (['flat', 'cylinder', 'wedge', 'point'] as const).map(head => [id, head] as const)))('empties the %s only under load with the %s head', (id, head) => {
  simulation.setHead(head)
  const tube = place(id)
  expect(tube.surface!.paste).toBe(0)
  expect(tube.canResize).toBe(true)
  simulation.move('lower')
  advance(480)
  const amount = tube.surface!.paste!
  expect(amount).toBeGreaterThan(head === 'flat' ? 0.3 : 0.01)
  expect(amount).toBeLessThan(1)
  simulation.move('raise')
  advance(420)
  expect(tube.surface!.paste).toBeGreaterThanOrEqual(amount)
  expect(tube.surface!.positions.every(Number.isFinite)).toBe(true)
})

it('adds to a partial squeeze after unloading and restoring the tube', () => {
  const tube = place('toothpaste')
  simulation.move('lower')
  for (let i = 0; i < 480 && tube.surface!.paste! < 0.1; i++) advance(1)
  simulation.move('raise')
  advance(400)
  const amount = tube.surface!.paste!
  expect(amount).toBeGreaterThan(0.09)
  const scene = structuredClone(simulation.saveScene())
  simulation.clear()
  expect(simulation.loadScene(scene)).toBe(true)
  expect(simulation.workpiece!.surface!.paste).toBe(amount)
  simulation.move('lower')
  advance(480)
  expect(simulation.workpiece!.surface!.paste).toBeGreaterThan(amount + 0.1)
})
