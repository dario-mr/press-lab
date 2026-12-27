import shape from '../assets/models/soap.json'
import { Matrix4, Quaternion, Vector3 } from 'three'
import type { FragmentGeometry } from '../objects/cuboidFracture'
import type { Dent, Squash } from '../objects/soap'
import { headBorder as border, pressHeads, type PressHead } from '../simulation/pressHeads'
import { both, noise } from './masonryPiece'
import { netPiece } from './surfaceNet'

const { half: [halfX, halfY, halfZ], corner, edge, bow, crown } = shape

/** The corner of two walls, negative inside, rounded by a radius. */
function rounded(a: number, b: number, radius: number) {
  return Math.hypot(Math.max(a + radius, 0), Math.max(b + radius, 0)) + Math.min(Math.max(a, b) + radius, 0) - radius
}

/** Distance outside the bar as it left the die, without its stamp and seam. As in scripts/preview/soap.py. */
export function barSkin(x: number, y: number, z: number) {
  const u = Math.abs(x) / halfX, v = Math.abs(y) / halfY, w = Math.abs(z) / halfZ
  const side = rounded(Math.abs(x) - halfX + bow[0] * w * w + bow[2] * v * v, Math.abs(z) - halfZ + bow[1] * u * u + bow[2] * v * v, corner)
  return rounded(side, Math.abs(y) - halfY + crown * Math.min(u * u + w * w, 1.6), edge)
}

/** The soap a tool pushes up around its hole: how high, how far from the tool, and how wide. */
export const lip = { height: 0.007, away: 0.012, width: 0.022 }

/** Distance outside a head at its real size, from its lowest point. */
export function toolSkin(head: PressHead, x: number, y: number, z: number) {
  if (head === 'flat') return -y
  if (head === 'cylinder') return rounded(Math.hypot(x, z) - pressHeads.cylinder.radius, -y, border)
  const { length, radius } = head === 'wedge' ? { length: pressHeads.wedge.length, radius: pressHeads.wedge.halfWidth } : pressHeads.point
  const slant = Math.hypot(length, radius)
  const flank = ((head === 'wedge' ? Math.abs(x) : Math.hypot(x, z)) * length - (y - border) * radius) / slant - border
  return head === 'wedge' ? rounded(flank, Math.abs(z) - pressHeads.wedge.halfLength, border) : flank
}

/** A mark in the frame of its tool. */
export function toolFrame({ tip, rotation, scale, head }: Dent) {
  const turn = new Matrix4().makeRotationFromQuaternion(new Quaternion().fromArray(rotation))
  const { elements: e } = turn.clone().transpose().setPosition(new Vector3().fromArray(tip).applyMatrix4(turn.clone().transpose()).negate())
  // How high the bar stands under this tool.
  const top = Math.abs(e[1]) * halfX + Math.abs(e[5]) * halfY + Math.abs(e[9]) * halfZ + e[13]
  return { head, scale, e, top, up: [e[1], e[5], e[9]] as const }
}

/** How high the soap pushed up by a tool stands, at a height below the top of the bar and a distance from the tool. */
export function raised(below: number, away: number) {
  return lip.height * Math.exp(-(((away - lip.away) / lip.width) ** 2)) * Math.min(1, Math.max(0, (0.08 - below) / 0.05))
}

/** Distance outside the bar with its marks. */
export function dentedSkin(dents: readonly Dent[]) {
  const tools = dents.map(toolFrame)
  return (x: number, y: number, z: number) => {
    let distance = barSkin(x, y, z)
    for (const { head, scale, e, top } of tools) {
      const height = e[1] * x + e[5] * y + e[9] * z + e[13]
      const away = toolSkin(head, (e[0] * x + e[4] * y + e[8] * z + e[12]) * scale, height * scale, (e[2] * x + e[6] * y + e[10] * z + e[14]) * scale) / scale
      if (head !== 'flat' && away < 0.1) distance -= raised(top - height, away)
      if (away < 0.1) distance = both(distance, -away, head === 'flat' ? 0.012 : 0.005)
    }
    return distance
  }
}

/** Where a point of a flattened piece was in the bar. */
export function unsquash(squash: readonly Squash[], point: number[]) {
  for (let i = squash.length - 1; i >= 0; i--) {
    const { up, base, share } = squash[i]
    const height = point[0] * up[0] + point[1] * up[1] + point[2] * up[2]
    const lift = (height - base) / share + base - height * Math.sqrt(share)
    for (let a = 0; a < 3; a++) point[a] = point[a] * Math.sqrt(share) + up[a] * lift
  }
  return point
}

const ridge = (x: number, y: number, z: number, scale: number, shift: number) => Math.abs(noise(x, y, z, scale, shift)) - 0.25
/** How a crack wanders from its plane. Both sides of a crack share it. */
function warp(x: number, y: number, z: number, axis: number) {
  return 0.017 * noise(x, y, z, 6, [21, 55, 80][axis]) + 0.009 * ridge(x, y, z, 21, [4, 19, 33][axis])
    + 0.0028 * ridge(x, y, z, 58, [3, 14, 41][axis])
}
export const crackWarp = (x: number, y: number, z: number) => [warp(x, y, z, 0), warp(x, y, z, 1), warp(x, y, z, 2)]

