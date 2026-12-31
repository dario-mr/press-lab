import { socketTop } from './bulb'
import { Vector3 } from 'three'
import type { WorkpieceDefinition } from './workpieceDefinitions'

type Size = WorkpieceDefinition['dimensions']

export const melonSize = Object.freeze({ width: 0.94, height: 0.94, depth: 0.94 })
export const cartonSize = Object.freeze({ width: 0.94, height: 0.68, depth: 0.76 })

// Fractions of the half extents. Keep contacts closer together near the
// lid centre for narrow tools, and align the rendered folds to these rows.
export const cartonRows = [-1, -0.3, 0, 0.3, 1] as const
export const cartonHeights = [-1, -1 / 3, 1 / 3, 1] as const

// Corrugated board is a sandwich: two liners held apart by the fluting. A
// single sheet of springs has no bending stiffness while it is flat, so the
// box has an inner liner braced to the outer one. Bending stretches the
// braces, and their plastic flow keeps the creases. Only the outer liner
// collides; its vertices come first. Diagonals alternate so walls buckle
// alike along either axis.
export function cartonSurface() {
  const { width, height, depth } = cartonSize
  const half = [width / 2, height / 2, depth / 2]
  const axes = [cartonRows, cartonHeights, cartonRows]
  const cells = axes.map(axis => axis.length - 1)
  const thickness = 0.035
  const vertices: number[] = []
  const faces: number[] = []
  const braces = new Map<number, [number, number]>()
  const lookup = new Map<string, number>()
  function vertex(point: number[]) {
    const key = point.map(value => value.toFixed(5)).join()
    let index = lookup.get(key)
    if (index === undefined) {
      index = vertices.push(point[0], point[1] + half[1], point[2]) / 3 - 1
      lookup.set(key, index)
    }
    return index
  }
  function brace(a: number, b: number) {
    braces.set(Math.min(a, b) * 1e6 + Math.max(a, b), [a, b])
  }
  // Outer liner first, then inner liner, then the braces between them.
  for (const pass of ['outer', 'inner', 'braces'] as const) {
    for (let normal = 0; normal < 3; normal++) {
      const u = (normal + 1) % 3
      const v = (normal + 2) % 3
      for (const sign of [-1, 1]) {
        const grid = (i: number, j: number, inset: number) => {
          const point = [0, 0, 0]
          point[u] = axes[u][i] * (half[u] - inset)
          point[v] = axes[v][j] * (half[v] - inset)
          point[normal] = sign * (half[normal] - inset)
          return vertex(point)
        }
        for (let i = 0; i <= cells[u]; i++) {
          for (let j = 0; j <= cells[v]; j++) {
            if (pass === 'braces') {
              const outer = grid(i, j, 0)
              brace(outer, grid(i, j, thickness))
              for (const [di, dj] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
                if (i + di >= 0 && i + di <= cells[u] && j + dj >= 0 && j + dj <= cells[v]) brace(outer, grid(i + di, j + dj, thickness))
              }
              continue
            }
            if (i === cells[u] || j === cells[v]) continue
            const inset = pass === 'outer' ? 0 : thickness
            const a = grid(i, j, inset), b = grid(i + 1, j, inset), c = grid(i + 1, j + 1, inset), d = grid(i, j + 1, inset)
            if (pass === 'inner') {
              for (const [from, to] of [[a, b], [b, c], [c, d], [d, a], [a, c], [b, d]]) brace(from, to)
              continue
            }
            const quad = (i + j) % 2 ? [a, b, c, a, c, d] : [a, b, d, b, c, d]
            if (sign < 0) for (let k = 0; k < 6; k += 3) [quad[k + 1], quad[k + 2]] = [quad[k + 2], quad[k + 1]]
            faces.push(...quad)
          }
        }
      }
    }
  }
  return { vertices, faces, braces: [...braces.values()].flat() }
}

// Bottle profile in fractions of the object's height and radius.
type Ring = [height: number, radius: number, innerRadius: number]
// Sample the studio section in centimetres. Both surfaces share heights so
// a cut through the rolled crown or shoulder can close across the wall.
const glassSection: Ring[] = [
  [0, 2.94, 0], [0.12, 3.19, 0], [0.35, 3.32, 0], [0.61, 3.35, 0],
  [0.65, 3.35, 2.74], [0.92, 3.35, 3.03], [1.32, 3.31, 3.09],
  [9.12, 3.31, 3.09], [9.58, 3.26, 3.01], [10.06, 3.05, 2.76],
  [10.64, 2.55, 2.2], [11.36, 1.75, 1.45], [11.89, 1.39, 1.17],
  [12.47, 1.28, 1.04], [14.55, 1.21, 0.96],
  [14.74, 1.3, 0.96], [14.95, 1.5, 0.96], [15.1, 1.45, 0.96],
  [15.2, 1.26, 0.95], [15.36, 1.26, 0.95], [15.56, 1.5, 0.94],
  [15.9, 1.45, 0.94], [16.12, 1.37, 0.94], [16.21, 1.26, 1.04],
]
export const glassProfile: Ring[] = glassSection.map(([y, outer, inner]) =>
  [y / 16.21 - 0.5, outer / 3.35, inner / 3.35])

