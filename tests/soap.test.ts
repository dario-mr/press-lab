import { init } from '@dimforge/rapier3d-compat'
import { Vector3 } from 'three'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { shotsFor } from '../src/audio/soundPalette'
import { flatten } from '../src/objects/cuboidFracture'
import { Soap, soapBar, soapCollider, soapMarks, soapPattern, soapSize, type Dent } from '../src/objects/soap'
import type { WorkpieceInstance } from '../src/objects/WorkpieceInstance'
import { scaledWorkpiece, workpieceDefinitions } from '../src/objects/workpieceDefinitions'
import { workpieceGeometry } from '../src/rendering/workpieceVisual'
import { surfaceCracks } from '../src/rendering/cracks'
import { soapShaper } from '../src/rendering/soap'
import { barSkin, dentedSkin, soapPiece, toolFrame, toolSkin, unsquash } from '../src/rendering/soapPiece'
import { occupiedBounds } from '../src/simulation/placement'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { pressHeadIds, type PressHead } from '../src/simulation/pressHeads'
import { fixedStep } from '../src/simulation/rig.mjs'
import { returnRam } from './returnRam'

let simulation: PressSimulation
beforeAll(async () => { await init() })
beforeEach(() => { simulation = new PressSimulation('empty') })
afterEach(() => simulation.dispose())

function run(ticks: number) {
  for (let i = 0; i < ticks; i++) simulation.advance(fixedStep)
}

function place(head: PressHead, force = 2500, scale = 0.75) {
  simulation.resetExperiment()
  simulation.loadSharedScene({
    head, fixture: 'none', speed: 0.6, force,
    pieces: [{ id: 'soap', scale, pose: scaledWorkpiece(workpieceDefinitions.soap, scale).defaultPose }],
  })
  run(150)
  return simulation.workpiece!
}

/** Lowers the head until the bar carries a mark, then stops before it splits. */
function mark(bar: WorkpieceInstance, share = 0.5) {
  simulation.move('lower')
  for (let i = 0; i < 600 && bar.cracking < share; i++) run(1)
  simulation.move('stop')
  run(60)
  expect(bar.fragments).toBeUndefined()
  expect(bar.dents).toHaveLength(1)
}

const dent = (head: PressHead, y: number): Dent => ({ head, tip: [0.05, y, 0.02], rotation: [0, 0, 0, 1], scale: 0.75 })

it.each([
  ['flat', 0.03, 20], ['cylinder', 0.06, 8], ['wedge', 0.11, 8], ['point', 0.16, 3],
] as const)('takes a mark from the %s head, cracks, then splits without throwing its pieces', (head, deepest, fewest) => {
  const bar = place(head)
  const { y: top } = bar.pose!.position
  const heard: string[] = []
  simulation.move('lower')
  let marked = 0, fastest = 0
  for (let i = 0; i < 700 && simulation.press.command === 'lower'; i++) {
    run(1)
    heard.push(...simulation.drainSoundEvents().map(({ kind, fragment }) => fragment ? `${kind} piece` : kind))
    if (!bar.fragments && bar.dents!.length) marked = soapSize.height / 2 - bar.dents![0].tip[1]
    for (const { body } of bar.fragments ?? []) fastest = Math.max(fastest, new Vector3().copy(body.linvel()).length())
  }
  expect(marked).toBeGreaterThan(0.6 * deepest * 0.75)
  expect(marked).toBeLessThan(deepest)
  expect(heard.indexOf('crack')).toBeGreaterThanOrEqual(0)
  expect(heard.indexOf('fracture')).toBeGreaterThan(heard.indexOf('crack'))
  expect(bar.fragments!.length).toBeGreaterThanOrEqual(fewest)
  expect(bar.fragments!.reduce((sum, { body }) => sum + body.mass(), 0)).toBeCloseTo(bar.definition.mass, 3)
  for (const { geometry, collider } of bar.fragments!) {
    expect(geometry.volume).toBeGreaterThan(0)
    expect(geometry.vertices.every(Number.isFinite)).toBe(true)
    expect(collider.isValid()).toBe(true)
  }
  expect(fastest).toBeLessThan(6)
  simulation.resetPress()
  run(700)
  expect(simulation.running).toBe(false)
  for (const { body } of bar.fragments!) expect(body.translation().y).toBeLessThan(top + 0.1)
})

