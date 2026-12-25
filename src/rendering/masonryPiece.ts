import brick from '../assets/models/brick.json'
import block from '../assets/models/concrete.json'
import tile from '../assets/models/tile.json'
import type { FragmentGeometry } from '../objects/cuboidFracture'

function lattice(i: number, j: number, k: number) {
  let n = Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ Math.imul(k, 83492791)
  n = Math.imul(n ^ (n >>> 13), 1274126177)
  return ((n ^ (n >>> 16)) >>> 0) / 2 ** 31 - 1
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t

/** Smooth value noise in -1..1, matching scripts/preview/masonry.py so chips stay put when the brick breaks. */
function noise(x: number, y: number, z: number, scale: number, shift: number) {
  x = x * scale + shift
  y = y * scale + shift
  z = z * scale + shift
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z)
  let u = x - i, v = y - j, w = z - k
  u *= u * (3 - 2 * u)
  v *= v * (3 - 2 * v)
  w *= w * (3 - 2 * w)
  return mix(
    mix(mix(lattice(i, j, k), lattice(i + 1, j, k), u), mix(lattice(i, j + 1, k), lattice(i + 1, j + 1, k), u), v),
    mix(mix(lattice(i, j, k + 1), lattice(i + 1, j, k + 1), u), mix(lattice(i, j + 1, k + 1), lattice(i + 1, j + 1, k + 1), u), v),
    w)
}

/** The larger of two distances with an eased edge k wide. */
function both(a: number, b: number, k: number) {
  const h = Math.min(1, Math.max(0, 0.5 + 0.5 * (a - b) / k))
  return mix(b, a, h) + k * h * (1 - h)
}

function box([w, h, d]: number[], ease: number, x: number, y: number, z: number) {
  const a = Math.abs(x) - w + ease, b = Math.abs(y) - h + ease, c = Math.abs(z) - d + ease
  return Math.hypot(Math.max(a, 0), Math.max(b, 0), Math.max(c, 0)) + Math.min(Math.max(a, b, c), 0) - ease
}

function chipped(distance: number, chips: number[][], x: number, y: number, z: number) {
  for (const chip of chips) {
    const radius = chip[3], dx = x - chip[0]
    if (Math.abs(dx) > radius * 1.9) continue
    const dy = y - chip[1], dz = z - chip[2]
    if (Math.max(Math.abs(dy), Math.abs(dz)) > radius * 1.9) continue
    distance = Math.max(distance, radius * (1 + 0.38 * noise(x, y, z, 0.9 / radius, 7) + 0.16 * noise(x, y, z, 2.6 / radius, 2))
      - Math.hypot(dx * 0.72, dy * 1.15, dz))
  }
  return distance
}

interface Solid {
  readonly half: number[]
  /** Spacing of the sampling grid. */
  readonly step: number
  /** Width worn off sharp edges. The grid cannot resolve a thinner one. */
  readonly crumble: number
  /** Distance outside the unbroken surface. */
  readonly skin: (x: number, y: number, z: number) => number
  /** Relief shared by both sides of a crack, so fresh pieces fit together. */
  readonly torn: (x: number, y: number, z: number) => number
  /** How far a brittle surface layer breaks back from a crack on both sides. */
  readonly flaked?: (x: number, y: number, z: number) => number
  /** Collision sections stop flat beside a hollow. How far a face there reaches past them to the real wall. */
  readonly beyond: (axis: number, sign: number, distance: number) => number
  /** Where along X a face across Z borders a hollow. Elsewhere it joins a web. */
  readonly hollow: (x: number) => boolean
}

