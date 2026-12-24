import { BoxGeometry, BufferGeometry, Float32BufferAttribute, IcosahedronGeometry, Vector3 } from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import type { WorkpieceDefinition } from './workpieceDefinitions'

export function volumeSurface({ geometry, dimensions }: Extract<WorkpieceDefinition, { representation: 'volumetric' }>) {
  if (geometry.shape === 'shiba') return shibaSurface(dimensions)
  if (geometry.shape === 'sphere') {
    const sphere = new IcosahedronGeometry(geometry.radius, geometry.detail)
    sphere.deleteAttribute('normal')
    sphere.deleteAttribute('uv')
    return mergeVertices(sphere)
  }
  return geometry.shape === 'spring-cage' ? springCageSurface(dimensions) : spongeSurface(dimensions)
}

// Closed cross sections in the GLB's coordinates, from curled tail to nose.
// Broad, flat paw contacts support the toy while the belly stays off the bed.
function shibaSurface({ width, height, depth }: WorkpieceDefinition['dimensions']) {
  // Z, half width, bottom, top
  const sections = [
    [-3.84, 0.34, 3.28, 4.03], [-3.38, 0.78, 2.7, 4.38],
    [-3.12, 0.91, 0.03, 4.48], [-2.64, 1.02, 0, 4.39],
    [-2.42, 0.94, 0.08, 4.28], [-2.21, 0.88, 1.67, 4.15],
    [-1.66, 0.88, 1.7, 3.38], [-1.08, 0.93, 1.58, 3.65],
    [-0.82, 0.97, 1.38, 4.76], [-0.6, 1.01, 0, 5.03],
    [-0.22, 1.056, 0, 5.46], [0.06, 1.056, 0, 5.69],
    [0.29, 0.99, 1.7, 5.32], [0.71, 0.86, 2.26, 4.96],
    [1.01, 0.51, 3.23, 4.51], [1.507, 0.19, 3.97, 4.36],
  ]
  const ring = [[0.8, 0], [1, 0.32], [1, 0.7], [0.68, 1],
    [-0.68, 1], [-1, 0.7], [-1, 0.32], [-0.8, 0]]
  const positions: number[] = []
  const indices: number[] = []
  const n = ring.length
  sections.forEach(([z, radius, bottom, top], section) => {
    ring.forEach(([x, y], i) => {
      positions.push(x * radius * width / 2.112,
        ((bottom + y * (top - bottom)) / 5.69 - 0.5) * height,
        ((z + 3.84) / 5.347 - 0.5) * depth)
      if (!section) return
      const a = (section - 1) * n + i
      const b = (section - 1) * n + (i + 1) % n
      indices.push(a, b, a + n, b, b + n, a + n)
    })
  })
  const end = (sections.length - 1) * n
  for (let i = 1; i < n - 1; i++) indices.push(0, i + 1, i, end, end + i, end + i + 1)
  const faces = subdivide(positions, indices)
  const mesh = new BufferGeometry()
  mesh.setAttribute('position', new Float32BufferAttribute(positions, 3))
  mesh.setIndex(faces)
  return mesh
}

// Soft bodies only collide at skin vertices: a narrow head slips through a face wider than itself.
function subdivide(positions: number[], indices: number[]) {
  const midpoints = new Map<number, number>()
  const vertexCount = positions.length / 3
  const midpoint = (a: number, b: number) => {
    const key = Math.min(a, b) * vertexCount + Math.max(a, b)
    let index = midpoints.get(key)
    if (index === undefined) {
      index = positions.length / 3
      for (let axis = 0; axis < 3; axis++) positions.push((positions[a * 3 + axis] + positions[b * 3 + axis]) / 2)
      midpoints.set(key, index)
    }
    return index
  }
  const faces: number[] = []
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i], indices[i + 1], indices[i + 2]]
    const [ab, bc, ca] = [midpoint(a, b), midpoint(b, c), midpoint(c, a)]
    faces.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca)
  }
  return faces
}

function spongeSurface({ width, height, depth }: WorkpieceDefinition['dimensions']) {
  const mesh = new BoxGeometry(width, height, depth, 8, 8, 8)
  const radius = Math.min(width, height, depth) * 0.13
  const corner = new Vector3(width / 2 - radius, height / 2 - radius, depth / 2 - radius)
  const minimum = corner.clone().negate()
  const position = mesh.attributes.position
  const point = new Vector3()
  const inside = new Vector3()
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i)
    inside.copy(point).clamp(minimum, corner)
    point.sub(inside).setLength(radius).add(inside)
    position.setXYZ(i, point.x, point.y, point.z)
  }
  mesh.computeVertexNormals()
  return mesh
}

export const bottleHeight = 1.08
// Widest diameter of the simulated shell.
export const bottleDiameter = 0.44
export const bottleSegments = 18
const bottleProfile = [
  [0, 0.28], [0.05, 0.312], [0.12, 0.322], [0.2, 0.312],
  [0.3, 0.32], [0.41, 0.312], [0.51, 0.32], [0.6, 0.316],
  [0.7, 0.322], [0.8, 0.276], [0.87, 0.17], [0.93, 0.112],
  [0.99, 0.112], [1.01, 0.13], [bottleHeight, 0.128],
]

