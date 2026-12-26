import { BoxGeometry, BufferGeometry, Float32BufferAttribute, IcosahedronGeometry, MathUtils } from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import type { WorkpieceDefinition } from './workpieceDefinitions'

export const claySegments = [10, 6, 8] as const

export function volumeSurface({ geometry, dimensions }: Extract<WorkpieceDefinition, { representation: 'volumetric' }>) {
  if (geometry.shape === 'block') return new BoxGeometry(dimensions.width, dimensions.height, dimensions.depth, ...claySegments)
  if (geometry.shape === 'shiba') return shibaSurface(dimensions)
  const sphere = new IcosahedronGeometry(geometry.radius, geometry.detail)
  sphere.deleteAttribute('normal')
  sphere.deleteAttribute('uv')
  return mergeVertices(sphere)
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

// Keep the shoulder, cap and base on the lighter cage too.
const compactBottleSegments = 8
const compactBottleProfile = [0, 2, 4, 5, 6, 8, 9, 10, 12, 14].map(i => bottleProfile[i])

export const compactBottle = {
  vertexCount: compactBottleProfile.length * compactBottleSegments + 1,
  geometry: () => bottleSurface(true),
}

/** Both cages keep the shoulder ring and finish with the lip, then one base vertex. */
export function bottleCapRings(vertexCount: number) {
  const compact = vertexCount === compactBottle.vertexCount
  const segments = compact ? compactBottleSegments : bottleSegments
  return { segments, lipStart: vertexCount - 1 - segments, neckStart: (compact ? 6 : 9) * segments }
}

export function bottleSurface(compact = false) {
  const vertices: number[] = []
  const faces: number[] = []
  const segments = compact ? compactBottleSegments : bottleSegments
  const rings = compact ? compactBottleProfile : bottleProfile
  for (const [ring, [y, radius]] of rings.entries()) {
    for (let segment = 0; segment < segments; segment++) {
      const t = segment / segments * 2 * Math.PI
      const imperfection = ring < (compact ? 7 : 10) ? 0.004 * Math.sin(3 * t + 0.8 * ring) : 0
      const radialDistance = (radius + imperfection) * bottleDiameter / 0.652
      vertices.push(radialDistance * Math.cos(t), y, radialDistance * Math.sin(t))
      const a = ring * segments + segment
      const b = ring * segments + (segment + 1) % segments
      const c = a + segments
      const d = b + segments
      if (ring === rings.length - 1) continue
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

export const springSize = Object.freeze({ width: 0.66, height: 1.1, depth: 0.66 })
export const springWire = 0.105
/** Simulated points in a full turn of the coil. */
export const springTurnPoints = 12
const springTurns = 5.25

/**
 * The centreline of the spring's wire, from a level foot up an even pitch to a level crown.
 * The crown is one wire narrower, so its end slides back out of the turn below after a press. Any longer, and it
 * would rest inside that turn.
 */
export function springCoil(pointsPerTurn = springTurnPoints) {
  const { width, height } = springSize
  const crown = springTurns - 0.55
  const steps = 480
  const climb = [0]
  for (let i = 0; i < springTurns * steps; i++) {
    const turn = (i + 0.5) / steps
    climb.push(climb[i] + MathUtils.smoothstep(turn, 0.5, 0.7) * (1 - MathUtils.smoothstep(turn, crown - 0.35, crown)))
  }
  const rise = (height - springWire) / climb.at(-1)!
  return Array.from({ length: springTurns * pointsPerTurn + 1 }, (_, i) => {
    const turn = i / pointsPerTurn
    const radius = (width - springWire) / 2 - springWire * MathUtils.smoothstep(turn, crown - 0.42, crown)
    const angle = 2 * Math.PI * turn
    return [radius * Math.cos(angle), springWire / 2 + rise * climb[Math.round(turn * steps)], radius * Math.sin(angle)]
  }).flat()
}
