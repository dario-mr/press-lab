import { init, World } from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { WorkpieceInstance } from '../src/objects/WorkpieceInstance'
import { workpieceDefinitions, type WorkpieceId } from '../src/objects/workpieceDefinitions'
import type { Placement } from '../src/simulation/placement'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { fixedStep } from '../src/simulation/rig.mjs'
import { brickClayStack } from './brickClayStack'
import { returnRam } from './returnRam'

let simulation: PressSimulation

function run(ticks: number) {
  for (let i = 0; i < ticks; i++) simulation.advance(fixedStep)
}

function spawn(id: WorkpieceId, placement?: Placement) {
  const instance = simulation.spawn(id, placement)
  if (!instance) throw new Error(`Could not place ${id}`)
  return instance
}

function stack(...ids: WorkpieceId[]) {
  const items: WorkpieceInstance[] = []
  for (const id of ids) {
    const above = items.at(-1)
    items.push(spawn(id, above ? { stackOn: above.id } : { x: 0, z: 0 }))
    run(90)
  }
  return items
}

function predictionDistance() {
  const world = World.restoreSnapshot(simulation.saveScene().bytes)
  try {
    return world.integrationParameters.normalizedPredictionDistance
  } finally {
    world.free()
  }
}

beforeAll(async () => { await init() })
beforeEach(() => {
  simulation = new PressSimulation()
  simulation.resetExperiment()
})
afterEach(() => simulation.dispose())

it('keeps five workpieces active, removes one in place, and clears or resets the workspace', () => {
  const bricks = [-0.66, 0, 0.66].map((z) => spawn('brick', { x: 0, z }))
  const upper = bricks.slice(0, 2).map((brick) => spawn('brick', { stackOn: brick.id }))
  run(120)
  const items = [...bricks, ...upper]
  expect(simulation.snapshot()).toMatchObject({ workpieceCount: 5, experiment: true, atTop: true })
  expect(new Set(items.map(({ id }) => id)).size).toBe(5)
  for (const piece of upper) expect(piece.pose!.position.y).toBeCloseTo(0.72, 1)
  for (const piece of items) expect(piece.lifecycle).toBe('active')

  simulation.startCycle()
  run(40)
  const [unrelated] = upper
  const pose = unrelated.pose
  const removed = bricks[2].physics!.body
  expect(simulation.remove(bricks[2].id)).toBe(true)
  expect(simulation.remove(bricks[2].id)).toBe(false)
  expect(removed.isValid()).toBe(false)
  expect(simulation.workpieces.get(unrelated.id)).toBe(unrelated)
  expect(unrelated.pose).toEqual(pose)
  const removedAt = simulation.snapshot()
  expect(removedAt).toMatchObject({ workpieceCount: 4, phase: 'Compressing' })
  run(40)
  expect(simulation.snapshot().gap).toBeLessThan(removedAt.gap)

  simulation.clear()
  returnRam(simulation)
  const cleared = simulation.snapshot()
  expect(cleared).toMatchObject({ command: 'stop', workpieceCount: 0, fragmentCount: 0 })
  expect(cleared.atTop).toBe(true)
  expect(items.every((piece) => piece.lifecycle === 'disposed')).toBe(true)
  simulation.reset()
  expect(simulation.snapshot()).toMatchObject({ atTop: true, phase: 'Ready', workpieceCount: 0 })
})

it('rejects overlapping or out-of-bounds placements and makes room for extra objects beside the press', () => {
  spawn('ball', { x: 0, z: 0 })
  expect(simulation.spawn('can', { x: 0, z: 0 })).toBeUndefined()
  expect(simulation.spawn('can', { x: 3, z: 0 })).toBeUndefined()
  const extras = Array.from({ length: 4 }, () => spawn('ball'))
  run(80)
  expect(simulation.workpieces.size).toBe(5)
  expect(extras.some((piece) => piece.pose!.position.y < 0)).toBe(true)

  simulation.move('lower')
  run(30)
  expect(simulation.spawn('brick')).toBeUndefined()
  expect(simulation.workpieces.size).toBe(5)
})

