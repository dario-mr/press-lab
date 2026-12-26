import { Vector3, type Box3, type BufferGeometry } from 'three'
import { claySegments } from '../objects/catalogueGeometry'
import { bindWeightedSurface } from './workpieceModels'

// The six sheets share one box-shaped collision skin. Fill the missing interior
// grid points along columns so buried layers stay between the two outer faces.
export function bindClay(geometry: BufferGeometry, rest: Float32Array, bounds: Box3) {
  const [nx, ny, nz] = claySegments
  const row = nx + 1
  const plane = row * (nz + 1)
  const grid = new Int32Array(plane * (ny + 1)).fill(-1)
  const scale = new Vector3(nx, ny, nz).divide(bounds.getSize(new Vector3()))
  const point = new Vector3()
  for (let i = 0; i < rest.length; i += 3) {
    point.fromArray(rest, i).sub(bounds.min).multiply(scale).round()
    grid[point.x + row * point.z + plane * point.y] = i
  }

  const { position } = geometry.attributes
  const indices: number[] = []
  const weights: number[] = []
  const ends = new Uint32Array(position.count)
  const offsets = [0, 1, row, row + 1, plane, plane + 1, plane + row, plane + row + 1]
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i).clamp(bounds.min, bounds.max).sub(bounds.min).multiply(scale)
    const x = Math.min(nx - 1, Math.floor(point.x))
    const y = Math.min(ny - 1, Math.floor(point.y))
    const z = Math.min(nz - 1, Math.floor(point.z))
    const u = point.x - x, v = point.y - y, w = point.z - z
    // Trilinear weights keep the sheets in order where a local affine fit
    // would extrapolate a buried color through the bottom of the dent.
    for (let k = 0; k < 8; k++) {
      const corner = x + row * z + plane * y + offsets[k]
      const weight = (k & 1 ? u : 1 - u) * (k & 2 ? w : 1 - w) * (k & 4 ? v : 1 - v)
      if (grid[corner] >= 0) {
        indices.push(grid[corner])
        weights.push(weight)
      } else {
        const base = corner % plane
        const height = Math.floor(corner / plane) / ny
        indices.push(grid[base], grid[base + ny * plane])
        weights.push(weight * (1 - height), weight * height)
      }
    }
    ends[i] = weights.length
  }
  return bindWeightedSurface(geometry, indices, weights, ends)
}
