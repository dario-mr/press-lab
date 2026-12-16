import { BoxGeometry, IcosahedronGeometry, Vector3 } from 'three'
import type { WorkpieceDefinition } from './workpieceDefinitions'

export function volumeSurface({ geometry, dimensions }: Extract<WorkpieceDefinition, { representation: 'volumetric' }>) {
  return geometry.shape === 'sphere'
    ? new IcosahedronGeometry(geometry.radius, geometry.detail)
    : spongeSurface(dimensions)
}

function spongeSurface({ width, height, depth }: WorkpieceDefinition['dimensions']) {
  const mesh = new BoxGeometry(width, height, depth, 4, 4, 4)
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

export const bottleHeight = 1.24
// Widest diameter of the simulated shell.
export const bottleDiameter = 0.329
export const bottleSegments = 18
const bottleProfile = [
  [0, 0.28], [0.045, 0.311], [0.135, 0.32], [0.23, 0.305],
  [0.34, 0.317], [0.47, 0.302], [0.60, 0.312], [0.73, 0.302],
  [0.85, 0.315], [0.97, 0.26], [1.08, 0.165], [1.15, 0.106],
  [1.195, 0.106], [1.212, 0.118], [bottleHeight, 0.116],
]

export function bottleSurface() {
  const vertices: number[] = []
  const faces: number[] = []
  const segments = bottleSegments
  for (const [ring, [y, radius]] of bottleProfile.entries()) {
    for (let segment = 0; segment < segments; segment++) {
      const t = segment / segments * 2 * Math.PI
      const imperfection = ring < 10 ? 0.006 * Math.sin(3 * t + 0.8 * ring) : 0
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
const samplesPerTurn = 16
export const springWireSides = 6

export const springDiameter = 2 * (coilRadius + wireRadius)
export const springHeight = coilRise + Math.sqrt(3) * wireRadius

export function springSurface() {
  const vertices: number[] = []
  const faces: number[] = []
  const pitchEdges: number[] = []
  const sections = turns * samplesPerTurn
  const endTurns = 0.74
  const braceOffset = 3
  for (let section = 0; section <= sections; section++) {
    const turn = section / samplesPerTurn
    const t = turn * 2 * Math.PI
    // Ground ends give the spring a flat bearing surface at either end.
    const rise = Math.max(0, Math.min(1, (turn - endTurns) / (turns - 2 * endTurns))) * coilRise
    for (let side = 0; side < springWireSides; side++) {
      const angle = side / springWireSides * 2 * Math.PI
      const radius = coilRadius + wireRadius * Math.cos(angle)
      const y = rise + wireRadius * (Math.sqrt(3) / 2 + Math.sin(angle))
      vertices.push(radius * Math.cos(t), y, radius * Math.sin(t))
      const a = section * springWireSides + side
      if (section < sections) {
        const b = section * springWireSides + (side + 1) % springWireSides
        const c = a + springWireSides
        const d = b + springWireSides
        faces.push(a, b, c, b, d, c)
      }
    }
    // Springs between adjacent turns model the axial compliance of the coil.
    if (section >= samplesPerTurn) {
      const first = (section - samplesPerTurn) * springWireSides
      const second = section * springWireSides
      pitchEdges.push(first, second, first + springWireSides / 2, second + springWireSides / 2)
      // Diagonal links resist a turn sliding sideways relative to its neighbor.
      if (section + braceOffset <= sections) pitchEdges.push(first, second + braceOffset * springWireSides)
      pitchEdges.push(first, second - braceOffset * springWireSides)
    }
  }
  const last = sections * springWireSides
  for (let side = 1; side < springWireSides - 1; side++) {
    faces.push(0, side + 1, side, last, last + side, last + side + 1)
  }
  return { vertices, faces, pitchEdges }
}
