import type { FragmentGeometry } from '../objects/cuboidFracture'

/**
 * Meshes a piece in its body frame from distances outside it on a grid, given in the frame of the whole
 * object. Uses surface nets: one vertex per grid cube that the surface crosses. The outer nodes must be
 * clear. Runs in a worker, so it returns plain arrays.
 */
export function netPiece(cell: FragmentGeometry, values: Float32Array, size: number[], origin: number[], from: number[], step: number) {
  const row = size[2]
  const slab = size[1] * row
  const solid = new Uint8Array(size[0] * size[1])
  for (let i = 0; i < values.length; i++) if (values[i] < 0) solid[Math.floor(i / row)] = 1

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
