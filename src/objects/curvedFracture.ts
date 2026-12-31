import { IcosahedronGeometry, Plane, Quaternion, Triangle, Vector3 } from 'three'
import { appleRings, glassProfile, mugHandle, profiles } from './catalogueSolids'
import type { Split } from './contactFracture'
import type { FragmentGeometry } from './cuboidFracture'
import { lampProfile } from './lavaLamp'
import type { WorkpieceDefinition } from './workpieceDefinitions'

type Size = WorkpieceDefinition['dimensions']
type Face = { points: Vector3[]; skin: boolean; fresh?: boolean }

export function randomSequence(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

// Clip a convex polygon and optionally collect the perimeter of a new cut.
export function clip(points: Vector3[], normal: Vector3, distance: number, rim?: Vector3[]) {
  const result: Vector3[] = []
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    const da = normal.dot(a) - distance
    const db = normal.dot(b) - distance
    if (da <= 0) result.push(a)
    if ((da <= 0) === (db <= 0)) continue
    const intersection = a.clone().lerp(b, da / (da - db))
    result.push(intersection)
    if (rim && !includes(rim, intersection)) rim.push(intersection)
  }
  return result
}

// Neighbouring faces cross the cut one after the other, so look at the latest points first.
function includes(points: Vector3[], { x, y, z }: Vector3) {
  for (let i = points.length - 1; i >= 0; i--) {
    const p = points[i]
    if ((p.x - x) ** 2 + (p.y - y) ** 2 + (p.z - z) ** 2 < 1e-14) return true
  }
  return false
}

function average(points: Vector3[]) {
  return points.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(points.length)
}

function cutSolid(faces: Face[], normal: Vector3, distance: number, fresh = false) {
  const rim: Vector3[] = []
  const result: Face[] = []
  const { x, y, z } = normal
  for (const face of faces) {
    // Most faces are not cut.
    let inside = 0
    for (const point of face.points) if (x * point.x + y * point.y + z * point.z - distance <= 0) inside++
    if (!inside) continue
    if (inside === face.points.length) {
      result.push(face)
      continue
    }
    const points = clip(face.points, normal, distance, rim)
    if (points.length >= 3) result.push({ points, skin: face.skin })
  }
  if (rim.length >= 3) {
    const center = average(rim)
    const u = rim[0].clone().sub(center).normalize()
    const v = normal.clone().cross(u).normalize()
    const angle = (p: Vector3) => Math.atan2(p.dot(v) - center.dot(v), p.dot(u) - center.dot(u))
    rim.sort((a, b) => angle(a) - angle(b))
    // A cut through the apple's shoulder can have a concave rim. A fan
    // rooted at a rim vertex can then reverse some triangles and produce
    // opposing clipping planes for the same cut. Fan from the sorting
    // centre in that case, preserving the outward winding on both halves.
    const edge = new Vector3()
    const radial = new Vector3()
    const folded = rim.some((p, i) => i > 0 && i < rim.length - 1 &&
      edge.subVectors(p, rim[0]).cross(radial.subVectors(rim[i + 1], rim[0])).dot(normal) < -1e-12)
    if (folded) {
      rim.forEach((p, i) => result.push({ points: [center, p, rim[(i + 1) % rim.length]], skin: false, fresh }))
    } else result.push({ points: rim, skin: false, fresh })
  }
  return result
}

