import {
  Box3, BufferAttribute, BufferGeometry, Color, DirectionalLight, DoubleSide, FrontSide,
  HemisphereLight, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene, Sphere, Vector3, WebGLRenderer,
} from 'three'
import type { WorkpieceAppearance, WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { createPlacementDraft, type PlacementDraft } from '../simulation/placementDraft'

export function workpieceGeometry(
  positions: Float32Array, indices: Uint32Array | undefined, coating: WorkpieceAppearance['coating'],
) {
  const mesh = new BufferGeometry()
  mesh.setAttribute('position', new BufferAttribute(positions, 3))
  if (indices) mesh.setIndex(new BufferAttribute(indices, 1))
  if (coating && indices) {
    const colours = new Float32Array(positions.length)
    const base = new Color(coating.baseColor)
    const coat = new Color(coating.color)
    for (let offset = 0; offset < colours.length; offset += 3) base.toArray(colours, offset)
    for (let i = coating.indexStart; i < coating.indexEnd; i++) coat.toArray(colours, indices[i] * 3)
    mesh.setAttribute('color', new BufferAttribute(colours, 3))
  }
  mesh.computeVertexNormals()
  return mesh
}

export function previewMesh({ definition, positions, indices }: PlacementDraft, ghost = false) {
  const appearance = definition.appearance
  return new Mesh(workpieceGeometry(positions, indices, appearance?.coating), new MeshStandardMaterial({
    color: appearance?.color ?? '#879499',
    metalness: appearance?.metalness, roughness: appearance?.roughness,
    side: appearance?.doubleSided ? DoubleSide : FrontSide,
    vertexColors: Boolean(appearance?.coating), transparent: ghost, opacity: ghost ? 0.62 : 1,
    depthWrite: !ghost, emissive: '#ffc74d', emissiveIntensity: ghost ? 0.07 : 0.19,
  }))
}

export function disposePreview(mesh: ReturnType<typeof previewMesh>) {
  mesh.geometry.dispose()
  mesh.material.dispose()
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
        mesh.material.emissiveIntensity = 0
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
