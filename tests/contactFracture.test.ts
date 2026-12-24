import { contactFracture } from '../src/objects/contactFracture'
import { init, World } from '@dimforge/rapier3d-compat'
import { MeshStandardMaterial, Triangle, Vector3 } from 'three'
import { beforeAll, expect, it } from 'vitest'
import { WorkpieceInstance } from '../src/objects/WorkpieceInstance'
import { scaledWorkpiece, workpieceDefinitions } from '../src/objects/workpieceDefinitions'
import { catalogueModel } from '../src/rendering/catalogueModels'
import { fragmentDisplayGeometry } from '../src/rendering/fragmentGeometry'
import { fragmentBatches } from '../src/rendering/fractureDisplay'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { ramRadius } from '../src/simulation/pressHeads'
import { createRig, fixedStep } from '../src/simulation/rig.mjs'

beforeAll(async () => { await init() })

function vertices(piece: WorkpieceInstance) {
  return piece.fragments!.flatMap(({ geometry: { center, vertices } }) => {
    const points = []
    for (let i = 0; i < vertices.length; i += 3) points.push(new Vector3().fromArray(vertices, i).add(center))
    return points
  })
}

it.each([0, 90])('cuts an offset tile along the world wedge at %i degrees and restores it', yaw => {
  const sim = new PressSimulation('empty')
  try {
    sim.setHead('wedge')
    const tile = sim.spawn('tile', { x: 0.13, z: 0 })!
    if (yaw) expect(sim.rotateBy(tile.id, 'y', yaw)).toBe(true)
    sim.move('lower')
    for (let i = 0; i < 900 && !tile.fragments; i++) sim.advance(fixedStep)
    // More than two halves: the plate shatters beside the edge.
    expect(tile.fragments!.length).toBeGreaterThan(4)
    const impact = tile.saveState().impact!
    expect(impact.head).toBe('wedge')
    const axis = yaw ? 'z' : 'x'
    const position = new Vector3().fromArray(impact.point)[axis]
    expect(position).toBeCloseTo(-0.13, 2)
    expect(vertices(tile).filter(p => Math.abs(p[axis] - position) < 0.001).length).toBeGreaterThan(12)
    const state = structuredClone(sim.saveScene())
    const before = vertices(tile)
    sim.move('stop')
    for (let i = 0; i < 120 && !sim.canSpawn; i++) sim.advance(fixedStep)
    expect(sim.loadScene(state)).toBe(true)
    const restored = [...sim.workpieces.values()][0]
    expect(vertices(restored)).toEqual(before)
  } finally {
    sim.dispose()
  }
})

it.each(['point', 'wedge', 'cylinder'] as const)('builds valid %s bodies across the rigid catalogue', head => {
  const world = new World({ x: 0, y: 0, z: 0 })
  try {
    for (const base of Object.values(workpieceDefinitions)) {
      if (base.representation !== 'rigid' || !('fracture' in base.material)) continue
      const def = scaledWorkpiece(base, 1.25)
      const piece = WorkpieceInstance.spawn(world, def)
      piece.activate()
      piece.observeCompression(10000, 1, () => ({ head, point: [0.05, 0.1, 0], rotation: [0, 0, 0, 1] }))
      const cells = piece.fragments!.map(f => f.geometry)
      const volume = cells.reduce((v, cell) => v + cell.volume, 0)
      const flat = contactFracture(base, { head: 'flat', point: [0, 0, 0], rotation: [0, 0, 0, 1] })
      if (flat.representation !== 'rigid') throw Error('Expected rigid body')
      const initial = flat.fracturePattern!.reduce((v, cell) => v + cell.volume, 0) * 1.25 ** 3
      expect(volume / initial, base.id).toBeCloseTo(1, 3)
      expect(cells.every(c => c.volume > 0 && c.vertices.every(Number.isFinite)), base.id).toBe(true)
      if (base.id === 'glass') {
        const materials = [new MeshStandardMaterial(), new MeshStandardMaterial()]
        const display = fragmentBatches(piece.fractureDefinition, materials)!
        display.update(piece.fragments!)
        display.dispose()
        materials.forEach(m => m.dispose())
      }
      if (base.id === 'tile') {
        const points = vertices(piece)
        const x = 0.05 * 1.25
        if (head === 'point') expect(points.some(p => Math.hypot(p.x - x, p.z) < 1e-6)).toBe(true)
        if (head === 'cylinder') {
          for (const sign of [-1, 1]) expect(points.some(p => Math.abs(p.x - x - sign * ramRadius) < 1e-6)).toBe(true)
        }
      }
      piece.dispose()
    }
  } finally {
    world.free()
  }
})

it('shears only the overhang along the edge of a flat plate', () => {
  const world = new World({ x: 0, y: 0, z: 0 })
  try {
    for (const x of [0, 0.75]) {
      const tile = WorkpieceInstance.spawn(world, workpieceDefinitions.tile)
      tile.activate()
      tile.observeCompression(3000, 1, () => ({ head: 'flat', point: [x, 0, 0], rotation: [0, 0, 0, 1] }))
      if (!x) expect(tile.fragments).toHaveLength(24)
      else expect(vertices(tile).filter(p => Math.abs(p.x + 0.25) < 1e-6).length).toBeGreaterThan(12)
      tile.dispose()
    }
  } finally {
    world.free()
  }
})