// Milled soap flows at about 390 kPa: 1.3 kN on the face of a 7.2 cm bar, 2.3 kN at 9.6 cm and 3.6 kN at 12 cm.
it.each([
  [0.75, 1200, false], [0.75, 1500, true], [1, 2100, false], [1, 2500, true], [1.25, 3000, false],
] as const)('crushes a bar of size %s with %i N: %s', (scale, force, crushed) => {
  const bar = place('flat', force, scale)
  simulation.move('lower')
  run(700)
  expect(Boolean(bar.fragments)).toBe(crushed)
})

it('spreads continuously under the flat plate through successive fractures', () => {
  const bar = place('flat')
  simulation.move('lower')
  let previous: Vector3 | undefined
  let widestStep = 0, tallestStep = 0
  for (let i = 0; i < 600; i++) {
    run(1)
    if (!bar.fragments) continue
    const size = occupiedBounds(bar).getSize(new Vector3())
    if (previous) {
      widestStep = Math.max(widestStep, Math.abs(size.x - previous.x))
      tallestStep = Math.max(tallestStep, Math.abs(size.y - previous.y))
    }
    previous = size
  }
  expect(previous!.x).toBeGreaterThan(1.4 * bar.definition.dimensions.width)
  expect(previous!.y).toBeLessThan(0.5 * bar.definition.dimensions.height)
  expect(widestStep).toBeLessThan(0.025)
  expect(tallestStep).toBeLessThan(0.015)
})

it('retains partial compression through unloading and restoring a scene', () => {
  const bar = place('flat')
  bar.observeCompression(3000, 1, () => ({ head: 'flat', point: [0, 0, 0], rotation: [0, 0, 0, 1] }))
  const shard = bar.fragments![0]
  expect(bar.splitShard(shard, 3000, 'flat', 0.05)).toBe(false)
  const shape = shard.compression!.clone()
  expect(shape.determinant()).toBeCloseTo(1)
  expect(shape.elements[5]).toBeLessThan(1)
  expect(bar.splitShard(shard, 0, 'flat', fixedStep)).toBe(false)
  expect(shard.compression).toEqual(shape)
  const saved = structuredClone(simulation.saveScene())
  simulation.resetExperiment()
  expect(simulation.loadScene(saved)).toBe(true)
  const restored = simulation.workpiece!
  const piece = restored.fragments![0]
  expect(piece.compression).toEqual(shape)
  expect(restored.splitShard(piece, 3000, 'flat', 0.05)).toBe(true)
})

it.each([2100, 2500])('keeps the same flat-plate threshold at 45 degrees under %i N', force => {
  const pose = { ...workpieceDefinitions.soap.defaultPose,
    orientation: { x: 0, y: Math.sin(Math.PI / 8), z: 0, w: Math.cos(Math.PI / 8) } }
  simulation.loadSharedScene({
    head: 'flat', fixture: 'none', speed: 0.6, force, pieces: [{ id: 'soap', scale: 1, pose }],
  })
  run(150)
  simulation.move('lower')
  run(700)
  expect(Boolean(simulation.workpiece!.fragments)).toBe(force === 2500)
})

it.each([0.5, 1.5])('splits a soap fragment at its placed area times the flow pressure at size %s', scale => {
  const bar = place('flat', 2500, scale)
  bar.observeCompression(10000, 1, () => ({ head: 'flat', point: [0, 0, 0], rotation: [0, 0, 0, 1] }))
  const shard = bar.fragments!.find(({ geometry }) => geometry.children)!
  const span = (axis: number) => {
    const values = shard.geometry.vertices.filter((_, i) => i % 3 === axis)
    return Math.max(...values) - Math.min(...values)
  }
  const threshold = 3900 * 0.7 * span(0) * span(2)
  expect(bar.splitShard(shard, threshold * 0.99)).toBe(false)
  expect(bar.splitShard(shard, threshold * 1.01)).toBe(true)
})

it('deepens a point mark in place and keeps it when the tip moves 8 mm', () => {
  const soap = new Soap()
  const press = (x: number) => soap.press(soapSize, {
    head: 'point', point: [x, 0.07, 0], rotation: [0, 0, 0, 1],
  }, 2500, 0.1)
  press(0)
  const first = soap.dents[0]
  press(0.001)
  expect(soap.dents).toHaveLength(1)
  const deeper = soap.dents[0]
  expect(deeper.tip[0]).toBe(0)
  expect(deeper.tip[1]).toBeLessThan(first.tip[1])
  press(0.08)
  expect(soap.dents).toHaveLength(2)
  expect(soap.dents[0]).toEqual(deeper)
  expect(soap.dents[1].tip[0]).toBeCloseTo(0.08)
})

