export const canHeight = 1.06
export const canDiameter = 0.58
const fullSegments = 12
const wallStart = 1
const wallEnd = 7

// The first and last rings meet shallow caps. All rings are part of the same thin shell.
// Every triangle that touches a fold costs contacts, so there are only enough rings for the pleats.
const profile = [
  [0, 0.289], [0.1, 0.356], [0.256, 0.356], [0.412, 0.356], [0.568, 0.356], [0.724, 0.356], [0.88, 0.356],
  [0.97, 0.326], [1.035, 0.294], [canHeight, 0.301], [1.043, 0.267],
  // Splits the lid, so a pointed head doesn't slip through it as easily.
  [1.043, 0.13],
]

export const canWallStart = wallStart * fullSegments * 6
export const canWallEnd = wallEnd * fullSegments * 6

// A broad plate can load the wall through fewer points and needs no extra ring in the lid.
const compactSegments = 8
const compactProfile = [...profile.slice(0, 8), profile[9], profile[10]]
export const compactCan = {
  vertexCount: compactProfile.length * compactSegments + 2,
  geometry: () => buildCan(compactProfile, compactSegments),
}

export function canSurface() {
  return buildCan()
}

function buildCan(rings = profile, segments = fullSegments) {
  const vertices = []
  const faces = []
  for (const [ring, [y, radius]] of rings.entries()) {
    for (let segment = 0; segment < segments; segment++) {
      const t = segment / segments * Math.PI * 2
      // Every other ring leans in, so the wall pleats in place. Without that the can hinges over.
      const imperfection = ring >= wallStart && ring <= wallEnd
        ? (ring % 2 ? 0.003 : -0.021) + 0.003 * Math.sin(3 * t + 0.67 * ring) + 0.002 * Math.cos(7 * t - ring)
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
  for (const ring of [0, rings.findIndex(([y]) => y === canHeight)]) {
    for (let i = 0; i < segments; i++) {
      braces.push(ring * segments + i, ring * segments + (i + segments / 4) % segments)
    }
  }
  return { vertices, faces, braces }
}
