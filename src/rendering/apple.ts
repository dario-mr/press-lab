import { BufferAttribute, BufferGeometry, DataTexture, DataUtils, HalfFloatType, LinearFilter, Plane, RedFormat, Vector3 } from 'three'
import shape from '../assets/models/apple.json'
import { stalkRoot } from '../objects/appleStalk'
import { clip, cutPlanes } from '../objects/curvedFracture'
import { fragmentHullScale, type FragmentGeometry } from '../objects/cuboidFracture'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { clipGeometry, type TriangleBlocks } from './clipGeometry'

type Size = WorkpieceDefinition['dimensions']

export const { size, center: middle, tall, outline } = shape

/** Radius and height covered by the depth map, in units of the fruit's width. */
export const depthMap = { radius: 0.54, bottom: -0.54, height: 1.08 }
const columns = 128
const rows = 256
let depths: Float32Array | undefined

// Distance below the skin of the unlobed fruit, negative outside.
function depthField() {
  if (depths) return depths
  depths = new Float32Array(columns * rows)
  const line = outline.map(([y, r]) => [r / 2, y * tall])
  for (let i = 0; i < depths.length; i++) {
    const x = (i % columns + 0.5) / columns * depthMap.radius
    const y = (Math.floor(i / columns) + 0.5) / rows * depthMap.height + depthMap.bottom
    let nearest = Infinity
    let inside = false
    for (let k = 1; k < line.length; k++) {
      const [ax, ay] = line[k - 1]
      const [bx, by] = line[k]
      const dx = bx - ax
      const dy = by - ay
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)))
      nearest = Math.min(nearest, (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2)
      if (ay > y !== by > y && x < ax + (y - ay) / dy * dx) inside = !inside
    }
    depths[i] = inside ? Math.sqrt(nearest) : -Math.sqrt(nearest)
  }
  return depths
}

/** The same depths for the flesh shader. */
export function depthTexture() {
  const texture = new DataTexture(Uint16Array.from(depthField(), DataUtils.toHalfFloat), columns, rows, RedFormat, HalfFloatType)
  texture.magFilter = texture.minFilter = LinearFilter
  texture.needsUpdate = true
  return texture
}

const step = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

function lookUp(radius: number, y: number) {
  const map = depthField()
  const u = Math.min(columns - 1.001, Math.max(0, radius / 2 / depthMap.radius * columns - 0.5))
  const v = Math.min(rows - 1.001, Math.max(0, (y * tall - depthMap.bottom) / depthMap.height * rows - 0.5))
  const i = Math.floor(v) * columns + Math.floor(u)
  const s = u % 1
  const t = v % 1
  return (map[i] * (1 - s) + map[i + 1] * s) * (1 - t) + (map[i + columns] * (1 - s) + map[i + columns + 1] * s) * t
}

/** Depth below the peel at a point of the intact fruit. Undoes place() in scripts/preview/apple.py. */
export function appleDepth(point: Vector3, { width, height, depth }: Size) {
  const x = point.x / width * size[0] + middle[0]
  const y = (point.y / height * size[1] + middle[1]) / tall
  const z = point.z / depth * size[2] + middle[2]
  let radius = 2 * Math.sqrt(x * x + z * z)
  // The lobes only matter near the peel.
  const rough = lookUp(radius, y)
  if (Math.abs(rough) > 0.12) return width * rough
  let level = y
  for (let i = 0; i < 2; i++) {
    const inset = y > 0.3 ? Math.max(0, 0.32 - radius) * 0.13 : 0
    const lobe = Math.cos(5 * Math.atan2(z, x + inset) + level)
    radius = 2 * Math.sqrt((x + inset) ** 2 + z * z) / (1 + 0.014 * lobe)
    level = y - 0.009 * Math.sin(Math.min(1, radius) * Math.PI) * Math.min(1, Math.max(0, (y - 0.17) / 0.1)) * lobe
  }
  return width * lookUp(radius, level)
}

/** The faces that a wedge left flat. The smaller pieces inside this one keep them. */
export const appleBlades = (piece: FragmentGeometry) => piece.sliced ? cutPlanes(piece) : []

