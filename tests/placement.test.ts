import { Cuboid, init, World } from '@dimforge/rapier3d-compat'
import { Box3, Quaternion, Vector3 } from 'three'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { defaultCatalogueScale, findWorkpiece, scaledWorkpiece, workpieceDefinitions } from '../src/objects/workpieceDefinitions'
import { alignPlacement } from '../src/simulation/alignment'
import { occupiedBounds } from '../src/simulation/placement'
import { PlacementController } from '../src/simulation/PlacementController'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { boundsFor, createPlacementDraft, keepDraftBottom, liftOverSupports, placedBounds, supportedBottom, validatePlacement, type PlacementDraft } from '../src/simulation/placementDraft'
import { carriage, columnX, fixedStep, plateHalfHeight, pressFrame } from '../src/simulation/rig.mjs'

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
  expect(simulation.placementIssue(draft, position(draft, 0, 0.65, -0.55))).toBe('occupied')
  expect(simulation.placementIssue(draft, position(draft, 0, 1.65, 0))).toBe('ram')
  expect(simulation.placementIssue(draft, position(draft, 1.15, 0.5, 0))).toBe('frame')
  expect(simulation.placementIssue(draft, position(draft, 100, 0, 0))).toBe('outside')
  expect(simulation.applyPlacement(draft, overlapping)).toBeUndefined()
  expect(simulation.validateDraft(draft, position(draft, 0, 2, 0))).toBe(false)
  expect(simulation.validateDraft(draft, position(draft, 0, -0.5, 0))).toBe(false)
  expect(simulation.validateDraft(draft, position(draft, 1.15, 0.5, 0))).toBe(false)
  expect(simulation.validateDraft(draft, { ...draft.initialPose, orientation: { x: 0, y: 0, z: 0, w: 0 } })).toBe(false)

  const step = vi.spyOn(World.prototype, 'step')
  try {
    simulation.move('lower')
    simulation.startCycle()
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
  expect(copy.definition.material).toBe(first.definition.material)
  expect(copy.definition.dimensions).toEqual(first.definition.dimensions)
  if (copy.definition.representation !== 'rigid' || first.definition.representation !== 'rigid') throw Error('Expected bricks')
  expect(copy.definition.fracturePattern).toBeUndefined()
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
  expect(simulation.beginResize(can.id)).toBeUndefined()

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

it('places a duplicate nearby with independent physics and the selected orientation', () => {
  const draft = start('brick')
  const orientation = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.4)
  const original = simulation.applyPlacement(draft, { ...draft.initialPose, orientation })!
  const result = simulation.duplicatePlacement(original)
  const copy = result?.instance
  expect(copy?.id).not.toBe(original.id)
  expect(copy?.physics?.body.handle).not.toBe(original.physics?.body.handle)
  expect(copy?.pose?.orientation.y).toBeCloseTo(orientation.y)
  expect(simulation.workpieces.size).toBe(2)
  expect(simulation.placement).toBeUndefined()
})

it('offers a cancellable duplicate preview when all nearby candidates are obstructed', () => {
  const original = simulation.spawn('brick')!
  const validate = vi.spyOn(PlacementController.prototype, 'issue').mockReturnValue('occupied')
  const result = simulation.duplicatePlacement(original)
  expect(result?.instance).toBeUndefined()
  expect(result?.draft).toBeDefined()
  expect(simulation.placement).toBe(result?.draft)
  expect(simulation.workpieces.size).toBe(1)
  validate.mockRestore()
  simulation.resetExperiment()
  expect(simulation.placement).toBeUndefined()
  expect(simulation.workpieces.size).toBe(0)
  expect(original.lifecycle).toBe('disposed')
})

it('supports placement beside the press and rejects the frame even outside the plate', () => {
  const draft = start('brick')
  const side = simulation.alignDraft(draft, position(draft, 2.2, 0, 0))
  expect(simulation.validateDraft(draft, side)).toBe(true)
  expect(simulation.validateDraft(draft, position(draft, 1.4, 0.7, 0))).toBe(false)
  const instance = simulation.applyPlacement(draft, side)!
  run(45)
  expect(instance.pose!.position.y).toBeCloseTo(-0.41, 2)
})

