import { BufferAttribute, BufferGeometry, Color, Matrix4, Vector3 } from 'three'
import { lip, segments } from '../objects/toothpaste'
import { bindSurfaceDetail } from './workpieceModels'

// The two small rings steer a single rigid spout, even if a contact dents one particle.
function nozzleFrame() {
  const end = new Vector3(), base = new Vector3(), p = new Vector3()
  const x = new Vector3(), y = new Vector3(), z = new Vector3()
  const frame = new Matrix4()
  return (points: Float32Array) => {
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

export function bindTube(geometry: BufferGeometry, rest: Float32Array, indices: Uint32Array) {
  const shell = bindSurfaceDetail(geometry, rest, indices, { blend: true, blendWidth: 0.024 })
  const frame = nozzleFrame()
  const initial = frame(rest)
  const inverse = initial.clone().invert()
  const local = geometry.attributes.position.clone(), normals = geometry.attributes.normal.clone()
  const tip = new Vector3().setFromMatrixPosition(initial)
  const width = geometry.boundingBox!.getSize(new Vector3()).x
  const rigid: number[] = []
  const p = new Vector3()
  for (let i = 0; i < local.count; i++) {
    p.fromBufferAttribute(local, i)
    // Last 1.23 cm of the 16.66 cm model, including the thread root.
    if (p.x < tip.x - width * 1.23 / 16.66) continue
    rigid.push(i)
    p.applyMatrix4(inverse).toArray(local.array, 3 * i)
    p.fromBufferAttribute(normals, i).transformDirection(inverse).toArray(normals.array, 3 * i)
  }
  return {
    geometry,
    update(points: Float32Array) {
      shell.update(points)
      const matrix = frame(points)
      for (const i of rigid) {
        p.fromBufferAttribute(local, i).applyMatrix4(matrix).toArray(geometry.attributes.position.array, 3 * i)
        p.fromBufferAttribute(normals, i).transformDirection(matrix).toArray(geometry.attributes.normal.array, 3 * i)
      }
    },
  }
}

// A striped ribbon grows along a curved path and drapes onto the bed.
// Its length comes from the solver. The paste has no independent contacts.
export function pasteRibbon(width: number) {
  const geometry = new BufferGeometry()
  const rows = 40, sides = 24
  const position = new BufferAttribute(new Float32Array((rows + 1) * sides * 3), 3)
  const indices: number[] = [], colors: number[] = []
  const cream = new Color('#f5fcff'), gel = new Color('#00d6af'), blue = new Color('#0961dc')
  for (let i = 0; i <= rows; i++) for (let j = 0; j < sides; j++) {
    const stripe = j % 12
    colors.push(...(stripe < 3 ? gel : stripe >= 4 && stripe < 6 ? blue : cream).toArray())
    const a = i * sides + j, b = i * sides + (j + 1) % sides
    if (i < rows) indices.push(a, b, a + sides, b, b + sides, a + sides)
  }
  geometry.setIndex(indices)
  geometry.setAttribute('position', position)
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3))
  const frame = nozzleFrame()
  const radius = width * 0.39 / 16.66
  const center = new Vector3(), p = new Vector3(), axis = new Vector3()
  const side = new Vector3(), up = new Vector3(), vertical = new Vector3(0, 1, 0)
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
      for (let i = 0; i <= rows; i++) {
        const t = i / rows
        path(t, center)
        axis.subVectors(path(t + 0.001, p), center).normalize()
        side.crossVectors(axis, vertical).normalize()
        up.crossVectors(side, axis)
        const r = radius * Math.min(1, (1 - t) * 10, length / radius)
        for (let j = 0; j < sides; j++) {
          const angle = j * 2 * Math.PI / sides + 1.8 * t
          p.copy(center).addScaledVector(up, r * Math.cos(angle)).addScaledVector(side, r * Math.sin(angle))
          position.setXYZ(i * sides + j, p.x, p.y, p.z)
        }
      }
      position.needsUpdate = true
      geometry.computeVertexNormals()
    },
  }
}
