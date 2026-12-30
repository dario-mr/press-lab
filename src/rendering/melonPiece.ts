import type { FragmentGeometry } from '../objects/cuboidFracture'
import { cutPlanes } from '../objects/curvedFracture'
import { melonSize } from '../objects/melon'
import { both, noise } from './masonryPiece'
import { netPiece } from './surfaceNet'

const radius = melonSize.width / 2
const step = 0.018
/** The furthest a crack strays from its plane. */
const stray = 0.034

const ridge = (x: number, y: number, z: number, scale: number, shift: number) => 0.5 - Math.abs(noise(x, y, z, scale, shift))

/** How a crack wanders from its plane, `depth` below the skin. Both sides of a crack share it. */
function warp(x: number, y: number, z: number, depth: number, axis: number) {
  const soft = Math.min(1, Math.max(0, (depth - 0.03) / 0.06))
  // The rind snaps along a line with short kinks. The flesh parts between its lumps of cells.
  return 0.017 * noise(x, y, z, 5.5, [21, 55, 80][axis]) + 0.011 * ridge(x, y, z, 17, [4, 19, 33][axis]) * (1 + soft)
    + (1 - soft) * 0.007 * noise(x, y, z, 38, [3, 14, 41][axis]) + soft * 0.011 * ridge(x, y, z, 31, [9, 27, 62][axis])
}

/** How deep the flesh lets go of the rind. Some of it stays on. */
const lining = (x: number, y: number, z: number) => 0.084 + 0.036 * noise(x, y, z, 7, 90) + 0.02 * ridge(x, y, z, 22, 95)

/** Meshes one torn piece of the fruit in its body frame. The triangles of its skin come first, then those of its breaks. */
export function melonPiece(cell: FragmentGeometry) {
  const { vertices, center: { x: cx, y: cy, z: cz } } = cell
  const center = [cx, cy, cz]
  const planes = cutPlanes(cell).map(({ normal: { x, y, z }, constant }) => [x, y, z, -constant])
  // A crack this far from the core runs along the rind. It curves with it, on both sides.
  const along = planes.filter(p => Math.abs(p[3]) > 0.6 * radius)
  const through = planes.filter(p => !along.includes(p))
  const rind = along.some(p => p[3] < 0)
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  vertices.forEach((value, i) => {
    min[i % 3] = Math.min(min[i % 3], value)
    max[i % 3] = Math.max(max[i % 3], value)
  })
  const margin = stray + 2.5 * step
  const origin = min.map((low, a) => center[a] + low - margin)
  const size = max.map((high, a) => Math.ceil((high - min[a] + 2 * margin) / step) + 1)
  const values = new Float32Array(size[0] * size[1] * size[2])
  const distance = (list: number[][], x: number, y: number, z: number) => {
    let far = -Infinity
    for (const p of list) far = Math.max(far, p[0] * x + p[1] * y + p[2] * z - p[3])
    return far
  }
  for (let i = 0, at = 0; i < size[0]; i++) for (let j = 0; j < size[1]; j++) for (let k = 0; k < size[2]; k++, at++) {
    const x = origin[0] + i * step, y = origin[1] + j * step, z = origin[2] + k * step
    const depth = radius - Math.hypot(x, y, z)
    let crack = distance(through, x, y, z)
    let peeled = distance(along, x, y, z)
    // Far from every break the exact distance does not matter.
    if (depth > -step && crack < stray && (crack > -stray || Math.abs(peeled) < 2 * stray)) {
      const u = x + warp(x, y, z, depth, 0), v = y + warp(x, y, z, depth, 1), w = z + warp(x, y, z, depth, 2)
      crack = distance(through, u, v, w)
      if (along.length) {
        const inner = depth - lining(x, y, z)
        peeled = distance(along, u, v, w)
        peeled = rind ? Math.max(peeled, inner) : Math.min(peeled, -inner)
      }
      // Loose crumbs leave the flesh a little behind the edge of the rind.
      crack += 0.012 * Math.min(1, Math.max(0, (depth - 0.04) / 0.05)) * (0.6 + noise(x, y, z, 11, 47))
    }
    const value = both(-depth, Math.max(crack, peeled), 0.004)
    // Clear nodes all round keep every piece closed.
    const rim = i < 2 || j < 2 || k < 2 || i === size[0] - 1 || j === size[1] - 1 || k === size[2] - 1
    values[at] = rim ? Math.max(value, step / 2) : value
  }

  const net = netPiece(cell, values, size, origin, [0, 0, 0], step)
  const outer = new Uint8Array(net.rest.length / 3)
  for (let i = 0; i < outer.length; i++) {
    const [x, y, z] = net.rest.subarray(3 * i)
    const length = Math.hypot(x, y, z)
    if (length < radius - 0.0015) continue
    outer[i] = 1
    for (let a = 0; a < 3; a++) {
      const facing = net.rest[3 * i + a] / length
      net.normals[3 * i + a] = facing
      net.rest[3 * i + a] = facing * radius
      net.positions[3 * i + a] = facing * radius - center[a]
    }
  }

  // Each material has vertices of its own, one after the other.
  const sources: number[] = []
  const indices: number[] = []
  const counts = [true, false].map(skin => {
    const before = indices.length
    const own = new Map<number, number>()
    for (let f = 0; f < net.indices.length; f += 3) {
      const face = net.indices.subarray(f, f + 3)
      if (skin !== face.every(v => outer[v])) continue
      for (const v of face) {
        if (!own.has(v)) {
          own.set(v, sources.length)
          sources.push(v)
        }
        indices.push(own.get(v)!)
      }
    }
    return indices.length - before
  })
  const pick = (from: Float32Array) => Float32Array.from({ length: sources.length * 3 }, (_, i) => from[sources[Math.floor(i / 3)] * 3 + i % 3])
  return {
    positions: pick(net.positions), normals: pick(net.normals), rest: pick(net.rest), indices: Uint32Array.from(indices),
    groups: counts.map((count, layer) => ({ start: layer && counts[0], count, materialIndex: layer })),
  }
}