it('keeps objects out of the frame and the carriage right up to their edges', () => {
  // Half size, to fit between the ram and a column.
  const brick = scaledWorkpiece(workpieceDefinitions.brick, 0.5)
  const draft = createPlacementDraft(brick, brick.defaultPose)
  const press = { gap: 0.5, head: 'flat', fixture: 'none' } as const
  const fits = (x: number, y: number, z: number) => validatePlacement(draft, position(draft, x, y, z), press, [])
  const { width, depth, height } = brick.dimensions
  const front = pressFrame.column.size[2] / 2 + depth / 2
  expect(fits(columnX, 1, front + 0.01)).toBe(true)
  expect(fits(columnX, 1, front - 0.01)).toBe(false)

  // Beside the ram, on the beam that carries the flat plate.
  const top = press.gap + plateHalfHeight + carriage.at[1] + carriage.size[1] / 2 + height / 2
  const beside = 0.3 + width / 2
  expect(fits(beside, top + 0.01, 0)).toBe(true)
  expect(fits(beside, top - 0.01, 0)).toBe(false)
})

it('lifts moved workpieces over overlapping supports while keeping their horizontal position', () => {
  const support = simulation.spawn('brick', { x: 0, z: -0.5 })!
  const upper = simulation.spawn('brick', { stackOn: support.id })!
  const moving = simulation.spawn('brick', { x: 0, z: 0.6 })!
  const draft = start(moving.id)
  const lift = (pose: typeof draft.initialPose) => liftOverSupports(draft, pose, simulation.workpieces.values(), simulation.bed)
  expect(lift(draft.initialPose)).toBe(draft.initialPose)

  const overlap = position(draft, 0, 0.24, 0.05)
  const lifted = lift(overlap)
  expect(lifted.position).toMatchObject({ x: overlap.position.x, z: overlap.position.z })
  expect(lifted.position.y).toBeCloseTo(upper.pose!.position.y + 0.488)
  expect(simulation.validateDraft(draft, lifted)).toBe(true)

  const bed = lift(position(draft, 0, -0.41, 0.6))
  expect(bed.position.y).toBeCloseTo(0.248)
  expect(simulation.validateDraft(draft, bed)).toBe(true)
})

it.each(['brick', 'ball', 'can'] as const)('resizes a %s in place with matching physics and support', (id) => {
  const instance = simulation.spawn(id, { x: 0, z: 0.35 })!
  run(120)
  const original = instance.definition
  const bottom = boundsFor(instance).min.y
  const draft = simulation.beginResize(instance.id)!
  const factor = 1.3
  const candidate = keepDraftBottom(draft, draft.initialPose, bottom, factor)
  expect(simulation.applyPlacement(draft, candidate, factor)).toBe(instance)
  expect(instance.definition.dimensions.width).toBeCloseTo(original.dimensions.width * factor)
  expect(instance.physics!.body.mass()).toBeCloseTo(original.mass * factor ** 3, 3)
  expect(boundsFor(instance).min.y).toBeCloseTo(bottom, 3)
  expect(boundsFor(instance).max.y).toBeGreaterThan(bottom + original.dimensions.height)
  expect(simulation.workpieces.size).toBe(1)
  run(30)
  expect(instance.pose!.position.y).toBeGreaterThan(bottom - 0.05)
})

it('rejects a resize into another object and preserves the resized size when duplicating', () => {
  const instance = simulation.spawn('brick', { x: 0, z: 0.42 })!
  const neighbor = simulation.spawn('brick', { x: 0, z: -0.38 })!
  const draft = simulation.beginResize(instance.id)!
  const bottom = boundsFor(instance).min.y
  const overlap = keepDraftBottom(draft, draft.initialPose, bottom, 1.8)
  expect(simulation.applyPlacement(draft, overlap, 1.8)).toBeUndefined()
  expect(instance.definition.size).toBeUndefined()
  expect(simulation.validateDraft(draft, draft.initialPose, 0.4)).toBe(false)

  const smaller = keepDraftBottom(draft, draft.initialPose, bottom, 0.8)
  expect(simulation.applyPlacement(draft, smaller, 0.8)).toBe(instance)
  const copy = simulation.duplicatePlacement(instance)?.instance
  expect(copy?.id).not.toBe(instance.id)
  expect(copy?.definition.size?.factor).toBeCloseTo(0.8)
  expect(copy?.physics?.body.mass()).toBeCloseTo(instance.physics!.body.mass(), 3)
  expect(simulation.workpieces.get(neighbor.id)).toBe(neighbor)
})

