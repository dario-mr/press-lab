import { Box3, BufferAttribute, BufferGeometry, Vector3, type Plane } from 'three'

// Fragment cuts run during a crush, over models with up to ~100k triangles per cell.
// Write into typed arrays that grow by doubling, reusing scratch space for split triangles.
class Output {
  data: Float32Array
  count = 0
  constructor(readonly itemSize: number, capacity: number) {
    this.data = new Float32Array(capacity * itemSize)
  }

  reserve(vertices: number) {
    const needed = (this.count + vertices) * this.itemSize
    if (needed <= this.data.length) return
    const grown = new Float32Array(Math.max(needed, this.data.length * 2))
    grown.set(this.data.subarray(0, this.count * this.itemSize))
    this.data = grown
  }
}

// Imported meshes tend to store neighbouring triangles together. Reject whole runs
// in source order without collecting, deduplicating or sorting candidate triangles.
const blockVertices = 32 * 3

function classify(box: Box3, bounds: Box3 | undefined, planes: readonly Plane[]) {
  if (bounds && !box.intersectsBox(bounds)) return 'outside'
  let inside = !bounds || bounds.containsBox(box)
  // The opposite corners along the normal bound every vertex distance.
  const { min, max } = box
  for (const { normal: { x, y, z }, constant } of planes) {
    const near = x * (x < 0 ? max.x : min.x)
      + y * (y < 0 ? max.y : min.y)
      + z * (z < 0 ? max.z : min.z)
    if (near + constant > 0) return 'outside'
    const far = x * (x < 0 ? min.x : max.x)
      + y * (y < 0 ? min.y : max.y)
      + z * (z < 0 ? min.z : max.z)
    if (far + constant > 0) inside = false
  }
  return inside ? 'inside' : 'partial'
}

export class TriangleBlocks {
  private readonly bounds: Box3[] = []

  constructor(readonly geometry: BufferGeometry) {
    const positions = geometry.attributes.position
    const point = new Vector3()
    for (let start = 0; start < positions.count; start += blockVertices) {
      const box = new Box3()
      const end = Math.min(start + blockVertices, positions.count)
      for (let i = start; i < end; i++) box.expandByPoint(point.fromBufferAttribute(positions, i))
      this.bounds.push(box)
    }
  }

  visit(start: number, end: number, bounds: Box3 | undefined, planes: readonly Plane[],
    triangle: (i: number) => void, copy: (start: number, count: number) => void) {
    for (let block = Math.floor(start / blockVertices); start < end; block++) {
      const stop = Math.min((block + 1) * blockVertices, end)
      const side = classify(this.bounds[block], bounds, planes)
      if (side === 'inside') copy(start, stop - start)
      else if (side === 'partial') {
        for (let i = start; i < stop; i += 3) triangle(i)
      }
      start = stop
    }
  }
}

/**
 * Keeps the parts of the triangles on the negative side of every plane, interpolating all attributes.
 * With bounds, triangles wholly outside them are skipped, found through `blocks` when it indexes `source`.
 */
