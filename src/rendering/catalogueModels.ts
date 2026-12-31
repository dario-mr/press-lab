import { BufferAttribute, BufferGeometry, Float32BufferAttribute, LatheGeometry, SphereGeometry, Vector2, Vector3 } from 'three'
import { ParametricGeometry } from 'three/addons/geometries/ParametricGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { lampInsert, screw } from './bulb'
import { crateModel } from './crate'
import { cubeGeometry } from './magneticBalls'
import { glassProfile, mugHandle, mugHandleNormal, profiles } from '../objects/catalogueSolids'
import { fragmentHullScale, type FragmentGeometry } from '../objects/cuboidFracture'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'

export function catalogueModel({ id, dimensions }: WorkpieceDefinition) {
  const { width, height, depth } = dimensions
  switch (id) {
    case 'magnets': return cubeGeometry(width)
    case 'melon': return new SphereGeometry(width / 2, 64, 40)
    case 'egg':
    case 'bulb':
    case 'mug': {
      const rings = profiles[id]
      const path = rings.map(([y, r]) => new Vector2(r * depth / 2, y * height))
      if (id === 'mug') path.unshift(new Vector2(0, -height / 2))
      if (id === 'mug') {
        for (const [y, , r] of rings.slice(0, -1).reverse()) {
          if (r > 0) path.push(new Vector2(r * depth / 2, y * height))
        }
        path.push(new Vector2(0, path.at(-1)!.y))
      }
      const body = new LatheGeometry(path, 64).translate((depth - width) / 2, 0, 0)
      if (id === 'egg') return body
      const attachment = id === 'bulb' ? screw(dimensions)
        : new ParametricGeometry((u, v, point) => mugHandle(dimensions, u, v, point), 48, 24)
      const mesh = mergeGeometries([body, attachment])
      body.dispose()
      attachment.dispose()
      return mesh
    }
    case 'glass': {
      const profile = [
        new Vector2(0, -0.479 * height),
        new Vector2(0.28 * width, -0.486 * height),
        new Vector2(0.4 * width, -0.5 * height),
        ...glassProfile.map(([y, r]) => new Vector2(r * width / 2, y * height)),
        ...glassProfile.filter(([, , r]) => r > 0).reverse().map(([y, , r]) => new Vector2(r * width / 2, y * height)),
        new Vector2(0.28 * width, -0.458 * height),
        new Vector2(0, -0.448 * height),
      ]
      return new LatheGeometry(profile, 96)
    }
    case 'crate': return crateModel(width)
  }
}

// A smooth displacement field leaves matching tears across opposing faces.
// Subdivide the longest edge first so neighbours split shared edges alike.
function tornFace(out: number[], a: Vector3, b: Vector3, c: Vector3) {
  const ab = a.distanceToSquared(b)
  const bc = b.distanceToSquared(c)
  const ca = c.distanceToSquared(a)
  if (Math.max(ab, bc, ca) > 0.045 ** 2) {
    if (bc > ab && bc >= ca) [a, b, c] = [b, c, a]
    else if (ca > ab && ca > bc) [a, b, c] = [c, a, b]
    const mid = a.clone().lerp(b, 0.5)
    tornFace(out, a, mid, c)
    tornFace(out, mid, b, c)
    return
  }
  for (const p of [a, b, c]) {
    const { x, y, z } = p
    const amplitude = 0.007 * Math.min(1, Math.max(0, (0.46 - p.length()) * 20))
    out.push(x + amplitude * Math.sin(53 * y + 23 * z),
      y + amplitude * Math.sin(56 * z - 38 * x), z + amplitude * Math.sin(42 * x + 47 * y))
  }
}

