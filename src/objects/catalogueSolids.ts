import { BoxGeometry, Quaternion, Vector3 } from 'three'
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

// Both the lathed display surface and the unwrapped fracture pattern use these
// rings. A zero inner radius fills the cross section, as in the apple.
export const profiles: Record<'egg' | 'bulb' | 'mug' | 'apple', Ring[]> = {
  egg: [
    [-0.5, 0.13, 0], [-0.48, 0.36, 0.25], [-0.43, 0.61, 0.56], [-0.35, 0.82, 0.77],
    [-0.24, 0.95, 0.9], [-0.12, 1, 0.95], [0, 0.99, 0.94], [0.14, 0.91, 0.86],
    [0.27, 0.77, 0.72], [0.38, 0.57, 0.52], [0.46, 0.34, 0.28], [0.5, 0, 0],
  ],
  bulb: [
    [-0.5, 0.22, 0], [-0.46, 0.4, 0], [-0.28, 0.4, 0.33], [-0.25, 0.46, 0.41],
    [-0.16, 0.49, 0.45], [-0.09, 0.61, 0.57], [0.03, 0.88, 0.84], [0.12, 0.98, 0.94],
    [0.2, 1, 0.96], [0.3, 0.94, 0.9], [0.4, 0.74, 0.7], [0.47, 0.44, 0.39], [0.5, 0, 0],
  ],
  mug: [
    [-0.5, 0.84, 0], [-0.46, 0.94, 0], [-0.36, 0.96, 0.84],
    [0.46, 1, 0.89], [0.49, 0.99, 0.9], [0.5, 0.95, 0.95],
  ],
  apple: [
    [-0.5, 0.37, 0], [-0.44, 0.64, 0], [-0.33, 0.81, 0], [-0.19, 0.94, 0],
    [-0.04, 1, 0], [0.09, 0.97, 0], [0.2, 0.9, 0], [0.33, 0.7, 0],
    [0.4, 0.46, 0], [0.435, 0.29, 0], [0.5, 0.035, 0],
  ],
}

export function mugHandle(size: Size) {
  return { x: size.depth - size.width / 2 - 0.015 * size.depth, y: size.height * 0.04,
    radius: size.depth * 0.27, tube: size.depth * 0.065 }
}

// The open MacBook has a 70-degree display. These dimensions and centres
// are measured in the GLB frame, relative to its combined bounding box.
export function laptopPanels({ width }: Size) {
  const scale = width / 35.485
  return [
    { width, height: 1.425 * scale, depth: 24.751 * scale,
      center: new Vector3(0, -11.177, 4.457).multiplyScalar(scale), rotation: new Quaternion() },
    { width, height: 1.165 * scale, depth: 24.787 * scale,
      center: new Vector3(0, 0.295, -12.13).multiplyScalar(scale),
      rotation: new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 69.85 * Math.PI / 180) },
  ]
}

export function laptopPattern(size: Size, variant = 0) {
  return laptopPanels(size).map(({ center, rotation, ...panel }, index) => {
    function place(cell: FragmentGeometry): FragmentGeometry {
      const vertices = [...cell.vertices]
      const point = new Vector3()
      for (let i = 0; i < vertices.length; i += 3) {
        point.fromArray(vertices, i).applyQuaternion(rotation).toArray(vertices, i)
      }
      return {
        ...cell, vertices, panel: index === 0 ? 'deck' : 'screen',
        center: new Vector3().copy(cell.center).applyQuaternion(rotation).add(center),
        children: cell.children?.map(place),
      }
    }
    // The hinge yields before either panel breaks. The metal deck tears
    // into broad sections while the display can splinter further.
    const [whole] = createCuboidFracture(panel, 1, 1)
    const children = createCuboidFracture(panel, 7231 + variant * 7919 + index, index ? 12 : 3, [], index === 1)
    return place({ ...whole, children })
  })
}
