import { init, World } from '@dimforge/rapier3d-compat'
import { Vector3 } from 'three'
import { beforeAll, expect, it } from 'vitest'
import { createCuboidFracture } from '../src/objects/cuboidFracture'
import { WorkpieceInstance } from '../src/objects/WorkpieceInstance'
import { scaledWorkpiece, workpieceDefinitions } from '../src/objects/workpieceDefinitions'
import { crackEdges, edgeStride } from '../src/rendering/crackEdges'
import { surfaceCracks } from '../src/rendering/cracks'

beforeAll(async () => { await init() })

it('keeps only the exposed perimeter of two matching triangulated cut faces', () => {
  const mug = workpieceDefinitions.mug
  const [whole] = createCuboidFracture(mug.dimensions, 1, 1)
  const face = {
    ...whole, center: { x: 0.6, y: 0, z: 0 }, exteriorIndexCount: 0,
    vertices: [0, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1],
    indices: [0, 1, 2, 0, 2, 3],
  }
  const lines = crackEdges({ ...mug, fracturePattern: [face, face] })
  expect(lines).toHaveLength(4 * edgeStride)
  for (let i = 0; i < lines.length; i += edgeStride) {
    expect(lines[i]).toBeCloseTo(0.6)
    expect(Math.abs(lines[i + 6])).toBe(1)
    expect(Math.hypot(lines[i + 1] - lines[i + 4], lines[i + 2] - lines[i + 5])).toBe(1)
  }
})

it.each(['brick', 'concrete', 'tile', 'mug', 'glass', 'bulb', 'ice', 'piggy'] as const)(
  'keeps the first visible %s cuts through unloading and a different impact', id => {
    const world = new World({ x: 0, y: 0, z: 0 })
    try {
      const definition = scaledWorkpiece(workpieceDefinitions[id], 1.2)
      if (definition.representation !== 'rigid') throw new Error('Expected rigid body')
      const piece = WorkpieceInstance.spawn(world, definition)
      piece.activate()
      const { forceThreshold, sustainedSeconds } = definition.material.fracture!
      piece.observeCompression(forceThreshold, sustainedSeconds * 0.5,
        () => ({ head: 'wedge', point: [0.07, 0.2, 0], rotation: [0, 0, 0, 1] }))
      expect(piece.crackAhead()).toBe(true)
      const cut = piece.fractureDefinition
      if (cut.representation !== 'rigid') throw new Error('Expected rigid cuts')
      const pattern = cut.fracturePattern!
      // The bank's authored fracture faces load from the GLB in the browser.
      if (id !== 'piggy') {
        const cracks = surfaceCracks(cut, piece.crackContact!)!
        const { geometry, material } = cracks.mesh
        expect(geometry.instanceCount).toBeGreaterThan(0)
        expect(cracks.mesh.scale.x).toBe(1.2)
        cracks.update(0)
        expect(cracks.mesh.visible).toBe(false)
        cracks.update(piece.cracking)
        expect(cracks.mesh.visible).toBe(true)
        const first = material.uniforms.front.value
        cracks.update(0.9)
        expect(material.uniforms.front.value).toBeGreaterThan(first)
        // Some real seams should remain hidden even just before separation.
        cracks.update(1)
        const { front, origin } = material.uniforms
        const { startPoint, endPoint, cutNormal } = geometry.attributes
        expect(cutNormal.count).toBe(geometry.instanceCount)
        const point = new Vector3()
        let farthest = 0
        for (const ends of [startPoint, endPoint]) {
          for (let i = 0; i < ends.count; i++) {
            farthest = Math.max(farthest, point.fromBufferAttribute(ends, i).distanceTo(origin.value))
          }
        }
        expect(front.value).toBeLessThan(farthest)
        expect(cracks.mesh.geometry).toBe(geometry)
        cracks.dispose()
      }
      piece.observeCompression(0, 1)
      piece.observeCompression(forceThreshold, sustainedSeconds * 0.6)
      expect(piece.crackAhead()).toBe(false)
      piece.observeCompression(forceThreshold, sustainedSeconds)
      expect(piece.crackContact?.head).toBe('wedge')
      expect(piece.fragments!.length).toBe(pattern.length)
      expect(piece.fragments!.every((f, i) => f.geometry === pattern[i])).toBe(true)
    } finally { world.free() }
  },
)

it.each(['brick', 'mug'] as const)('delays cross cuts along the tool axis on a turned %s without thickening the hairlines', id => {
  const definition = workpieceDefinitions[id]
  const [whole] = createCuboidFracture(definition.dimensions, 1, 1)
  const cell = { ...whole, center: { x: 0.6, y: 0, z: 0 }, exteriorIndexCount: 0,
    vertices: [0, 0, 0, 0, 1, 0, 0, 1, 1], indices: [0, 1, 2] }
  const cracks = surfaceCracks({ ...definition, fracturePattern: [cell] }, {
    head: 'flat', point: [0.6, 0.5, 0], rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2],
  })!
  const { branchDelay, response } = cracks.mesh.material.uniforms
  cracks.update(1)
  expect(branchDelay.value.x).toBeLessThan(0)
  expect(branchDelay.value.y).toBeCloseTo(0)
  expect(response.value.x).toBeLessThan(0.5)
  expect(response.value.y).toBeLessThan(0.5)
  cracks.dispose()
})
