import { foldDamage } from '../objects/foldDamage'
import { Box3, type BufferGeometry, Matrix4, Quaternion, Triangle, Vector3, Vector4 } from 'three'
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

export function bindSurfaceDetail(
  geometry: BufferGeometry, vertices: ArrayLike<number>, faces: ArrayLike<number>,
  { cap, metal, blend = metal, damage }: {
    cap?: BottleCapRange; metal?: boolean; blend?: boolean; damage?: Float32Array
  } = {},
) {
  // A finish that shows wear reads the fold under each point from here.
  const wear = geometry.attributes.wear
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
  // Polished metal and clear PET make even small jumps in the rotation of adjacent
  // solver triangles visible. Blend frames within a fraction of the object width
  // in rest space, so the two sides of a deep fold never pick each other up.
  const radiusSq = blend ? (tree.bounds.getSize(new Vector3()).x * 0.1) ** 2 : 0
  const candidates: CageFace[] = []
  const distances: number[] = []
  let nearestDistance = Infinity
  function visit(node: CageNode, distance: number) {
    if (distance ** 2 >= nearestDistance + radiusSq) return
    if ('faces' in node) {
      for (const face of node.faces) {
        face.triangle.closestPointToPoint(point, projected)
        const candidate = point.distanceToSquared(projected)
        if (candidate >= nearestDistance + radiusSq) continue
        nearestDistance = Math.min(nearestDistance, candidate)
        candidates.push(face)
        distances.push(candidate)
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

  const folds = metal && !damage ? foldDamage(vertices, faces) : undefined

  // Each anchor holds a face index, blend weight, barycentric coordinates,
  // local offset and local shading normal. Empty ranges belong to the cap.
  const ends = new Uint32Array(position.count)
  const data: number[] = []
  const stride = 11
  for (let i = 0; i < position.count; i++) {
    const start = data.length
    if (cap && i >= cap.start && i < cap.start + cap.count) {
      ends[i] = start
      continue
    }
    point.fromBufferAttribute(position, i)
    shadingNormal.fromBufferAttribute(shadingNormals, i)
    candidates.length = distances.length = 0
    nearestDistance = Infinity
    visit(tree, 0)
    let sum = 0
    for (let j = 0; j < candidates.length; j++) {
      const delta = distances[j] - nearestDistance
      if (delta > radiusSq) continue
      const weight = radiusSq ? (1 - delta / radiusSq) ** 3 : 1
      const { triangle, tangent, bitangent, normal, index } = candidates[j]
      triangle.closestPointToPoint(point, closest)
      triangle.getBarycoord(closest, coordinates)
      projected.subVectors(point, closest)
      data.push(index, weight, coordinates.x, coordinates.y, coordinates.z,
        projected.dot(tangent), projected.dot(bitangent), projected.dot(normal),
        shadingNormal.dot(tangent), shadingNormal.dot(bitangent), shadingNormal.dot(normal))
      sum += weight
    }
    for (let j = start; j < data.length; j += stride) data[j + 1] /= sum
    ends[i] = data.length
  }
  const anchors = new Float32Array(data)
  const blended = new Vector3()
  const blendedNormal = new Vector3()
  return {
    geometry,
    update(points: Float32Array) {
      for (const face of cage) updateCageFrame(face, points)
      folds?.update(points)
      const bends = damage ?? folds?.weights
      let k = 0
      for (let i = 0; i < ends.length; i++) {
        if (k === ends[i]) continue
        blended.set(0, 0, 0)
        blendedNormal.set(0, 0, 0)
        for (; k < ends[i]; k += stride) {
          const faceIndex = anchors[k]
          const weight = anchors[k + 1]
          const { triangle, tangent, bitangent, normal } = cage[faceIndex]
          point.copy(triangle.a).multiplyScalar(anchors[k + 2])
            .addScaledVector(triangle.b, anchors[k + 3]).addScaledVector(triangle.c, anchors[k + 4])
            .addScaledVector(tangent, anchors[k + 5]).addScaledVector(bitangent, anchors[k + 6])
            .addScaledVector(normal, anchors[k + 7])
          shadingNormal.copy(tangent).multiplyScalar(anchors[k + 8]).addScaledVector(bitangent, anchors[k + 9])
            .addScaledVector(normal, anchors[k + 10])
          if (bends) {
            let crease = 0
            for (let j = 0; j < 3; j++) {
              crease = Math.max(crease, bends[faceIndex * 3 + j] * (1 - 4 * anchors[k + 2 + j]))
            }
            wear?.setX(i, crease)
            if (crease > 0) {
              crease = Math.min(0.85, crease)
              // Only metal pinches inward. Folded board would be pushed through itself.
              if (metal) point.addScaledVector(normal, -0.055 * triangle.a.distanceTo(triangle.b) * crease)
              const side = Math.sign(shadingNormal.dot(normal))
              shadingNormal.multiplyScalar(1 - crease).addScaledVector(normal, side * crease)
            }
          }
          blended.addScaledVector(point, weight)
          blendedNormal.addScaledVector(shadingNormal, weight)
        }
        blendedNormal.normalize()
        position.setXYZ(i, blended.x, blended.y, blended.z)
        shadingNormals.setXYZ(i, blendedNormal.x, blendedNormal.y, blendedNormal.z)
      }
      updateCap?.(points)
      position.needsUpdate = true
      shadingNormals.needsUpdate = true
      if (wear) wear.needsUpdate = true
      geometry.boundingBox = null
      geometry.boundingSphere = null
    },
  }
}

// Unlike a thin shell, a solid toy has details deep inside the contact skin.
// Fit a local affine transform to the nearby cage vertices (weighted least
// squares). Precompute its weights so a moving fold cannot switch the face
// driving a vertex, and seams and overlapping parts deform together.
export function bindRubberToy(geometry: BufferGeometry, rest: Float32Array, radius: number) {
  const { position, normal } = geometry.attributes
  const point = new Vector3()
  const normalMatrix = new Matrix4()
  const offsets = Array.from({ length: rest.length / 3 }, () => new Vector4())
  const influences = new Float64Array(offsets.length)
  const weights: number[] = []
  const indices: number[] = []
  const ends = new Uint32Array(position.count)
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i)
    normalMatrix.elements.fill(0)
    for (let j = 0; j < offsets.length; j++) {
      const d = offsets[j].set((rest[j * 3] - point.x) / radius, (rest[j * 3 + 1] - point.y) / radius,
        (rest[j * 3 + 2] - point.z) / radius, 1)
      const weight = Math.exp(1 - d.lengthSq())
      influences[j] = weight
      if (weight < 1e-6) continue
      for (let col = 0; col < 4; col++) {
        const factor = weight * d.getComponent(col)
        for (let row = 0; row < 4; row++) normalMatrix.elements[col * 4 + row] += factor * d.getComponent(row)
      }
    }
    // The local origin represents the model vertex, so only column four matters.
    const inverse = normalMatrix.invert().elements
    for (let j = 0; j < offsets.length; j++) {
      if (influences[j] < 1e-6) continue
      const d = offsets[j]
      indices.push(j * 3)
      weights.push(influences[j] * (d.x * inverse[12] + d.y * inverse[13] + d.z * inverse[14] + inverse[15]))
    }
    ends[i] = weights.length
  }

  // A texture seam splits smooth vertices. Average their normals, or the seam shows as a crease.
  const twins = new Map<string, number[]>()
  for (let i = 0; normal && i < position.count; i++) {
    const key = [position, normal].flatMap(attribute =>
      [0, 1, 2].map(axis => Math.round(attribute.getComponent(i, axis) * 1e4))).join()
    const group = twins.get(key)
    if (group) group.push(i)
    else twins.set(key, [i])
  }
  const seams = [...twins.values()].filter(group => group.length > 1)

  return {
    geometry,
    update(points: Float32Array) {
      let k = 0
      for (let i = 0; i < position.count; i++) {
        let x = 0, y = 0, z = 0
        for (; k < ends[i]; k++) {
          const index = indices[k]
          x += points[index] * weights[k]
          y += points[index + 1] * weights[k]
          z += points[index + 2] * weights[k]
        }
        position.setXYZ(i, x, y, z)
      }
      position.needsUpdate = true
      geometry.computeVertexNormals()
      for (const group of seams) {
        point.set(0, 0, 0)
        for (const i of group) {
          point.x += normal.getX(i)
          point.y += normal.getY(i)
          point.z += normal.getZ(i)
        }
        point.normalize()
        for (const i of group) normal.setXYZ(i, point.x, point.y, point.z)
      }
      geometry.boundingBox = geometry.boundingSphere = null
    },
  }
}
