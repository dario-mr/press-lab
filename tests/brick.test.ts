import { MeshStandardMaterial, type BatchedMesh, type BufferGeometry } from 'three'
import { expect, it } from 'vitest'
import shape from '../src/assets/models/brick.json'
import { contactFracture, type ToolContact } from '../src/objects/contactFracture'
import { flatten } from '../src/objects/cuboidFracture'
import type { RigidFragment } from '../src/objects/fracturePhysics'
import { scaledWorkpiece, workpieceDefinitions } from '../src/objects/workpieceDefinitions'
import { brickBatch, brickPiece } from '../src/rendering/brick'

const { brick } = workpieceDefinitions
const upright: ToolContact['rotation'] = [0, 0, 0, 1]
const onSide: ToolContact['rotation'] = [Math.SQRT1_2, 0, 0, Math.SQRT1_2]

function broken(contact: ToolContact, definition = brick as Parameters<typeof contactFracture>[0]) {
  const cut = contactFracture(definition, contact)
  if (cut.representation !== 'rigid' || !cut.fracturePattern) throw Error('Expected a broken brick')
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

it.each([
  ['flat', [0, 0.24, 0], upright], ['point', [0.21, 0.24, 0.1], upright], ['wedge', [0, 0.24, 0], upright],
  ['cylinder', [-0.08, 0.24, 0], upright], ['wedge', [0.1, 0, 0.315], onSide],
] as const)('gives every piece of a %s break at %j a closed surface close to its collision shape', (head, point, rotation) => {
  for (const cell of broken({ head, point: [...point], rotation: [...rotation] }).cells) {
    const piece = brickPiece(cell)
    expect(openEdges(piece)).toBe(0)
    const ratio = volume(piece) / cell.volume
    expect(ratio).toBeGreaterThan(0)
    // Crumbs are smaller than the grid can follow closely.
    if (cell.volume < 0.002) continue
    expect(ratio).toBeGreaterThan(0.5)
    expect(ratio).toBeLessThan(1.25)
  }
})

it.each(['flat', 'point', 'wedge', 'cylinder'] as const)('keeps the brick its full size when a %s head breaks it', head => {
  const { pattern } = broken({ head, point: [0, 0.24, 0], rotation: upright })
  const { width, height, depth } = brick.dimensions
  const { bores, bore } = shape
  const clay = width * height * depth - bores.length * Math.PI * bore ** 2 * height
  const visible = pattern.reduce((sum, cell) => sum + volume(brickPiece(cell)), 0) / clay
  expect(visible).toBeGreaterThan(0.96)
  expect(visible).toBeLessThan(1.02)
  // The pieces also rest where they appear to.
  expect(brick.material.fracture.pieceScale).toBeGreaterThan(0.98)
})

it('shows exactly the loose pieces, including later splits that are not meshed yet', () => {
  const { cut, pattern } = broken({ head: 'wedge', point: [0, 0.312, 0], rotation: upright }, scaledWorkpiece(brick, 1.3))
  const batch = brickBatch(cut, new MeshStandardMaterial())!
  const mesh = batch.group.children[0] as BatchedMesh
  const loose = (cells: typeof pattern) => cells.map(geometry => ({
    geometry, body: { isSleeping: () => false, translation: () => geometry.center, rotation: () => ({ x: 0, y: 0, z: 0, w: 1 }) },
  }) as unknown as RigidFragment)
  const visible = () => Array.from({ length: mesh.instanceCount }, (_, i) => i).filter(i => mesh.getVisibleAt(i)).length

  // Pieces built ahead of the break stay out of sight.
  pattern.forEach(cell => brickPiece((cut.size!.definition as typeof cut).fracturePattern![pattern.indexOf(cell)]))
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