function fragment(faces: Face[]): FragmentGeometry {
  const outer: number[] = []
  const cuts: number[] = []
  const vertices: number[] = []
  let volume = 0
  let x = 0
  let y = 0
  let z = 0
  let freshCuts: number[] | undefined
  for (const { points, skin, fresh } of faces) {
    const indices = skin ? outer : fresh ? (freshCuts ??= []) : cuts
    const offset = vertices.length / 3
    for (const point of points) vertices.push(point.x, point.y, point.z)
    const a = points[0]
    for (let i = 1; i < points.length - 1; i++) {
      const b = points[i]
      const c = points[i + 1]
      const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z
      const vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z
      if ((uy * vz - uz * vy) ** 2 + (uz * vx - ux * vz) ** 2 + (ux * vy - uy * vx) ** 2 < 1e-24) continue
      const tetra = (a.x * (b.y * c.z - b.z * c.y) + a.y * (b.z * c.x - b.x * c.z) + a.z * (b.x * c.y - b.y * c.x)) / 6
      volume += tetra
      x += (a.x + b.x + c.x) * (tetra / 4)
      y += (a.y + b.y + c.y) * (tetra / 4)
      z += (a.z + b.z + c.z) * (tetra / 4)
      indices.push(offset, offset + i, offset + i + 1)
    }
  }
  const center = new Vector3(x, y, z).divideScalar(volume)
  for (let i = 0; i < vertices.length; i += 3) {
    vertices[i] -= center.x
    vertices[i + 1] -= center.y
    vertices[i + 2] -= center.z
  }
  // Group new caps last without changing the order used to integrate volume.
  const indices = outer.concat(cuts)
  const freshCutIndex = freshCuts && indices.length
  if (freshCuts) indices.push(...freshCuts)
  return { center, volume, freshCutIndex, indices, exteriorIndexCount: outer.length, vertices }
}

// Reuse the solid clipper on the original triangulation. Keep skin and
// interior faces distinct so the cut can also drive the display mesh.
export const splitSolid: Split<FragmentGeometry> = (cell, normal, distance) => {
  const { vertices, indices, center } = cell
  const points: Vector3[] = []
  for (let i = 0; i < vertices.length; i += 3) {
    points.push(new Vector3(vertices[i] + center.x, vertices[i + 1] + center.y, vertices[i + 2] + center.z))
  }
  let nearest = Infinity
  let farthest = -Infinity
  for (const point of points) {
    const depth = normal.dot(point) - distance
    nearest = Math.min(nearest, depth)
    farthest = Math.max(farthest, depth)
  }
  if (nearest > -0.003 || farthest < 0.003) return
  const faces: Face[] = []
  for (let i = 0; i < indices.length; i += 3) {
    faces.push({ points: [points[indices[i]], points[indices[i + 1]], points[indices[i + 2]]], skin: i < cell.exteriorIndexCount })
  }
  const a = fragment(cutSolid(faces, normal, distance, true))
  const b = fragment(cutSolid(faces, normal.clone().negate(), -distance, true))
  // Skip grazing cuts and non-convex sections that cannot form a closed cap.
  if (!(Math.min(a.volume, b.volume) > Math.max(0.000002, cell.volume * 0.035)
    && Math.abs(a.volume + b.volume - cell.volume) < cell.volume * 1e-5)) return
  return [a, b]
}

/** The part of a solid on the near side of a plane, however thin the slice it loses. */
export function trimSolid({ vertices, indices, center, exteriorIndexCount }: FragmentGeometry, normal: Vector3, distance: number) {
  const point = (i: number) => new Vector3().fromArray(vertices, i * 3).add(center as Vector3)
  const faces = Array.from({ length: indices.length / 3 }, (_, i): Face =>
    ({ points: [0, 1, 2].map(j => point(indices[i * 3 + j])), skin: i * 3 < exteriorIndexCount }))
  return fragment(cutSolid(faces, normal, distance, true))
}