export function bottleSurface() {
  const vertices: number[] = []
  const faces: number[] = []
  const segments = bottleSegments
  for (const [ring, [y, radius]] of bottleProfile.entries()) {
    for (let segment = 0; segment < segments; segment++) {
      const t = segment / segments * 2 * Math.PI
      const imperfection = ring < 10 ? 0.004 * Math.sin(3 * t + 0.8 * ring) : 0
      const radialDistance = (radius + imperfection) * bottleDiameter / 0.652
      vertices.push(radialDistance * Math.cos(t), y, radialDistance * Math.sin(t))
      const a = ring * segments + segment
      const b = ring * segments + (segment + 1) % segments
      const c = a + segments
      const d = b + segments
      if (ring === bottleProfile.length - 1) continue
      if ((ring + segment) % 2 === 0) faces.push(a, c, b, b, c, d)
      else faces.push(a, c, d, a, d, b)
    }
  }

  // Close the base and leave the neck open, so the shell has no pressure constraint.
  const bottom = vertices.length / 3
  vertices.push(0, 0.036, 0)
  for (let segment = 0; segment < segments; segment++) {
    faces.push(bottom, segment, (segment + 1) % segments)
  }
  return { vertices, faces }
}

const coilRadius = 0.265
const wireRadius = 0.03
const coilRise = 0.76
const turns = 4
const endTurns = 0.74
const cageRadius = coilRadius + wireRadius
export const springCage = Object.freeze({ rings: 16, levels: 8 })

export const springDiameter = 2 * cageRadius
export const springHeight = coilRise + 2 * wireRadius

/**
 * The coil's wire centerline at rest, as cage coordinates: `around` in ring segments and `up` in
 * levels, plus the wire radius and the ratio of the coil radius to the cage radius.
 */
export function springCoil(samplesPerTurn: number) {
  const { rings, levels } = springCage
  const samples = Array.from({ length: turns * samplesPerTurn + 1 }, (_, sample) => {
    const turn = sample / samplesPerTurn
    // Ground ends give the spring a flat bearing surface at either end.
    const rise = Math.max(0, Math.min(1, (turn - endTurns) / (turns - 2 * endTurns))) * coilRise
    return { around: turn % 1 * rings, up: (wireRadius + rise) / springHeight * levels }
  })
  return { samples, wireRadius: wireRadius / cageRadius, inset: coilRadius / cageRadius }
}

/** Finds the simulated wall vertex at each level and ring from rest positions, as the solver renumbers them. */
export function springCageVertices(rest: Float32Array) {
  const { rings, levels } = springCage
  let minY = Infinity
  let maxY = -Infinity
  let x = 0
  let z = 0
  for (let i = 0; i < rest.length; i += 3) {
    minY = Math.min(minY, rest[i + 1])
    maxY = Math.max(maxY, rest[i + 1])
    x += rest[i]
    z += rest[i + 2]
  }
  x /= rest.length / 3
  z /= rest.length / 3
  const order = new Int32Array((levels + 1) * rings).fill(-1)
  for (let i = 0; i < rest.length / 3; i++) {
    const dx = rest[i * 3] - x
    const dz = rest[i * 3 + 2] - z
    if (Math.hypot(dx, dz) < (maxY - minY) / levels) continue // a cap center
    const level = Math.round((rest[i * 3 + 1] - minY) / (maxY - minY) * levels)
    const ring = Math.round(Math.atan2(dz, dx) / (2 * Math.PI) * rings + rings) % rings
    order[level * rings + ring] = i
  }
  if (order.includes(-1)) throw new Error('The spring cage is missing wall vertices')
  return order
}

/**
 * A solid cylinder that stands in for the coil in the simulation: it carries the contacts and the
 * axial stiffness, and the rendered wire is wound on its wall. Its tetrahedra cannot invert, so the
 * turns can never pass through each other.
 */
function springCageSurface({ width, height }: WorkpieceDefinition['dimensions']) {
  const { rings, levels } = springCage
  const vertices: number[] = []
  const faces: number[] = []
  for (let level = 0; level <= levels; level++) {
    for (let ring = 0; ring < rings; ring++) {
      const angle = ring / rings * 2 * Math.PI
      vertices.push(width / 2 * Math.cos(angle), (level / levels - 0.5) * height, width / 2 * Math.sin(angle))
      const a = level * rings + ring
      const b = level * rings + (ring + 1) % rings
      if (level < levels) faces.push(a, a + rings, b, b, a + rings, b + rings)
    }
  }
  const bottom = vertices.length / 3
  vertices.push(0, -height / 2, 0, 0, height / 2, 0)
  const top = levels * rings
  for (let ring = 0; ring < rings; ring++) {
    const next = (ring + 1) % rings
    faces.push(bottom, ring, next, bottom + 1, top + next, top + ring)
  }
  const mesh = new BufferGeometry()
  mesh.setAttribute('position', new Float32BufferAttribute(vertices, 3))
  mesh.setIndex(faces)
  return mesh
}