it('shortens contact prediction only while both dense fragment piles are present', () => {
  const cube = spawn('magnets', { x: -0.5, z: 0 })
  const ball = spawn('disco', { x: 0.5, z: 0 })
  run(120)
  const normal = predictionDistance()
  cube.observeCompression(10000, 1)
  run(1)
  expect(predictionDistance()).toBe(normal)
  ball.observeCompression(10000, 1)
  run(1)
  expect(predictionDistance()).toBeLessThan(normal)
  expect(simulation.remove(ball.id)).toBe(true)
  run(1)
  expect(predictionDistance()).toBe(normal)
})

it('shortens prediction as the two bricks around the clay break into debris', () => {
  expect(simulation.loadSharedScene(brickClayStack, { settle: true })).toBe(true)
  const normal = predictionDistance()
  simulation.move('lower')
  run(600)
  expect(predictionDistance()).toBeLessThan(normal)
})

it('narrows speculative contacts only while loading a multi-shell scene', () => {
  const cans = [-0.4, 0.4].map(x => spawn('can', { x, z: 0 }))
  run(120)
  const normal = predictionDistance()
  simulation.move('lower')
  run(260)
  expect(predictionDistance()).toBeLessThan(normal)
  for (const can of cans) expect(can.height!).toBeLessThan(0.8)

  simulation.move('raise')
  run(120)
  expect(predictionDistance()).toBe(normal)
})

it.each([
  { id: 'ball', offset: 0.49, speed: 1 },
  { id: 'can', offset: 0.325, speed: 1.5 },
] as const)('transfers a side impact between independent $id instances', ({ id, offset, speed }) => {
  const left = spawn(id, { x: -offset, z: 0 })
  const right = spawn(id, { x: offset, z: 0 })
  run(60)
  const x = right.pose!.position.x
  const physics = left.physics
  if (physics?.kind !== 'deformable') throw new Error('Expected a deformable workpiece')
  for (let i = 0; i < physics.body.numParticles(); i++) {
    physics.body.setParticleVelocity(i, { x: speed, y: 0, z: 0 })
  }
  simulation.move('stop')
  let furthest = x
  for (let i = 0; i < 40; i++) {
    run(1)
    furthest = Math.max(furthest, right.pose!.position.x)
  }
  expect(furthest).toBeGreaterThan(x + 0.02)
  expect(furthest).toBeLessThan(1)
  expect(left.surface!.positions).not.toBe(right.surface!.positions)
  expect(right.surface!.positions.every(Number.isFinite)).toBe(true)
})

it.each(['brick', 'ball'] as const)('keeps an airborne %s moving past the old one-second cutoff', (id) => {
  const draft = simulation.beginPlacement(id, { x: 2, z: 1.6 })!
  const workpiece = simulation.applyPlacement(draft, draft.initialPose)!
  const restingHeight = workpiece.pose!.position.y
  const physics = workpiece.physics!
  const velocity = { x: 0, y: 7, z: 0 }
  if (physics.kind === 'rigid') physics.body.setLinvel(velocity, true)
  else for (let i = 0; i < physics.body.numParticles(); i++) physics.body.setParticleVelocity(i, velocity)

  run(120)
  expect(workpiece.pose!.position.y).toBeGreaterThan(restingHeight + 1)
  run(240)
  expect(Math.abs(workpiece.pose!.position.y - restingHeight)).toBeLessThan(0.06)
})

it('lets a stack sleep and wakes the upper piece when its support is removed', () => {
  const [base, upper] = stack('brick', 'brick')
  run(420)
  expect(upper.physics!.body.isSleeping()).toBe(true)
  const step = vi.spyOn(World.prototype, 'step')
  try {
    run(60)
    expect(step).not.toHaveBeenCalled()
  } finally {
    step.mockRestore()
  }

  expect(simulation.remove(base.id)).toBe(true)
  run(420)
  expect(upper.pose!.position.y).toBeCloseTo(upper.definition.dimensions.height / 2, 2)
  expect(upper.physics!.body.isSleeping()).toBe(true)
})

it.each(['ball', 'can'] as const)('compresses the %s under a brick and keeps the brick debris in the same world', (id) => {
  const [soft, brick] = stack(id, 'brick')
  const height = soft.height!
  simulation.setMaxForce(2500)
  simulation.move('lower')
  run(500)
  expect(soft.height).toBeLessThan(height * 0.86)
  expect(brick.fragments!.length).toBeGreaterThan(40)
  expect(simulation.workpieces.get(soft.id)).toBe(soft)
  expect(soft.surface!.positions.every(Number.isFinite)).toBe(true)
})

