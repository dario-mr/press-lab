import { BoxGeometry, Vector3 } from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { createCuboidFracture, type FragmentGeometry } from './cuboidFracture'
import type { WorkpieceDefinition } from './workpieceDefinitions'

type Size = WorkpieceDefinition['dimensions']

export const cartonSize = Object.freeze({ width: 0.94, height: 0.68, depth: 0.76 })

export function cartonSurface() {
  const { width, height, depth } = cartonSize
  const mesh = new BoxGeometry(width, height, depth, 7, 6, 6).translate(0, height / 2, 0)
  mesh.deleteAttribute('normal')
  mesh.deleteAttribute('uv')
  const shell = mergeVertices(mesh)
  const vertices = Array.from(shell.attributes.position.array)
  const faces = Array.from(shell.index!.array)
  mesh.dispose()
  shell.dispose()
  return { vertices, faces }
}

// Individual boards form a hollow box. End boards fit between the long sides.
export function crateBoards({ width, height, depth }: Size) {
  const boards = []
  const t = height * 0.085
  for (const sign of [-1, 1]) {
    for (let i = -1; i <= 1; i++) {
      const y = i * (height - 2 * t) / 3
      const h = (height - 2 * t) / 3 * 0.97
      boards.push(
        { width, height: h, depth: t, center: new Vector3(0, y, sign * (depth - t) / 2) },
        { width: t, height: h, depth: depth - 2.08 * t, center: new Vector3(sign * (width - t) / 2, y, 0) },
        { width, height: t, depth: depth / 3 * 0.98, center: new Vector3(0, sign * (height - t) / 2, i * depth / 3) },
      )
    }
  }
  return boards
}

export function cratePattern(size: Size, variant = 0) {
  return crateBoards(size).flatMap((board, index) =>
    createCuboidFracture(board, 8963 + index * 31 + variant * 157, index % 3 === 1 ? 1 : 2)
      .map(cell => ({ ...cell, center: board.center.clone().add(cell.center) })))
}

// Bottle profile in fractions of the object's height and radius.
type Ring = [height: number, radius: number, innerRadius: number]
export const glassProfile: Ring[] = [
  [-0.5, 0.9, 0], [-0.47, 1, 0.87], [-0.2, 1, 0.91], [0.09, 1, 0.91],
  [0.14, 0.95, 0.86], [0.23, 0.55, 0.46], [0.27, 0.42, 0.33],
  [0.43, 0.42, 0.33], [0.44, 0.49, 0.33], [0.49, 0.49, 0.33], [0.5, 0.45, 0.33],
]