export function melonPattern(size: Size, rotation: Quaternion, random?: () => number) {
  const radius = size.width / 2
  const mesh = new IcosahedronGeometry(radius, 3)
  const { position } = mesh.attributes
  const skin: Face[] = []
  for (let i = 0; i < position.count; i += 3) {
    skin.push({ points: [0, 1, 2].map(j => new Vector3().fromBufferAttribute(position, i + j)), skin: true })
  }
  mesh.dispose()
  if (!random) return [fragment(skin)]

  // The sides bow out between the two loaded caps. Space the cracks around
  // the press axis, leaving an irregular heart that can escape the rind.
  const sides = 5 + Math.floor(3 * random())
  const phase = random() * Math.PI * 2
  const seeds: Vector3[] = []
  function site(angle: number, reach: number, height: number) {
    seeds.push(new Vector3(reach * Math.cos(angle), height, reach * Math.sin(angle))
      .multiplyScalar(radius).applyQuaternion(rotation))
  }
  for (let i = 0; i < sides; i++) {
    site(phase + (i + 0.5 * random()) * 2 * Math.PI / sides, 0.7 + 0.18 * random(), 0.5 * random() - 0.25)
  }
  for (const sign of [-1, 1]) {
    site(random() * 2 * Math.PI, 0.17, sign * 0.84)
    site(random() * 2 * Math.PI, 0.12, sign * 0.23)
  }
  site(phase, 0.23, 0)
  site(phase + Math.PI, 0.19, 0)
  return fruitPieces(skin, seeds)
}

// The shoulder quads are not planar. Use the same diagonal as the display
// mesh so volume and cut rims agree for every head.
export function applePattern(size: Size, seed?: number) {
  const rings = appleRings(size)
  const skin: Face[] = [{ points: rings[0], skin: true }, { points: rings.at(-1)!.slice().reverse(), skin: true }]
  for (let i = 1; i < rings.length; i++) {
    const a = rings[i - 1]
    const b = rings[i]
    for (let j = 0; j < a.length; j++) {
      const k = (j + 1) % a.length
      skin.push({ points: [a[j], b[j], b[k]], skin: true }, { points: [a[j], b[k], a[k]], skin: true })
    }
  }
  if (seed === undefined) return [fragment(skin)]
  const random = randomSequence(seed)
  const direction = () => new Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize()
  return fruitPieces(skin, Array.from({ length: 13 }, () => direction().multiplyScalar(size.width / 2 * (0.25 + 0.62 * random()))))
}

function fruitPieces(skin: Face[], seeds: Vector3[]) {
  return seeds.map(seed => {
    let faces = skin
    for (const other of seeds) {
      if (other === seed) continue
      const normal = other.clone().sub(seed).normalize()
      faces = cutSolid(faces, normal, normal.dot(seed.clone().lerp(other, 0.5)))
    }
    return fragment(faces)
  })
}

// Cut the surface in unwrapped coordinates. Repeated seeds across the
// seam make the shards meet continuously around the cylinder.
type Cut = <T>(part: T, cell: FragmentGeometry, split: Split<T>) => T[]

