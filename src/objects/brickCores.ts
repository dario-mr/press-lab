import { Box3, Vector3 } from 'three'
import { createCuboidFracture, type FragmentGeometry } from './cuboidFracture'
import type { WorkpieceDefinition } from './workpieceDefinitions'

type Size = WorkpieceDefinition['dimensions']

// Interior intervals along the length alternate between open cores and solid webs.
const brick = {
  xEdges: [-0.5, -0.315, -0.185, -0.065, 0.065, 0.185, 0.315, 0.5],
  zEdges: [-0.5, -0.13, 0.13, 0.5],
}
export const concreteCores = {
  xEdges: [-0.5, -0.412, -0.038, 0.035, 0.41, 0.5],
  zEdges: [-0.5, -0.375, 0.375, 0.5],
}

function section(size: Size, { xEdges, zEdges }: typeof brick, x: number, xEnd: number, z: number, zEnd: number) {
  return {
    width: (xEdges[xEnd] - xEdges[x]) * size.width,
    height: size.height,
    depth: (zEdges[zEnd] - zEdges[z]) * size.depth,
    center: new Vector3(
      (xEdges[xEnd] + xEdges[x]) * size.width / 2, 0,
      (zEdges[zEnd] + zEdges[z]) * size.depth / 2,
    ),
  }
}

export function brickSections(size: Size, cores = brick) {
  const columnCount = cores.xEdges.length - 1
  return [
    section(size, cores, 0, columnCount, 0, 1),
    section(size, cores, 0, columnCount, 2, 3),
    ...Array.from({ length: (columnCount + 1) / 2 }, (_, i) => section(size, cores, 2 * i, 2 * i + 1, 1, 2)),
  ]
}

export function createCoredBrickFracture(size: Size, seed: number, cores = brick) {
  return Object.freeze(brickSections(size, cores).flatMap(({ center, width, height, depth }, index) => {
    const lowerHeight = height * (index % 2 === 0 ? 0.46 : 0.54)
    const upperHeight = height - lowerHeight
    return [-upperHeight / 2, lowerHeight / 2].flatMap((y, layer) => {
      const bounds = { width, height: layer === 0 ? lowerHeight : upperHeight, depth }
      // More, smaller chips on the loaded face of each long wall.
      const countInLayer = index < 2 ? (layer === 0 ? 4 : 8) : 2
      const horizontalFace = layer === 0 ? 'top' : 'bottom'
      const concealed = index < 2 ? [horizontalFace] as const : [horizontalFace, 'front', 'back'] as const
      return createCuboidFracture(bounds, seed + index * 257 + layer * 971, countInLayer, concealed).map((fragment) => Object.freeze({
        ...fragment,
        center: Object.freeze(center.clone().add(fragment.center).add(new Vector3(0, y, 0))),
      }))
    })
  }))
}

export function brickCoreSpans() {
  const { xEdges, zEdges } = brick
  return [1, 3, 5].map((x) => ({ left: xEdges[x], right: xEdges[x + 1], front: zEdges[1], back: zEdges[2] }))
}

// A web and its adjoining wall are one piece of material. Their convex
// collision sections must move together until a crack separates them.
export function joinSections(cells: FragmentGeometry[], region: (cell: FragmentGeometry) => number) {
  const groups: { region: number; parts: FragmentGeometry[] }[] = []
  function connected(a: FragmentGeometry, b: FragmentGeometry) {
    // All web/wall interfaces are parallel to XY. Check overlap on the
    // actual interface rather than the bounding box of an inclined shard.
    const side = Math.sign(b.center.z - a.center.z)
    if (!side) return false
    function face(cell: FragmentGeometry, sign: number) {
      const points: Vector3[] = []
      for (let i = 0; i < cell.vertices.length; i += 3) {
        points.push(new Vector3().fromArray(cell.vertices, i).add(cell.center))
      }
      const z = sign * Math.max(...points.map(p => p.z * sign))
      const bounds = new Box3().setFromPoints(points.filter(p => Math.abs(p.z - z) < 1e-6))
      return { bounds, z }
    }
    const first = face(a, side)
    const second = face(b, -side)
    if (Math.abs(first.z - second.z) > 1e-6) return false
    const { min, max } = first.bounds
    const other = second.bounds
    return Math.min(max.x, other.max.x) - Math.max(min.x, other.min.x) > 1e-5 &&
      Math.min(max.y, other.max.y) - Math.max(min.y, other.min.y) > 1e-5
  }
  for (const cell of cells) {
    const key = region(cell)
    const parts = [cell]
    for (let i = groups.length - 1; i >= 0; i--) {
      const group = groups[i]
      if (group.region !== key || !group.parts.some(other => connected(cell, other))) continue
      parts.push(...group.parts)
      groups.splice(i, 1)
    }
    groups.push({ region: key, parts })
  }
  return groups.map(({ parts }) => {
    if (parts.length === 1) return parts[0]
    const volume = parts.reduce((v, part) => v + part.volume, 0)
    const center = parts.reduce((p, part) => p.addScaledVector(part.center, part.volume), new Vector3()).divideScalar(volume)
    const vertices: number[] = []
    const outer: number[] = []
    const cuts: number[] = []
    for (const part of parts) {
      const offset = vertices.length / 3
      const delta = new Vector3().copy(part.center).sub(center).toArray()
      part.vertices.forEach((v, i) => vertices.push(v + delta[i % 3]))
      part.indices.forEach((v, i) => (i < part.exteriorIndexCount ? outer : cuts).push(v + offset))
    }
    return { center, volume, vertices, indices: outer.concat(cuts), exteriorIndexCount: outer.length, parts }
  })
}
