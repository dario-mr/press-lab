import { Box3, BufferAttribute, BufferGeometry, Vector3 } from 'three'
import { springWireSides } from '../objects/catalogueGeometry'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { hasWorkpieceAsset, importedGeometry } from './workpieceAssets'
import { bindSurfaceDetail } from './workpieceModels'

interface DetailedSurface {
  geometry: BufferGeometry
  update(source: Float32Array): void
}

function smootherCoil(source: Float32Array, rest: Float32Array) {
  const rings = source.length / (springWireSides * 3)
  const steps = (rings - 1) * 2
  const sides = 12
  const geometry = new BufferGeometry()
  const position = new BufferAttribute(new Float32Array((steps + 1) * sides * 3), 3)
  const indices: number[] = []
  for (let step = 0; step < steps; step++) {
    for (let side = 0; side < sides; side++) {
      const a = step * sides + side
      const b = step * sides + (side + 1) % sides
      indices.push(a, b, a + sides, b, b + sides, a + sides)
    }
  }
  for (let side = 1; side < sides - 1; side++) {
    const end = steps * sides
    indices.push(0, side + 1, side, end, end + side, end + side + 1)
  }

  const first = new Vector3()
  const second = new Vector3()
  const center = new Vector3()
  const radial = new Vector3()
  const up = new Vector3()
  const point = new Vector3()
  const midpointWeights = [-1 / 16, 9 / 16, 9 / 16, -1 / 16]
  function fiber(input: Float32Array, step: number, side: number, output: Vector3) {
    const ring = Math.floor(step / 2)
    if (step % 2 === 0) return output.fromArray(input, (ring * springWireSides + side) * 3)
    output.set(0, 0, 0)
    for (const [offset, weight] of midpointWeights.entries()) {
      const neighbor = Math.max(0, Math.min(rings - 1, ring + offset - 1))
      output.addScaledVector(point.fromArray(input, (neighbor * springWireSides + side) * 3), weight)
    }
    return output
  }

  const cos = Array.from({ length: sides }, (_, side) => Math.cos(side * Math.PI * 2 / sides))
  const sin = Array.from({ length: sides }, (_, side) => Math.sin(side * Math.PI * 2 / sides))
  function update(input: Float32Array) {
    for (let step = 0; step <= steps; step++) {
      fiber(input, step, 0, first)
      fiber(input, step, 3, second)
      center.addVectors(first, second).multiplyScalar(0.5)
      radial.subVectors(first, second).multiplyScalar(0.5)
      fiber(input, step, 1, first)
      fiber(input, step, 5, second)
      up.subVectors(first, second).divideScalar(Math.sqrt(3))
      const bevel = step === 0 || step === steps ? 0.88 : 1
      for (let side = 0; side < sides; side++) {
        point.copy(center).addScaledVector(radial, cos[side] * bevel).addScaledVector(up, sin[side] * bevel)
        position.setXYZ(step * sides + side, point.x, point.y, point.z)
      }
    }
    position.needsUpdate = true
    geometry.computeVertexNormals()
  }

  geometry.setAttribute('position', position)
  geometry.setIndex(indices)
  update(rest)
  geometry.setAttribute('restPosition', new BufferAttribute(Float32Array.from(position.array), 3))
  update(source)
  return { geometry, update }
}

export function detailedSurface(
  definition: WorkpieceDefinition, positions: Float32Array, indices: Uint32Array | undefined, rest: Float32Array,
): DetailedSurface | undefined {
  if (hasWorkpieceAsset(definition.id)) {
    if (!indices) throw new Error('The simulation surface requires triangle indices.')
    // Fit the model to the simulated surface, which is what the skin is bound to.
    const bounds = new Box3().setFromArray(rest)
    const geometry = importedGeometry(definition.id, bounds)
    const detail = bindSurfaceDetail(geometry, rest, indices, geometry.userData.bottleCap)
    detail.update(positions)
    return detail
  }
  if (definition.id === 'spring') return smootherCoil(positions, rest)
}