it.each(['brick', 'concrete'] as const)('keeps the connected webs of a %s together on each side of the blade', id => {
  const sim = new PressSimulation('empty')
  try {
    sim.setHead('wedge')
    const piece = sim.spawn(id, { x: 0, z: 0 })!
    sim.move('lower')
    for (let i = 0; i < 900 && !piece.fragments; i++) sim.advance(fixedStep)
    expect(piece.fragments).toHaveLength(2)
    for (const { geometry } of piece.fragments!) {
      expect(geometry.parts!.length).toBeGreaterThan(2)
      const sign = Math.sign(geometry.center.x)
      for (let i = 0; i < geometry.vertices.length; i += 3) {
        expect(sign * (geometry.center.x + geometry.vertices[i])).toBeGreaterThan(-0.01)
      }
    }
    const mass = piece.fragments!.reduce((sum, shard) => sum + shard.body.mass(), 0)
    expect(mass).toBeCloseTo(piece.definition.mass, 4)
  } finally {
    sim.dispose()
  }
})

it.each(['point', 'wedge', 'cylinder'] as const)('lets the %s hit the laptop deck without first crushing the display', head => {
  const sim = new PressSimulation('empty')
  try {
    sim.setHead(head)
    const laptop = sim.spawn('laptop', { x: 0, z: 0 })!
    for (let i = 0; i < 120; i++) sim.advance(fixedStep)
    sim.move('lower')
    for (let i = 0; i < 900 && (laptop.fragments?.length ?? 0) <= 2; i++) sim.advance(fixedStep)
    expect(laptop.fragments!.filter(f => f.geometry.panel === 'deck').length).toBeGreaterThan(1)
    expect(laptop.fragments!.filter(f => f.geometry.panel === 'screen')).toHaveLength(1)
  } finally {
    sim.dispose()
  }
})

for (const head of ['flat', 'wedge', 'point', 'cylinder'] as const) {
  it(`keeps the textured apple surface across a ${head} cut`, () => {
    const sim = new PressSimulation('empty')
    const model = catalogueModel(workpieceDefinitions.apple)!
    const skin = model.toNonIndexed()
    model.dispose()
    const triangle = new Triangle()
    function area(position: typeof skin.attributes.position, count: number) {
      let total = 0
      for (let i = 0; i < count; i += 3) {
        total += triangle.setFromAttributeAndIndices(position, i, i + 1, i + 2).getArea()
      }
      return total
    }
    try {
      sim.setHead(head)
      const apple = sim.spawn('apple', { x: 0, z: 0 })!
      for (let i = 0; i < 120; i++) sim.advance(fixedStep)
      sim.move('lower')
      for (let i = 0; i < 650 && !apple.fragments; i++) sim.advance(fixedStep)
      let surface = 0
      for (const { geometry } of apple.fragments!) {
        const part = fragmentDisplayGeometry(skin, geometry, apple.definition.dimensions, 1, true)
        const count = part.groups[0].count
        if (head === 'wedge') expect(count).toBeGreaterThan(0)
        if (head === 'wedge') {
          // A single planar slice must shade continuously across the entire fan.
          const { normal, restPosition } = part.attributes
          expect(restPosition.count).toBeGreaterThan(count)
          const axis = new Vector3().fromBufferAttribute(normal, count)
          const origin = new Vector3().fromBufferAttribute(restPosition, count)
          for (let i = count; i < restPosition.count; i++) {
            expect(new Vector3().fromBufferAttribute(normal, i).dot(axis)).toBeCloseTo(1, 5)
            expect(new Vector3().fromBufferAttribute(restPosition, i).sub(origin).dot(axis)).toBeCloseTo(0, 5)
          }
        }
        surface += area(part.attributes.restPosition, count)
        part.dispose()
      }
      expect(surface).toBeCloseTo(area(skin.attributes.position, skin.attributes.position.count), 5)
    } finally {
      skin.dispose()
      sim.dispose()
    }
  })

  it(`continues crushing the cinder block under the ${head} without losing mass`, () => {
    const sim = new PressSimulation('empty')
    try {
      sim.setHead(head)
      sim.setMaxForce(3000)
      const block = sim.spawn('concrete', { x: 0, z: 0 })!
      for (let i = 0; i < 120; i++) sim.advance(fixedStep)
      sim.move('lower')
      for (let i = 0; i < 650 && !block.fragments; i++) sim.advance(fixedStep)
      const initial = block.fragments!
      for (let i = 0; i < 300; i++) sim.advance(fixedStep)
      const debris = block.fragments!
      expect(debris.length).toBeGreaterThan(initial.length)
      expect(debris.reduce((mass, f) => mass + f.body.mass(), 0)).toBeCloseTo(block.definition.mass, 4)
      const chunk = debris.find(f => f.geometry.children)!
      expect(block.splitShard(chunk, 0)).toBe(false)
      expect(block.splitShard(chunk, 3000)).toBe(true)
    } finally {
      sim.dispose()
    }
  })
}

it('slows a sliding ceramic shard to a stop on the press bed', () => {
  const { world } = createRig()
  try {
    const tile = WorkpieceInstance.spawn(world, workpieceDefinitions.tile)
    tile.activate()
    tile.observeCompression(3000, 1, () => ({ head: 'wedge', point: [0, 0, 0], rotation: [0, 0, 0, 1] }))
    const [shard, other] = tile.fragments!
    world.removeRigidBody(other.body)
    const body = shard.body
    body.setLinvel({ x: 0, y: 0, z: 1 }, true)
    const start = body.translation().z
    for (let i = 0; i < 120; i++) world.step()
    const travel = body.translation().z - start
    expect(travel).toBeGreaterThan(0.05)
    expect(travel).toBeLessThan(0.4)
    expect(Math.abs(body.linvel().z)).toBeLessThan(0.01)
  } finally {
    world.free()
  }
})
