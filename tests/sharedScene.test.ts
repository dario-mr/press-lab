import { init } from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import type { WorkpieceInstance } from '../src/objects/WorkpieceInstance'
import { workpieceCatalogue, type WorkpieceId } from '../src/objects/workpieceDefinitions'
import { boundsFor } from '../src/simulation/placementDraft'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { fixedStep, floorY, plateHalfDepth } from '../src/simulation/rig.mjs'
import { decodeScene, encodeScene, sharingProblem, type SharedScene } from '../src/simulation/sharedScene'
import { returnRam } from './returnRam'

let sim: PressSimulation
beforeAll(async () => { await init() })
beforeEach(() => { sim = new PressSimulation('empty') })
afterEach(() => sim.dispose())

it('rebuilds a shared setup from its link code as one undoable edit', async () => {
  sim.setHead('wedge')
  const tile = sim.spawn('tile', { x: 0.3, z: 0 })!
  sim.spawn('brick', { stackOn: tile.id })
  sim.setSpeed(0.3)
  const shared = sim.shareScene()
  const code = await encodeScene(shared)
  expect(code.length).toBeLessThan(400)

  const other = new PressSimulation('empty')
  try {
    expect(other.loadSharedScene((await decodeScene(code))!)).toBe(true)
    const rebuilt = other.shareScene()
    expect(rebuilt.head).toBe('wedge')
    expect(rebuilt.speed).toBeCloseTo(0.3)
    expect(rebuilt.pieces.map(piece => [piece.id, piece.scale])).toEqual(shared.pieces.map(piece => [piece.id, piece.scale]))
    rebuilt.pieces.forEach((piece, i) => expect(piece.pose.position.y).toBeCloseTo(shared.pieces[i].pose.position.y, 3))
    other.travelHistory('undo')
    expect(other.workpieces.size).toBe(0)
  } finally {
    other.dispose()
  }
})

it('rejects malformed or out-of-range link codes', async () => {
  expect(await decodeScene('not a scene')).toBeUndefined()
  const scene = sim.shareScene()
  const bad = await encodeScene({ ...scene, pieces: [{ id: 'tile', scale: 9, pose: { position: { x: 0, y: 0, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } } }] })
  expect(await decodeScene(bad)).toBeUndefined()
})

function place(id: WorkpieceId, x = 0, z = 0) {
  const draft = sim.beginCataloguePlacement(id)!
  return sim.applyPlacement(draft, sim.alignDraft(draft, { ...draft.initialPose, position: { x, y: 0, z } }))!
}

function run(ticks: number) {
  for (let i = 0; i < ticks; i++) sim.advance(fixedStep)
}

function slide(piece: WorkpieceInstance, x: number, z: number) {
  const draft = sim.beginPlacement(piece.id)!
  const { position, orientation } = draft.initialPose
  expect(sim.applyPlacement(draft, { position: { x: position.x + x, y: position.y, z: position.z + z }, orientation })).toBe(piece)
}

/** Follow the link and check that every object stands where it did. */
async function expectReopened(tolerance = 0.012) {
  const scene = sim.shareScene()
  expect(sharingProblem(scene)).toBeUndefined()
  const before = [...sim.workpieces.values()].map(piece => boundsFor(piece))
  const decoded = (await decodeScene(await encodeScene(scene)))!
  expect(sim.loadSharedScene(decoded)).toBe(true)
  const after = [...sim.workpieces.values()].map(piece => boundsFor(piece))
  expect(after).toHaveLength(before.length)
  after.forEach((box, i) => {
    expect(Math.abs(box.min.y - before[i].min.y)).toBeLessThan(tolerance)
    for (const axis of ['x', 'z'] as const) {
      expect(Math.abs(box.min[axis] + box.max[axis] - before[i].min[axis] - before[i].max[axis]) / 2).toBeLessThan(tolerance)
    }
  })
}

// One paint tube has room to move without the other two.
const soft = workpieceCatalogue.filter(({ representation }) => representation !== 'rigid').map(({ id }) => id === 'paint' ? 'yellowpaint' : id)

it.each(workpieceCatalogue.map(({ id }) => id))('reopens a placed %s from its link', async id => {
  place(id)
  await expectReopened()
})

it.each(soft)('reopens a moved, turned or resized %s where it stood', async id => {
  const piece = place(id)
  run(240)
  slide(piece, 0.05, 0.2)
  await expectReopened()

  const [turned] = sim.workpieces.values()
  expect(sim.rotateBy(turned.id, 'x', 90)).toBe(true)
  await expectReopened()

  const [resized] = sim.workpieces.values()
  const draft = sim.beginResize(resized.id)!
  expect(sim.applyPlacement(draft, draft.initialPose, 0.9)).toBe(resized)
  slide(resized, 0, -0.1)
  await expectReopened()
})

