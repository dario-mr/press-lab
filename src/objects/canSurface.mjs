export const canHeight = 1.06
export const canDiameter = 0.58
export const canSegments = 20
const wallStart = 2
const wallEnd = 9

// The first and last rings meet shallow caps. All rings are part of the same thin shell.
const profile = [
  [0, 0.289], [0.036, 0.335], [0.1, 0.356], [0.23, 0.356], [0.36, 0.356],
  [0.49, 0.356], [0.62, 0.356], [0.75, 0.356], [0.88, 0.356], [0.97, 0.326],
  [1.035, 0.294], [canHeight, 0.301], [1.043, 0.267],
]

export const canWallStart = wallStart * canSegments * 6
export const canWallEnd = wallEnd * canSegments * 6

// Retain the rolled seams and both caps, with fewer hinges in the straight wall.
const compactProfile = [0, 2, 4, 6, 8, 10, 11, 12].map(i => profile[i])

const compactSegments = 12
export const compactCan = {
  vertexCount: compactProfile.length * compactSegments + 2,
  geometry: () => canSurface(true),
}

export function canSurface(compact = false) {
  const segments = compact ? compactSegments : canSegments
  const rings = compact ? compactProfile : profile
  const vertices = []
  const faces = []
  for (const [ring, [y, radius]] of rings.entries()) {
    for (let segment = 0; segment < segments; segment++) {
      const t = segment / segments * Math.PI * 2
      const imperfection = ring >= (compact ? 1 : wallStart) && ring <= (compact ? 4 : wallEnd)
        ? 0.006 * Math.sin(3 * t + 0.67 * ring) + 0.004 * Math.cos(7 * t - ring)
        : 0
      const radialDistance = (radius + imperfection) * (canDiameter / 0.712)
      vertices.push(radialDistance * Math.cos(t), y, radialDistance * Math.sin(t))

      if (ring < rings.length - 1) {
        const a = ring * segments + segment
        const b = ring * segments + (segment + 1) % segments
        const c = a + segments
        const d = b + segments
        if ((ring + segment) % 2 === 0) faces.push(a, c, b, b, c, d)
        else faces.push(a, c, d, a, d, b)
      }
    }
  }

  const bottom = vertices.length / 3
  const top = bottom + 1
  const lid = (rings.length - 1) * segments
  vertices.push(0, 0.026, 0, 0, 1.043, 0)
  for (let i = 0; i < segments; i++) {
    const next = (i + 1) % segments
    faces.push(bottom, i, next, top, lid + next, lid + i)
  }

  // Chords across the rolled seams keep the ends round as the wall folds.
  const braces = []
  for (const ring of [0, rings.length - 2]) {
    for (let i = 0; i < segments; i++) {
      braces.push(ring * segments + i, ring * segments + (i + segments / 4) % segments)
    }
  }
  return { vertices, faces, braces }
}