export const solids: Record<'brick' | 'concrete' | 'tile', Solid> = {
  brick: {
    half: brick.half,
    step: 0.02,
    crumble: 0.008,
    skin(x, y, z) {
      const hole = brick.bore - Math.min(...brick.bores.map(at => Math.hypot(x - at, z)))
      return chipped(both(box(brick.half, brick.ease, x, y, z), hole, brick.lip)
        + 0.0014 * (1 + noise(x, y, z, 11, 5)) + 0.0006 * noise(x, y, z, 46, 3), brick.chips, x, y, z)
    },
    torn: (x, y, z) => 0.012 * noise(x, y, z, 7, 21)
      + 0.012 * (0.5 - Math.abs(noise(x, y, z, 15, 4))) + 0.009 * Math.abs(noise(x, y, z, 34, 33)) - 0.003,
    beyond: (axis, sign, distance) =>
      axis === 0 && brick.bores.some(at => Math.abs(Math.abs(sign * distance - at) - 0.0702) < 1e-4) ? 0.03 : 0,
    hollow: () => true,
  },
  concrete: {
    half: block.half,
    step: 0.016,
    crumble: 0.016,
    skin(x, y, z) {
      let distance = box(block.half, block.ease, x, y, z)
      const inset = block.taper * Math.min(1, Math.max(0, 0.5 + y / (2 * block.half[1]))) + block.round
      for (const [left, right] of block.cores) {
        const a = Math.abs(x - (left + right) / 2) - (right - left) / 2 + inset, b = Math.abs(z) - block.wall + inset
        const core = Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(Math.max(a, b), 0) - block.round
        distance = both(distance, -core, block.lip)
      }
      const into = Math.abs(x) - block.half[0] + block.recess
      distance = both(distance, Math.min(into, (block.flange + 0.5 * into - Math.abs(z)) * 0.9), block.lip)
      return chipped(distance + 0.0013 * (1 + noise(x, y, z, 9, 5)) + 0.0011 * noise(x, y, z, 42, 3), block.chips, x, y, z)
    },
    torn: (x, y, z) => 0.7 * (0.013 * noise(x, y, z, 6, 21)
      + 0.011 * (0.5 - Math.abs(noise(x, y, z, 13, 4))) + 0.011 * Math.abs(noise(x, y, z, 30, 33)) - 0.004),
    beyond: (axis, sign, distance) =>
      axis === 0 && block.cores.flat().some(at => Math.abs(sign * distance - at) < 1e-4)
      || axis === 2 && Math.abs(distance + block.wall) < 1e-5 ? 0.035 : 0,
    hollow: x => block.cores.some(([left, right]) => x > left && x < right),
  },
  tile: {
    half: tile.half,
    step: 0.01,
    crumble: 0.007,
    skin(x, y, z) {
      const [w, h] = tile.half
      const a = Math.abs(x) - w + tile.round, b = Math.abs(z) - w + tile.round
      const side = Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(Math.max(a, b), 0) - tile.round + tile.slope * (h - y)
      const slab = both(both(side, y - h, tile.pillow), -h - y, 0.008)
      // Grooves in the back hold the mortar.
      const strip = Math.abs(z / 0.137 - Math.floor(z / 0.137) - 0.5) * 0.137 - 0.046
      const groove = Math.max(y + h - 0.013, Math.abs(x) - 0.4, Math.abs(z) - 0.411, strip)
      return chipped(both(slab, -groove, 0.007), tile.chips, x, y, z)
    },
    torn: (x, y, z) => 0.0065 * noise(x, y, z, 8, 21) + 0.004 * noise(x, y, z, 22, 4) + 0.0026 * Math.abs(noise(x, y, z, 40, 33)) - 0.001,
    flaked: (x, y, z) => 0.013 * Math.max(0, noise(x, y, z, 17, 6) + 0.25) * Math.min(1, Math.max(0, (y - 0.037) / 0.011)),
    beyond: () => 0,
    hollow: () => false,
  },
}
export type MasonryId = keyof typeof solids

function sampled({ half, step, skin, torn, flaked }: Solid) {
  const origin = half.map(h => -h - 2.37 * step)
  const nodes = half.map(h => Math.ceil(2 * h / step) + 6)
  const stride = [nodes[1] * nodes[2], nodes[2], 1]
  const count = nodes[0] * stride[0]
  const field = { origin, nodes, stride, skin: new Float32Array(count), relief: new Float32Array(count), flakes: flaked && new Float32Array(count) }
  for (let i = 0, at = 0; i < nodes[0]; i++) for (let j = 0; j < nodes[1]; j++) for (let k = 0; k < nodes[2]; k++, at++) {
    const x = origin[0] + i * step, y = origin[1] + j * step, z = origin[2] + k * step
    field.skin[at] = skin(x, y, z)
    field.relief[at] = torn(x, y, z)
    if (flaked) field.flakes![at] = flaked(x, y, z)
  }
  return field
}

const fields: Partial<Record<MasonryId, ReturnType<typeof sampled>>> = {}

/** Crumbles the sharp edge where two faces meet. */
function meet(a: number, b: number, crumble: number) {
  const h = crumble - Math.abs(a - b)
  return (a > b ? a : b) + (h > 0 ? h * h / (4 * crumble) : 0)
}

type Crack = [x: number, y: number, z: number, distance: number, relief: number, beyond: number]

