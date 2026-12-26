import type { FragmentGeometry } from './cuboidFracture'
import type { FracturePolicy } from './fracturePolicy'
import type { WorkpieceDefinition } from './workpieceDefinitions'

export const socketTop = -0.26
type Size = WorkpieceDefinition['dimensions']

// Only the stem and the screw carry load. The fine leads and coil are visual.
// Keep the foot fixed as the stem snaps, then fold the screw into a short collar.
export function bulbBase({ width, height }: Size): FragmentGeometry {
  function cylinder(bottom: number, top: number, radius: number): FragmentGeometry {
    const vertices: number[] = []
    const half = height * (top - bottom) / 2
    for (let i = 0; i < 16; i++) {
      const angle = Math.PI * i / 8
      for (const y of [-half, half]) vertices.push(radius * width * Math.cos(angle), y, radius * width * Math.sin(angle))
    }
    const indices = []
    for (let i = 0; i < 32; i += 2) {
      const next = (i + 2) % 32
      indices.push(i, i + 1, next, next, i + 1, next + 1)
    }
    const exteriorIndexCount = indices.length
    for (let i = 2; i < 30; i += 2) indices.push(0, i, i + 2, 1, i + 3, i + 1)
    return {
      center: { x: 0, y: height * (top + bottom) / 2, z: 0 }, vertices, indices, exteriorIndexCount,
      volume: 2 * Math.PI * half * (radius * width) ** 2,
    }
  }
  const cap = cylinder(-0.5, socketTop, 0.219)
  const stem = cylinder(socketTop, 0.15, 0.054)
  // The sleeve is hollow. Keep its material volume through both deformations.
  const detached = cylinder(-0.219, 0.04, 0.054)
  const volume = cap.volume * 0.22
  const folded: FragmentGeometry = { ...cylinder(-0.5, -0.443, 0.26), volume, bulbBase: 'folded' }
  const bare: FragmentGeometry = { ...cap, volume, bulbBase: 'bare', children: [folded] }
  return { ...cap, volume: volume + detached.volume, bulbBase: 'stem', parts: [cap, stem], children: [bare, detached] }
}

/** The stem snaps first. The bare screw then takes far more to fold than the glass does. */
export const bulbFracture: FracturePolicy = {
  splitForce({ piece: { geometry: { bulbBase } } }, force) {
    return bulbBase === 'stem' ? 28 : bulbBase === 'bare' ? 215 : force
  },
}
