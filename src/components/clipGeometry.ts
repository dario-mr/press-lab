import { BufferAttribute, BufferGeometry, Vector3, type Box3, type Plane } from 'three'

export type CutSegment = (a: Vector3, b: Vector3, normal: Vector3) => void

/** Keeps the parts of the triangles on the negative side of every plane, interpolating all attributes. */
export function clipGeometry(source: BufferGeometry, planes: readonly Plane[], bounds?: Box3,
  onCut?: CutSegment,
) {
  const geometry = source.index ? source.toNonIndexed() : source
  const names = ['position', ...Object.keys(geometry.attributes).filter((name) => name !== 'position')]
  const attributes = names.map((name) => geometry.attributes[name])
  const stride = attributes.reduce((sum, attribute) => sum + attribute.itemSize, 0)
  const output: number[] = []
  const result = new BufferGeometry()
  const point = new Vector3()

  function read(index: number) {
    const vertex = new Float64Array(stride)
    let offset = 0
    for (const attribute of attributes) {
      for (let c = 0; c < attribute.itemSize; c++) vertex[offset++] = attribute.getComponent(index, c)
    }
    return vertex
  }

  function distance(plane: Plane, vertex: Float64Array) {
    return plane.distanceToPoint(point.set(vertex[0], vertex[1], vertex[2]))
  }

  const position = attributes[0]
  const p = position instanceof BufferAttribute && !position.normalized
    ? position.array
    : Float32Array.from({ length: position.count * 3 }, (_, j) => position.getComponent(Math.floor(j / 3), j % 3))
  const box = bounds && [...bounds.min.toArray(), ...bounds.max.toArray()]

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

  function push(vertex: ArrayLike<number>) {
    for (let j = 0; j < stride; j++) output.push(vertex[j])
  }

  function clipRange(start: number, count: number) {
    const first = output.length / stride
    for (let i = start; i < start + count; i += 3) {
      const o = i * 3
      if (outsideBounds(o)) continue
      // Most triangles lie wholly inside or outside: only those crossing a plane are split.
      let outside = false
      let crossing = false
      for (const { normal: { x, y, z }, constant } of planes) {
        let inside = 0
        for (let k = o; k < o + 9; k += 3) if (x * p[k] + y * p[k + 1] + z * p[k + 2] + constant <= 0) inside++
        outside = inside === 0
        if (outside) break
        crossing ||= inside < 3
      }
      if (outside) continue
      let polygon: Float64Array<ArrayBufferLike>[] = [read(i), read(i + 1), read(i + 2)]
      if (crossing) for (const plane of planes) {
        const clipped: Float64Array<ArrayBufferLike>[] = []
        for (let k = 0; k < polygon.length; k++) {
          const a = polygon[k]
          const b = polygon[(k + 1) % polygon.length]
          const da = distance(plane, a)
          const db = distance(plane, b)
          if (da <= 0) clipped.push(a)
          if (da <= 0 !== db <= 0) clipped.push(a.map((value, c) => value + (b[c] - value) * da / (da - db)))
        }
        polygon = clipped
        if (polygon.length < 3) break
      }
      if (onCut && crossing && polygon.length >= 3) {
        const a = new Vector3().fromArray(p, o)
        const b = new Vector3().fromArray(p, o + 3)
        const normal = new Vector3().subVectors(b, a).cross(point.fromArray(p, o + 6).sub(a)).normalize()
        for (let k = 0; k < polygon.length; k++) {
          const start = polygon[k]
          const end = polygon[(k + 1) % polygon.length]
          if (planes.some(plane => Math.abs(distance(plane, start)) < 1e-6 && Math.abs(distance(plane, end)) < 1e-6)) {
            onCut(a.fromArray(start), b.fromArray(end), normal)
          }
        }
      }
      for (let k = 1; k < polygon.length - 1; k++) {
        push(polygon[0])
        push(polygon[k])
        push(polygon[k + 1])
      }
    }
    return [first, output.length / stride - first] as const
  }

  const groups = geometry.groups.length ? geometry.groups : [{ start: 0, count: attributes[0].count, materialIndex: 0 }]
  for (const group of groups) {
    const [start, count] = clipRange(group.start, Math.min(group.count, attributes[0].count - group.start))
    if (geometry.groups.length) result.addGroup(start, count, group.materialIndex)
  }

  const vertexCount = output.length / stride
  let offset = 0
  for (const [index, attribute] of attributes.entries()) {
    const values = new Float32Array(vertexCount * attribute.itemSize)
    for (let v = 0; v < vertexCount; v++) {
      for (let c = 0; c < attribute.itemSize; c++) values[v * attribute.itemSize + c] = output[v * stride + offset + c]
    }
    offset += attribute.itemSize
    result.setAttribute(names[index], new BufferAttribute(values, attribute.itemSize))
  }
  if (result.attributes.normal) {
    const normal = result.attributes.normal
    for (let v = 0; v < vertexCount; v++) {
      point.fromBufferAttribute(normal, v).normalize()
      normal.setXYZ(v, point.x, point.y, point.z)
    }
  }
  if (geometry !== source) geometry.dispose()
  return result
}