it('reopens a can moved on top of a brick', async () => {
  const brick = place('brick')
  const can = place('can', 0, 0)
  expect(boundsFor(can).min.y).toBeGreaterThan(boundsFor(brick).max.y)
  run(240)
  slide(can, 0.03, 0.03)
  await expectReopened()
})

it('restores a can that was moved after it was crushed', () => {
  const can = place('can')
  const { height } = can.definition.dimensions
  run(120)
  sim.move('lower')
  run(560)
  sim.resetPress()
  returnRam(sim)
  run(120)
  expect(can.damaged).toBe(true)
  slide(can, 0, 0.2)
  const crushed = boundsFor(can)
  const fresh = boundsFor(sim.restoreDamaged(can.id)!)
  expect(fresh.max.y - fresh.min.y).toBeGreaterThan(height * 0.95)
  expect(fresh.min.y).toBeCloseTo(crushed.min.y, 2)
  expect(fresh.min.z + fresh.max.z).toBeCloseTo(crushed.min.z + crushed.max.z, 2)
})

/** Let an object go in the air, as the vertical arrow of the gizmo does. */
function drop(piece: WorkpieceInstance, height: number) {
  const draft = sim.beginPlacement(piece.id)!
  const { position, orientation } = draft.initialPose
  expect(sim.applyPlacement(draft, { position: { x: position.x, y: position.y + height, z: position.z }, orientation })).toBe(piece)
  run(240)
}

function restoredBottom(piece: WorkpieceInstance) {
  return boundsFor(sim.restoreDamaged(piece.id)!).min.y
}

it('restores a crushed tube on the bed after it was let go in the air', () => {
  const tube = place('toothpaste')
  drop(tube, 0.3)
  sim.move('lower')
  run(560)
  sim.resetPress()
  returnRam(sim)
  run(120)
  expect(restoredBottom(tube)).toBeCloseTo(0.008, 3)
})

it.each([
  ['on the bed', 0, 0],
  ['over the edge of the bed', plateHalfDepth, 0],
  ['on the floor', 3, floorY],
])('restores a broken brick %s after it was let go in the air', (_, z, support) => {
  const brick = place('brick')
  const draft = sim.beginPlacement(brick.id)!
  const { orientation } = draft.initialPose
  expect(sim.applyPlacement(draft, { position: { x: 0, y: 0.8, z }, orientation })).toBe(brick)
  brick.observeCompression(1e6, 1)
  expect(restoredBottom(brick)).toBeCloseTo(support + 0.008, 3)
})

it('restores a broken brick on its support, or on the bed once the support is gone', () => {
  const base = place('brick')
  const top = place('brick')
  run(120)
  drop(top, 0.2)
  top.observeCompression(1e6, 1)
  const fresh = sim.restoreDamaged(top.id)!
  expect(boundsFor(fresh).min.y).toBeCloseTo(boundsFor(base).max.y + 0.008, 3)
  fresh.observeCompression(1e6, 1)
  sim.remove(base.id)
  expect(restoredBottom(fresh)).toBeCloseTo(0.008, 3)
})

it('shares objects as far out as they can be placed', async () => {
  place('brick', 31, -31)
  await expectReopened()
})

it('explains why a scene does not fit in a link, and rejects such a link', async () => {
  const pose = { position: { x: 0, y: 0, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } }
  const piece = { id: 'chips', scale: 1, pose } as const
  const scene: SharedScene = { ...sim.shareScene(), pieces: Array(100).fill(piece) }
  expect(sharingProblem(scene)).toBeUndefined()
  expect((await decodeScene(await encodeScene(scene)))!.pieces).toHaveLength(100)

  const crowded = { ...scene, pieces: Array(110).fill(piece) }
  expect(sharingProblem(crowded)).toMatch(/100 objects/)
  expect(await decodeScene(await encodeScene(crowded))).toBeUndefined()

  const distant = { ...scene, pieces: [{ ...piece, pose: { ...pose, position: { x: 0, y: 40, z: 0 } } }] }
  expect(sharingProblem(distant)).toMatch(/far/)
  expect(await decodeScene(await encodeScene(distant))).toBeUndefined()
})

async function pack(text: string) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'))
  return btoa(String.fromCharCode(...new Uint8Array(await new Response(stream).arrayBuffer())))
}

it('rejects values of the wrong type and stops inflating oversized links', async () => {
  const link = (id: unknown, scale: unknown) => pack(JSON.stringify(['flat', 'none', 0.6, 2500, [[id, scale, 0, 0, 0, 0, 0, 0, 1]]]))
  expect(await decodeScene(await link('tile', 1))).toBeDefined()
  expect(await decodeScene(await link(['tile'], 1))).toBeUndefined()
  expect(await decodeScene(await link('tile', '1'))).toBeUndefined()

  // Valid but for its size, so only the limit can turn it away.
  const text = JSON.stringify(['flat', 'none', 0.6, 2500, []])
  expect(await decodeScene(await pack(text))).toBeDefined()
  expect(await decodeScene(await pack(text + ' '.repeat(200_000)))).toBeUndefined()
})
