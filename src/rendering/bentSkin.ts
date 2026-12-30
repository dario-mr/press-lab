import { BatchedMesh, BufferGeometry, Mesh, Quaternion, Sphere, Vector3, type Material } from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'

/** Faces with their own colour or normal repeat a vertex. This finds the points that really differ, which are less than half as many. */
export function pointsOf(skin: BufferGeometry) {
  const { index, attributes: { position } } = mergeVertices(new BufferGeometry().setAttribute('position', skin.attributes.position))
  const [of, points] = [index!.array, position.array as Float32Array]
  const faces = Uint32Array.from(skin.index!.array, vertex => 3 * of[vertex])
  return { of, points, faces, normals: vertexNormals(points, faces) }
}

/** Area-weighted normals. Faces hold xyz offsets into points, not vertex numbers. */
export function vertexNormals(points: Float32Array, faces: Uint32Array) {
  const normals = smoothNormals(points, faces, new Float32Array(points.length))
  const normal = new Vector3()
  for (let i = 0; i < normals.length; i += 3) normal.fromArray(normals, i).normalize().toArray(normals, i)
  return normals
}

function smoothNormals(points: Float32Array, faces: Uint32Array, normals: Float32Array) {
  normals.fill(0)
  for (let i = 0; i < faces.length; i += 3) {
    const a = faces[i], b = faces[i + 1], c = faces[i + 2]
    const ux = points[b] - points[a], uy = points[b + 1] - points[a + 1], uz = points[b + 2] - points[a + 2]
    const vx = points[c] - points[a], vy = points[c + 1] - points[a + 1], vz = points[c + 2] - points[a + 2]
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx
    for (let j = 0; j < 3; j++) {
      const corner = faces[i + j]
      normals[corner] += x
      normals[corner + 1] += y
      normals[corner + 2] += z
    }
  }
  return normals
}

/** A mesh of a piece that bends, in the pose of its body. */
export function bentSkin(rest: BufferGeometry, material: Material | Material[], resting = pointsOf(rest)) {
  const mesh = new Mesh(rest.clone(), material)
  mesh.matrixAutoUpdate = false
  mesh.frustumCulled = false
  mesh.castShadow = mesh.receiveShadow = true
  mesh.visible = false
  return { mesh, rest, ...resting, moved: resting.points.slice(), turned: resting.normals.slice() }
}

const [p, n, before, after] = Array.from({ length: 4 }, () => new Vector3())
const turn = new Quaternion()

/** Moves every point of a skin. */
export function bend(
  { mesh: { geometry }, rest, of, points, faces, normals, moved, turned }: ReturnType<typeof bentSkin>,
  place: (point: Vector3, offset: number) => Vector3,
) {
  // Plain numbers, because the vector methods for attributes and arrays take five times as long here.
  let radiusSquared = 0
  for (let k = 0; k < moved.length; k += 3) {
    place(p.set(points[k], points[k + 1], points[k + 2]), k)
    radiusSquared = Math.max(radiusSquared, p.lengthSq())
    moved[k] = p.x
    moved[k + 1] = p.y
    moved[k + 2] = p.z
  }
  smoothNormals(moved, faces, turned)
  const { position, normal } = geometry.attributes
  const own = rest.attributes.normal.array
  for (let i = 0, k = 0; i < of.length; i++, k += 3) {
    const from = 3 * of[i]
    // Turn the authored normal by the shortest rotation from the resting
    // surface normal to the bent one. Scale both quaternion components by
    // the face normal length to avoid a second normalization per vertex.
    const ax = normals[from], ay = normals[from + 1], az = normals[from + 2]
    const bx = turned[from], by = turned[from + 1], bz = turned[from + 2]
    const length = Math.sqrt(bx * bx + by * by + bz * bz)
    const w = length + ax * bx + ay * by + az * bz
    const nx = own[k], ny = own[k + 1], nz = own[k + 2]
    if (w <= 1e-8 * length) {
      // A collapsed or flipped triangle has no unique rotation axis.
      turn.setFromUnitVectors(before.set(ax, ay, az), after.set(bx, by, bz).normalize())
      n.set(nx, ny, nz).applyQuaternion(turn)
    } else {
      const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx
      const scale = 2 / (x * x + y * y + z * z + w * w)
      const tx = (y * nz - z * ny) * scale
      const ty = (z * nx - x * nz) * scale
      const tz = (x * ny - y * nx) * scale
      n.set(nx + w * tx + y * tz - z * ty, ny + w * ty + z * tx - x * tz, nz + w * tz + x * ty - y * tx)
    }
    position.array[k] = moved[from]
    position.array[k + 1] = moved[from + 1]
    position.array[k + 2] = moved[from + 2]
    normal.array[k] = n.x
    normal.array[k + 1] = n.y
    normal.array[k + 2] = n.z
  }
  position.needsUpdate = normal.needsUpdate = true
  // The fragment origin is fixed. A conservative sphere here saves two scans of the expanded vertices.
  geometry.boundingSphere ??= new Sphere()
  geometry.boundingSphere.center.set(0, 0, 0)
  geometry.boundingSphere.radius = Math.sqrt(radiusSquared)
}

/** One draw for all fragments sharing a finish. Instance IDs follow the model order. */
export function batchPieces(pieces: readonly BufferGeometry[], material: Material) {
  const mesh = new BatchedMesh(pieces.length, pieces.reduce((sum, piece) => sum + piece.attributes.position.count, 0),
    pieces.reduce((sum, { index }) => sum + (index?.count ?? 0), 0), material)
  mesh.castShadow = mesh.receiveShadow = true
  mesh.frustumCulled = false
  for (const piece of pieces) mesh.setVisibleAt(mesh.addInstance(mesh.addGeometry(piece)), false)
  return mesh
}
