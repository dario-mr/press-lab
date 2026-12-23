import {
  BackSide, BoxGeometry, BufferAttribute, BufferGeometry, DoubleSide, FrontSide, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial,
} from 'three'
import type { WorkpieceAppearance, WorkpieceDefinition } from '../objects/workpieceDefinitions'
import type { PlacementDraft } from '../simulation/placementDraft'
import { bottleGlass } from './bottleGlass'
import { IceMaterial } from './ice'
import { catalogueModel } from './catalogueModels'
import { detailedSurface } from './deformableDetail'
import { applyWorkpieceFinish } from './workpieceFinish'
import { hasImportedModel, importedMaterials, rigidAssetGeometry } from './workpieceAssets'

const outline = { color: '#ffca52', side: BackSide, toneMapped: false }
/** Shared by every selected object. */
export const outlines = {
  rigid: new MeshBasicMaterial(outline),
  glass: new MeshBasicMaterial({ ...outline, transparent: true }),
  deformable: new MeshBasicMaterial(outline),
}
outlines.deformable.onBeforeCompile = shader => {
  shader.vertexShader = shader.vertexShader.replace(
    '#include <begin_vertex>', '#include <begin_vertex>\ntransformed += normal * 0.013;',
  )
}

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
  const imported = hasImportedModel(definition.id)
  const material = definition.id === 'ice' ? new IceMaterial(definition)
    : definition.id === 'glass' ? bottleGlass(definition, 'whole')
    : imported ? importedMaterials(definition.id) : new MeshStandardMaterial({
    vertexColors: definition.id === 'magnets',
    color: appearance?.color ?? '#879499',
    metalness: appearance?.metalness, roughness: appearance?.roughness,
    side: appearance?.doubleSided ? DoubleSide : FrontSide,
  })
  // The block's open cores show broken concrete, matching the caps once it fractures.
  if (Array.isArray(material)) {
    const core = material.findIndex(layer => layer.name === 'CoreWall')
    if (core >= 0) material[core] = breakMaterial(definition, appearance!)
  }
  for (const layer of materialLayers(material)) {
    if (definition.id === 'bottle' && layer instanceof MeshPhysicalMaterial && layer.name === 'Clear PET') {
      layer.side = FrontSide
      layer.thickness = definition.dimensions.width * 0.12
      // More plastic lies along the view ray at rib edges and tight folds.
      layer.onBeforeCompile = shader => {
        shader.fragmentShader = shader.fragmentShader.replace('#include <transmission_fragment>', /* glsl */ `
          #include <transmission_fragment>
          float grazing = 1.0 - abs(dot(normal, normalize(vViewPosition)));
          totalDiffuse *= exp(-grazing * vec3(1.9, 0.74, 0.48));
        `)
      }
    }
    if (ghost) layer.setValues({ transparent: true, opacity: layer.opacity * 0.62, depthWrite: false })
    layer.setValues({ emissive: '#ffc74d', emissiveIntensity: ghost ? 0.07 : preview ? 0.19 : 0 })
    const rock = definition.id === 'geode' && layer.name === 'Rock'
    const wood = definition.id === 'dolls' && layer.name === 'Linden'
    if (!imported || rock || wood || definition.id === 'brick') applyWorkpieceFinish(layer, definition)
  }
  return material
}

export function materialLayers(material: MeshStandardMaterial | MeshStandardMaterial[]) {
  return Array.isArray(material) ? material : [material]
}

/** The intact surface layers followed by the fracture cap, as indexed by fragment geometry groups. */
export function fragmentMaterials(definition: WorkpieceDefinition, appearance: WorkpieceAppearance) {
  if (definition.id === 'ice') return [new IceMaterial(definition, 'skin'), new IceMaterial(definition, 'cut')]
  if (definition.id === 'glass') return [bottleGlass(definition, 'wall'), bottleGlass(definition, 'edge')]
  // The clay finish finds breaks by their depth below the skin.
  if (definition.id === 'brick') return [breakMaterial(definition, appearance)]
  return [...materialLayers(workpieceMaterial(definition)), breakMaterial(definition, appearance)]
}

function breakMaterial(definition: WorkpieceDefinition, appearance: WorkpieceAppearance) {
  const broken = new MeshStandardMaterial({
    color: appearance.fractureColor ?? appearance.color, metalness: 0, roughness: 0.93,
    emissive: '#ffc76d', emissiveIntensity: 0,
  })
  applyWorkpieceFinish(broken, definition, true)
  return broken
}

export function rigidDisplayGeometry(definition: WorkpieceDefinition) {
  if (hasImportedModel(definition.id)) {
    const model = rigidAssetGeometry(definition)
    model.setAttribute('restPosition', model.attributes.position.clone())
    return model
  }
  const { width, height, depth } = definition.dimensions
  const box = catalogueModel(definition) ?? new BoxGeometry(width, height, depth)
  box.setAttribute('restPosition', box.attributes.position.clone())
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
    : detailedSurface(definition, positions, indices, rest, source?.surface?.folds?.weights)?.geometry
      ?? workpieceGeometry(positions, indices, rest)
  return new Mesh(geometry, workpieceMaterial(definition, ghost, true))
}

export function disposePreview(mesh: ReturnType<typeof previewMesh>) {
  mesh.geometry.dispose()
  for (const material of materialLayers(mesh.material)) material.dispose()
}
