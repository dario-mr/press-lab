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

export function curvedPiece(cell: FragmentGeometry, cap: number, definition: Extract<WorkpieceDefinition, { representation: 'rigid' }>) {
  const { geometry: shape, dimensions } = definition
  if (cell.bulbBase) return lampInsert(dimensions, cell).scale(fragmentHullScale, fragmentHullScale, fragmentHullScale)
  const { indices, vertices, exteriorIndexCount, center } = cell
  const mesh = new BufferGeometry()
  const positions = new Float32Array(indices.length * 3)
  indices.forEach((index, i) => {
    positions[3 * i] = vertices[3 * index] + center.x
    positions[3 * i + 1] = vertices[3 * index + 1] + center.y
    positions[3 * i + 2] = vertices[3 * index + 2] + center.z
  })
  mesh.setAttribute('restPosition', new Float32BufferAttribute(positions, 3))
  const handle = shape === 'mug' && center.x > dimensions.depth - dimensions.width / 2
  if (!handle) chipRims(positions, shape, dimensions)
  mesh.setAttribute('position', new BufferAttribute(positions, 3))
  mesh.addGroup(0, exteriorIndexCount, 0)
  mesh.addGroup(exteriorIndexCount, positions.length / 3 - exteriorIndexCount, cap)
  mesh.computeVertexNormals()
  const normals = mesh.attributes.normal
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
  // One pass into the body frame. Translation and uniform clearance do not
  // change the normals, so avoid two full geometry transforms per shard.
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] = (positions[i] - center.x) * fragmentHullScale
    positions[i + 1] = (positions[i + 1] - center.y) * fragmentHullScale
    positions[i + 2] = (positions[i + 2] - center.z) * fragmentHullScale
  }
  return mesh
}
