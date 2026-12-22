import { ConvexPolyhedron } from '@dimforge/rapier3d-compat'
import bank from '../assets/models/piggy-bank.json'
import type { Collider } from './colliders'
import type { FragmentGeometry } from './cuboidFracture'

// The Blender export numbers both GLB nodes and collision hulls in this order.
// Until fracture the coins travel inside the bank without separate solver bodies.
const [width, height, depth] = bank.size
export const bankSize = Object.freeze({ width, height, depth })
export const bankCells: readonly FragmentGeometry[] = bank.cells.map(({ center, vertices, volume }, i) => ({
  center: { x: center[0], y: center[1], z: center[2] },
  vertices, volume, coin: i >= bank.shellCount,
  indices: [], exteriorIndexCount: 0,
}))

// A single flat face through the four foot centres keeps the intact bank
// from rocking between the rounded bevels sampled by the fragment hulls.
const hull: number[] = []
const sole = -height / 2
for (const { center, vertices, coin } of bankCells) {
  if (coin) continue
  for (let i = 0; i < vertices.length; i += 3) {
    const y = center.y + vertices[i + 1]
    if (y > sole + 0.01) hull.push(center.x + vertices[i], y, center.z + vertices[i + 2])
  }
}
// Foot centres in the exported model's frame (offset by the snout and tail).
for (const x of [-0.2136, 0.2136]) {
  for (const z of [-0.27768, 0.33672]) hull.push(x, sole, z)
}

export const bankCollider: Collider = size => {
  const scale = size.width / width
  return new ConvexPolyhedron(Float32Array.from(hull, value => value * scale))
}
