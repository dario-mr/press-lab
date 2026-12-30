import { BufferAttribute, BufferGeometry, Color, Matrix4, Vector3 } from 'three'
import { lip, tubeSegments } from '../objects/toothpaste'
import { bindSurfaceDetail } from './workpieceModels'

// The two small rings steer a single rigid spout, even if a contact dents one particle.
function nozzleFrame() {
  const end = new Vector3(), base = new Vector3(), p = new Vector3()
  const x = new Vector3(), y = new Vector3(), z = new Vector3()
  const frame = new Matrix4()
  return (points: Float32Array) => {
    const segments = tubeSegments(points)
    end.setScalar(0)
    base.setScalar(0)
    for (let j = 0; j < segments; j++) {
      end.add(p.fromArray(points, 3 * (lip * segments + j)))
      base.add(p.fromArray(points, 3 * ((lip - 1) * segments + j)))
    }
    x.subVectors(end, base).normalize()
    end.divideScalar(segments)
    y.fromArray(points, 3 * (lip + 0.5) * segments).sub(end)
    z.crossVectors(x, y).normalize()
    y.crossVectors(z, x)
    return frame.makeBasis(x, y, z).setPosition(end)
  }
}

export function bindTube(geometry: BufferGeometry, rest: Float32Array, indices: Uint32Array, spout: number) {
  const frame = nozzleFrame()
  const initial = frame(rest)
  const inverse = initial.clone().invert()
  const local = geometry.attributes.position.clone(), normals = geometry.attributes.normal.clone()
  const tip = new Vector3().setFromMatrixPosition(initial)
  const width = geometry.boundingBox!.getSize(new Vector3()).x
  const rigid = new Set<number>()
  const p = new Vector3()
  for (let i = 0; i < local.count; i++) {
    p.fromBufferAttribute(local, i)
    if (p.x < tip.x - width * spout) continue
    rigid.add(i)
    p.applyMatrix4(inverse).toArray(local.array, 3 * i)
    p.fromBufferAttribute(normals, i).transformDirection(inverse).toArray(normals.array, 3 * i)
  }
  const shell = bindSurfaceDetail(geometry, rest, indices, { blend: true, blendWidth: 0.024, rigid })
  const nozzle = Uint32Array.from(rigid)
  return {
    geometry,
    update(points: Float32Array) {
      shell.update(points)
      const { elements: m } = frame(points)
      const { position, normal } = geometry.attributes
      // Plain numbers for the same reason as in the shell's update.
      for (const i of nozzle) {
        const j = 3 * i
        const x = local.array[j], y = local.array[j + 1], z = local.array[j + 2]
        position.array[j] = m[0] * x + m[4] * y + m[8] * z + m[12]
        position.array[j + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]
        position.array[j + 2] = m[2] * x + m[6] * y + m[10] * z + m[14]
        const nx = normals.array[j], ny = normals.array[j + 1], nz = normals.array[j + 2]
        normal.array[j] = m[0] * nx + m[4] * ny + m[8] * nz
        normal.array[j + 1] = m[1] * nx + m[5] * ny + m[9] * nz
        normal.array[j + 2] = m[2] * nx + m[6] * ny + m[10] * nz
      }
    },
  }
}

/** Places the rings of a strand along a path, turning by `twist` over its length. */
export function strand(position: BufferAttribute, rows: number, sides: number, twist = 0) {
  const center = new Vector3(), p = new Vector3(), axis = new Vector3()
  const side = new Vector3(), up = new Vector3(), vertical = new Vector3(0, 1, 0)
  return (path: (t: number, result: Vector3) => Vector3, radius: (t: number) => number) => {
    for (let i = 0; i <= rows; i++) {
      const t = i / rows
      path(t, center)
      axis.subVectors(path(t + 0.001, p), center).normalize()
      side.crossVectors(axis, vertical).normalize()
      up.crossVectors(side, axis)
      const r = radius(t)
      for (let j = 0; j < sides; j++) {
        const angle = j * 2 * Math.PI / sides + twist * t
        p.copy(center).addScaledVector(up, r * Math.cos(angle)).addScaledVector(side, r * Math.sin(angle))
        position.setXYZ(i * sides + j, p.x, p.y, p.z)
      }
    }
  }
}

export function strandFaces(rows: number, sides: number) {
  const indices: number[] = []
  for (let i = 0; i < rows; i++) for (let j = 0; j < sides; j++) {
    const a = i * sides + j, b = i * sides + (j + 1) % sides
    indices.push(a, b, a + sides, b, b + sides, a + sides)
  }
  return indices
}

// A striped ribbon grows along a curved path and drapes onto the bed.
// Its length comes from the solver. The paste has no independent contacts.
export function pasteRibbon(width: number) {
  const geometry = new BufferGeometry()
  const rows = 40, sides = 24
  const position = new BufferAttribute(new Float32Array((rows + 1) * sides * 3), 3)
  const colors: number[] = []
  const cream = new Color('#f5fcff'), gel = new Color('#00d6af'), blue = new Color('#0961dc')
  for (let i = 0; i <= rows; i++) for (let j = 0; j < sides; j++) {
    const stripe = j % 12
    colors.push(...(stripe < 3 ? gel : stripe >= 4 && stripe < 6 ? blue : cream).toArray())
  }
  geometry.setIndex(strandFaces(rows, sides))
  geometry.setAttribute('position', position)
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3))
  const frame = nozzleFrame()
  const radius = width * 0.39 / 16.66
  const draw = strand(position, rows, sides, 1.8)
  return {
    geometry,
    update(points: Float32Array, amount: number) {
      const matrix = frame(points)
      const length = width * Math.min(0.55, amount * 0.95)
      function path(t: number, result: Vector3) {
        const d = t * length / width
        // Curl back towards the front before the strand reaches the press column.
        const turn = 4.5 * d
        result.set(width * Math.sin(turn) / 4.5 - radius * 0.16, 0, width * (1 - Math.cos(turn)) / 4.5).applyMatrix4(matrix)
        result.y = Math.max(radius, result.y - width * d * d * 1.8)
        return result
      }
      draw(path, t => radius * Math.min(1, (1 - t) * 10, length / radius))
      position.needsUpdate = true
      geometry.computeVertexNormals()
    },
  }
}
