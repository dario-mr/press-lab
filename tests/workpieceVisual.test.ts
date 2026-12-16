import { BoxGeometry, Matrix4, Triangle, Vector3, type BufferGeometry } from 'three'
import { expect, it } from 'vitest'
import { detailedSurface } from '../src/components/deformableDetail'
import { fragmentDisplayGeometry } from '../src/components/fragmentGeometry'
import { bindSurfaceDetail } from '../src/components/workpieceModels'
import { scaledWorkpiece, workpieceDefinitions } from '../src/objects/workpieceDefinitions'
import { createPlacementDraft } from '../src/simulation/placementDraft'

const poseChange = new Matrix4().makeRotationZ(0.7).setPosition(0.5, 0.3, -0.5)

function transformed(positions: ArrayLike<number>) {
  const result = Float32Array.from(positions)
  const point = new Vector3()
  for (let i = 0; i < result.length; i += 3) {
    point.fromArray(positions, i).applyMatrix4(poseChange).toArray(result, i)
  }
  return result
}

it('carries the spring geometry with its moving skin', () => {
  const definition = scaledWorkpiece(workpieceDefinitions.spring, 0.75)
  const { positions, indices } = createPlacementDraft(definition, definition.defaultPose)
  const detail = detailedSurface(definition, positions, indices, positions)!
  try {
    detail.update(positions)
    const attribute = detail.geometry.attributes.position
    expect(attribute.count).toBeGreaterThan(200)
    const expected = transformed(attribute.array)
    detail.update(transformed(positions))
    let maximumError = 0
    for (let i = 0; i < expected.length; i++) {
      maximumError = Math.max(maximumError, Math.abs(attribute.array[i] - expected[i]))
    }
    expect(maximumError).toBeLessThan(0.00001)
  } finally {
    detail.geometry.dispose()
  }
})

it('deforms a textured sponge mesh with the simulation surface and preserves its UVs', () => {
  const definition = workpieceDefinitions.sponge
  const { width, height, depth } = definition.dimensions
  const draft = createPlacementDraft(definition, definition.defaultPose)
  const geometry = new BoxGeometry(width, height, depth, 3, 3, 3)
  try {
    const uvs = geometry.attributes.uv.array.slice()
    const detail = bindSurfaceDetail(geometry, draft.positions, draft.indices!)
    const compressed = draft.positions.map((value, i) => i % 3 === 1 ? value * 0.6 : value)
    detail.update(compressed)
    geometry.computeBoundingBox()
    expect(geometry.boundingBox!.getSize(new Vector3()).y).toBeLessThan(height * 0.72)
    expect(geometry.attributes.uv.array).toEqual(uvs)
  } finally {
    geometry.dispose()
  }
})

it('keeps the bottle cap rigid while the neck and shell distort', () => {
  const definition = workpieceDefinitions.bottle
  const { positions, indices } = createPlacementDraft(definition, definition.defaultPose)
  const cap = new BoxGeometry(0.08, 0.035, 0.08).translate(0, definition.dimensions.height, 0)
  try {
    const { position } = cap.attributes
    const before = Float32Array.from(position.array)
    const bound = bindSurfaceDetail(cap, positions, indices!, { start: 0, count: position.count })
    const deformed = positions.slice()
    for (let i = 0; i < deformed.length; i += 3) {
      deformed[i] = deformed[i] * 0.7 + deformed[i + 1] * 0.13
      deformed[i + 1] = deformed[i + 1] * 0.65 + deformed[i + 2] * 0.4
    }
    bound.update(deformed)
    const a = new Vector3()
    const b = new Vector3()
    const initial = a.fromArray(before, 0).clone()
    const moved = b.fromBufferAttribute(position, 0).clone()
    expect(initial.distanceTo(moved)).toBeGreaterThan(0.3)
    for (let i = 0; i < position.count; i++) {
      expect(b.fromBufferAttribute(position, i).distanceTo(moved))
        .toBeCloseTo(a.fromArray(before, i * 3).distanceTo(initial), 5)
    }
  } finally {
    cap.dispose()
  }
})

it('cuts the display model into fragments that partition its surface and cap the fracture faces', () => {
  const definition = workpieceDefinitions.tile
  const { width, height, depth } = definition.dimensions
  const model = new BoxGeometry(width, height, depth).toNonIndexed()
  model.clearGroups()
  function area(geometry: BufferGeometry, start: number, count: number) {
    let total = 0
    const triangle = new Triangle()
    for (let i = start; i < start + count; i += 3) {
      triangle.setFromAttributeAndIndices(geometry.attributes.position, i, i + 1, i + 2)
      total += triangle.getArea()
    }
    return total
  }
  try {
    let surface = 0
    for (const fragment of definition.fracturePattern!) {
      const piece = fragmentDisplayGeometry(model, fragment, definition.dimensions, 1)
      const [outer, caps] = piece.groups
      expect(caps.materialIndex).toBe(1)
      expect(caps.count).toBeGreaterThan(0)
      surface += area(piece, outer.start, outer.count)
      piece.dispose()
    }
    expect(surface).toBeCloseTo(area(model, 0, model.attributes.position.count), 6)
  } finally {
    model.dispose()
  }
})