function cracks({ center, vertices, indices }: FragmentGeometry, { half, step, beyond }: Solid) {
  const { x: cx, y: cy, z: cz } = center
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  const offset = [cx, cy, cz]
  vertices.forEach((value, i) => {
    min[i % 3] = Math.min(min[i % 3], value + offset[i % 3])
    max[i % 3] = Math.max(max[i % 3], value + offset[i % 3])
  })
  const planes: Crack[] = []
  const seen: number[][] = []
  let thickness = Infinity
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3]
    const ux = vertices[b] - vertices[a], uy = vertices[b + 1] - vertices[a + 1], uz = vertices[b + 2] - vertices[a + 2]
    const vx = vertices[c] - vertices[a], vy = vertices[c + 1] - vertices[a + 1], vz = vertices[c + 2] - vertices[a + 2]
    let x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx
    const length = Math.hypot(x, y, z)
    if (length < 1e-10) continue
    x /= length
    y /= length
    z /= length
    const distance = x * (vertices[a] + cx) + y * (vertices[a + 1] + cy) + z * (vertices[a + 2] + cz)
    if (seen.some(p => Math.abs(p[3] - distance) < 1e-5 && Math.abs(p[0] - x) + Math.abs(p[1] - y) + Math.abs(p[2] - z) < 1e-4)) continue
    seen.push([x, y, z, distance])
    let across = 0
    for (let v = 0; v < vertices.length; v += 3) {
      across = Math.max(across, x * (vertices[a] - vertices[v]) + y * (vertices[a + 1] - vertices[v + 1]) + z * (vertices[a + 2] - vertices[v + 2]))
    }
    thickness = Math.min(thickness, across)
    const outer = [x, y, z].findIndex(value => Math.abs(value) > 1 - 1e-6)
    if (outer >= 0 && Math.abs(distance - half[outer]) < 1e-5) continue
    const side = Math.sign(Math.abs(x) > 1e-6 ? x : Math.abs(y) > 1e-6 ? y : z)
    const reach = outer < 0 ? 0 : beyond(outer, side, distance)
    if (reach && side > 0) max[outer] += reach
    else if (reach) min[outer] -= reach
    planes.push([x, y, z, distance, side, reach])
  }
  // Full relief would eat holes through a thin slab, and the grid needs two nodes across it.
  const rough = Math.min(1, Math.max(0, thickness - step) / 0.09)
  // Eased edges take clay off every piece. Tighten the cracks to give it back.
  const swell = 0.003 + Math.max(0, 1.8 * step - thickness) / 2
  for (const plane of planes) {
    plane[3] += swell
    plane[4] *= rough
  }
  return { min, max, planes }
}

/**
 * Meshes one rough-faced piece in its body frame. Uses surface nets: one vertex per grid cube that
 * the surface crosses. Runs in a worker, so it returns plain arrays.
 */
