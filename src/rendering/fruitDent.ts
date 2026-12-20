import { Quaternion, Vector3, type BufferGeometry } from 'three'
import type { ToolContact } from '../objects/contactFracture'

// Work in tool space, always from the undeformed skin so the texture stays
// attached and the dent is independent of the display frame rate.
export function dentFruit(geometry: BufferGeometry, contact: ToolContact, radius: number, height: number, scale: number) {
  const { position } = geometry.attributes
  // Imported fruit meshes carry UVs but no rest-position attribute.
  if (!geometry.hasAttribute('restPosition')) geometry.setAttribute('restPosition', position.clone())
  const { restPosition } = geometry.attributes
  const rotation = new Quaternion().fromArray(contact.rotation)
  const inverse = rotation.clone().invert()
  const tip = new Vector3().fromArray(contact.point).multiplyScalar(scale).applyQuaternion(inverse)
  const depth = radius - height / 2
  const point = new Vector3()
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(restPosition, i).applyQuaternion(inverse)
    const latitude = point.y / radius
    const bulge = 1 + (contact.head === 'flat' ? 0.45 : 0.18) * depth / radius * (1 - latitude ** 2)
    point.x *= bulge
    point.z *= bulge
    if (latitude < 0 || contact.head === 'flat') {
      // The bed and platen spread load over a broad patch.
      point.y = Math.sign(latitude) * Math.min(height / 2, Math.abs(point.y) - depth * 0.65 * latitude ** 4)
    } else {
      const dx = (point.x - tip.x) / radius
      const dz = (point.z - tip.z) / radius
      const distance = contact.head === 'wedge' ? dx ** 2 + 0.1 * dz ** 2 : dx ** 2 + dz ** 2
      const width = contact.head === 'cylinder' ? 0.5 : 0.28
      point.y -= depth * latitude ** 2 * Math.exp(-distance / width ** 2)
    }
    point.applyQuaternion(rotation)
    position.setXYZ(i, point.x, point.y, point.z)
  }
  position.needsUpdate = true
  geometry.computeVertexNormals()
  geometry.computeBoundingSphere()
}
