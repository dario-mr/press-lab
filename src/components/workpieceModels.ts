import { Box3, type BufferGeometry, Matrix4, Quaternion, Triangle, Vector3 } from 'three'
import { bottleSegments } from '../objects/catalogueGeometry'

export interface BottleCapRange {
  readonly start: number
  readonly count: number
}

function bindBottleCap(geometry: BufferGeometry, rest: ArrayLike<number>, { start, count }: BottleCapRange) {
  const { position, normal } = geometry.attributes
  const offsets = new Float32Array(count * 3)
  const normals = new Float32Array(count * 3)
  const lipStart = rest.length / 3 - 1 - bottleSegments
  const neckStart = lipStart - 5 * bottleSegments
  const center = new Vector3()
  const neck = new Vector3()
  const point = new Vector3()
  const x = new Vector3()
  const y = new Vector3()
  const z = new Vector3()
  const basis = new Matrix4()
  const orientation = new Quaternion()

  function average(input: ArrayLike<number>, ring: number, result: Vector3) {
    result.set(0, 0, 0)
    for (let i = 0; i < bottleSegments; i++) result.add(point.fromArray(input, (ring + i) * 3))
    result.divideScalar(bottleSegments)
  }

  function readNeck(input: ArrayLike<number>) {
    average(input, lipStart, center)
    average(input, neckStart, neck)
    y.subVectors(center, neck)
    x.fromArray(input, lipStart * 3).sub(point.fromArray(input, (lipStart + bottleSegments / 2) * 3))
    if (y.lengthSq() < 1e-10) return
    y.normalize()
    x.addScaledVector(y, -x.dot(y))
    if (x.lengthSq() < 1e-10) return
    x.normalize()
    z.crossVectors(x, y)
    orientation.setFromRotationMatrix(basis.makeBasis(x, y, z))
  }

  readNeck(rest)
  const inverse = orientation.clone().invert()
  for (let i = 0; i < count; i++) {
    point.fromBufferAttribute(position, start + i).sub(center).applyQuaternion(inverse).toArray(offsets, i * 3)
    point.fromBufferAttribute(normal, start + i).applyQuaternion(inverse).toArray(normals, i * 3)
  }

  return (input: Float32Array) => {
    readNeck(input)
    for (let i = 0; i < count; i++) {
      point.fromArray(offsets, i * 3).applyQuaternion(orientation).add(center)
      position.setXYZ(start + i, point.x, point.y, point.z)
      point.fromArray(normals, i * 3).applyQuaternion(orientation)
      normal.setXYZ(start + i, point.x, point.y, point.z)
    }
  }
}

interface CageFace {
  index: number
  offsets: readonly [number, number, number]
  triangle: Triangle
  bounds: Box3
  tangent: Vector3
  bitangent: Vector3
  normal: Vector3
}

type CageNode = { bounds: Box3 } & (
  { faces: CageFace[] } | { left: CageNode; right: CageNode }
)

function buildCageTree(faces: CageFace[]): CageNode {
  const bounds = new Box3()
  for (const face of faces) bounds.union(face.bounds)
  if (faces.length <= 8) return { bounds, faces }

  const size = bounds.getSize(new Vector3())
  const axis = size.x >= size.y && size.x >= size.z ? 'x' : size.y >= size.z ? 'y' : 'z'
  faces.sort((a, b) => a.bounds.min[axis] + a.bounds.max[axis] - b.bounds.min[axis] - b.bounds.max[axis])
  const middle = Math.floor(faces.length / 2)
  return { bounds, left: buildCageTree(faces.slice(0, middle)), right: buildCageTree(faces.slice(middle)) }
}

function updateCageFrame(face: CageFace, points: ArrayLike<number>) {
  const { triangle, offsets, tangent, normal, bitangent } = face
  triangle.a.fromArray(points, offsets[0])
  triangle.b.fromArray(points, offsets[1])
  triangle.c.fromArray(points, offsets[2])
  tangent.subVectors(triangle.b, triangle.a).normalize()
  triangle.getNormal(normal)
  bitangent.crossVectors(normal, tangent)
}

// Sharpen the highlights along newly folded edges. Subtract the original
// bend so the curved wall and rolled rim retain their authored normals.
function foldWeights(cage: CageFace[]) {
  type Edge = { face: CageFace; index: number }
  const edges = new Map<string, Edge>()
  const hinges: (Edge & { other: Edge; rest: number })[] = []
  const weights = new Float32Array(cage.length * 3)
  for (const face of cage) {
    for (let i = 0; i < 3; i++) {
      const a = face.offsets[(i + 1) % 3]
      const b = face.offsets[(i + 2) % 3]
      const key = a < b ? a + ':' + b : b + ':' + a
      const index = face.index * 3 + i
      const other = edges.get(key)
      if (!other) edges.set(key, { face, index })
      else hinges.push({ face, index, other, rest: face.normal.dot(other.face.normal) })
    }
  }
  return () => {
    for (const { face, index, other, rest } of hinges) {
      const bend = rest - face.normal.dot(other.face.normal)
      weights[index] = weights[other.index] = Math.min(0.85, Math.max(0, bend - 0.05))
    }
    return weights
  }
}