it.each(['brick', 'ball', 'can', 'spring', 'bottle', 'tile', 'glass', 'crate', 'carton', 'melon', 'egg', 'bulb', 'mug', 'apple', 'laptop', 'concrete', 'shiba', 'piggy', 'geode', 'dolls', 'magnets', 'disco', 'ice', 'clay', 'soap', 'toothpaste', 'keyboard', 'toycar', 'alarmclock', 'lavalamp', 'crayons'] as const)('places catalogue %s models at their default scale', (id) => {
  const base = findWorkpiece(id)!
  const scale = base.catalogueScale ?? defaultCatalogueScale
  const reference = simulation.spawn(id)!
  const referenceHeight = occupiedBounds(reference).getSize(new Vector3()).y
  const original = reference.definition
  simulation.remove(reference.id)

  const draft = simulation.beginCataloguePlacement(id)!
  expect(draft.definition.dimensions.width).toBeCloseTo(original.dimensions.width * scale)
  const instance = simulation.applyPlacement(draft, draft.initialPose)!
  expect(occupiedBounds(instance).getSize(new Vector3()).y).toBeCloseTo(referenceHeight * scale, 2)
  expect(instance.physics!.body.mass()).toBeCloseTo(original.mass * scale ** 3, 3)
  run(120)
  expect(instance.canResize).toBe(true)
})

it('fits the catalogue can to the shell diameter without stretching the sides', () => {
  const draft = simulation.beginCataloguePlacement('can')!
  const size = new Box3().setFromArray(draft.positions).getSize(new Vector3())
  expect(size.x / size.y).toBeCloseTo(0.557, 2)
  expect(size.z / size.y).toBeCloseTo(0.557, 2)
})

it('resizes a settled can without inheriting the overlap with its supporting brick', () => {
  const brickDraft = simulation.beginCataloguePlacement('brick')!
  const brick = simulation.applyPlacement(brickDraft, simulation.alignDraft(brickDraft, {
    ...brickDraft.initialPose, position: { x: 0, y: 0, z: 0 },
  }))!
  run(120)
  const canDraft = simulation.beginCataloguePlacement('can')!
  const can = simulation.applyPlacement(canDraft, simulation.alignDraft(canDraft, {
    ...canDraft.initialPose, position: { x: 0.06, y: 0, z: 0.06 },
  }))!
  run(120)

  const supportTop = boundsFor(brick).max.y
  // Give the resize test a contact overlap even if the settled shell rests above this tolerance.
  const pose = can.pose!
  const overlap = boundsFor(can).min.y - supportTop + 0.006
  can.reposition({ ...pose, position: { ...pose.position, y: pose.position.y - overlap } })
  expect(boundsFor(can).min.y).toBeLessThan(supportTop - 0.003)
  const originalWidth = can.definition.dimensions.width
  const resize = simulation.beginResize(can.id)!
  const bottom = placedBounds(resize, resize.initialPose).min.y
  expect(bottom).toBeGreaterThan(supportTop)
  for (const factor of [0.85, 1, 1.15]) {
    const pose = keepDraftBottom(resize, resize.initialPose, bottom, factor)
    expect(simulation.validateDraft(resize, pose, factor)).toBe(true)
  }

  const tooTall = keepDraftBottom(resize, resize.initialPose, bottom, 2.5)
  expect(simulation.validateDraft(resize, tooTall, 2.5)).toBe(false)

  const larger = keepDraftBottom(resize, resize.initialPose, bottom, 1.15)
  expect(simulation.applyPlacement(resize, larger, 1.15)).toBe(can)
  expect(can.definition.dimensions.width).toBeCloseTo(originalWidth * 1.15)
  expect(boundsFor(can).min.y).toBeGreaterThan(supportTop)
  expect(simulation.workpieces.get(brick.id)).toBe(brick)
})

it('places and moves objects below a lowered press without moving its plate', () => {
  const ball = simulation.spawn('ball', { x: 0.5, z: 0 })!
  run(60)
  simulation.move('lower')
  for (let i = 0; i < 600 && simulation.snapshot().gap > 1.1; i++) run(1)
  simulation.move('stop')
  run(30)
  const { gap } = simulation.snapshot()
  expect(gap).toBeLessThan(1.1)
  expect(simulation.snapshot()).toMatchObject({ atTop: false, canSpawn: true })

  const brick = simulation.spawn('brick')!
  expect(brick.pose!.position.y + brick.definition.dimensions.height / 2).toBeLessThan(gap)

  const draft = start(ball.id)
  expect(simulation.validateDraft(draft, position(draft, 0.5, gap + 0.3, 0))).toBe(false)
  const moved = simulation.alignDraft(draft, position(draft, 0.3, 1, 0.3))
  expect(simulation.applyPlacement(draft, moved)).toBe(ball)
  run(60)
  expect(simulation.snapshot().gap).toBeCloseTo(gap, 2)
})