it.each([
  ['point', 0.1, 0], ['wedge', 0.1, 0], ['cylinder', 0.13, 0.13],
] as const)('keeps solid soap beside the %s cavity', (head, x, z) => {
  const mark: Dent = { head, scale: 1, tip: [0, 0.07, 0], rotation: [0, 0, 0, 1] }
  const shape = soapCollider(soapSize, [mark])
  const contains = (x: number, y: number, z: number) =>
    shape.containsPoint({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 1 }, { x, y, z })
  expect(dentedSkin([mark])(x, 0.1, z)).toBeLessThan(0)
  expect(contains(x, 0.1, z)).toBe(true)
  expect(contains(0, 0.1, 0)).toBe(false)
  expect(contains(0, 0.05, 0)).toBe(true)
})

it('gives way at the fourth mark', () => {
  const bar = place('point')
  for (let i = 1; i <= soapMarks; i++) {
    const x = (i - 2.5) * 0.15
    bar.observeCompression(2500 * 3, 0.02, () => ({ head: 'point', point: [x, 0.17, 0], tip: [x, 0.13, 0], rotation: [0, 0, 0, 1] }))
    if (i < soapMarks) expect(bar.dents).toHaveLength(i)
  }
  expect(bar.fragments).toBeDefined()
})

it('keeps a mark through undo, redo, moving, resizing and a saved scene', () => {
  const bar = place('cylinder')
  mark(bar)
  const { dents, cracking } = bar
  simulation.resetPress()
  returnRam(simulation)

  const move = simulation.beginPlacement(bar.id)!
  expect(simulation.applyPlacement(move, { ...move.initialPose, position: { ...move.initialPose.position, x: 0.3 } })).toBe(bar)
  expect(bar.dents).toBe(dents)
  const copy = simulation.duplicatePlacement(bar)!.instance!
  expect(copy.dents).toHaveLength(0)
  simulation.remove(copy.id)

  const saved = structuredClone(simulation.saveScene())
  simulation.clear()
  expect(simulation.loadScene(saved)).toBe(true)
  expect(simulation.workpiece!.dents).toEqual(dents)
  expect(simulation.workpiece!.cracking).toBe(cracking)

  const resize = simulation.beginResize(simulation.workpiece!.id)!
  expect(simulation.applyPlacement(resize, resize.initialPose, 0.8)).toBe(simulation.workpiece)
  expect(simulation.workpiece!.definition.size!.factor).toBeCloseTo(0.6)
  expect(simulation.workpiece!.dents).toEqual(dents)
  simulation.travelHistory('undo')
  expect(simulation.workpiece!.dents).toEqual(dents)

  const fresh = simulation.restoreDamaged(simulation.workpiece!.id)!
  expect(fresh.dents).toHaveLength(0)
  expect(fresh.damaged).toBe(false)
  simulation.travelHistory('undo')
  expect(simulation.workpiece!.dents).toEqual(dents)
  simulation.travelHistory('redo')
  expect(simulation.workpiece!.dents).toHaveLength(0)
})

it.each(pressHeadIds)('opens its cracks beside the %s head before it splits along them', head => {
  const bar = place(head)
  mark(bar, 0.6)
  const planned = bar.fractureDefinition
  if (planned.representation !== 'rigid') throw new Error('Expected planned pieces')
  const cracks = surfaceCracks(planned, bar.crackContact!)!
  cracks.update(0)
  expect(cracks.mesh.visible).toBe(false)
  cracks.update(bar.cracking)
  expect(cracks.mesh.visible).toBe(true)
  cracks.dispose()
  simulation.move('lower')
  for (let i = 0; i < 600 && !bar.fragments; i++) run(1)
  expect(bar.fragments!.map(({ geometry }) => geometry.center)).toEqual(planned.fracturePattern!.map(({ center }) => center))
})

it('replays a crush of a marked bar to the same pieces', () => {
  const bar = place('wedge')
  simulation.move('lower')
  run(600)
  const pieces = bar.fragments!.length
  simulation.move('stop')
  run(120)
  simulation.move('raise')
  run(700)
  simulation.startReplay()
  let most = 0
  for (let i = 0; i < 20_000 && !simulation.replayPaused; i++) {
    run(1)
    most = Math.max(most, simulation.snapshot().fragmentCount)
  }
  expect(simulation.replayPaused).toBe(true)
  simulation.stopReplay()
  expect(most).toBe(pieces)
  expect(simulation.workpiece!.fragments).toHaveLength(pieces)
})

