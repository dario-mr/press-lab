import { Vector3 } from 'three'
import { createCuboidFracture } from './cuboidFracture'
import type { WorkpieceDefinition } from './workpieceDefinitions'

type Size = WorkpieceDefinition['dimensions']

// Interior intervals along the length alternate between open cores and solid webs.
const xEdges = [-0.5, -0.315, -0.185, -0.065, 0.065, 0.185, 0.315, 0.5]
const zEdges = [-0.5, -0.13, 0.13, 0.5]
const columnCount = xEdges.length - 1

function section(size: Size, x: number, xEnd: number, z: number, zEnd: number) {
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

export function brickSections(size: Size) {
  return [
    section(size, 0, columnCount, 0, 1),
    section(size, 0, columnCount, 2, 3),
    ...[0, 2, 4, 6].map((x) => section(size, x, x + 1, 1, 2)),
  ]
}

export function createCoredBrickFracture(size: Size, seed: number) {
  return Object.freeze(brickSections(size).flatMap(({ center, width, height, depth }, index) => {
    const count = [10, 10, 3, 3, 3, 3][index]
    const lowerHeight = height * (index % 2 === 0 ? 0.46 : 0.54)
    const upperHeight = height - lowerHeight
    return [-upperHeight / 2, lowerHeight / 2].flatMap((y, layer) => {
      const bounds = { width, height: layer === 0 ? lowerHeight : upperHeight, depth }
      const countInLayer = layer === 0 ? Math.floor(count / 2) : Math.ceil(count / 2)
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
  return [1, 3, 5].map((x) => ({ left: xEdges[x], right: xEdges[x + 1], front: zEdges[1], back: zEdges[2] }))
}