/** The planes of the cracks round a cell. The bar's own skin and a flattened top come from its marks. */
function cracks({ center, vertices, indices, exteriorIndexCount }: FragmentGeometry, ups: readonly (readonly number[])[]) {
  const planes: number[][] = []
  const at = [center.x, center.y, center.z]
  const [a, b, c, normal] = [new Vector3(), new Vector3(), new Vector3(), new Vector3()]
  for (let i = exteriorIndexCount; i < indices.length; i += 3) {
    a.fromArray(vertices, indices[i] * 3)
    b.fromArray(vertices, indices[i + 1] * 3).sub(a)
    c.fromArray(vertices, indices[i + 2] * 3).sub(a)
    if (normal.crossVectors(b, c).lengthSq() < 1e-18) continue
    const { x, y, z } = normal.normalize()
    if (ups.some(up => Math.abs(x * up[0] + y * up[1] + z * up[2]) > 0.9999)) continue
    const distance = normal.dot(a) + x * at[0] + y * at[1] + z * at[2]
    if (!planes.some(p => Math.hypot(p[0] - x, p[1] - y, p[2] - z) < 2e-3 && Math.abs(p[3] - distance) < 1e-3)) planes.push([x, y, z, distance])
  }
  return planes
}

/** Meshes one torn piece of the bar in its body frame. */
export function soapPiece(cell: FragmentGeometry) {
  const { dents, squash } = cell.soap!
  const skin = dentedSkin(dents)
  const planes = cracks(cell, dents.map(dent => toolFrame(dent).up))
  const up = squash[0]?.up ?? [0, 1, 0]
  const thin = squash.reduce((share, step) => share * step.share, 1)
  const center = [cell.center.x, cell.center.y, cell.center.z]
  const { vertices } = cell
  function span(x: number, y: number, z: number) {
    let min = Infinity, max = -Infinity
    for (let v = 0; v < vertices.length; v += 3) {
      const at = vertices[v] * x + vertices[v + 1] * y + vertices[v + 2] * z
      min = Math.min(min, at)
      max = Math.max(max, at)
    }
    return { min, max, length: max - min }
  }
  const tall = span(up[0], up[1], up[2]).length
  // Full relief would eat holes through a thin piece.
  const level = Math.min(1, Math.min(tall, ...planes.map(([x, y, z]) => span(x, y, z).length)) / 0.12)
  const box = [span(1, 0, 0), span(0, 1, 0), span(0, 0, 1)]
  // Squashed soap tears into ragged, leafy edges.
  const across = box.map(({ length }) => length).sort((a, b) => a - b)[1]
  const rough = squash.length ? 2.1 * Math.min(1, across / 0.22) : level
  const step = Math.min(0.015, Math.max(0.0085, tall / 3.5))
  const margin = 0.028 * rough + 0.012 + 2.5 * step
  const origin = box.map(({ min }, a) => center[a] + min - margin)
  const size = box.map(({ length }) => Math.ceil((length + 2 * margin) / step) + 1)
  const values = new Float32Array(size[0] * size[1] * size[2])
  const reach = 0.028 * rough + step
  const point = [0, 0, 0]
  for (let i = 0, at = 0; i < size[0]; i++) for (let j = 0; j < size[1]; j++) for (let k = 0; k < size[2]; k++, at++) {
    const x = origin[0] + i * step, y = origin[1] + j * step, z = origin[2] + k * step
    let crack = planes.length ? -Infinity : -1
    for (const p of planes) crack = Math.max(crack, p[0] * x + p[1] * y + p[2] * z - p[3])
    let value = crack
    if (crack < reach) {
      if (crack > -reach) {
        const bend = crackWarp(x, y, z)
        const lift = (bend[0] * up[0] + bend[1] * up[1] + bend[2] * up[2]) * (level - rough)
        crack = -Infinity
        for (const p of planes) {
          crack = Math.max(crack, p[0] * (x + bend[0] * rough + up[0] * lift) + p[1] * (y + bend[1] * rough + up[1] * lift)
            + p[2] * (z + bend[2] * rough + up[2] * lift) - p[3])
        }
      }
      point[0] = x
      point[1] = y
      point[2] = z
      unsquash(squash, point)
      let outer = skin(point[0], point[1], point[2]) * thin
      if (squash.length && Math.abs(outer) < 0.03) outer += 0.0035 * Math.abs(noise(x, y, z, 17, 90)) + 0.002 * Math.abs(noise(x, y, z, 41, 95))
      value = both(outer, crack, squash.length ? 0.009 : 0.003)
    }
    // Clear nodes all round keep every piece closed.
    const rim = i < 2 || j < 2 || k < 2 || i === size[0] - 1 || j === size[1] - 1 || k === size[2] - 1
    values[at] = rim ? Math.max(value, step / 2) : value
  }
  const piece = netPiece(cell, values, size, origin, [0, 0, 0], step)
  const { rest } = piece
  if (squash.length) for (let v = 0; v < rest.length; v += 3) rest.set(unsquash(squash, [rest[v], rest[v + 1], rest[v + 2]]), v)
  return piece
}
