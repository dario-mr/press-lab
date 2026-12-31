import { Triangle, Vector3 } from 'three'
import { expect, it } from 'vitest'
import { contactFracture } from '../src/objects/contactFracture'
import { flatten, fragmentHullScale, type FragmentGeometry } from '../src/objects/cuboidFracture'
import { workpieceDefinitions } from '../src/objects/workpieceDefinitions'
import { curvedPiece, mugShardScale } from '../src/rendering/catalogueModels'

const heads = ['flat', 'point', 'wedge', 'cylinder'] as const

function pattern(id: 'mug' | 'glass', head: typeof heads[number]) {
  const definition = contactFracture(workpieceDefinitions[id], { head, point: [-0.12, -0.3, 0.03], rotation: [0, 0, 0, 1] })
  if (definition.representation !== 'rigid') throw Error('Expected a rigid piece')
  return { definition, cells: definition.fracturePattern! }
}

/** Zero for a closed surface with every face turned outwards. */
function openArea({ vertices, indices }: FragmentGeometry) {
  const sum = new Vector3()
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()]
  for (let i = 0; i < indices.length; i += 3) {
    [a, b, c].forEach((p, j) => p.fromArray(vertices, indices[i + j] * 3))
    sum.add(b.sub(a).cross(c.sub(a)))
  }
  return sum.length()
}

it.each((['mug', 'glass'] as const).flatMap(id => heads.map(head => [id, head] as const)))(
  'breaks the floor of the %s into plates under the %s head', (id, head) => {
    const { definition, cells } = pattern(id, head)
    const { width, height, depth } = definition.dimensions
    const axis = (depth - width) / 2
    for (const cell of cells.flatMap(flatten)) expect(openArea(cell)).toBeLessThan(1e-6)
    // Before, every shard of the floor ended in a point on the axis.
    const central = cells.filter(({ vertices, center }) => vertices.some((_, i) => i % 3 === 0
      && Math.hypot(vertices[i] + center.x - axis, vertices[i + 2] + center.z) < depth * 0.02))
    expect(central.length).toBeLessThan(5)
    const plates = cells.filter(({ vertices, center }) => center.y < -height * 0.4 && vertices.every((_, i) => i % 3
      || Math.hypot(vertices[i] + center.x - axis, vertices[i + 2] + center.z) < depth * 0.45))
    expect(plates.length).toBeGreaterThan(3)
  })

it('rounds the broken mug handle', () => {
  const { definition, cells } = pattern('mug', 'flat')
  if (definition.representation !== 'rigid') return
  const { width, depth } = definition.dimensions
  const handle = cells.filter(({ center }) => center.x > depth - width / 2)
  expect(handle.length).toBeGreaterThan(3)
  for (const cell of handle) {
    const { position, normal } = curvedPiece(cell, 1, definition).attributes
    const triangle = new Triangle()
    const facet = new Vector3()
    const n = new Vector3()
    let rounded = 0
    for (let i = 0; i < cell.exteriorIndexCount; i++) {
      if (i % 3 === 0) triangle.setFromAttributeAndIndices(position, i, i + 1, i + 2).getNormal(facet)
      const along = n.fromBufferAttribute(normal, i).dot(facet)
      // Close to the facet, but turned towards its neighbours.
      expect(along).toBeGreaterThan(0.93)
      if (along < 0.9999) rounded++
    }
    expect(rounded).toBeGreaterThan(cell.exteriorIndexCount * 0.9)
  }
})

it.each(['glass', 'mug'] as const)('keeps chipped %s rims joined without adding triangles', id => {
  const { definition, cells } = pattern(id, 'flat')
  if (definition.representation !== 'rigid') throw Error('Expected a shell')
  const scale = id === 'mug' ? mugShardScale : fragmentHullScale
  if (id === 'mug') {
    expect(scale).toBeGreaterThan(fragmentHullScale)
    expect(scale).toBeLessThan(1)
  }
  let shared = 0
  let largest = 0
  for (const cell of cells) {
    const mesh = curvedPiece(cell, 1, definition)
    const { position, restPosition } = mesh.attributes
    expect(position.count).toBe(cell.indices.length)
    const skin = new Map<string, Vector3>()
    for (let i = 0; i < position.count; i++) {
      const rest = new Vector3().fromBufferAttribute(restPosition, i)
      const point = new Vector3().fromBufferAttribute(position, i).divideScalar(scale).add(cell.center)
      const key = rest.toArray().join()
      if (i < cell.exteriorIndexCount) skin.set(key, point)
      else if (skin.has(key)) {
        shared++
        largest = Math.max(largest, point.distanceTo(rest))
        if (!point.equals(skin.get(key)!)) throw Error('Open rim')
      }
    }
    mesh.dispose()
  }
  expect(shared).toBeGreaterThan(100)
  expect(largest).toBeGreaterThan(0.001)
  expect(largest).toBeLessThan(0.014)
})