export function clipGeometry(source: BufferGeometry, planes: readonly Plane[], bounds?: Box3, blocks?: TriangleBlocks) {
  const geometry = source.index ? source.toNonIndexed() : source
  const names = ['position', ...Object.keys(geometry.attributes).filter((name) => name !== 'position')]
  const attributes = names.map((name) => geometry.attributes[name])
  const vertexCount = attributes[0].count
  // Read interleaved or normalized attributes once into contiguous components.
  const sources = attributes.map(attribute => attribute instanceof BufferAttribute && !attribute.normalized
    && attribute.array instanceof Float32Array && attribute.array.length >= attribute.count * attribute.itemSize
    ? attribute.array
    : Float64Array.from({ length: attribute.count * attribute.itemSize },
      (_, j) => attribute.getComponent(Math.floor(j / attribute.itemSize), j % attribute.itemSize)))
  const sizes = attributes.map(attribute => attribute.itemSize)
  const stride = sizes.reduce((sum, size) => sum + size, 0)
  const outputs = sizes.map(size => new Output(size, 1024))
  const p = sources[0]
  const box = bounds && [...bounds.min.toArray(), ...bounds.max.toArray()]
  const normals = planes.map(({ normal: { x, y, z }, constant }) => [x, y, z, constant] as const)

  function outsideBounds(o: number) {
    if (!box) return false
    for (let axis = 0; axis < 3; axis++) {
      const a = p[o + axis]
      const b = p[o + 3 + axis]
      const c = p[o + 6 + axis]
      if (Math.max(a, b, c) < box[axis] || Math.min(a, b, c) > box[3 + axis]) return true
    }
    return false
  }

  // Clipping a convex polygon by one plane adds at most one vertex.
  // Alternate buffers so crossings never allocate vertices in the hot loop.
  const scratch = new Float64Array((3 + planes.length) * stride)
  const other = new Float64Array(scratch.length)

  // A plane that contains the original triangle also contains every clipped subset.
  const crossings = new Uint32Array(planes.length)

  function splitTriangle(i: number, crossingCount: number) {
    let polygon = scratch
    let clipped = other
    let count = 3
    let offset = 0
    for (let a = 0; a < sources.length; a++) {
      const size = sizes[a]
      const source = sources[a]
      for (let k = 0; k < 3; k++) {
        for (let c = 0; c < size; c++) polygon[k * stride + offset + c] = source[(i + k) * size + c]
      }
      offset += size
    }
    for (let j = 0; j < crossingCount; j++) {
      const [x, y, z, constant] = normals[crossings[j]]
      let written = 0
      for (let k = 0; k < count; k++) {
        const a = k * stride
        const b = k + 1 === count ? 0 : a + stride
        const da = x * polygon[a] + y * polygon[a + 1] + z * polygon[a + 2] + constant
        const db = x * polygon[b] + y * polygon[b + 1] + z * polygon[b + 2] + constant
        if (da <= 0) {
          for (let c = 0; c < stride; c++) clipped[written++] = polygon[a + c]
        }
        if (da <= 0 !== db <= 0) {
          for (let c = 0; c < stride; c++) {
            const value = polygon[a + c]
            clipped[written++] = value + (polygon[b + c] - value) * da / (da - db)
          }
        }
      }
      count = written / stride
      if (count < 3) return
      const previous = polygon
      polygon = clipped
      clipped = previous
    }

    // Emit a triangle fan directly into each attribute.
    offset = 0
    for (const output of outputs) {
      const size = output.itemSize
      const vertices = (count - 2) * 3
      output.reserve(vertices)
      let dest = output.count * size
      for (let k = 1; k < count - 1; k++) {
        for (let c = 0; c < size; c++) {
          output.data[dest + c] = polygon[offset + c]
          output.data[dest + size + c] = polygon[k * stride + offset + c]
          output.data[dest + 2 * size + c] = polygon[(k + 1) * stride + offset + c]
        }
        dest += 3 * size
      }
      output.count += vertices
      offset += size
    }
  }

  function clipTriangle(i: number) {
    const o = i * 3
    if (outsideBounds(o)) return
    let crossingCount = 0
    for (let plane = 0; plane < normals.length; plane++) {
      const [x, y, z, constant] = normals[plane]
      let inside = 0
      for (let k = o; k < o + 9; k += 3) if (x * p[k] + y * p[k + 1] + z * p[k + 2] + constant <= 0) inside++
      if (!inside) return
      if (inside < 3) crossings[crossingCount++] = plane
    }
    if (crossingCount) return splitTriangle(i, crossingCount)
    for (let a = 0; a < outputs.length; a++) {
      const output = outputs[a]
      const size = sizes[a]
      output.reserve(3)
      const source = sources[a]
      const dest = output.count * size
      for (let c = 0; c < 3 * size; c++) output.data[dest + c] = source[i * size + c]
      output.count += 3
    }
  }

  function copyRange(start: number, count: number) {
    for (let a = 0; a < outputs.length; a++) {
      const output = outputs[a]
      const size = sizes[a]
      output.reserve(count)
      output.data.set(sources[a].subarray(start * size, (start + count) * size), output.count * size)
      output.count += count
    }
  }

  function clipRange(start: number, count: number) {
    const first = outputs[0].count
    const end = start + count
    if (!planes.length && !bounds) {
      // Intact laptop panels only select material groups.
      copyRange(start, count)
    } else if (blocks?.geometry === geometry) {
      blocks.visit(start, end, bounds, planes, clipTriangle, copyRange)
    } else {
      for (let i = start; i < end; i += 3) clipTriangle(i)
    }
    return [first, outputs[0].count - first] as const
  }

  const result = new BufferGeometry()
  const groups = geometry.groups.length ? geometry.groups : [{ start: 0, count: vertexCount, materialIndex: 0 }]
  for (const group of groups) {
    const [start, count] = clipRange(group.start, Math.min(group.count, vertexCount - group.start))
    if (geometry.groups.length) result.addGroup(start, count, group.materialIndex)
  }

  outputs.forEach((output, index) => {
    const values = output.data.subarray(0, output.count * output.itemSize)
    if (names[index] === 'normal') {
      for (let v = 0; v < values.length; v += 3) {
        const x = values[v]
        const y = values[v + 1]
        const z = values[v + 2]
        const scale = 1 / (Math.sqrt(x * x + y * y + z * z) || 1)
        values[v] = x * scale
        values[v + 1] = y * scale
        values[v + 2] = z * scale
      }
    }
    result.setAttribute(names[index], new BufferAttribute(values, output.itemSize))
  })
  if (geometry !== source) geometry.dispose()
  return result
}
