import { Box3, BufferGeometry, Float32BufferAttribute, Plane, PlaneGeometry, Uint8BufferAttribute, Vector3 } from 'three'
import { expect, it } from 'vitest'
import { clipGeometry, TriangleBlocks } from '../src/rendering/clipGeometry'

it('interpolates normalized attributes across successive cuts and triangulates the remaining polygon', () => {
  const mesh = new BufferGeometry()
  mesh.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 4, 0, 0, 0, 4, 0], 3))
  mesh.setAttribute('color', new Uint8BufferAttribute([0, 0, 255, 0, 0, 255], 2, true))
  mesh.setIndex([0, 1, 2])
  const cut = clipGeometry(mesh, [
    new Plane(new Vector3(1, 0, 0), -1),
    new Plane(new Vector3(0, 1, 0), -2),
  ])
  expect([...cut.attributes.position.array]).toEqual([
    0, 0, 0, 1, 0, 0, 1, 2, 0,
    0, 0, 0, 1, 2, 0, 0, 2, 0,
  ])
  expect([...cut.attributes.color.array]).toEqual([0, 0, 0.25, 0, 0.25, 0.5, 0, 0, 0.25, 0.5, 0, 0.5])
})

it('preserves material ranges and vertex data when skipping and copying blocks across group boundaries', () => {
  const mesh = new PlaneGeometry(4, 4, 19, 21).toNonIndexed()
  const count = mesh.attributes.position.count
  mesh.addGroup(0, 117, 5)
  mesh.addGroup(117, count - 123, 2)
  mesh.addGroup(count - 6, 6, 7)
  const blocks = new TriangleBlocks(mesh)
  const planes = [new Plane(new Vector3(-1, 1, 0), -0.3)]
  const bounds = new Box3(new Vector3(-1, -1, -1), new Vector3(2, 2, 1))
  for (const box of [undefined, bounds]) {
    const expected = clipGeometry(mesh, planes, box)
    const actual = clipGeometry(mesh, planes, box, blocks)
    expect(actual.groups).toEqual(expected.groups)
    for (const [name, attribute] of Object.entries(expected.attributes)) {
      expect(actual.attributes[name].array).toEqual(attribute.array)
    }
  }

  // A whole laptop panel selects a subset of the cached model's groups.
  mesh.groups = mesh.groups.slice(1)
  const panel = clipGeometry(mesh, [], undefined, blocks)
  expect(panel.groups).toEqual([
    { start: 0, count: count - 123, materialIndex: 2 },
    { start: count - 123, count: 6, materialIndex: 7 },
  ])
  expect(panel.attributes.position.array).toEqual(mesh.attributes.position.array.slice(117 * 3))
})
