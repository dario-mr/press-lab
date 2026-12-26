import { Compound, Cuboid } from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import disco from '../assets/models/disco.json'
import { CollisionHull } from './CollisionHull'
import type { Collider } from './colliders'
import type { FragmentGeometry } from './cuboidFracture'
import type { FracturePolicy } from './fracturePolicy'

const [width, height, depth] = disco.size
export const discoSize = Object.freeze({ width, height, depth })
export const discoPieces: FragmentGeometry[] = disco.cells.map(({ center, vertices, volume, kind }) => ({
  center: new Vector3().fromArray(center), vertices, volume, indices: [], exteriorIndexCount: 0,
  disco: kind as FragmentGeometry['disco'],
}))

// Stop the rounded hull short of the bed so only the flat foot carries the load.
function shellHull(center: Vector3) {
  const top = width - height / 2
  const base = -height / 2 + .009
  const vertices: number[] = []
  const radius = width / 2
  for (let i = 0; i <= 16; i++) {
    const y = base + (top - base) * i / 16
    const r = Math.sqrt(Math.max(0, radius ** 2 - (y + height / 2 - radius) ** 2))
    for (let j = 0; j < 16; j++) {
      const t = j * Math.PI / 8
      vertices.push(r * Math.cos(t) - center.x, y - center.y, r * Math.sin(t) - center.z)
    }
  }
  return vertices
}

const foot = new Vector3(0, -height / 2 + .009, 0)
const sole = new Vector3(.052, .009, .052)

function supportedShell(body: CollisionHull[], offsets: Vector3[], center: Vector3, scale: number) {
  const size = sole.clone().multiplyScalar(scale)
  return new Compound([...body, new Cuboid(size.x, size.y, size.z)],
    [...offsets, foot.clone().multiplyScalar(scale).sub(center)], Array.from({ length: body.length + 1 }, () => new Quaternion()))
}

export function discoShellCollider(geometry: FragmentGeometry) {
  const parts = geometry.parts ?? [geometry]
  const center = new Vector3().copy(geometry.center)
  return supportedShell(
    parts.map(part => new CollisionHull(Float32Array.from(part.vertices))),
    parts.map(part => new Vector3().copy(part.center).sub(center)),
    center, geometry.footScale!,
  )
}

function shell(level: number): FragmentGeometry {
  const start = disco.bands[level]
  const children = discoPieces.slice(start, disco.bands[level + 1])
  if (level + 1 < disco.bands.length) children.push(shell(level + 1))
  const volume = children.reduce((sum, cell) => sum + cell.volume, 0)
  const center = children.reduce((sum, cell) => sum.addScaledVector(cell.center, cell.volume), new Vector3())
    .divideScalar(volume)
  // The plastic sectors line the cavity after the crown detaches.
  const parts = level ? discoPieces.slice(start).filter(cell => cell.disco === 'plastic') : undefined
  return {
    children, center, volume, disco: 'shell', footScale: 1, parts,
    vertices: parts ? [] : shellHull(center),
    indices: [], exteriorIndexCount: 0,
  }
}

export const discoPattern = [discoPieces[0], shell(0)]
const intact = shellHull(new Vector3())
intact.push(-.03, height / 2, 0, .03, height / 2, 0)
export const discoCollider: Collider = size => {
  const scale = size.width / width
  const hull = new CollisionHull(Float32Array.from(intact, value => value * scale))
  return supportedShell([hull], [new Vector3()], new Vector3(), scale)
}

export const discoFracture: FracturePolicy = {
  // A narrow punch fits inside the exposed rim. Let the weakened band
  // buckle when the descending tip passes its midpoint, without adding a
  // solid collision surface that would trap the loose glass above it.
  collapsesAround({ geometry, body }, tip) {
    if (geometry.disco !== 'shell' || !geometry.parts) return false
    const local = tip.clone().sub(body.translation()).applyQuaternion(new Quaternion().copy(body.rotation()).invert())
      .add(geometry.center)
    const rim = geometry.parts[0].center
    return local.y <= rim.y && Math.hypot(local.x, local.z) < Math.hypot(rim.x, rim.z)
  },
}
