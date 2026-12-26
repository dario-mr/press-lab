import { Vector3, type BufferGeometry } from 'three'

/**
 * Drops triangles without area, left where points of a mesh coincide. They have no normal, and a single pixel
 * of one can blacken a block of the bed's reflection.
 */
export function dropFlatTriangles(geometry: BufferGeometry) {
  const { position } = geometry.attributes
  const { array } = geometry.index!
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()]
  const kept: number[] = []
  for (let i = 0; i < array.length; i += 3) {
    a.fromBufferAttribute(position, array[i])
    b.fromBufferAttribute(position, array[i + 1]).sub(a)
    c.fromBufferAttribute(position, array[i + 2]).sub(a)
    if (b.cross(c).lengthSq() > 1e-16) kept.push(array[i], array[i + 1], array[i + 2])
  }
  return geometry.setIndex(kept)
}