export function cutProfilePattern(
  size: Size, geometry: 'glass' | 'egg' | 'bulb' | 'mug' | 'lavalamp', seed: number, count: number,
  density: (position: Vector3) => number, cut: Cut,
) {
  const profile = geometry === 'glass' ? glassProfile : geometry === 'lavalamp' ? lampProfile : profiles[geometry]
  const splits = geometry === 'glass' || geometry === 'mug' ? 2 : 1
  const random = randomSequence(seed)
  const width = Math.PI * size.depth
  const half = size.height / 2
  // The first hollow ring above a solid base, or zero for a shell without one.
  const floor = profile[0][1] ? profile.findIndex(([, , inner]) => inner > 0) : 0
  const bottom = profile[floor][0] * size.height
  const top = profile.at(-1)![0] * size.height
  // Sample the intact wall in material coordinates. Project each candidate
  // onto the actual shoulder/rim before evaluating the tool's stress field.
  const seeds: Vector3[] = []
  while (seeds.length < count) {
    const x = random() * width
    const y = bottom + random() * (top - bottom)
    const i = profile.findIndex(([h], index) => index > 0 && h >= y / size.height)
    const [y0, r0] = profile[i - 1]
    const [y1, r1] = profile[i]
    const r = (r0 + (r1 - r0) * (y / size.height - y0) / (y1 - y0)) * size.depth / 2
    const angle = x * 2 / size.depth
    const surface = new Vector3(r * Math.cos(angle) + (size.depth - size.width) / 2, y, r * Math.sin(angle))
    if (random() < density(surface)) seeds.push(new Vector3(x, y, 0))
  }
  // Unwrapped cuts would all meet at the axis and slice the floor like a pie.
  // Keep a ring of it on the wall and break the plate within on its own.
  // Its corners lie on wall columns, so both sides share the same edges.
  const start = floor && Math.floor(random() * 40)
  const corners = Array.from({ length: floor && 6 }, (_, i) => {
    const angle = (start + Math.round(i * 40 / 6)) * Math.PI / 20
    const r = (0.68 + 0.24 * random()) * profile[floor][2] * size.depth / 2
    return new Vector3(r * Math.cos(angle), 0, r * Math.sin(angle))
  })
  const sides = corners.map((p, i) => {
    const q = corners[(i + 1) % corners.length]
    const normal = new Vector3(q.z - p.z, 0, p.x - q.x).normalize()
    return { normal, distance: normal.dot(p) }
  })
  const at = ({ x, z }: Vector3, y: number, r = 1) => new Vector3(x * r + (size.depth - size.width) / 2, y, z * r)
  const up = new Vector3(0, 1, 0)
  const down = new Vector3(0, -1, 0)
  const spacing = width / 40
  // The direction from the axis to a point on a wall column's flat facet.
  function facet(x: number, col: number) {
    const a = col * Math.PI / 20
    const b = (col + 1) * Math.PI / 20
    const t = x / spacing - col
    return new Vector3((1 - t) * Math.cos(a) + t * Math.cos(b), 0, (1 - t) * Math.sin(a) + t * Math.sin(b))
  }
  // Continue a shard that reaches the floor straight down, with its part of the ring.
  function floorRing(polygon: Vector3[]) {
    const faces: Face[] = []
    const base = polygon.filter(p => p.y - bottom < 1e-8).map(p => p.x)
    const from = Math.min(...base)
    const to = Math.max(...base)
    // Core at the bottom, up the outer wall, then back across the floor to the core.
    const section = (x: number, col: number) => {
      const out = facet(x, col)
      const reach = Math.min(...sides.map(({ normal, distance }) => normal.dot(out) > 0 ? distance / normal.dot(out) : Infinity))
      return [at(out, -half, reach), ...profile.slice(0, floor + 1).map(([y, r]) => at(out, y * size.height, r * size.depth / 2)),
        at(out, bottom, profile[floor][2] * size.depth / 2), at(out, bottom, reach)]
    }
    for (let col = Math.floor(from / spacing); col * spacing < to; col++) {
      const x0 = Math.max(from, col * spacing)
      const x1 = Math.min(to, (col + 1) * spacing)
      if (x1 - x0 < 1e-8) continue
      const a = section(x0, col)
      const b = section(x1, col)
      for (let i = 0; i < a.length; i++) {
        // The wall stands on the rest of the floor's edge.
        if (i === floor + 1) continue
        const k = (i + 1) % a.length
        faces.push({ points: [a[i], a[k], b[k], b[i]], skin: k > 0 })
      }
      if (x0 === from) faces.push({ points: a.slice().reverse(), skin: false })
      if (x1 === to) faces.push({ points: b, skin: false })
    }
    return faces
  }
  function wall(polygon: Vector3[], split?: Vector3, offset = 0): FragmentGeometry {
    const faces = floor ? floorRing(polygon) : []
    // Tessellate in the flat pattern first. Every shard then follows the
    // shoulder, lip and curved wall, even when it spans several profile rings.
    const left = Math.floor(Math.min(...polygon.map(p => p.x)) / spacing)
    const right = Math.ceil(Math.max(...polygon.map(p => p.x)) / spacing)
    const east = new Vector3(1, 0, 0)
    const west = new Vector3(-1, 0, 0)
    const walls = polygon.map((p, i) => {
      const q = polygon[(i + 1) % polygon.length]
      const normal = new Vector3(q.y - p.y, p.x - q.x, 0).normalize()
      return { normal, distance: normal.dot(p) }
    })
    for (let i = floor + 1; i < profile.length; i++) {
      const [y0, r0, inner0] = profile[i - 1]
      const [y1, r1, inner1] = profile[i]
      const strip = clip(clip(polygon, down, -y0 * size.height), up, y1 * size.height)
      if (strip.length < 3) continue
      for (let col = left; col < right; col++) {
        const panel = clip(clip(strip, west, -col * spacing), east, (col + 1) * spacing)
        if (panel.length < 3) continue
        function wrap(p: Vector3, start: number, end: number) {
          const r = (start + (end - start) * (p.y / size.height - y0) / (y1 - y0)) * size.depth / 2
          return at(facet(p.x, col), p.y, r)
        }
        const outer = panel.map(p => wrap(p, r0, r1))
        const inner = panel.map(p => wrap(p, inner0, inner1))
        faces.push({ points: outer.slice().reverse(), skin: true })
        if (inner0 || inner1) faces.push({ points: inner, skin: true })
        for (let j = 0; j < panel.length; j++) {
          const k = (j + 1) % panel.length
          if (!walls.some(({ normal, distance }) => Math.abs(normal.dot(panel[j]) - distance) < 1e-8 &&
            Math.abs(normal.dot(panel[k]) - distance) < 1e-8)) continue
          if (floor && Math.max(panel[j].y, panel[k].y) - bottom < 1e-8) continue
          const end = Math.min(Math.abs(panel[j].y - bottom), Math.abs(panel[j].y - top)) < 1e-8 && Math.abs(panel[j].y - panel[k].y) < 1e-8
          // A tapered wall can twist this quad. Use the same diagonal on
          // both sides of the seam so neighbouring volumes cancel exactly.
          const quad = [outer[j], outer[k], inner[k], inner[j]]
          if (panel[j].y > panel[k].y) quad.push(quad.shift()!)
          const fresh = split && Math.abs(split.dot(panel[j]) - offset) < 1e-8 &&
            Math.abs(split.dot(panel[k]) - offset) < 1e-8
          faces.push({ points: quad, skin: end, fresh })
        }
      }
    }
    return fragment(faces)
  }
  // The head only subdivides some primary cells. Reuse an uncut cell's
  // tessellation when attaching the secondary fracture tree.
  function build(polygon: Vector3[], depth: number, cell = wall(polygon)): FragmentGeometry {
    if (!depth || cell.volume < (geometry === 'egg' || geometry === 'bulb' || geometry === 'lavalamp' ? 0.00018 : 0.00055)) return cell
    const angle = random() * Math.PI
    const normal = new Vector3(Math.cos(angle), Math.sin(angle), 0)
    const distance = normal.dot(average(polygon))
    const children = [1, -1].map(sign => {
      const part = clip(polygon, normal.clone().multiplyScalar(sign), distance * sign)
      return build(part, depth - 1, wall(part, normal, distance))
    })
    return { ...cell, children }
  }
  function snap(cell: FragmentGeometry, depth: number): FragmentGeometry {
    if (!depth || cell.volume < 0.00055) return cell
    const angle = random() * Math.PI
    const normal = new Vector3(Math.cos(angle), 0, Math.sin(angle))
    const children = splitSolid(cell, normal, normal.dot(cell.center))
    return children ? { ...cell, children: children.map(child => snap(child, depth - 1)) } : cell
  }
  function floorPlates() {
    const low = corners.map(p => at(p, -half))
    const high = corners.map(p => at(p, bottom))
    const plate: Face[] = [{ points: low, skin: true }, { points: high.slice().reverse(), skin: true },
      ...low.map((p, i) => {
        const k = (i + 1) % low.length
        return { points: [p, high[i], high[k], low[k]], skin: false }
      })]
    const centers = Array.from({ length: 4 }, (_, i) => {
      const angle = (i + 0.7 * random()) * Math.PI / 2
      const r = (0.15 + 0.35 * random()) * profile[floor][2] * size.depth / 2
      return at(new Vector3(Math.cos(angle), 0, Math.sin(angle)), 0, r)
    })
    return centers.flatMap(center => {
      let faces = plate
      for (const other of centers) {
        if (other === center) continue
        const normal = other.clone().sub(center).normalize()
        faces = cutSolid(faces, normal, normal.dot(center.clone().lerp(other, 0.5)))
      }
      const cell = fragment(faces)
      return cut(cell, cell, splitSolid).map(part => snap(part, splits))
    })
  }
  const shell = seeds.flatMap(seed => {
    let polygon = [new Vector3(seed.x - width, bottom, 0), new Vector3(seed.x + width, bottom, 0),
      new Vector3(seed.x + width, top, 0), new Vector3(seed.x - width, top, 0)]
    for (const other of seeds) {
      for (const shift of [-width, 0, width]) {
        if (other === seed && !shift) continue
        const neighbour = other.clone()
        neighbour.x += shift
        const normal = neighbour.sub(seed)
        polygon = clip(polygon, normal, normal.dot(seed) + normal.lengthSq() / 2)
      }
    }
    // Project tool planes onto the tangent of each unwrapped wall patch.
    // Splitting here keeps both skins and the hollow interior intact.
    const cell = wall(polygon)
    const mid = average(polygon)
    const angle = mid.x * 2 / size.depth
    const radius = Math.hypot(cell.center.x + (size.width - size.depth) / 2, cell.center.z)
    const parts = cut(polygon, cell, (poly, n, d) => {
      const normal = new Vector3((n.z * Math.cos(angle) - n.x * Math.sin(angle)) * 2 * radius / size.depth, n.y, 0)
      const distance = d - n.dot(cell.center) + normal.dot(mid)
      const depths = poly.map(p => normal.dot(p) - distance)
      if (Math.min(...depths) > -0.006 || Math.max(...depths) < 0.006) return
      const a = clip(poly, normal, distance)
      const b = clip(poly, normal.clone().negate(), -distance)
      if (a.length < 3 || b.length < 3) return
      return [a, b]
    })
    const shards = parts.map(part => build(part, splits, part === polygon ? cell : undefined))
    if (shards.some(s => !(s.volume > 0.000002))) return [build(polygon, splits, cell)]
    return shards
  })
  return floor ? [...shell, ...floorPlates()] : shell
}

