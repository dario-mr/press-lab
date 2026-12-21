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

// One hull supports the intact bank on its four feet and catches the ear tips.
export const bankCollider: Collider = size => {
  const scale = size.width / width
  const points = bankCells.filter(cell => !cell.coin).flatMap(({ center, vertices }) => {
    const offset = [center.x, center.y, center.z]
    return vertices.map((value, i) => (value + offset[i % 3]) * scale)
  })
  return new ConvexPolyhedron(Float32Array.from(points))
}
