import { Box3, DirectionalLight, HemisphereLight, PerspectiveCamera, PMREMGenerator, Scene, Sphere, Vector3, WebGLRenderer } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { geodeHalves } from '../../src/objects/geode'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { isMasonry, workpieceCatalogue } from '../../src/objects/workpieceDefinitions'
import { createPlacementDraft } from '../../src/simulation/placementDraft'
import { disposePreview, materialLayers, previewMesh } from '../../src/rendering/workpieceVisual'
import { hasImportedModel, loadWorkpieceAsset, precutPieces } from '../../src/rendering/workpieceAssets'

export async function bakeThumbnails() {
  await Promise.all(workpieceCatalogue.filter(({ id }) => hasImportedModel(id)).map(({ id }) => loadWorkpieceAsset(id)))
  const renderer = new WebGLRenderer({ alpha: true, antialias: true })
  // Transparent plastic needs something to reflect against the transparent canvas.
  const room = new RoomEnvironment()
  const generator = new PMREMGenerator(renderer)
  const studio = generator.fromScene(room)
  try {
    // Tiles are at most 60 px wide, so this stays sharp on the densest screens. Render larger to smooth fine edges.
    const size = 256
    renderer.setSize(size * 8, size * 8, false)
    const preview = document.createElement('canvas')
    preview.width = preview.height = size
    const context = preview.getContext('2d')
    context.imageSmoothingQuality = 'high'
    const scene = new Scene()
    const key = new DirectionalLight('#fff0d6', 3.2)
    key.position.set(3, 5, 6)
    const rim = new DirectionalLight('#b7e5ff', 2)
    rim.position.set(-4, 3, -5)
    scene.add(new HemisphereLight('#edf6ff', '#7a7166', 2), key, rim)
    const camera = new PerspectiveCamera(32, 1, 0.01, 20)
    const view = new Vector3(0.75, 0.48, 1).normalize()
    for (const definition of workpieceCatalogue) {
      const mesh = previewMesh(createPlacementDraft(definition, definition.defaultPose))
      try {
        // Show the crystal cavity in the catalogue. Placement still uses the whole stone.
        if (definition.id === 'geode') {
          mesh.geometry.dispose()
          const parts = geodeHalves[0].parts.map(({ center }, index) =>
            precutPieces('geode')[index].clone().translate(center.x, center.y, center.z))
          mesh.geometry = mergeGeometries(parts)
          // Keep the rock's projection normals in the same frame as restPosition.
          mesh.rotation.set(0, -0.45, 0.28, 'ZYX')
          let offset = 0
          for (const part of parts) {
            for (const group of part.groups) mesh.geometry.addGroup(offset + group.start, group.count, group.materialIndex)
            offset += part.attributes.position.count
            part.dispose()
          }
        }
        for (const material of materialLayers(mesh.material)) if (!material.emissiveMap) material.emissiveIntensity = 0
        // Lift the ginger coat under the warm key without tinting the cream markings.
        if (definition.id === 'shiba') {
          for (const layer of materialLayers(mesh.material)) {
            layer.onBeforeCompile = shader => {
              shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `
                #include <color_fragment>
                float ginger = max(0.0, diffuseColor.r - diffuseColor.g);
                diffuseColor.gb += ginger * vec2(0.18, 0.045);
              `)
            }
          }
        }
        // With no workshop behind the bottle, tint the transparent cutout
        // instead of refracting the empty thumbnail canvas.
        if (definition.id === 'bottle') {
          const wall = materialLayers(mesh.material).find(layer => layer.name === 'Clear PET')
          wall.transmission = 0
          wall.transparent = true
          wall.opacity = 0.78
          wall.color.set('#66a6bb')
        }
        // Chrome is black with nothing to reflect. The paint is bright enough without it.
        if (definition.id === 'toycar') materialLayers(mesh.material).find(layer => layer.name === 'Fittings').envMap = studio.texture
        const bounds = new Box3().setFromObject(mesh, definition.id === 'geode')
        const center = bounds.getCenter(new Vector3())
        const radius = bounds.getBoundingSphere(new Sphere()).radius
        // See more of the painted glaze and avoid a direct reflection of the rim light.
        scene.environment = ['alarmclock', 'bottle', 'glass', 'laptop', 'magnets', 'disco', 'ice', 'lavalamp', 'paint'].includes(definition.id) ? studio.texture : null
        const softLight = definition.id === 'ice'
        rim.intensity = softLight || ['tile', 'laptop', 'paint'].includes(definition.id) ? 0.35 : 2
        // Masonry, the ball and the apple are tuned for the brighter workshop lamps.
        key.intensity = softLight ? 1.6 : isMasonry(definition) || ['ball', 'apple'].includes(definition.id) ? 7 : 3.2
        const direction = definition.id === 'paint' ? new Vector3(0, 1.25, 1).normalize()
          : definition.id === 'chips' ? new Vector3(0.75, 1.1, 1).normalize()
          : definition.id === 'magnets' ? new Vector3(0.68, 0.64, 1).normalize()
          : definition.id === 'disco' ? new Vector3(0.28, 0.32, 1).normalize()
          : definition.id === 'dolls' ? new Vector3(0.13, 0.14, 1).normalize()
          : definition.id === 'piggy' ? new Vector3(0, 0.32, 1).normalize()
          : definition.id === 'can' || definition.id === 'ball' ? new Vector3(0.06, 0.33, 1).normalize()
          : definition.id === 'mug' ? new Vector3(0, 0.31, 1).normalize()
          : softLight || definition.id === 'tile' ? new Vector3(0.35, 1, 0.72).normalize() : view
        camera.position.copy(center).addScaledVector(direction, radius * 3.75)
        camera.lookAt(center)
        camera.zoom = 1
        camera.updateProjectionMatrix()
        camera.updateMatrixWorld()
        const point = new Vector3()
        const positions = mesh.geometry.attributes.position
        let extent = 0
        for (let i = 0; i < positions.count; i++) {
          point.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld).project(camera)
          extent = Math.max(extent, Math.abs(point.x), Math.abs(point.y))
        }
        camera.zoom = 0.9 / extent
        camera.updateProjectionMatrix()
        scene.add(mesh)
        renderer.render(scene, camera)
        context.clearRect(0, 0, size, size)
        context.drawImage(renderer.domElement, 0, 0, size, size)
        await window.saveAsset('thumbnails/' + definition.id + '.webp', preview.toDataURL('image/webp', 0.9))
      } finally {
        mesh.removeFromParent()
        disposePreview(mesh)
      }
    }
  } finally {
    studio.dispose()
    generator.dispose()
    room.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
