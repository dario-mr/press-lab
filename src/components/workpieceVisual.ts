import {
  Box3, BoxGeometry, BufferAttribute, BufferGeometry, DirectionalLight, DoubleSide, FrontSide,
  HemisphereLight, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene, Sphere, Vector3, WebGLRenderer,
} from 'three'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { createPlacementDraft, type PlacementDraft } from '../simulation/placementDraft'
import { detailedSurface } from './deformableDetail'
import { applyWorkpieceFinish } from './workpieceFinish'
import { hasWorkpieceAsset, importedMaterials, rigidAssetGeometry } from './workpieceAssets'

export function workpieceGeometry(
  positions: Float32Array, indices: Uint32Array | undefined, rest = positions,
) {
  const mesh = new BufferGeometry()
  mesh.setAttribute('position', new BufferAttribute(positions, 3))
  mesh.setAttribute('restPosition', new BufferAttribute(rest, 3))
  if (indices) mesh.setIndex(new BufferAttribute(indices, 1))
  mesh.computeVertexNormals()
  return mesh
}

export function workpieceMaterial(definition: WorkpieceDefinition, ghost = false, preview = false) {
  const appearance = definition.appearance
  const imported = hasWorkpieceAsset(definition.id)
  const material = imported ? importedMaterials(definition.id) : new MeshStandardMaterial({
    color: appearance?.color ?? '#879499',
    metalness: appearance?.metalness, roughness: appearance?.roughness,
    side: appearance?.doubleSided ? DoubleSide : FrontSide,
  })
  for (const layer of materialLayers(material)) {
    if (ghost) layer.setValues({ transparent: true, opacity: layer.opacity * 0.62, depthWrite: false })
    layer.setValues({ emissive: '#ffc74d', emissiveIntensity: ghost ? 0.07 : preview ? 0.19 : 0 })
    if (!imported) applyWorkpieceFinish(layer, definition)
  }
  return material
}

export function materialLayers(material: MeshStandardMaterial | MeshStandardMaterial[]) {
  return Array.isArray(material) ? material : [material]
}

export function rigidDisplayGeometry(definition: WorkpieceDefinition) {
  if (hasWorkpieceAsset(definition.id)) return rigidAssetGeometry(definition)
  const { width, height, depth } = definition.dimensions
  const box = new BoxGeometry(width, height, depth)
  // One material: per-face groups would collide with the fracture cap's material index.
  box.clearGroups()
  return box
}

export function previewMesh({ definition, positions, indices, source, resizeCenter }: PlacementDraft, ghost = false) {
  let rest = source?.surface?.restPositions ?? positions
  if (resizeCenter && definition.representation !== 'rigid') {
    rest = positions.slice()
    for (let i = 0; i < rest.length; i += 3) {
      rest[i] += resizeCenter.x
      rest[i + 1] += resizeCenter.y
      rest[i + 2] += resizeCenter.z
    }
  }
  const geometry = definition.representation === 'rigid'
    ? rigidDisplayGeometry(definition)
    : detailedSurface(definition, positions, indices, rest)?.geometry
      ?? workpieceGeometry(positions, indices, rest)
  return new Mesh(geometry, workpieceMaterial(definition, ghost, true))
}

export function disposePreview(mesh: ReturnType<typeof previewMesh>) {
  mesh.geometry.dispose()
  for (const material of materialLayers(mesh.material)) material.dispose()
}

const thumbnails = new Map<string, string>()

export function makeThumbnails(catalogue: readonly WorkpieceDefinition[]) {
  const missing = catalogue.filter(({ id }) => !thumbnails.has(id))
  if (missing.length === 0) return thumbnails
  const renderer = new WebGLRenderer({ alpha: true, antialias: true })
  try {
    renderer.setSize(160, 160, false)
    const scene = new Scene()
    const key = new DirectionalLight('#fff0d6', 3.2)
    key.position.set(3, 5, 6)
    const rim = new DirectionalLight('#b7e5ff', 2)
    rim.position.set(-4, 3, -5)
    scene.add(new HemisphereLight('#edf6ff', '#7a7166', 2), key, rim)
    const camera = new PerspectiveCamera(32, 1, 0.01, 20)
    const view = new Vector3(0.75, 0.48, 1).normalize()
    for (const definition of missing) {
      const mesh = previewMesh(createPlacementDraft(definition, definition.defaultPose))
      try {
        for (const material of materialLayers(mesh.material)) material.emissiveIntensity = 0
        const bounds = new Box3().setFromObject(mesh)
        const center = bounds.getCenter(new Vector3())
        const radius = bounds.getBoundingSphere(new Sphere()).radius
        camera.position.copy(center).addScaledVector(view, radius * 3.75)
        camera.lookAt(center)
        scene.add(mesh)
        renderer.render(scene, camera)
        thumbnails.set(definition.id, renderer.domElement.toDataURL())
      } finally {
        mesh.removeFromParent()
        disposePreview(mesh)
      }
    }
    return thumbnails
  } finally {
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
