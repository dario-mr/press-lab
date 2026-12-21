import { ConvexPolyhedron } from '@dimforge/rapier3d-compat'
import { Vector3 } from 'three'
import geode from '../assets/models/geode.json'
import type { Collider } from './colliders'
import type { FragmentGeometry } from './cuboidFracture'

const [width, height, depth] = geode.size
export const geodeSize = Object.freeze({ width, height, depth })

// Blender orders each hemisphere by azimuth, with two radial bands per sector.
export const geodeChunks: FragmentGeometry[] = geode.cells.map(({ center, vertices, volume }) => ({
  center: new Vector3().fromArray(center), vertices, volume, indices: [], exteriorIndexCount: 0,
}))

// A compound follows the shell, so the tip can enter the exposed cavity.
function join(children: FragmentGeometry[]): FragmentGeometry {
  const volume = children.reduce((sum, cell) => sum + cell.volume, 0)
  const center = children.reduce((sum, cell) => sum.addScaledVector(cell.center, cell.volume), new Vector3())
    .divideScalar(volume)
  return {
    children, parts: children.flatMap(cell => cell.parts ?? [cell]), center, volume,
    vertices: [], indices: [], exteriorIndexCount: 0,
  }
}

export const geodeHalves = [0, 16].map(start =>
  join([0, 4, 8, 12].map(offset => join(geodeChunks.slice(start + offset, start + offset + 4)))),
)

const hull = geodeChunks.flatMap(({ center, vertices }) => {
  const offset = [center.x, center.y, center.z]
  return vertices.map((value, i) => value + offset[i % 3])
})
export const geodeCollider: Collider = size =>
  new ConvexPolyhedron(Float32Array.from(hull, value => value * size.width / width))
