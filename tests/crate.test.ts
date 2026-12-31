import { init } from '@dimforge/rapier3d-compat'
import { MeshStandardMaterial, Vector3, type BufferGeometry } from 'three'
import { beforeAll, expect, it } from 'vitest'
import { contactFracture } from '../src/objects/contactFracture'
import { crateBoards, crateSize } from '../src/objects/crate'
import { flatten, type FragmentGeometry } from '../src/objects/cuboidFracture'
import { workpieceDefinitions } from '../src/objects/workpieceDefinitions'
import { crateModel, plankChecks, plankPiece } from '../src/rendering/crate'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { fixedStep } from '../src/simulation/rig.mjs'

beforeAll(async () => { await init() })

const heads = ['flat', 'wedge', 'point', 'cylinder'] as const

function pattern(head: typeof heads[number], yaw = 0) {
  const cut = contactFracture(workpieceDefinitions.crate, {
    head, point: [0.05, 0.39, 0.02], rotation: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
  })
  if (cut.representation !== 'rigid') throw Error('Expected boards')
  return cut.fracturePattern!
}

function enclosed({ attributes: { position } }: BufferGeometry, count = position.count) {
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()]
  let volume = 0
  for (let i = 0; i < count; i += 3) {
    a.fromBufferAttribute(position, i)
    volume += a.dot(b.fromBufferAttribute(position, i + 1).cross(c.fromBufferAttribute(position, i + 2))) / 6
  }
  return volume
}

it('fits the cleats and boards inside the crate without overlaps', () => {
  const model = crateModel(crateSize.width)
  model.computeBoundingBox()
  const size = model.boundingBox!.getSize(new Vector3())
  // Nail heads stand slightly proud of the boards.
  for (const [axis, extent] of [['x', crateSize.width], ['y', crateSize.height], ['z', crateSize.depth]] as const) {
    expect(size[axis]).toBeGreaterThanOrEqual(extent - 1e-3)
    expect(size[axis]).toBeLessThan(extent + 0.004)
  }
  const boxes = pattern('wedge', Math.PI / 4).map(cell => {
    const points = Array.from({ length: 8 }, (_, i) => new Vector3().fromArray(cell.vertices, i * 3).add(cell.center))
    return { low: points.reduce((a, p) => a.clone().min(p)), high: points.reduce((a, p) => a.clone().max(p)) }
  })
  expect(boxes).toHaveLength(crateBoards.length)
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach(b => {
    const gap = Math.max(...(['x', 'y', 'z'] as const).map(k => Math.max(a.low[k] - b.high[k], b.low[k] - a.high[k])))
    expect(gap).toBeGreaterThan(-1e-5)
  }))
  model.dispose()
})

it.each(heads)('gives every point of the planks broken by the %s head a normal', head => {
  for (const cell of pattern(head).flatMap(flatten)) {
    const piece = plankPiece(cell, 1)
    const normal = new Vector3()
    for (let i = 0; i < piece.attributes.normal.count; i++) {
      if (Math.abs(normal.fromBufferAttribute(piece.attributes.normal, i).length() - 1) > 1e-3) throw new Error(`Point ${i} has none`)
    }
    piece.dispose()
  }
})

it.each(heads)('breaks boards only across or along the grain under the %s head', head => {
  for (const yaw of [0, 0.5]) {
    const check = (cell: FragmentGeometry) => {
      const { board, along, across } = cell.plank!
      const [length, breadth, thickness] = crateBoards[board].size
      expect(along[0]).toBeGreaterThanOrEqual(-length / 2)
      expect(along[1]).toBeLessThanOrEqual(length / 2)
      expect(across[1] - across[0]).toBeGreaterThan(0.4)
      expect(across[1] - across[0]).toBeLessThanOrEqual(breadth + 1e-6)
      expect(cell.volume).toBeCloseTo((along[1] - along[0]) * (across[1] - across[0]) * thickness / 12.5 ** 3, 10)
      if (!cell.children) return
      expect(cell.children.reduce((sum, child) => sum + child.volume, 0)).toBeCloseTo(cell.volume, 10)
      cell.children.forEach(check)
    }
    pattern(head, yaw).forEach(check)
  }
})

it('fits the splinters on both sides of a break together', () => {
  let snapped = 0
  for (const parent of pattern('point')) {
    if (!parent.children) continue
    const pieces = [parent, ...parent.children].map(cell => plankPiece(cell, 1))
    // Nails have their own volume, so compare a board that holds none.
    const [whole, a, b] = pieces.map(piece => {
      const { stock } = piece.attributes
      for (let i = 0; i < stock.count; i++) {
        if (stock.getW(i) % 4 === 3) piece.attributes.position.setXYZ(i, 0, 0, 0)
      }
      return enclosed(piece)
    })
    expect(whole).toBeGreaterThan(0)
    expect((a + b) / whole).toBeCloseTo(1, 1)
    for (const piece of pieces.slice(1)) {
      // Every fresh surface belongs to the break material.
      expect(piece.groups[1].count).toBeGreaterThan(0)
      piece.dispose()
    }
    pieces[0].dispose()
    snapped++
  }
  expect(snapped).toBeGreaterThan(10)
})

it.each(heads)('rests still, collapses under the %s head and goes quiet', head => {
  const simulation = new PressSimulation('empty')
  try {
    simulation.setHead(head)
    const crate = simulation.spawn('crate', { x: 0, z: 0 })!
    if (crate.physics?.kind !== 'rigid') throw Error('Expected a rigid crate')
    const { body } = crate.physics
    for (let i = 0; i < 120; i++) simulation.advance(fixedStep)
    const rest = new Vector3().copy(body.translation())
    for (let i = 0; i < 120; i++) simulation.advance(fixedStep)
    expect(rest.distanceTo(body.translation())).toBeLessThan(1e-3)
    simulation.move('lower')
    for (let i = 0; i < 900 && !crate.fragments; i++) simulation.advance(fixedStep)
    expect(crate.fragments!.length).toBeGreaterThan(crateBoards.length)
    const state = structuredClone(simulation.saveScene())
    for (let i = 0; i < 400; i++) simulation.advance(fixedStep)
    simulation.resetPress()
    for (let i = 0; i < 1800 && simulation.running; i++) simulation.advance(fixedStep)
    expect(simulation.running).toBe(false)
    const planks = crate.fragments!.map(f => f.geometry.plank)
    expect(crate.fragments!.reduce((sum, f) => sum + f.body.mass(), 0)).toBeCloseTo(crate.definition.mass, 4)
    expect(planks.every(Boolean)).toBe(true)
    simulation.move('stop')
    for (let i = 0; i < 120 && !simulation.canSpawn; i++) simulation.advance(fixedStep)
    expect(simulation.loadScene(state)).toBe(true)
    expect([...simulation.workpieces.values()][0].fragments!.length).toBeGreaterThan(crateBoards.length)
  } finally {
    simulation.dispose()
  }
})

it('keeps the growth of end checks local to the loaded crate', () => {
  const a = new MeshStandardMaterial(), b = new MeshStandardMaterial()
  plankChecks(a).value = 0.75
  expect(plankChecks(a).value).toBe(0.75)
  expect(plankChecks(b).value).toBe(0)
  a.dispose()
  b.dispose()
})
