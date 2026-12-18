import { Vector3 } from 'three'
import { createCuboidFracture } from './cuboidFracture'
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