export function bindSurfaceDetail(
  geometry: BufferGeometry, vertices: ArrayLike<number>, faces: ArrayLike<number>,
  { cap, metal }: { cap?: BottleCapRange; metal?: boolean } = {},
) {
  const updateCap = cap && bindBottleCap(geometry, vertices, cap)
  const position = geometry.attributes.position
  const shadingNormals = geometry.attributes.normal
  const point = new Vector3()
  const closest = new Vector3()
  const projected = new Vector3()
  const coordinates = new Vector3()
  const shadingNormal = new Vector3()
  const cage: CageFace[] = []

  for (let i = 0; i < faces.length; i += 3) {
    const face: CageFace = {
      index: i / 3,
      offsets: [faces[i] * 3, faces[i + 1] * 3, faces[i + 2] * 3],
      triangle: new Triangle(),
      bounds: new Box3(),
      tangent: new Vector3(), bitangent: new Vector3(), normal: new Vector3(),
    }
    updateCageFrame(face, vertices)
    face.bounds.setFromPoints([face.triangle.a, face.triangle.b, face.triangle.c])
    cage.push(face)
  }

  const tree = buildCageTree(cage.slice())
  let nearest = cage[0]
  let nearestDistance = Infinity
  function visit(node: CageNode, distance: number) {
    if (distance ** 2 >= nearestDistance) return
    if ('faces' in node) {
      for (const face of node.faces) {
        face.triangle.closestPointToPoint(point, projected)
        const candidate = point.distanceToSquared(projected)
        if (candidate < nearestDistance) {
          nearest = face
          nearestDistance = candidate
          closest.copy(projected)
        }
      }
      return
    }
    const left = node.left.bounds.distanceToPoint(point)
    const right = node.right.bounds.distanceToPoint(point)
    if (left <= right) {
      visit(node.left, left)
      visit(node.right, right)
    } else {
      visit(node.right, right)
      visit(node.left, left)
    }
  }

  const folds = metal ? foldWeights(cage) : undefined

  // Pack the barycentric weights, local offset and local normal for each vertex.
  const faceIndices = new Int32Array(position.count).fill(-1)
  const anchors = new Float32Array(position.count * 9)
  for (let i = 0; i < position.count; i++) {
    if (cap && i >= cap.start && i < cap.start + cap.count) continue
    point.fromBufferAttribute(position, i)
    nearestDistance = Infinity
    visit(tree, 0)
    faceIndices[i] = nearest.index
    const { triangle, tangent, bitangent, normal } = nearest
    const offset = i * 9
    triangle.getBarycoord(closest, coordinates)!.toArray(anchors, offset)
    point.sub(closest)
    coordinates.set(point.dot(tangent), point.dot(bitangent), point.dot(normal)).toArray(anchors, offset + 3)
    shadingNormal.fromBufferAttribute(shadingNormals, i)
    coordinates.set(shadingNormal.dot(tangent), shadingNormal.dot(bitangent), shadingNormal.dot(normal))
      .toArray(anchors, offset + 6)
  }

  return {
    geometry,
    update(points: Float32Array) {
      for (const face of cage) updateCageFrame(face, points)
      const bends = folds?.()
      for (let i = 0; i < faceIndices.length; i++) {
        const faceIndex = faceIndices[i]
        if (faceIndex < 0) continue
        const { triangle, tangent, bitangent, normal } = cage[faceIndex]
        const offset = i * 9
        point.copy(triangle.a).multiplyScalar(anchors[offset])
          .addScaledVector(triangle.b, anchors[offset + 1]).addScaledVector(triangle.c, anchors[offset + 2])
          .addScaledVector(tangent, anchors[offset + 3]).addScaledVector(bitangent, anchors[offset + 4])
          .addScaledVector(normal, anchors[offset + 5])
        position.setXYZ(i, point.x, point.y, point.z)
        shadingNormal.copy(tangent).multiplyScalar(anchors[offset + 6]).addScaledVector(bitangent, anchors[offset + 7])
          .addScaledVector(normal, anchors[offset + 8])
        if (bends) {
          // Barycentric coordinate i vanishes on the opposite edge.
          let crease = 0
          for (let j = 0; j < 3; j++) {
            crease = Math.max(crease, bends[faceIndex * 3 + j] * (1 - 4 * anchors[offset + j]))
          }
          if (crease > 0) {
            const side = Math.sign(shadingNormal.dot(normal))
            shadingNormal.multiplyScalar(1 - crease).addScaledVector(normal, side * crease).normalize()
          }
        }
        shadingNormals.setXYZ(i, shadingNormal.x, shadingNormal.y, shadingNormal.z)
      }
      updateCap?.(points)
      position.needsUpdate = true
      shadingNormals.needsUpdate = true
      geometry.boundingBox = null
      geometry.boundingSphere = null
    },
  }
}
