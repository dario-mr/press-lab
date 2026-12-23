import { Box3, BufferAttribute, BufferGeometry, SphereGeometry, Vector3 } from 'three'
import { springCage, springCageVertices, springCoil } from '../objects/catalogueGeometry'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { hasImportedModel, importedGeometry } from './workpieceAssets'
import { cartonModel } from './carton'
import { bindRubberToy, bindSurfaceDetail } from './workpieceModels'

interface DetailedSurface {
  geometry: BufferGeometry
  update(source: Float32Array): void
}

/** Sweeps a round wire along the coil, carried by the simulated cage it is wound on. */
function coilOnCage(source: Float32Array, rest: Float32Array) {
  const { rings, levels } = springCage
  const { samples, wireRadius, inset } = springCoil(48)
  const sides = 12
  const steps = samples.length - 1
  const geometry = new BufferGeometry()
  const position = new BufferAttribute(new Float32Array(samples.length * sides * 3), 3)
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

  const centers = Array.from({ length: levels + 1 }, () => new Vector3())
  const point = new Vector3()
  const spine = samples.map(() => new Vector3())
  const tangent = new Vector3()
  const normal = new Vector3()
  const binormal = new Vector3()
  const order = springCageVertices(rest)
  const vertex = (input: Float32Array, level: number, ring: number) =>
    point.fromArray(input, order[level * rings + ring % rings] * 3)
  function wind(input: Float32Array) {
    for (const [level, center] of centers.entries()) {
      center.set(0, 0, 0)
      for (let ring = 0; ring < rings; ring++) center.add(vertex(input, level, ring))
      center.divideScalar(rings)
    }
    for (const [i, { around, up }] of samples.entries()) {
      const ring = Math.floor(around)
      const level = Math.min(levels - 1, Math.floor(up))
      const u = around - ring
      const v = up - level
      const out = spine[i].set(0, 0, 0)
      out.addScaledVector(vertex(input, level, ring), (1 - u) * (1 - v))
        .addScaledVector(vertex(input, level, ring + 1), u * (1 - v))
        .addScaledVector(vertex(input, level + 1, ring), (1 - u) * v)
        .addScaledVector(vertex(input, level + 1, ring + 1), u * v)
      // Pull the point in from the cage wall to the wire's centerline.
      point.lerpVectors(centers[level], centers[level + 1], v)
      out.sub(point).multiplyScalar(inset).add(point)
    }
  }

  // Bilinear points sag inside the round cage between its vertices; measure that once at rest.
  wind(rest)
  const restRadius = vertex(rest, 0, 0).distanceTo(centers[0])
  const radius = wireRadius * restRadius
  const correction = samples.map((_, i) => {
    const level = Math.min(levels - 1, Math.floor(samples[i].up))
    point.lerpVectors(centers[level], centers[level + 1], samples[i].up - level)
    return restRadius * inset / Math.hypot(spine[i].x - point.x, spine[i].z - point.z)
  })

  function update(input: Float32Array) {
    wind(input)
    for (const [i, { up }] of samples.entries()) {
      const level = Math.min(levels - 1, Math.floor(up))
      point.lerpVectors(centers[level], centers[level + 1], up - level)
      spine[i].sub(point).multiplyScalar(correction[i]).add(point)
    }
    // Parallel transport keeps the wire's cross-section from twisting along the coil.
    tangent.subVectors(spine[1], spine[0]).normalize()
    normal.subVectors(spine[0], centers[0]).projectOnPlane(tangent).normalize()
    for (const [i, center] of spine.entries()) {
      tangent.subVectors(spine[Math.min(i + 1, steps)], spine[Math.max(i - 1, 0)]).normalize()
      normal.projectOnPlane(tangent).normalize()
      binormal.crossVectors(tangent, normal)
      for (let side = 0; side < sides; side++) {
        const angle = side / sides * 2 * Math.PI
        point.copy(center).addScaledVector(normal, Math.cos(angle) * radius).addScaledVector(binormal, Math.sin(angle) * radius)
        position.setXYZ(i * sides + side, point.x, point.y, point.z)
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
  damage?: Float32Array,
): DetailedSurface | undefined {
  if (definition.representation === 'volumetric' && definition.geometry.shape === 'sphere') {
    // Smooth display mesh over the lightweight contact skin. New placement
    // previews have no indexed solver surface yet and are already at rest.
    const geometry = new SphereGeometry(definition.geometry.radius, 64, 40)
    geometry.setAttribute('restPosition', geometry.attributes.position.clone())
    if (!indices) return { geometry, update() {} }
    const detail = bindSurfaceDetail(geometry, rest, indices)
    detail.update(positions)
    return detail
  }
  if (definition.id === 'carton' && indices) {
    const detail = cartonModel(rest, indices, damage)
    detail.update(positions)
    return detail
  }
  if (hasImportedModel(definition.id)) {
    if (!indices) throw new Error('The simulation surface requires triangle indices.')
    // Fit the model to the simulated surface, which is what the skin is bound to.
    const bounds = new Box3().setFromArray(rest)
    const geometry = importedGeometry(definition.id, bounds)
    const detail = definition.id === 'shiba'
      ? bindRubberToy(geometry, rest, definition.dimensions.height)
      : bindSurfaceDetail(geometry, rest, indices, {
          cap: geometry.userData.bottleCap, metal: definition.id === 'can',
          blend: definition.id === 'can' || definition.id === 'bottle', damage,
        })
    detail.update(positions)
    return detail
  }
  if (definition.id === 'spring') return coilOnCage(positions, rest)
}
