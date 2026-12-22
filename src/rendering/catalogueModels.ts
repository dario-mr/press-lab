import { BufferGeometry, Float32BufferAttribute, LatheGeometry, SphereGeometry, Vector2, Vector3 } from 'three'
import { ParametricGeometry } from 'three/addons/geometries/ParametricGeometry.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { lampInsert, screw } from './bulb'
import { cubeGeometry } from './magneticBalls'
import { appleRings, crateBoards, glassProfile, mugHandle, profiles } from '../objects/catalogueSolids'
import { fragmentHullScale, type FragmentGeometry } from '../objects/cuboidFracture'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'

export function catalogueModel({ id, dimensions }: WorkpieceDefinition) {
  const { width, height, depth } = dimensions
  switch (id) {
    case 'magnets': return cubeGeometry(width)
    case 'apple': {
      const rings = appleRings(dimensions)
      const n = rings[0].length
      // Continue the recessed crown into a short, bent stalk.
      for (const [y, x, r] of [[0.35, -0.042, 0.013], [0.47, -0.075, 0.014], [0.497, -0.087, 0.017], [0.5, -0.088, 0.012]]) {
        rings.push(Array.from({ length: n }, (_, j) => {
          const a = 2 * Math.PI * j / n
          return new Vector3(width * (x + r * Math.cos(a)), height * y, depth * r * Math.sin(a))
        }))
      }
      const indices = []
      for (let i = 0; i < rings.length - 1; i++) {
        for (let j = 0; j < n; j++) {
          const a = i * n + j
          const b = i * n + (j + 1) % n
          indices.push(a, a + n, b + n, a, b + n, b)
        }
      }
      const top = n * (rings.length - 1)
      for (let j = 1; j < n - 1; j++) indices.push(0, j, j + 1, top, top + j + 1, top + j)
      const mesh = new BufferGeometry()
      mesh.setAttribute('position', new Float32BufferAttribute(rings.flatMap(row => row.flatMap(v => v.toArray())), 3))
      mesh.setIndex(indices)
      mesh.computeVertexNormals()
      return mesh
    }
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
    case 'crate': {
      const boards = crateBoards(dimensions).map(board => {
        const { x, y, z } = board.center
        return new RoundedBoxGeometry(board.width, board.height, board.depth, 1, height * 0.008).translate(x, y, z)
      })
      const mesh = mergeGeometries(boards)
      for (const board of boards) board.dispose()
      return mesh
    }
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

export function curvedPiece(cell: FragmentGeometry, cap: number, definition: Extract<WorkpieceDefinition, { representation: 'rigid' }>) {
  const { geometry: shape, dimensions } = definition
  if (cell.bulbBase) return lampInsert(dimensions, cell).scale(fragmentHullScale, fragmentHullScale, fragmentHullScale)
  const melon = shape === 'sphere'
  const { indices, vertices, exteriorIndexCount, center } = cell
  const mesh = new BufferGeometry()
  const positions: number[] = []
  const point = (index: number) => new Vector3().fromArray(vertices, indices[index] * 3).add(center)
  for (let i = 0; i < indices.length; i += 3) {
    if (melon && i >= exteriorIndexCount) tornFace(positions, point(i), point(i + 1), point(i + 2))
    else for (let j = i; j < i + 3; j++) {
      const p = point(j)
      positions.push(p.x, p.y, p.z)
    }
  }
  mesh.setAttribute('position', new Float32BufferAttribute(positions, 3))
  mesh.setAttribute('restPosition', mesh.attributes.position.clone())
  mesh.addGroup(0, exteriorIndexCount, 0)
  mesh.addGroup(exteriorIndexCount, positions.length / 3 - exteriorIndexCount, cap)
  mesh.computeVertexNormals()
  if (melon) {
    const normal = new Vector3()
    for (let i = 0; i < exteriorIndexCount; i++) {
      normal.fromArray(positions, i * 3).normalize()
      mesh.attributes.normal.setXYZ(i, normal.x, normal.y, normal.z)
    }
  }
  if (shape === 'glass' || shape === 'egg' || shape === 'bulb' || shape === 'mug') {
    // Restore the lathe normals around each curved shard. Preserve the slope
    // of the shoulder and the distinction between inside, outside and cut.
    const normals = mesh.attributes.normal
    for (let i = 0; i < exteriorIndexCount; i++) {
      const x = positions[3 * i] + (dimensions.width - dimensions.depth) / 2, z = positions[3 * i + 2]
      if (shape === 'mug' && cell.center.x > dimensions.depth - dimensions.width / 2) continue
      const radius = Math.hypot(x, z)
      if (!radius) continue
      const nx = normals.getX(i), nz = normals.getZ(i)
      const scale = Math.sign(x * nx + z * nz) * Math.hypot(nx, nz) / radius
      normals.setXYZ(i, x * scale, normals.getY(i), z * scale)
    }
  }
  return mesh.translate(-center.x, -center.y, -center.z).scale(fragmentHullScale, fragmentHullScale, fragmentHullScale)
}