// Flesh snaps along a rough surface. One field in the intact fruit's frame keeps opposite faces matched.
function tear(p: Vector3, amount: number) {
  const { x, y, z } = p
  const ridge = (a: number) => 1.27 - 2 * Math.abs(Math.sin(a))
  return new Vector3(
    ridge(17 * y + 11 * z + 1.1 * Math.sin(13 * x + 5 * z)) + 0.5 * Math.sin(47 * y - 31 * z + 2 * Math.sin(19 * x)),
    ridge(16 * z - 13 * x + 1.1 * Math.sin(12 * y + 7 * x) + 2) + 0.5 * Math.sin(41 * x + 38 * z + 2 * Math.sin(23 * y)),
    ridge(15 * x + 14 * y + 1.1 * Math.sin(14 * z - 6 * y) + 4) + 0.5 * Math.sin(44 * y - 35 * x + 2 * Math.sin(21 * z)),
  ).multiplyScalar(amount)
}

interface Corner {
  at: Vector3
  depth: number
  id: number
  moved?: Vector3
  normal: Vector3
}

const finest = 0.062
const sides = [0, 1, 2].flatMap(axis => [1, -1].map(sign => new Vector3().setComponent(axis, sign)))

// One cut face, from the plane's part inside the other cuts, trimmed at the peel.
function face(plane: Plane, planes: readonly Plane[], dimensions: Size, blades: readonly Plane[]) {
  const { normal } = plane
  const across = new Vector3(Math.abs(normal.x) < 0.7 ? 1 : 0, Math.abs(normal.x) < 0.7 ? 0 : 1, 0).cross(normal).normalize()
  const up = normal.clone().cross(across)
  const origin = normal.clone().multiplyScalar(-plane.constant)
  let polygon = [[-2, -2], [2, -2], [2, 2], [-2, 2]].map(([u, v]) => origin.clone().addScaledVector(across, u).addScaledVector(up, v))
  // Bounded by shared planes, adjoining faces split their common edge alike.
  for (const side of sides) polygon = clip(polygon, side, dimensions.height * 0.53)
  for (const other of planes) if (other !== plane) polygon = clip(polygon, other.normal, -other.constant)

  let count = 0
  const corner = (at: Vector3): Corner => ({ at, depth: appleDepth(at, dimensions), id: count++, normal: new Vector3() })
  const middles = new Map<number, Corner>()
  const crossings = new Map<number, Corner>()
  const between = (a: Corner, b: Corner) => a.id < b.id ? a.id * 65536 + b.id : b.id * 65536 + a.id
  function middle(a: Corner, b: Corner) {
    const key = between(a, b)
    let found = middles.get(key)
    if (!found) middles.set(key, found = corner(a.at.clone().lerp(b.at, 0.5)))
    return found
  }
  function crossing(a: Corner, b: Corner) {
    const key = between(a, b)
    let found = crossings.get(key)
    if (!found) {
      if (a.depth < 0) [a, b] = [b, a]
      const near = corner(a.at.clone().lerp(b.at, a.depth / (a.depth - b.depth)))
      const [from, to] = near.depth > 0 ? [near, b] : [a, near]
      const span = from.depth - to.depth
      crossings.set(key, found = corner(from.at.clone().lerp(to.at, span ? from.depth / span : 0)))
      found.depth = 0
    }
    return found
  }

  // Follow the curve of the peel between two crossings.
  function rim(a: Corner, b: Corner, deepest: number) {
    const outward = b.at.clone().sub(a.at).cross(normal).normalize()
    const mid = corner(a.at.clone().lerp(b.at, 0.5))
    // A hollow curve could fold a tiny triangle over.
    if (mid.depth < -0.3 * deepest) return
    const next = corner(mid.at.clone().addScaledVector(outward, mid.depth))
    const slope = mid.depth - next.depth
    if (Math.abs(slope) > 0.3 * Math.abs(mid.depth)) mid.at.addScaledVector(outward, mid.depth * mid.depth / slope)
    mid.depth = 0
    return mid
  }

  const triangles: Corner[] = []
  function split(a: Corner, b: Corner, c: Corner) {
    const ab = a.at.distanceTo(b.at)
    const bc = b.at.distanceTo(c.at)
    const ca = c.at.distanceTo(a.at)
    const longest = Math.max(ab, bc, ca)
    if (Math.max(a.depth, b.depth, c.depth) < -1.1 * longest) return
    if (longest > finest) {
      if (bc > ab && bc >= ca) [a, b, c] = [b, c, a]
      else if (ca > ab && ca > bc) [a, b, c] = [c, a, b]
      const mid = middle(a, b)
      split(a, mid, c)
      split(mid, b, c)
      return
    }
    let kept: Corner[] = []
    let leave: Corner | undefined
    let enter: Corner | undefined
    for (const [p, q] of [[a, b], [b, c], [c, a]]) {
      if (p.depth >= 0) kept.push(p)
      if (p.depth >= 0 === q.depth >= 0) continue
      const end = crossing(p, q)
      kept.push(end)
      if (p.depth >= 0) leave = end
      else enter = end
    }
    if (leave && enter) {
      const curve = rim(leave, enter, Math.max(...kept.map(point => point.depth)))
      const start = kept.indexOf(enter)
      if (curve) kept = [curve, ...kept.slice(start), ...kept.slice(0, start)]
    }
    for (let i = 2; i < kept.length; i++) triangles.push(kept[0], kept[i - 1], kept[i])
  }
  const corners = polygon.map(corner)
  for (let i = 2; i < corners.length; i++) split(corners[0], corners[i - 1], corners[i])

  for (const point of triangles) {
    if (point.moved) continue
    let amount = 0.0145 * step(0, 0.085, point.depth)
    for (const blade of blades) amount *= step(0, 0.05, Math.abs(blade.distanceToPoint(point.at)))
    point.moved = amount ? tear(point.at, amount).add(point.at) : point.at
  }
  // Soft within a face, creased between two.
  const ab = new Vector3()
  const ac = new Vector3()
  for (let i = 0; i < triangles.length; i += 3) {
    const [a, b, c] = [triangles[i], triangles[i + 1], triangles[i + 2]]
    ab.subVectors(b.moved!, a.moved!).cross(ac.subVectors(c.moved!, a.moved!))
    for (const point of [a, b, c]) point.normal.add(ab)
  }
  return triangles
}