// A continuous field in the original shell's frame keeps both sides of
// each break together. Sliding along the wall bends the line of the break
// without opening holes between cut faces and glaze or adding triangles.
export function chipRims(positions: Float32Array, shape: string, { width, height, depth }: WorkpieceDefinition['dimensions']) {
  const strength = shape === 'mug' ? 0.016 : shape === 'egg' ? 0.012 : 0.008
  const axis = (depth - width) / 2
  // Intersecting triangular waves give the break short, angular kinks.
  const wave = (v: number) => 4 * Math.abs(v - Math.round(v)) - 1
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i] - axis, y = positions[i + 1], z = positions[i + 2]
    const turn = strength * (wave(15 * y + 6 * x) + 0.48 * wave(25 * z - 21 * y))
    positions[i] -= z * turn
    positions[i + 2] += x * turn
    // Fade out vertically at the lip and foot.
    positions[i + 1] += strength * Math.min(0.26, 9 * (height / 2 - Math.abs(y)))
      * (wave(14 * x + 10 * z) + 0.5 * wave(20 * z - 12 * x))
  }
}

export const mugShardScale = 0.985

export function curvedPiece(cell: FragmentGeometry, cap: number, definition: Extract<WorkpieceDefinition, { representation: 'rigid' }>) {
  const { geometry: shape, dimensions } = definition
  if (cell.bulbBase) return lampInsert(dimensions, cell).scale(fragmentHullScale, fragmentHullScale, fragmentHullScale)
  const melon = shape === 'sphere'
  const { indices, vertices, exteriorIndexCount, center } = cell
  const mesh = new BufferGeometry()
  const source: number[] = []
  const point = (index: number) => new Vector3().fromArray(vertices, indices[index] * 3).add(center)
  for (let i = 0; i < indices.length; i += 3) {
    if (melon && i >= exteriorIndexCount) tornFace(source, point(i), point(i + 1), point(i + 2))
    else for (let j = i; j < i + 3; j++) {
      const v = indices[j] * 3
      source.push(vertices[v] + center.x, vertices[v + 1] + center.y, vertices[v + 2] + center.z)
    }
  }
  const positions = new Float32Array(source)
  mesh.setAttribute('restPosition', new Float32BufferAttribute(positions, 3))
  const handle = shape === 'mug' && center.x > dimensions.depth - dimensions.width / 2
  if (!melon && !handle) chipRims(positions, shape, dimensions)
  mesh.setAttribute('position', new BufferAttribute(positions, 3))
  mesh.addGroup(0, exteriorIndexCount, 0)
  mesh.addGroup(exteriorIndexCount, positions.length / 3 - exteriorIndexCount, cap)
  mesh.computeVertexNormals()
  const normals = mesh.attributes.normal
  if (melon) {
    const normal = new Vector3()
    for (let i = 0; i < exteriorIndexCount; i++) {
      normal.fromArray(positions, i * 3).normalize()
      normals.setXYZ(i, normal.x, normal.y, normal.z)
    }
  }
  if (handle) {
    const normal = new Vector3()
    for (let i = 0; i < exteriorIndexCount; i++) {
      mugHandleNormal(dimensions, normal.fromArray(positions, i * 3))
      normals.setXYZ(i, normal.x, normal.y, normal.z)
    }
  } else if (shape === 'glass' || shape === 'lavalamp' || shape === 'egg' || shape === 'bulb' || shape === 'mug') {
    // Restore the lathe normals around each curved shard. Preserve the slope
    // of the shoulder and the distinction between inside, outside and cut.
    for (let i = 0; i < exteriorIndexCount; i++) {
      const x = positions[3 * i] + (dimensions.width - dimensions.depth) / 2, z = positions[3 * i + 2]
      const radius = Math.sqrt(x * x + z * z)
      if (!radius) continue
      const nx = normals.getX(i), nz = normals.getZ(i)
      const scale = Math.sign(x * nx + z * nz) * Math.sqrt(nx * nx + nz * nz) / radius
      normals.setXYZ(i, x * scale, normals.getY(i), z * scale)
    }
  }
  // The collision clearance would open broad gaps through the thin glazed
  // wall before the pieces have actually moved apart.
  const scale = shape === 'mug' ? mugShardScale : fragmentHullScale
  // One pass into the body frame. Translation and uniform clearance do not
  // change the normals, so avoid two full geometry transforms per shard.
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] = (positions[i] - center.x) * scale
    positions[i + 1] = (positions[i + 1] - center.y) * scale
    positions[i + 2] = (positions[i + 2] - center.z) * scale
  }
  return mesh
}
