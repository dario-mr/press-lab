import dolls from '../assets/models/dolls.json'
import { CollisionHull } from './CollisionHull'
import type { Collider } from './colliders'
import type { FragmentGeometry } from './cuboidFracture'
import type { FracturePolicy } from './fracturePolicy'

const { shells, cells } = dolls
export const outerPieceCount = shells[1].start
const height = shells[0].height
const width = height * 0.524
export const dollSize = Object.freeze({ width, height, depth: width })
export const splinters: FragmentGeometry[] = cells.map(({ center, vertices, volume }) => ({
  center: { x: center[0], y: center[1], z: center[2] }, vertices, volume, indices: [], exteriorIndexCount: 0,
}))

// A flat foot and a small crown keep a freshly exposed doll upright. Only
// the outermost unbroken doll participates in contacts.
function hull(h: number) {
  const vertices: number[] = []
  for (const [radius, y] of [[.18, -.5], [.262, -.24], [.2, .28], [.15, .42], [.042, .5]]) {
    for (let i = 0; i < 8; i++) {
      const t = i * Math.PI / 4
      vertices.push(h * radius * Math.cos(t), h * y, h * radius * Math.sin(t))
    }
  }
  return vertices
}

export const dollCollider: Collider = size => new CollisionHull(Float32Array.from(hull(size.height)))

// Each split frees this level's wood and a single intact body carrying
// the mass of all remaining dolls. The last, solid doll has only wood.
function contents(level: number): FragmentGeometry[] {
  const next = shells[level + 1]
  const pieces = splinters.slice(shells[level].start, next?.start)
  if (next) {
    const children = contents(level + 1)
    pieces.push({
      dollScale: next.height / height, children, center: { x: 0, y: next.y, z: 0 },
      volume: children.reduce((sum, child) => sum + child.volume, 0),
      vertices: hull(next.height), indices: [], exteriorIndexCount: 0,
    })
  }
  return pieces
}

export const dollPattern = contents(0)

export const dollFracture: FracturePolicy = {
  splitForce({ piece: { geometry: { dollScale } }, head }, force) {
    if (dollScale === undefined || force === undefined) return force
    // Falling splinters and the landing impact must not open the next doll.
    // A nested doll has less wall area carrying the same ram load.
    return head && force * dollScale ** 2
  },
}