it('rotates a settled laptop on the bed without catching an invisible corner', () => {
  const draft = simulation.beginCataloguePlacement('laptop')!
  const laptop = simulation.applyPlacement(draft, simulation.alignDraft(draft, draft.initialPose))!
  run(240)
  const move = start(laptop.id)
  const bottom = supportedBottom(laptop, simulation.workpieces.values(), simulation.bed)
  const orientation = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2)
    .multiply(new Quaternion().copy(move.initialPose.orientation))
  const pose = keepDraftBottom(move, { ...move.initialPose, orientation }, bottom, 1)
  expect(simulation.applyPlacement(move, pose)).toBe(laptop)
  run(120)
  expect(Math.abs(orientation.dot(new Quaternion().copy(laptop.pose!.orientation)))).toBeGreaterThan(0.999)
})

it('snaps nearby bed centres and edges without changing distant or constrained coordinates', () => {
  const draft = start('brick', { x: 0.02, z: 0.13 })
  const aligned = alignPlacement(draft, position(draft, 0.02, 0.25, 0.65), [])
  expect(aligned.pose.position.x).toBeCloseTo(0)
  expect(placedBounds(draft, aligned.pose).max.z).toBeCloseTo(1)
  expect(aligned.guides).toHaveLength(4)
  const distant = alignPlacement(draft, position(draft, 0.18, 0.25, 0.3), [])
  expect(distant.guides).toHaveLength(0)
  const constrained = alignPlacement(draft, position(draft, 0.02, 0.25, 0.04), [], undefined, true)
  expect(constrained.pose.position.x).toBeCloseTo(0.02)
  expect(constrained.pose.position.z).toBeCloseTo(0)
})

it('matches adjacent edges and centres an off-centre drop on its support', () => {
  const support = simulation.spawn('brick', { x: 0.21, z: -0.36 })!
  const draft = start('brick')
  const adjacent = alignPlacement(draft, position(draft, 0.24, 0.25, 0.3), [support])
  expect(placedBounds(draft, adjacent.pose).min.z).toBeCloseTo(boundsFor(support).max.z)
  expect(adjacent.pose.position.x).toBeCloseTo(0.21)
  const stack = alignPlacement(draft, position(draft, -0.1, 0.76, -0.22), [support], support)
  expect(stack.pose.position).toMatchObject({ y: 0.76 })
  expect(stack.pose.position.x).toBeCloseTo(0.21)
  expect(stack.pose.position.z).toBeCloseTo(-0.36)
  expect(simulation.applyPlacement(draft, stack.pose)).toBeDefined()
})

it('turns by a signed decimal angle, records undo and rejects a blocked turn', () => {
  const brick = simulation.spawn('brick', { x: 0, z: 0 })!
  expect(simulation.rotateBy(brick.id, 'y', -22.5)).toBe(true)
  expect(brick.pose!.orientation.y).toBeCloseTo(Math.sin(-Math.PI / 16))
  simulation.travelHistory('undo')
  const restored = simulation.workpiece!
  expect(restored.pose!.orientation.y).toBeCloseTo(0)
  const upper = simulation.spawn('brick', { stackOn: restored.id })!
  expect(simulation.rotateBy(restored.id, 'z', 90)).toBe(false)
  expect(simulation.placement).toBeUndefined()
  expect(restored.pose!.orientation.z).toBeCloseTo(0)
  const bottom = boundsFor(upper).min.y
  expect(simulation.rotateBy(upper.id, 'x', 90)).toBe(true)
  expect(boundsFor(upper).min.y).toBeCloseTo(bottom)
})

it.each(Object.values(workpieceDefinitions).flatMap(definition =>
  definition.representation === 'rigid' ? [[definition.id, definition] as const] : []))('tilts the %s without holding it above the bed', (id, { collider }) => {
  for (const degrees of [-45, 75, 135]) {
    simulation.resetExperiment()
    const piece = simulation.spawn(id, { x: 0, z: 0 })!
    run(120)
    expect(simulation.rotateBy(piece.id, 'x', degrees)).toBe(true)
    // Measure from the real solid to the bed, or to the stack below a chip.
    const { position, orientation } = piece.pose!
    const support = Math.max(0, ...[...simulation.workpieces.values()].filter(other => other !== piece).map(other => boundsFor(other).max.y))
    const contact = collider(piece.definition.dimensions).contactShape(position, orientation,
      new Cuboid(5, 0.5, 5), { x: 0, y: support - 0.5, z: 0 }, { x: 0, y: 0, z: 0, w: 1 }, 2)
    // An apple keeps its soft stalk clear too.
    expect(contact!.distance, `${degrees} degrees`).toBeLessThan(id === 'apple' ? 0.12 : 0.02)
    expect(contact!.distance, `${degrees} degrees`).toBeGreaterThan(-0.005)
  }
})
