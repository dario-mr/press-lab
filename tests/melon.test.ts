import { init } from '@dimforge/rapier3d-compat'
import { BatchedMesh, Matrix3, Matrix4, Vector3 } from 'three'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { contactFracture } from '../src/objects/contactFracture'
import { flatten, type FragmentGeometry } from '../src/objects/cuboidFracture'
import { isPulp, melonSize } from '../src/objects/melon'
import { workpieceDefinitions } from '../src/objects/workpieceDefinitions'
import { melonPiece } from '../src/rendering/melonPiece'
import { fragmentBatches } from '../src/rendering/fractureDisplay'
import { fragmentMaterials } from '../src/rendering/workpieceVisual'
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

const radius = melonSize.width / 2
function cut(head: 'flat' | 'point' | 'wedge' | 'cylinder') {
  const broken = contactFracture(workpieceDefinitions.melon, { head, point: [0, radius, 0], rotation: [0, 0, 0, 1] })
  if (broken.representation !== 'rigid') throw new Error('Expected pieces')
  return broken.fracturePattern!
}
const total = (cells: readonly FragmentGeometry[]) => cells.reduce((sum, { volume }) => sum + volume, 0)

it.each(['flat', 'point', 'wedge', 'cylinder'] as const)('splits from pole to pole under a %s, then tears off the rind', head => {
  const petals = cut(head)
  expect(petals.length).toBeGreaterThanOrEqual(4)
  for (const { vertices, exteriorIndexCount } of petals) {
    const heights = vertices.filter((_, i) => i % 3 === 1)
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(1.3 * radius)
    expect(exteriorIndexCount).toBeGreaterThan(0)
  }
  const leaves = petals.flatMap(flatten).filter(cell => !cell.children)
  expect(total(leaves)).toBeCloseTo(total(petals), 6)
  // More pieces than this slow down a crush.
  expect(leaves.length).toBeLessThan(56)
  const share = total(leaves.filter(cell => isPulp(cell, 1))) / total(leaves)
  expect(share).toBeGreaterThan(0.4)
  expect(share).toBeLessThan(0.7)
})

it('draws a torn piece with its skin on the melon and its breaks inside', () => {
  const [petal] = cut('flat')
  const { rest, positions, indices, groups: [skin, breaks] } = melonPiece(petal)
  const point = new Vector3()
  const depths = (group: typeof skin) => Array.from(indices.subarray(group.start, group.start + group.count), i => radius - point.fromArray(rest, 3 * i).length())
  expect(skin.count).toBeGreaterThan(0)
  expect(Math.max(...depths(skin).map(Math.abs))).toBeLessThan(1e-6)
  expect(Math.min(...depths(breaks))).toBeGreaterThan(-1e-6)
  expect(Math.max(...depths(breaks))).toBeGreaterThan(0.7 * radius)
  expect(positions[0] + petal.center.x).toBeCloseTo(rest[0], 5)
})

it.each(['none', 'spikes'] as const)('leaves lumps, not sheets, after repeated presses with the %s fixture', fixture => {
  simulation.setFixture(fixture)
  simulation.setMaxForce(2500)
  const melon = simulation.spawn('melon', { x: 0, z: 0 })!
  run(140)
  for (let i = 0; i < 3; i++) {
    simulation.move('lower')
    run(480)
    simulation.resetPress()
    run(300)
  }
  // The largest stretch of the inverse is how far the thinnest direction shrank.
  const thickness = melon.fragments!.map(({ compression }) => 1 / Math.hypot(...new Matrix3().setFromMatrix4(compression!).invert().elements))
  expect(Math.min(...thickness)).toBeGreaterThan(0.25)
  expect(Math.min(...thickness)).toBeLessThan(0.5)
})

it('keeps the squeeze as it bursts, then draws the flesh as flat as it was pressed', () => {
  const melon = simulation.spawn('melon', { x: 0, z: 0 })!
  run(140)
  simulation.move('lower')
  for (let i = 0; i < 600 && !melon.fragments; i++) run(1)
  const point = new Vector3()
  for (const { compression, body, geometry: { vertices } } of melon.fragments!) {
    expect(compression!.determinant()).toBeLessThan(1)
    // At its full height the melon would reach 0.07 into the bed.
    for (let i = 0; i < vertices.length; i += 3) {
      expect(point.fromArray(vertices, i).applyMatrix4(compression!).applyQuaternion(body.rotation()).add(body.translation()).y).toBeGreaterThan(-0.01)
    }
  }
  const { fractureDefinition } = melon
  const display = fragmentBatches(fractureDefinition, fragmentMaterials(fractureDefinition, fractureDefinition.appearance!))!
  run(300)
  display.update(melon.fragments!)
  const flattest = Math.min(...melon.fragments!.map(({ compression }) => compression!.determinant()))
  expect(flattest).toBeLessThan(0.5)
  const matrix = new Matrix4()
  const drawn: number[] = []
  display.group.traverse(batch => {
    if (!(batch instanceof BatchedMesh)) return
    for (let i = 0; i < batch.instanceCount; i++) if (batch.getVisibleAt(i)) drawn.push(batch.getMatrixAt(i, matrix).determinant())
  })
  expect(Math.min(...drawn)).toBeCloseTo(flattest, 4)
  display.dispose()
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