// Split the ceramic loop across its arc, leaving the central opening clear.
// The collider needs fewer facets than the display.
export function handlePieces(size: Size, detail = 1) {
  function ring(step: number) {
    return Array.from({ length: 12 * detail }, (_, i) => mugHandle(size, step / (24 * detail), i / (12 * detail), new Vector3()))
  }
  return Array.from({ length: 4 }, (_, part) => {
    let a = ring(part * 6 * detail)
    const faces: Face[] = [{ points: a, skin: false }]
    for (let j = 1; j <= 6 * detail; j++) {
      const b = ring(part * 6 * detail + j)
      for (let k = 0; k < a.length; k++) {
        const next = (k + 1) % a.length
        faces.push({ points: [a[k], b[k], b[next], a[next]], skin: true })
      }
      a = b
    }
    faces.push({ points: a.reverse(), skin: false })
    return fragment(faces)
  })
}

/** The planes of a piece's cut faces, in the intact object's frame. */
export function cutPlanes({ vertices, indices, exteriorIndexCount, center }: FragmentGeometry) {
  const points: Vector3[] = []
  for (let i = 0; i < vertices.length; i += 3) points.push(new Vector3().fromArray(vertices, i).add(center))
  const planes: Plane[] = []
  const triangle = new Triangle()
  for (let i = exteriorIndexCount; i < indices.length; i += 3) {
    triangle.set(points[indices[i]], points[indices[i + 1]], points[indices[i + 2]])
    if (triangle.getArea() < 5e-7) continue
    const plane = triangle.getPlane(new Plane())
    if (planes.some(other => other.normal.distanceTo(plane.normal) < 1e-4 && Math.abs(other.constant - plane.constant) < 1e-4)) continue
    // A cut through the concave shoulder or stem well can leave a reversed sliver. The piece is never in front of a real cut.
    if (points.every(point => plane.distanceToPoint(point) < 1e-5)) planes.push(plane)
  }
  return planes
}