export function meshPiece(cell: FragmentGeometry, id: MasonryId) {
  const shape = solids[id]
  const { step, crumble, hollow } = shape
  const { skin, relief, flakes, origin, nodes, stride } = fields[id] ??= sampled(shape)
  const parts = (cell.parts ?? [cell]).map(part => cracks(part, shape))
  // Relief pushes a crack out by up to 0.024, and the net needs a clear node around it.
  const reach = 0.024 + 1.5 * step
  const clear = 0.024 + 2.5 * step
  const from = origin.map((o, a) => Math.max(0, Math.floor((Math.min(...parts.map(p => p.min[a])) - reach - o) / step)))
  const to = origin.map((o, a) => Math.min(nodes[a] - 1, Math.ceil((Math.max(...parts.map(p => p.max[a])) + reach - o) / step)))
  const size = from.map((f, a) => to[a] - f + 1)
  const row = size[2]
  const slab = size[1] * row
  const values = new Float32Array(size[0] * slab)
  const inside = new Float64Array(row)
  const part = new Float64Array(row)
  const solid = new Uint8Array(size[0] * size[1])
  for (let i = 0, at = 0; i < size[0]; i++) for (let j = 0; j < size[1]; j++, at += row) {
    const x = origin[0] + (from[0] + i) * step
    const y = origin[1] + (from[1] + j) * step
    const z = origin[2] + from[2] * step
    const source = (from[0] + i) * stride[0] + (from[1] + j) * stride[1] + from[2]
    inside.fill(Infinity)
    const open = hollow(x)
    for (const { planes } of parts) {
      // Only the nodes near this part can matter.
      let first = 0, last = row - 1
      for (const [nx, ny, nz, distance, , beyond] of planes) {
        const d = nx * x + ny * y + nz * z - distance - (open || !nz ? beyond : 0)
        const slope = nz * step
        if (slope > 1e-9) last = Math.min(last, Math.floor((clear - d) / slope))
        else if (slope < -1e-9) first = Math.max(first, Math.ceil((clear - d) / slope))
        else if (d > clear) last = -1
      }
      if (first > last) continue
      part.fill(-Infinity, first, last + 1)
      for (const [nx, ny, nz, distance, rough, beyond] of planes) {
        let d = nx * x + ny * y + nz * (z + first * step) - distance - (open || !nz ? beyond : 0)
        for (let k = first; k <= last; k++, d += nz * step) {
          const torn = d + rough * relief[source + k]
          const other = part[k]
          // Far from both faces the exact distance does not matter.
          part[k] = torn < other - crumble ? other : other < torn - crumble ? torn : meet(other, torn, crumble)
        }
      }
      if (flakes) for (let k = first; k <= last; k++) part[k] += flakes[source + k]
      for (let k = first; k <= last; k++) if (part[k] < inside[k]) inside[k] = part[k]
    }
    // Clear nodes all round keep every piece closed.
    const rim = i < 2 || j < 2 || i === size[0] - 1 || j === size[1] - 1
    for (let k = 0; k < row; k++) {
      const value = inside[k] === Infinity ? 1 : meet(skin[source + k], inside[k], crumble)
      values[at + k] = rim || k < 2 || k === row - 1 ? Math.max(value, step / 2) : value
      if (values[at + k] < 0) solid[at / row] = 1
    }
  }

  // Place each vertex at the mean of its cube's edge crossings.
  const vertexAt = new Int32Array(values.length).fill(-1)
  const points: number[] = []
  const corners = Int32Array.from({ length: 8 }, (_, c) => (c >> 2) * slab + (c >> 1 & 1) * row + (c & 1))
  for (let i = 0; i < size[0] - 1; i++) for (let j = 0; j < size[1] - 1; j++) {
    const line = i * size[1] + j
    if (!(solid[line] || solid[line + 1] || solid[line + size[1]] || solid[line + size[1] + 1])) continue
    let mask = 0
    for (let k = 0; k < row - 1; k++) {
      const at = i * slab + j * row + k
      // The far corners of the last cube are the near ones of this. The first row of nodes is clear.
      mask = mask >> 1 & 85
      for (let c = 1; c < 8; c += 2) if (values[at + corners[c]] < 0) mask |= 1 << c
      if (mask === 0 || mask === 255) continue
      let x = 0, y = 0, z = 0, crossings = 0
      for (let c = 0; c < 8; c++) for (let bit = 1; bit < 8; bit *= 2) {
        if (c & bit || (mask >> c & 1) === (mask >> (c | bit) & 1)) continue
        const a = values[at + corners[c]]
        const t = a / (a - values[at + corners[c | bit]])
        x += (c >> 2) + (bit === 4 ? t : 0)
        y += (c >> 1 & 1) + (bit === 2 ? t : 0)
        z += (c & 1) + (bit === 1 ? t : 0)
        crossings++
      }
      vertexAt[at] = points.length / 3
      points.push(
        origin[0] + (from[0] + i + x / crossings) * step,
        origin[1] + (from[1] + j + y / crossings) * step,
        origin[2] + (from[2] + k + z / crossings) * step,
      )
    }
  }
  const faces: number[] = []
  const axes = [slab, row, 1]
  for (let i = 1; i < size[0] - 1; i++) for (let j = 1; j < size[1] - 1; j++) {
    const line = i * size[1] + j
    if (!(solid[line] || solid[line + 1] || solid[line + size[1]])) continue
    for (let k = 1; k < row - 1; k++) {
      const at = i * slab + j * row + k
      const filled = values[at] < 0
      for (let axis = 0; axis < 3; axis++) {
        const along = axes[axis]
        if (values[at + along] < 0 === filled) continue
        const u = axes[(axis + 1) % 3], v = axes[(axis + 2) % 3]
        const a = vertexAt[at - u - v], b = vertexAt[at - v], c = vertexAt[at], d = vertexAt[at - u]
        if (filled) faces.push(a, b, c, a, c, d)
        else faces.push(a, c, b, a, d, c)
      }
    }
  }

  const { x: cx, y: cy, z: cz } = cell.center
  const center = [cx, cy, cz]
  // A crumb can fall between the grid nodes. Show its collision shape.
  if (!faces.length) {
    points.push(...cell.vertices.map((value, i) => value + center[i % 3]))
    faces.push(...cell.indices)
  }

  const smooth = new Float32Array(points.length)
  for (let f = 0; f < faces.length; f += 3) {
    const a = faces[f] * 3, b = faces[f + 1] * 3, c = faces[f + 2] * 3
    const ux = points[b] - points[a], uy = points[b + 1] - points[a + 1], uz = points[b + 2] - points[a + 2]
    const vx = points[c] - points[a], vy = points[c + 1] - points[a + 1], vz = points[c + 2] - points[a + 2]
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx
    for (let k = f; k < f + 3; k++) {
      const v = faces[k] * 3
      smooth[v] += x
      smooth[v + 1] += y
      smooth[v + 2] += z
    }
  }
  const rest = Float32Array.from(points)
  const positions = new Float32Array(points.length)
  for (let v = 0; v < points.length; v += 3) {
    const length = Math.hypot(smooth[v], smooth[v + 1], smooth[v + 2]) || 1
    for (let a = 0; a < 3; a++) {
      positions[v + a] = points[v + a] - center[a]
      smooth[v + a] /= length
    }
  }
  return { positions, normals: smooth, rest, indices: Uint32Array.from(faces) }
}
