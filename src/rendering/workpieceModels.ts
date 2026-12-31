import { foldDamage } from '../objects/foldDamage'
import { Box3, type BufferGeometry, Matrix4, Quaternion, Triangle, Vector3, Vector4 } from 'three'
import { findSeams, joinSeams } from './seams'
import { bottleCapRings, springTurnPoints } from '../objects/catalogueGeometry'

export interface BottleCapRange {
  readonly start: number
  readonly count: number
}

function bindBottleCap(geometry: BufferGeometry, rest: ArrayLike<number>, { start, count }: BottleCapRange) {
  const { position, normal } = geometry.attributes
  const offsets = new Float32Array(count * 3)
  const normals = new Float32Array(count * 3)
  const { segments, lipStart, neckStart } = bottleCapRings(rest.length / 3)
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
    for (let i = 0; i < segments; i++) result.add(point.fromArray(input, (ring + i) * 3))
    result.divideScalar(segments)
  }

  function readNeck(input: ArrayLike<number>) {
    average(input, lipStart, center)
    average(input, neckStart, neck)
    y.subVectors(center, neck)
    x.fromArray(input, lipStart * 3).sub(point.fromArray(input, (lipStart + segments / 2) * 3))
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
  { cap, rigid, metal, blend = metal, blendWidth = metal ? 0.04 : 0.1, damage }: {
    cap?: BottleCapRange; rigid?: ReadonlySet<number>; metal?: boolean; blend?: boolean; blendWidth?: number; damage?: Float32Array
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
  // Narrow the transition on aluminium so neighbouring facets reflect
  // different parts of the room on either side of a crease.
  const radiusSq = blend ? (tree.bounds.getSize(new Vector3()).x * blendWidth) ** 2 : 0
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
  // local offset and local shading normal. Empty ranges belong to the cap or to rigid points,
  // which the caller places.
  const ends = new Uint32Array(position.count)
  const data: number[] = []
  const stride = 11
  for (let i = 0; i < position.count; i++) {
    const start = data.length
    if (rigid?.has(i) || (cap && i >= cap.start && i < cap.start + cap.count)) {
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
  // Each face's three corners, then its tangent, bitangent and normal.
  const frames = new Float64Array(cage.length * 18)
  return {
    geometry,
    update(points: Float32Array) {
      for (const face of cage) {
        updateCageFrame(face, points)
        const { triangle, tangent, bitangent, normal, index } = face
        const axes = [triangle.a, triangle.b, triangle.c, tangent, bitangent, normal]
        for (let j = 0; j < 6; j++) axes[j].toArray(frames, index * 18 + j * 3)
      }
      folds?.update(points)
      const bends = damage ?? folds?.weights
      let k = 0
      // Plain numbers, since vector objects make this loop several times slower.
      for (let i = 0; i < ends.length; i++) {
        if (k === ends[i]) continue
        let px = 0, py = 0, pz = 0, nx = 0, ny = 0, nz = 0, worn = 0
        for (; k < ends[i]; k += stride) {
          const face = anchors[k] * 18
          const weight = anchors[k + 1]
          let x = 0, y = 0, z = 0, sx = 0, sy = 0, sz = 0
          for (let j = 0; j < 6; j++) {
            const axis = face + j * 3
            const offset = anchors[k + 2 + j]
            x += frames[axis] * offset
            y += frames[axis + 1] * offset
            z += frames[axis + 2] * offset
            if (j < 3) continue
            const shade = anchors[k + 5 + j]
            sx += frames[axis] * shade
            sy += frames[axis + 1] * shade
            sz += frames[axis + 2] * shade
          }
          if (bends) {
            let crease = 0
            for (let j = 0; j < 3; j++) {
              crease = Math.max(crease, bends[anchors[k] * 3 + j] * (1 - 4 * anchors[k + 2 + j]))
            }
            worn += weight * crease
            if (crease > 0) {
              crease = metal ? Math.min(1, crease * 1.6) : Math.min(0.85, crease)
              const fx = frames[face + 15], fy = frames[face + 16], fz = frames[face + 17]
              // Only metal pinches inward. Folded board would be pushed through itself.
              if (metal) {
                const { a, b } = cage[anchors[k]].triangle
                const pinch = 0.055 * a.distanceTo(b) * crease
                x -= fx * pinch
                y -= fy * pinch
                z -= fz * pinch
              }
              const side = Math.sign(sx * fx + sy * fy + sz * fz) * crease
              sx += fx * side - sx * crease
              sy += fy * side - sy * crease
              sz += fz * side - sz * crease
            }
          }
          px += x * weight
          py += y * weight
          pz += z * weight
          nx += sx * weight
          ny += sy * weight
          nz += sz * weight
        }
        const length = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1
        wear?.setX(i, worn)
        position.setXYZ(i, px, py, pz)
        shadingNormals.setXYZ(i, nx / length, ny / length, nz / length)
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
export function bindRubberToy(geometry: BufferGeometry, rest: Float32Array, height: number, toy: 'shiba' | 'ball') {
  // The Shiba's fit fades smoothly to zero at 1.8 blend radii. Distant parts of
  // the toy then cost nothing during deformation, even with four models moving.
  const radius = height * (toy === 'shiba' ? 0.19 * 1.8 : 0.17)
  const { position } = geometry.attributes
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
      const squared = d.lengthSq() - 1
      const weight = toy === 'shiba' ? Math.max(0, 1 - squared) ** 3 : Math.exp(-squared)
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

  return bindWeightedSurface(geometry, indices, weights, ends)
}

// The six clay sheets alone have over 23,000 triangles. Accumulate their
// area-weighted normals directly into packed buffers during deformation.
function updateNormals(geometry: BufferGeometry) {
  const { position, normal } = geometry.attributes
  const indices = geometry.index?.array
  if (!indices || !normal || position.itemSize !== 3 || normal.itemSize !== 3
    || 'isInterleavedBufferAttribute' in position || 'isInterleavedBufferAttribute' in normal
    || !(position.array instanceof Float32Array) || !(normal.array instanceof Float32Array)) {
    geometry.computeVertexNormals()
    return
  }
  const p = position.array
  const n = normal.array
  n.fill(0)
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3
    const ux = p[c] - p[b], uy = p[c + 1] - p[b + 1], uz = p[c + 2] - p[b + 2]
    const vx = p[a] - p[b], vy = p[a + 1] - p[b + 1], vz = p[a + 2] - p[b + 2]
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx
    for (let j = i; j < i + 3; j++) {
      const offset = indices[j] * 3
      n[offset] += x
      n[offset + 1] += y
      n[offset + 2] += z
    }
  }
  geometry.normalizeNormals()
  normal.needsUpdate = true
}

/** Each model vertex follows a fixed range of weighted offsets into the collision skin. */
export function bindWeightedSurface(geometry: BufferGeometry, indices: number[], weights: number[], ends: Uint32Array) {
  const { position } = geometry.attributes
  const seams = findSeams(geometry)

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
      updateNormals(geometry)
      joinSeams(geometry, seams)
      geometry.boundingBox = geometry.boundingSphere = null
    },
  }
}

/**
 * Carries a coiled wire along its simulated centreline. The model's `_turn` attribute places each
 * vertex along the wire, and the middle of the surrounding turn tells which side of it faces in.
 */
export function bindWire(geometry: BufferGeometry, rest: Float32Array) {
  const { position, normal, _turn: turn } = geometry.attributes
  const last = rest.length / 3 - 1
  const rings = new Map<number, Matrix4>()
  for (let i = 0; i < turn.count; i++) rings.set(turn.getX(i), new Matrix4())
  const [a, b, c, d, point, tangent, outward, upward] = Array.from({ length: 8 }, () => new Vector3())
  const sums = new Float64Array(rest.length)

  function read(points: Float32Array, i: number, target: Vector3) {
    if (i < 0) return target.fromArray(points, 0).multiplyScalar(2).sub(point.fromArray(points, 3))
    if (i > last) return target.fromArray(points, last * 3).multiplyScalar(2).sub(point.fromArray(points, last * 3 - 3))
    return target.fromArray(points, i * 3)
  }

  /** Points summed along the wire, up to `at`. */
  function sum(at: number, axis: number) {
    const i = Math.min(last - 1, Math.floor(at))
    return sums[i * 3 + axis] + (at - i) * (sums[i * 3 + 3 + axis] - sums[i * 3 + axis])
  }

  function follow(points: Float32Array) {
    for (let i = 3; i < points.length; i++) sums[i] = sums[i - 3] + (points[i] + points[i - 3]) / 2
    for (const [turns, frame] of rings) {
      // A Catmull-Rom curve through the points.
      const at = Math.min(last, turns * springTurnPoints)
      const i = Math.min(last - 1, Math.floor(at))
      const u = at - i
      read(points, i - 1, a)
      read(points, i, b)
      read(points, i + 1, c)
      read(points, i + 2, d)
      const start = Math.min(last - springTurnPoints, Math.max(0, at - springTurnPoints / 2))
      for (let axis = 0; axis < 3; axis++) {
        const [p, q, r, s] = [a, b, c, d].map(v => v.getComponent(axis))
        const [x, y, z] = [r - p, 2 * p - 5 * q + 4 * r - s, 3 * (q - r) + s - p]
        const value = q + u * (x + u * (y + u * z)) / 2
        point.setComponent(axis, value)
        tangent.setComponent(axis, x + u * (2 * y + 3 * u * z))
        outward.setComponent(axis, value - (sum(start + springTurnPoints, axis) - sum(start, axis)) / springTurnPoints)
      }
      tangent.normalize()
      outward.addScaledVector(tangent, -outward.dot(tangent)).normalize()
      upward.crossVectors(tangent, outward)
      frame.makeBasis(outward, upward, tangent).setPosition(point)
    }
  }

  follow(rest)
  const frames: Matrix4[] = []
  const offsets = new Float32Array(position.count * 3)
  const directions = new Float32Array(position.count * 3)
  const inverse = new Matrix4()
  for (let i = 0; i < position.count; i++) {
    frames.push(rings.get(turn.getX(i))!)
    inverse.copy(frames[i]).invert()
    point.fromBufferAttribute(position, i).applyMatrix4(inverse).toArray(offsets, i * 3)
    point.fromBufferAttribute(normal, i).transformDirection(inverse).toArray(directions, i * 3)
  }

  return {
    geometry,
    update(points: Float32Array) {
      follow(points)
      for (const [i, frame] of frames.entries()) {
        point.fromArray(offsets, i * 3).applyMatrix4(frame)
        position.setXYZ(i, point.x, point.y, point.z)
        point.fromArray(directions, i * 3).transformDirection(frame)
        normal.setXYZ(i, point.x, point.y, point.z)
      }
      position.needsUpdate = normal.needsUpdate = true
      geometry.boundingBox = geometry.boundingSphere = null
    },
  }
}
