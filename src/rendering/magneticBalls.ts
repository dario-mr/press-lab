import {
  Color, Float32BufferAttribute, InstancedMesh, Matrix4, SphereGeometry, type MeshStandardMaterial,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { ballGrid, magnetColors } from '../objects/magneticBalls'
import type { RigidFragment } from '../objects/fracturePhysics'

const colors = magnetColors.map(rgb => new Color().fromArray(rgb))

// The placement ghost and thumbnail need a single geometry with the full bounds.
export function cubeGeometry(width: number) {
  const cells = ballGrid(width)
  const sphere = new SphereGeometry(cells[0].magnet!.radius, 20, 14)
  const parts = cells.map(({ center, magnet }) => {
    const part = sphere.clone().translate(center.x, center.y, center.z)
    const rgb = colors[magnet!.layer]
    const attribute = new Float32BufferAttribute(new Float32Array(part.attributes.position.count * 3), 3)
    for (let i = 0; i < attribute.count; i++) attribute.setXYZ(i, rgb.r, rgb.g, rgb.b)
    part.setAttribute('color', attribute)
    return part
  })
  const geometry = mergeGeometries(parts)
  for (const part of parts) part.dispose()
  sphere.dispose()
  return geometry
}

// One instanced draw after separation. A polished sphere has no visible rotation.
export function looseMagnets(width: number, material: MeshStandardMaterial) {
  const cells = ballGrid(width)
  const sphere = new SphereGeometry(cells[0].magnet!.radius, 24, 16)
  material.vertexColors = false
  const group = new InstancedMesh(sphere, material, cells.length)
  group.castShadow = group.receiveShadow = true
  group.frustumCulled = false
  const matrix = new Matrix4()
  cells.forEach(({ magnet }, i) => group.setColorAt(i, colors[magnet!.layer]))
  function update(fragments: readonly RigidFragment[]) {
    for (let i = 0; i < fragments.length; i++) {
      const { x, y, z } = fragments[i].body.translation()
      group.setMatrixAt(i, matrix.makeTranslation(x, y, z))
    }
    group.instanceMatrix.needsUpdate = true
    group.boundingSphere = null
  }
  return { group, update, dispose() { group.dispose(); sphere.dispose() } }
}