/**
 * One piece of the fruit in its body frame. The fracture cells follow a coarse outline with a flat
 * base, so only their cuts are used, on the display model.
 */
export function applePiece(
  model: BufferGeometry, blocks: TriangleBlocks, cell: FragmentGeometry, dimensions: Size, cap: number, blades: readonly Plane[],
) {
  const planes = cutPlanes(cell)
  const { groups } = model
  model.groups = groups.slice(0, 1)
  const peel = clipGeometry(model, planes, undefined, blocks)
  model.groups = groups
  const flesh = planes.flatMap(plane => face(plane, planes, dimensions, blades))
  // The stalk stays whole, on the piece that holds its root.
  const root = stalkRoot(dimensions)
  const { start, count: length } = groups[1]
  const stalk = planes.every(plane => plane.distanceToPoint(root) <= 0) ? length : 0

  const skin = peel.attributes.position.count
  const count = skin + stalk + flesh.length
  const piece = new BufferGeometry()
  for (const [name, attribute] of Object.entries(peel.attributes)) {
    const { itemSize } = attribute
    const values = new Float32Array(count * itemSize)
    values.set(attribute.array)
    values.set((model.attributes[name].array as Float32Array).subarray(start * itemSize, (start + stalk) * itemSize), skin * itemSize)
    piece.setAttribute(name, new BufferAttribute(values, itemSize))
  }
  peel.dispose()
  const { position, normal } = piece.attributes
  flesh.forEach(({ moved, normal: facing }, i) => {
    const at = skin + stalk + i
    position.setXYZ(at, moved!.x, moved!.y, moved!.z)
    const scale = 1 / (facing.length() || 1)
    normal.setXYZ(at, facing.x * scale, facing.y * scale, facing.z * scale)
  })
  piece.addGroup(0, skin, groups[0].materialIndex)
  piece.addGroup(skin, stalk, groups[1].materialIndex)
  piece.addGroup(skin + stalk, flesh.length, cap)
  piece.setAttribute('restPosition', position.clone())
  const { x, y, z } = cell.center
  // Only positions move. Normals keep their direction under both.
  for (let i = 0; i < count; i++) {
    position.setXYZ(i, (position.getX(i) - x) * fragmentHullScale, (position.getY(i) - y) * fragmentHullScale, (position.getZ(i) - z) * fragmentHullScale)
  }
  return piece
}
