import { Vector3 } from 'three'

// One weight per triangle corner, measuring the fold across its opposite edge.
// Compare face normals so rotating a piece or its original curvature adds no damage.
export function foldDamage(rest: ArrayLike<number>, faces: ArrayLike<number>) {
  const weights = new Float32Array(faces.length)
  const normals = Array.from({ length: faces.length / 3 }, () => new Vector3())
  const a = new Vector3()
  const b = new Vector3()
  function measure(points: ArrayLike<number>) {
    for (let i = 0; i < faces.length; i += 3) {
      a.fromArray(points, faces[i] * 3)
      b.fromArray(points, faces[i + 1] * 3).sub(a)
      const normal = normals[i / 3].fromArray(points, faces[i + 2] * 3).sub(a)
      normal.crossVectors(b, normal).normalize()
    }
  }
  measure(rest)
  const edges = new Map<number, number>()
  const hinges: { i: number; j: number; left: Vector3; right: Vector3; initial: number }[] = []
  for (let i = 0; i < faces.length; i++) {
    const start = i - i % 3
    const u = faces[start + (i + 1) % 3]
    const v = faces[start + (i + 2) % 3]
    const key = Math.min(u, v) * rest.length + Math.max(u, v)
    const j = edges.get(key)
    if (j === undefined) edges.set(key, i)
    else {
      const left = normals[start / 3]
      const right = normals[Math.floor(j / 3)]
      hinges.push({ i, j, left, right, initial: left.dot(right) })
    }
  }
  return {
    weights,
    update(points: Float32Array) {
      measure(points)
      for (const { i, j, left, right, initial } of hinges) {
        const bend = initial - left.dot(right)
        weights[i] = weights[j] = Math.max(weights[i], bend - 0.18)
      }
    },
  }
}