it.each(pressHeadIds)('draws the mark of the %s head in the shape of the tool', head => {
  const steps = 64
  const { width, height, depth } = soapSize
  const points: number[] = []
  for (let i = 0; i <= steps; i++) for (let j = 0; j <= steps; j++) {
    points.push((i / steps - 0.5) * width * 0.7, height / 2, (j / steps - 0.5) * depth * 0.7)
  }
  const indices = Uint32Array.from({ length: steps * steps }, (_, i) => i).filter(i => i % (steps + 1) < steps)
  const mesh = workpieceGeometry(Float32Array.from(points), Uint32Array.from([...indices].flatMap(i => [i, i + 1, i + steps + 1])))
  const mark = dent(head, 0.12)
  const shape = soapShaper(mesh, workpieceDefinitions.soap)
  shape([mark])
  const { e } = toolFrame(mark)
  const at = new Vector3()
  let deepest = Infinity
  for (let i = 0; i < mesh.attributes.position.count; i++) {
    const { x, y, z } = at.fromBufferAttribute(mesh.attributes.position, i)
    deepest = Math.min(deepest, y)
    // Rounding of the tool's edge is finer than the mesh.
    expect(toolSkin(head, (x + e[12]) * 0.75, (y + e[13]) * 0.75, (z + e[14]) * 0.75)).toBeGreaterThan(-0.011)
  }
  expect(deepest).toBeGreaterThan(0.1199)
  expect(deepest).toBeLessThan(0.14)
  shape([])
  expect(mesh.attributes.position.getY(0)).toBeCloseTo(height / 2)
})

it('fits its pieces together inside the marked skin, and keeps their volume as they flatten', () => {
  for (const head of pressHeadIds) {
    const dents = [dent(head, { flat: 0.146, cylinder: 0.12, wedge: 0.078, point: 0.03 }[head])]
    const pattern = soapPattern(dents)
    const skin = dentedSkin(dents)
    for (const cell of pattern) for (const piece of flatten(cell)) {
      expect(piece.children?.reduce((sum, child) => sum + child.volume, 0) ?? piece.volume).toBeCloseTo(piece.volume, 5)
    }
    for (const cell of [...pattern, pattern[0].children![0].children![0]]) {
      const { rest } = soapPiece(cell)
      let farthest = 0
      for (let i = 0; i < rest.length; i += 3) farthest = Math.max(farthest, skin(rest[i], rest[i + 1], rest[i + 2]))
      // Finer than the grid the pieces are drawn on.
      expect(farthest, head).toBeLessThan(0.01)
    }
  }
})

it('finds where a flattened piece was in the bar', () => {
  const [cell] = soapPattern([dent('flat', 0.146)])
  const flake = flatten(cell).find(({ soap, children }) => soap!.squash.length === 3 && children)!
  const { center: { x, y, z }, soap } = flake
  const rest = unsquash(soap!.squash, [x, y, z])
  expect(barSkin(rest[0], rest[1], rest[2])).toBeLessThan(0)
  expect(Math.abs(rest[1])).toBeLessThan(soapSize.height / 2)
  expect(soap!.squash.reduce((share, step) => share * step.share, 1)).toBeLessThan(0.5)
})

it('sits its collision shape on the drawn skin', () => {
  const { vertices } = soapBar(soapSize)
  for (const side of [0, 1, 2]) {
    const reach = Math.max(...vertices.filter((_, i) => i % 3 === side))
    expect(reach).toBeCloseTo([soapSize.width, soapSize.height, soapSize.depth][side] / 2)
  }
})

it('snaps dully, and only its larger pieces tap as they land', () => {
  const heard = (event: Pick<Parameters<typeof shotsFor>[0], 'kind' | 'intensity' | 'fragment'>) =>
    shotsFor({ material: 'soap', ...event }).map(({ group }) => group)
  expect(heard({ kind: 'fracture', intensity: 1 })).toEqual(['egg-crack', 'wood-knock', 'brick-crumble'])
  expect(heard({ kind: 'impact', intensity: 0.1, fragment: true })).toEqual([])
  expect(heard({ kind: 'impact', intensity: 0.5, fragment: true })).toEqual(['wood-knock'])
})