it('loads a ball between two intact bricks without applying force to the ball directly', () => {
  const [bottom, ball, top] = stack('brick', 'ball', 'brick')
  const height = ball.height!
  expect(top.pose!.position.y).toBeGreaterThan(1.4)
  simulation.setMaxForce(900)
  simulation.startCycle()
  let shortest = height
  for (let i = 0; i < 700 && simulation.cycleActive; i++) {
    run(1)
    shortest = Math.min(shortest, ball.height!)
  }
  expect(shortest).toBeLessThan(height * 0.9)
  expect(bottom.lifecycle).toBe('active')
  expect(top.lifecycle).toBe('active')
  expect(simulation.snapshot()).toMatchObject({ workpieceCount: 3, phase: 'Complete' })
})

it('fractures a lower brick through a ball and solves contacts between its fragments and the ball', () => {
  const [brick, ball] = stack('brick', 'ball')
  const step = vi.spyOn(World.prototype, 'step')
  let world: World
  try {
    simulation.move('lower')
    run(1)
    world = step.mock.contexts[0] as World
  } finally {
    step.mockRestore()
  }
  for (let i = 0; i < 500 && !brick.fragments; i++) run(1)
  const fragments = brick.fragments!
  expect(fragments).toHaveLength(40)
  // The press is still well above the cube, so the load reached it through the ball.
  expect(simulation.press.gap).toBeGreaterThan(workpieceDefinitions.brick.dimensions.height + 0.15)

  const physics = ball.physics
  if (physics?.kind !== 'deformable') throw new Error('Expected a deformable workpiece')
  const surface = physics.body.meshCollider(physics.mesh)!
  let contact = false
  for (let i = 0; i < 90 && !contact; i++) {
    run(1)
    for (const fragment of brick.fragments!) {
      world.contactPair(surface, fragment.collider, (manifold) => {
        contact ||= manifold.numSolverContacts() > 0
      })
    }
  }
  expect(contact).toBe(true)
  const remaining = brick.fragments!
  const remove = vi.spyOn(world, 'removeRigidBody')
  expect(simulation.remove(brick.id)).toBe(true)
  for (const { body } of remaining) expect(remove).toHaveBeenCalledWith(body)
  expect(simulation.workpieces.get(ball.id)).toBe(ball)
  expect(ball.lifecycle).toBe('active')
  simulation.resetExperiment()
  expect(ball.lifecycle).toBe('disposed')
  expect(simulation.snapshot()).toMatchObject({ workpieceCount: 0, fragmentCount: 0, atTop: true })
})

// Some contact settings belong to the whole world. They may only follow what is under the press.
it.each([['brick', 'tile'], ['can', 'bottle']] as const)('crushes a %s the same whether or not a %s stands far away', (id, other) => {
  function crush(accompanied: boolean) {
    simulation.reset('empty')
    const piece = spawn(id, { x: 0, z: 0 })
    if (accompanied) {
      const draft = simulation.beginCataloguePlacement(other)!
      const distant = { ...draft.initialPose, position: { x: 6, y: 0, z: 6 } }
      if (!simulation.applyPlacement(draft, simulation.alignDraft(draft, distant))) throw new Error(`Could not place ${other}`)
    }
    run(120)
    simulation.move('lower')
    for (let i = 0; i < 900 && !piece.damaged; i++) run(1)
    const damaged = simulation.press.gap
    run(60)
    return [damaged, simulation.press.gap]
  }
  const alone = crush(false)
  crush(true).forEach((gap, i) => expect(Math.abs(gap - alone[i])).toBeLessThan(0.001))
})

