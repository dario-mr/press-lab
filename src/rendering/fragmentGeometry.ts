import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { Box3, BufferAttribute, BufferGeometry, Plane, Triangle, Vector3 } from 'three'
import { fragmentHullScale, type FragmentGeometry } from '../objects/cuboidFracture'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { clipGeometry } from './clipGeometry'

const tolerance = 1e-6

/**
 * Cuts one fracture cell out of the intact display model, in the fragment's body frame.
 * Cell faces inside the workpiece clip the model and are drawn as caps with `capMaterial`;
 * faces on the workpiece's boundary keep the model's own surface.
 */
export function fragmentDisplayGeometry(
  model: BufferGeometry, fragment: FragmentGeometry, dimensions: WorkpieceDefinition['dimensions'], capMaterial: number,
  interiorOnly = false,
): BufferGeometry {
  if (fragment.parts) {
    const sections = fragment.parts.map(part => {
      const offset = new Vector3().copy(part.center).sub(fragment.center).multiplyScalar(fragmentHullScale)
      return fragmentDisplayGeometry(model, part, dimensions, capMaterial, interiorOnly)
        .translate(offset.x, offset.y, offset.z)
    })
    const merged = mergeGeometries(sections)
    let offset = 0
    for (const section of sections) {
      for (const group of section.groups) merged.addGroup(offset + group.start, group.count, group.materialIndex)
      offset += section.attributes.position.count
      section.dispose()
    }
    return merged
  }
  const { center, vertices, indices } = fragment
  const half = [dimensions.width / 2, dimensions.height / 2, dimensions.depth / 2]
  const points: Vector3[] = []
  for (let i = 0; i < vertices.length; i += 3) points.push(new Vector3().fromArray(vertices, i).add(center))

  const planes: Plane[] = []
  const caps: Vector3[] = []
  const normals: Vector3[] = []
  for (let i = interiorOnly ? fragment.exteriorIndexCount : 0; i < indices.length; i += 3) {
    const triangle = new Triangle(points[indices[i]], points[indices[i + 1]], points[indices[i + 2]])
    const plane = triangle.getPlane(new Plane())
    const { normal, constant } = plane
    const boundary = normal.toArray().some((value, axis) =>
      Math.abs(Math.abs(value) - 1) < tolerance && Math.abs(-constant - half[axis]) < tolerance)
    if (boundary) continue
    if (!planes.some((other) => other.normal.distanceTo(normal) < tolerance && Math.abs(other.constant - constant) < tolerance)) {
      planes.push(plane)
    }
    caps.push(triangle.a, triangle.b, triangle.c)
    normals.push(normal, normal, normal)
  }

  // Imported skins may extend beyond the coarse collision profile. When
  // only interior planes define the cut, keep the full exterior and UVs.
  const bounds = interiorOnly ? undefined : new Box3().setFromPoints(points).expandByScalar(tolerance)
  const clipped = clipGeometry(model, planes, bounds)
  const surfaceCount = clipped.attributes.position.count
  const count = surfaceCount + caps.length
  const geometry = new BufferGeometry()
  for (const { start, count, materialIndex } of clipped.groups) geometry.addGroup(start, count, materialIndex)
  for (const [name, attribute] of Object.entries(clipped.attributes)) {
    const values = new Float32Array(count * attribute.itemSize)
    values.set(attribute.array as Float32Array)
    const extra = name === 'position' ? caps : name === 'normal' ? normals : undefined
    extra?.forEach((vector, i) => vector.toArray(values, (surfaceCount + i) * 3))
    geometry.setAttribute(name, new BufferAttribute(values, attribute.itemSize))
  }
  clipped.dispose()
  if (!geometry.groups.length) geometry.addGroup(0, surfaceCount, 0)
  geometry.addGroup(surfaceCount, caps.length, capMaterial)
  // The fracture finish samples the intact workpiece's frame, so grain continues across pieces.
  geometry.setAttribute('restPosition', geometry.attributes.position.clone())
  // Match collision clearance so adjacent shards remain distinguishable
  // even when a flat plate pins them in their original arrangement.
  geometry.translate(-center.x, -center.y, -center.z)
  if (fragment.panel && !planes.length) return geometry
  return geometry.scale(fragmentHullScale, fragmentHullScale, fragmentHullScale)
}
