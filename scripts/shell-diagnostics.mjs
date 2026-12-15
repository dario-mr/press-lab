import { Box3, Ray, Triangle, Vector3 } from 'three'
import { canWallEnd, canWallStart } from '../src/objects/AluminiumCan.mjs'

const minCreaseAngleCosine = Math.cos(Math.PI / 3)
const endpointTolerance = 0.0001

/**
 * Count sharp sidewall hinges and proper crossings between nonadjacent shell triangles.
 * Coplanar overlaps and contacts exactly on shared vertices or edges are excluded.
 * @param {Float32Array} positions
 * @param {Uint32Array} indices
 */
export function measureShell(positions, indices) {
  const vertices = Array.from({ length: positions.length / 3 },
    (_, index) => new Vector3().fromArray(positions, 3 * index))
  const faces = Array.from({ length: indices.length / 3 }, (_, face) => {
    const start = face * 3
    /** @type {[Vector3, Vector3, Vector3]} */
    const points = [vertices[indices[start]], vertices[indices[start + 1]], vertices[indices[start + 2]]]
    return {
      points,
      bounds: new Box3().setFromPoints(points),
      normal: new Triangle(...points).getNormal(new Vector3()),
      sidewall: start >= canWallStart && start < canWallEnd,
    }
  })
  const ray = new Ray()
  const hit = new Vector3()

  /** @param {[Vector3, Vector3, Vector3]} source @param {[Vector3, Vector3, Vector3]} target */
  function pierces(source, target) {
    for (let edge = 0; edge < 3; edge++) {
      const start = source[edge]
      const end = source[(edge + 1) % 3]
      ray.origin.copy(start)
      const length = ray.direction.subVectors(end, start).length()
      if (length <= 2 * endpointTolerance) continue
      ray.direction.divideScalar(length)
      if (ray.intersectTriangle(...target, false, hit)) {
        const distance = hit.distanceTo(start)
        if (distance > endpointTolerance && distance < length - endpointTolerance) return true
      }
    }
    return false
  }

  let creases = 0
  let crossings = 0
  for (let i = 0; i < faces.length; i++) {
    const a = faces[i]
    for (let j = i + 1; j < faces.length; j++) {
      const b = faces[j]
      if (!a.bounds.intersectsBox(b.bounds)) continue
      const sharedVertices = a.points.filter((vertex) => b.points.includes(vertex)).length
      if (sharedVertices === 2 && a.sidewall && b.sidewall && a.normal.dot(b.normal) < minCreaseAngleCosine) creases++
      if (sharedVertices === 0 && (pierces(a.points, b.points) || pierces(b.points, a.points))) crossings++
    }
  }
  return { creases, crossings }
}