it('keeps the same bottle folds through release with a tall bottle on the distant floor', () => {
  simulation.setMaxForce(1200)
  const draft = simulation.beginCataloguePlacement('bottle')!
  simulation.applyPlacement(draft, simulation.alignDraft(draft, draft.initialPose))
  const scene = simulation.shareScene()
  function crush(distant: boolean) {
    const pieces = [...scene.pieces]
    if (distant) pieces.push({
      id: 'bottle', scale: 1.5,
      pose: { position: { x: 6, y: -0.62, z: 6 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
    })
    expect(simulation.loadSharedScene({ ...scene, pieces })).toBe(true)
    const bottle = [...simulation.workpieces.values()][0]
    run(120)
    simulation.move('lower')
    run(450)
    const strain = bottle.damage!.totalPlasticStrain
    simulation.resetPress()
    run(240)
    return { strain, height: bottle.height! }
  }
  const alone = crush(false)
  const together = crush(true)
  expect(alone.strain).toBeGreaterThan(0)
  expect(together.strain).toBeCloseTo(alone.strain, 2)
  expect(together.height).toBeCloseTo(alone.height, 3)
})

it('folds three bottles on lighter meshes and preserves the crushed bodies across replay', () => {
  const bottles = [-0.66, 0, 0.66].map(x => spawn('bottle', { x, z: 0.35 }))
  run(480)
  const scene = simulation.shareScene()
  const full = bottles[0].surface!.positions.length
  simulation.move('lower')
  expect(simulation.shareScene()).toEqual(scene)
  for (const bottle of bottles) {
    const { indices, restPositions } = bottle.surface!
    expect(indices.length / 3).toBeLessThanOrEqual(114)
    for (const axis of [0, 2]) {
      const coords = restPositions.filter((_, i) => i % 3 === axis)
      const span = Math.max(...coords) - Math.min(...coords)
      expect(span).toBeGreaterThan(bottle.definition.dimensions.width * 0.95)
    }
    expect(bottle.height).toBeCloseTo(bottle.definition.dimensions.height, 2)
    expect(bottle.damaged).toBe(false)
  }
  run(460)
  expect(simulation.press.gap).toBeLessThan(0.12)
  const surfaces = bottles.map(piece => piece.surface)
  const loaded = surfaces.map(surface => surface!.folds!.weights.slice())
  for (const weights of loaded) expect(Math.max(...weights)).toBeGreaterThan(0.6)
  simulation.move('raise')
  run(450)
  simulation.move('stop')
  for (const bottle of bottles) {
    expect(bottle.damaged).toBe(true)
    expect(bottle.height).toBeGreaterThan(0.15)
    expect(bottle.height).toBeLessThan(0.65)
  }
  simulation.startReplay()
  expect(simulation.replaying).toBe(true)
  for (const piece of simulation.workpieces.values()) {
    expect(piece.surface!.positions.length).toBeLessThan(full)
    expect(piece.damaged).toBe(false)
  }
  simulation.stopReplay()
  const restored = [...simulation.workpieces.values()]
  restored.forEach((piece, i) => {
    expect(piece.surface!.positions).toEqual(surfaces[i]!.positions)
    const wear = piece.surface!.folds!.weights
    expect(wear).toEqual(surfaces[i]!.folds!.weights)
    expect(wear.every((value, j) => value >= loaded[i][j])).toBe(true)
  })
  const damaged = restored.map(piece => piece.surface)
  simulation.move('lower')
  restored.forEach((piece, i) => expect(piece.surface).toBe(damaged[i]))
})

it('crushes both stacks on light meshes and keeps the folds during release', () => {
  const pieces = [-0.4, 0.4].flatMap(x => [0.02, 0.75].map(y => ({
    id: 'can' as const, scale: 0.65,
    pose: { position: { x, y, z: 0.1 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
  })))
  expect(simulation.loadSharedScene({ ...simulation.shareScene(), pieces }, { settle: true })).toBe(true)
  const cans = [...simulation.workpieces.values()]
  simulation.move('lower')
  const surfaces = cans.map(can => can.surface!)
  for (const surface of surfaces) expect(surface.indices.length / 3).toBeLessThanOrEqual(160)
  run(400)
  expect(simulation.press.gap).toBeLessThan(0.1)
  for (const can of cans) {
    expect(can.damaged).toBe(true)
    expect(can.height!).toBeLessThan(0.15)
  }
  simulation.move('raise')
  run(400)
  expect(simulation.press.atTop).toBe(true)
  cans.forEach((can, i) => {
    expect(can.surface).toBe(surfaces[i])
    expect(can.height!).toBeLessThan(0.4)
  })
})

it('restores the full clay lattice for a pointed stroke after saving an intact stack', () => {
  const pieces = [0.22, 0.65, 1.08].map(y => ({
    id: 'clay' as const, scale: 0.55,
    pose: { position: { x: 0, y, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
  }))
  const scene = { ...simulation.shareScene(), pieces }
  expect(simulation.loadSharedScene(scene)).toBe(true)
  function particles() {
    return [...simulation.workpieces.values()].map(({ physics }) =>
      physics?.kind === 'deformable' ? physics.body.particlePositions().length / 3 : 0)
  }
  const full = particles()
  expect(simulation.loadSharedScene(scene, { settle: true })).toBe(true)
  const compact = particles()
  compact.forEach((count, i) => expect(count).toBeLessThan(full[i]))
  expect(simulation.loadScene(simulation.saveScene())).toBe(true)
  expect(particles()).toEqual(compact)
  simulation.setHead('point')
  expect(simulation.press.head).toBe('point')
  simulation.move('lower')
  // Settling tilts the blocks slightly, so the regenerated lattice can differ from the original.
  particles().forEach((count, i) => expect(count).toBeGreaterThan(compact[i]))
})

it('restores the wall contacts before a pointed stroke on an intact crowd', () => {
  const bottles = [-0.66, 0, 0.66].map(x => spawn('bottle', { x, z: 0 }))
  run(240)
  const full = bottles[0].surface!.positions.length
  simulation.move('lower')
  simulation.move('stop')
  for (const bottle of bottles) expect(bottle.surface!.positions.length).toBeLessThan(full)
  simulation.setHead('point')
  expect(simulation.press.head).toBe('point')
  simulation.move('lower')
  for (const bottle of bottles) expect(bottle.surface!.positions.length).toBe(full)
})

it('restores full can meshes when the group shrinks before first contact', () => {
  const cans = [[-0.4, 0.35], [0.4, 0.35], [0, -0.35]].map(([x, z]) => spawn('can', { x, z }))
  run(240)
  const full = cans[0].surface!.positions.length
  simulation.move('lower')
  simulation.move('stop')
  expect(cans[0].surface!.positions.length).toBeLessThan(full)
  expect(simulation.remove(cans[2].id)).toBe(true)
  simulation.move('lower')
  expect(cans[0].surface!.positions.length).toBe(full)
  expect(cans[1].surface!.positions.length).toBe(full)
})

it('does not count a shell on the distant floor towards a crowded stroke', () => {
  const pieces = [[-0.4, 0.02, 0], [0.4, 0.02, 0], [6, -0.62, 6]].map(([x, y, z]) => ({
    id: 'bottle' as const, scale: 1,
    pose: { position: { x, y, z }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
  }))
  simulation.loadSharedScene({ ...simulation.shareScene(), pieces })
  run(240)
  const bottles = [...simulation.workpieces.values()]
  const surfaces = bottles.map(piece => piece.surface)
  simulation.move('lower')
  bottles.forEach((piece, i) => expect(piece.surface).toBe(surfaces[i]))
})

it('folds a stack of two cans in place, with the short contact range from the first touch', () => {
  const pieces = [0.01, 0.66].map(y => ({
    id: 'can' as const, scale: 0.6,
    pose: { position: { x: 0, y, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
  }))
  const stack = { ...simulation.shareScene(), pieces }
  expect(simulation.loadSharedScene(stack, { settle: true })).toBe(true)
  run(240)
  const cans = [...simulation.workpieces.values()]
  const top = Math.max(...cans.map(can => can.surface!.maxY))
  simulation.move('lower')
  while (simulation.press.gap > top * 0.8) run(1)
  // The plate has not reached the lower can yet, but it already carries the load.
  expect(cans[0].surface!.maxY).toBeLessThan(simulation.press.gap - 0.03)
  expect(predictionDistance()).toBeLessThan(0.01)
  while (simulation.press.gap > top * 0.45) run(1)
  const [lower, upper] = cans.map(can => can.pose!.position)
  expect(Math.hypot(upper.x - lower.x, upper.z - lower.z)).toBeLessThan(0.05)
})