// Both the lathed display surface and the unwrapped fracture pattern use these
// rings. A zero inner radius fills the cross section, as in the apple.
export const profiles: Record<'egg' | 'bulb' | 'mug' | 'apple', Ring[]> = {
  egg: Array.from({ length: 25 }, (_, i): Ring => {
    const t = Math.PI * (i / 24 - 0.5)
    const r = i === 0 || i === 24 ? 0 : Math.cos(t) * (1 - 0.16 * Math.sin(t)) / 1.012
    return [0.5 * Math.sin(t), r, Math.max(0, r - 0.033 / Math.max(0.19, Math.cos(t)))]
  }),
  bulb: [
    [socketTop, 0.411, 0.38], [-0.245, 0.43, 0.4], [-0.225, 0.444, 0.414],
    [-0.18, 0.45, 0.42], [-0.145, 0.46, 0.43], [-0.114, 0.483, 0.453],
    [-0.08, 0.526, 0.496], [-0.045, 0.589, 0.559], [0, 0.696, 0.666],
    [0.05, 0.824, 0.794], [0.08, 0.885, 0.855],
    ...Array.from({ length: 16 }, (_, i): Ring => {
      const t = Math.PI * (i - 3) / 24
      const r = i === 15 ? 0 : Math.cos(t)
      return [0.212 + 0.288 * Math.sin(t), r, Math.max(0, r - 0.027 / Math.max(r, 0.18))]
    }),
  ],
  mug: [
    [-0.5, 0.867, 0], [-0.474, 0.874, 0], [-0.469, 0.912, 0], [-0.451, 0.938, 0],
    [-0.424, 0.95, 0], [-0.402, 0.953, 0.78], [-0.395, 0.954, 0.818],
    [-0.375, 0.955, 0.852], [-0.35, 0.956, 0.863], [0.465, 1, 0.9],
    [0.479, 1, 0.9], [0.491, 0.991, 0.909], [0.498, 0.973, 0.927], [0.5, 0.95, 0.95],
  ],
  apple: [
    [-0.5, 0.37, 0], [-0.46, 0.57, 0], [-0.42, 0.65, 0], [-0.36, 0.74, 0],
    [-0.26, 0.87, 0], [-0.14, 0.962, 0], [-0.02, 1, 0], [0.083, 0.995, 0],
    [0.17, 0.943, 0], [0.245, 0.85, 0], [0.30, 0.72, 0], [0.343, 0.559, 0],
    [0.356, 0.42, 0], [0.35, 0.32, 0], [0.334, 0.17, 0], [0.319, 0.09, 0], [0.303, 0.03, 0],
  ],
}

// Keep the peel and the cut volume on the same five-lobed surface.
export function appleRings({ width, height, depth }: Size) {
  return profiles.apple.map(([y, radius]) => Array.from({ length: 36 }, (_, i) => {
    const a = i * Math.PI / 18
    const lobe = Math.cos(5 * a + y)
    const r = radius * (1 + 0.014 * lobe) / 2
    const shoulder = y > 0.17 ? 0.009 * Math.sin(radius * Math.PI) : 0
    // An eccentric well keeps the stem rooted on one side of a centre slice.
    const inset = y > 0.3 ? Math.max(0, 0.32 - radius) * 0.13 : 0
    return new Vector3(width * (r * Math.cos(a) - inset), height * (y + shoulder * lobe), depth * r * Math.sin(a))
  }))
}

// Sweep from the lower root to the upper one. Broaden both joints and
// bring the upper arc out a little further, like a pulled clay handle.
export function mugHandle(size: Size, u: number, v: number, point: Vector3) {
  const angle = Math.PI * (u - 0.5)
  const t = 2 * Math.PI * v
  const lift = Math.sin(angle)
  const tube = 0.066 * (1 + 0.44 * lift ** 12)
  const radial = tube * Math.cos(t)
  const x = Math.cos(angle) * (0.28 + 0.048 * lift + radial)
  return point.set(
    (0.968 + x) * size.depth - size.width / 2,
    size.height * 0.027 + lift * (0.319 + radial) * size.depth,
    size.depth * tube * Math.sin(t),
  )
}

/** Turns a point on the handle into its outward direction from the middle of the clay. */
export function mugHandleNormal(size: Size, point: Vector3) {
  const x = (point.x + size.width / 2) / size.depth - 0.968
  const y = (point.y - size.height * 0.027) / size.depth
  // The arc is nearly a circle, so its angle at the point settles in a few steps.
  let angle = Math.atan2(y, x)
  for (let i = 0; i < 4; i++) angle = Math.atan2(y, x + Math.cos(angle) * (0.039 - 0.048 * Math.sin(angle)))
  const lift = Math.sin(angle)
  return point.set(x - Math.cos(angle) * (0.28 + 0.048 * lift), y - lift * 0.319, point.z / size.depth).normalize()
}
