import { MeshStandardMaterial, type BatchedMesh, type BufferGeometry } from 'three'
import { expect, it } from 'vitest'
import { contactFracture, type ToolContact } from '../src/objects/contactFracture'
import { createCuboidFracture, flatten } from '../src/objects/cuboidFracture'
import type { RigidFragment } from '../src/objects/fracturePhysics'
import { scaledWorkpiece, workpieceDefinitions } from '../src/objects/workpieceDefinitions'
import { masonryBatch, masonryPiece } from '../src/rendering/masonry'

const { brick, concrete } = workpieceDefinitions
const upright: ToolContact['rotation'] = [0, 0, 0, 1]
const onSide: ToolContact['rotation'] = [Math.SQRT1_2, 0, 0, Math.SQRT1_2]

function broken(contact: ToolContact, definition: Parameters<typeof contactFracture>[0]) {
  const cut = contactFracture(definition, contact)
  if (cut.representation !== 'rigid' || !cut.fracturePattern) throw Error('Expected broken masonry')
  return { cut, pattern: cut.fracturePattern, cells: cut.fracturePattern.flatMap(flatten) }
}

function openEdges(geometry: BufferGeometry) {
  const index = geometry.index!.array
  const balance = new Map<string, number>()
  for (let i = 0; i < index.length; i += 3) {
    for (const [a, b] of [[index[i], index[i + 1]], [index[i + 1], index[i + 2]], [index[i + 2], index[i]]]) {
      const key = a < b ? `${a} ${b}` : `${b} ${a}`
      balance.set(key, (balance.get(key) ?? 0) + (a < b ? 1 : -1))
    }
  }
  return [...balance.values()].filter(Boolean).length
}

function volume(geometry: BufferGeometry) {
  const p = geometry.toNonIndexed().attributes.position.array
  let sum = 0
  for (let i = 0; i < p.length; i += 9) {
    sum += p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7])
      + p[i + 1] * (p[i + 5] * p[i + 6] - p[i + 3] * p[i + 8])
      + p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6])
  }
  return sum / 6
}

const contacts = ({ height, depth }: { height: number, depth: number }) => [
  { head: 'flat', point: [0, height / 2, 0], rotation: upright }, { head: 'point', point: [0.21, height / 2, 0.1], rotation: upright },
  { head: 'wedge', point: [0, height / 2, 0], rotation: upright }, { head: 'cylinder', point: [-0.08, height / 2, 0], rotation: upright },
  { head: 'wedge', point: [0.1, 0, depth / 2], rotation: onSide },
] satisfies ToolContact[]

it.each([brick, concrete].flatMap(definition => contacts(definition.dimensions).map(contact => [definition.id, contact.head, contact.point, contact] as const)))(
  'gives every piece of a %s a closed surface close to its collision shape, %s at %j', (id, _head, _point, contact) => {
    for (const cell of broken(contact, workpieceDefinitions[id]).cells) {
      const piece = masonryPiece(cell, id)
      expect(openEdges(piece)).toBe(0)
      const ratio = volume(piece) / cell.volume
      expect(ratio).toBeGreaterThan(0)
      // Crumbs are smaller than the grid can follow closely.
      if (cell.volume < 0.002) continue
      expect(ratio).toBeGreaterThan(0.5)
      // The block's walls are thicker towards the top than their collision shapes.
      expect(ratio).toBeLessThan(id === 'brick' ? 1.25 : 1.55)
    }
  })

it.each([brick, concrete].flatMap(({ id }) => (['flat', 'point', 'wedge', 'cylinder'] as const).map(head => [id, head] as const)))(
  'keeps the %s its full size when a %s head breaks it', (id, head) => {
    const definition = workpieceDefinitions[id]
    const { pattern } = broken({ head, point: [0, definition.dimensions.height / 2, 0], rotation: upright }, definition)
    const [whole] = createCuboidFracture(definition.dimensions, 1, 1)
    const visible = pattern.reduce((sum, cell) => sum + volume(masonryPiece(cell, id)), 0) / volume(masonryPiece(whole, id))
    expect(visible).toBeGreaterThan(0.98)
    expect(visible).toBeLessThan(1.04)
    // The pieces also rest where they appear to.
    expect(definition.material.fracture.pieceScale).toBeGreaterThan(0.98)
  })

it('leaves the cores of a block open to their tapered walls', () => {
  // The inner faces must follow the core, not the flat collision section.
  const wall = broken({ head: 'flat', point: [0, 0.28, 0], rotation: upright }, concrete).pattern
    .filter(cell => cell.center.z > 0.22).map(cell => masonryPiece(cell, 'concrete').attributes.restPosition)
  const inner = (low: number, high: number) => {
    let z = Infinity
    for (const rest of wall) for (let i = 0; i < rest.count; i++) {
      if (Math.abs(rest.getX(i) + 0.25) < 0.1 && rest.getY(i) > low && rest.getY(i) < high) z = Math.min(z, rest.getZ(i))
    }
    return z
  }
  expect(inner(-0.24, -0.16)).toBeGreaterThan(0.2)
  expect(inner(0.16, 0.24)).toBeLessThan(inner(-0.24, -0.16))
  expect(inner(0.16, 0.24)).toBeGreaterThan(0.185)
})

it('shows exactly the loose pieces, including later splits that are not meshed yet', () => {
  const { cut, pattern } = broken({ head: 'wedge', point: [0, 0.312, 0], rotation: upright }, scaledWorkpiece(brick, 1.3))
  const batch = masonryBatch(cut, new MeshStandardMaterial())!
  const mesh = batch.group.children[0] as BatchedMesh
  const loose = (cells: typeof pattern) => cells.map(geometry => ({
    geometry, body: { isSleeping: () => false, translation: () => geometry.center, rotation: () => ({ x: 0, y: 0, z: 0, w: 1 }) },
  }) as unknown as RigidFragment)
  const visible = () => Array.from({ length: mesh.instanceCount }, (_, i) => i).filter(i => mesh.getVisibleAt(i)).length

  // Pieces built ahead of the break stay out of sight.
  pattern.forEach(cell => masonryPiece((cut.size!.definition as typeof cut).fracturePattern![pattern.indexOf(cell)], 'brick'))
  expect(mesh.visible).toBe(false)
  batch.prepare()
  expect(mesh.instanceCount).toBeGreaterThan(0)
  expect(visible()).toBe(0)

  batch.update(loose(pattern))
  expect(visible()).toBe(pattern.length)
  const leaves = pattern.flatMap(flatten).filter(cell => !cell.children)
  batch.update(loose(leaves))
  expect(visible()).toBe(leaves.length)
  mesh.computeBoundingBox()
  expect(mesh.boundingBox!.max.x).toBeCloseTo(brick.dimensions.width * 1.3 / 2, 1)
  batch.dispose()
})
