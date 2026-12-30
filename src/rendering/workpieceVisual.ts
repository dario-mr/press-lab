import {
  BoxGeometry, BufferAttribute, BufferGeometry, DoubleSide, FrontSide, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial,
  NotEqualStencilFunc, ReplaceStencilOp,
} from 'three'
import { isMasonry, type WorkpieceAppearance, type WorkpieceDefinition } from '../objects/workpieceDefinitions'
import type { PlacementDraft } from '../simulation/placementDraft'
import { bottleGlass } from './bottleGlass'
import { shadeBetweenPlates } from './plateShade'
import { IceMaterial } from './ice'
import { catalogueModel } from './catalogueModels'
import { detailedSurface } from './deformableDetail'
import { fillBottle, pourWax } from './lavaLamp'
import { qualityLevels, type Quality } from './quality'
import { markSoap, soapShaper } from './soap'
import { applyWorkpieceFinish } from './workpieceFinish'
import { hasImportedModel, importedMaterials, rigidAssetGeometry } from './workpieceAssets'

/** Only the main camera sees this layer. The mirror in the bed has no stencil, so there the outline would cover the object. */
export const outlineLayer = 1
export const outlineCopies = 8
/** Shared by every selected object. The mask marks what they cover, then shifted copies draw a line around it. */
export const outlines = {
  mask: new MeshBasicMaterial({
    side: DoubleSide, transparent: true, colorWrite: false, depthWrite: false, depthTest: false,
    stencilWrite: true, stencilRef: 1, stencilZPass: ReplaceStencilOp,
  }),
  line: new MeshBasicMaterial({
    color: '#ffca52', toneMapped: false, side: DoubleSide, transparent: true, depthWrite: false,
    stencilWrite: true, stencilRef: 1, stencilFunc: NotEqualStencilFunc,
  }),
}
outlines.line.onBeforeCompile = shader => {
  // The width is a share of the view's height. Moving the line nearer keeps the bed from hiding it along the bottom.
  shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', /* glsl */ `
    #include <project_vertex>
    vec4 nearer = projectionMatrix * vec4(mvPosition.xy, mvPosition.z * 0.99, 1.0);
    gl_Position.z = nearer.z / nearer.w * gl_Position.w;
    float turn = float(gl_InstanceID) * PI2 / ${outlineCopies}.0;
    gl_Position.xy += 0.005 * gl_Position.w * vec2(cos(turn) * projectionMatrix[0][0] / projectionMatrix[1][1], sin(turn));
  `)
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

export function workpieceMaterial(definition: WorkpieceDefinition, ghost = false, preview = false, quality = qualityLevels.high) {
  return surfaceMaterials(definition, ghost, preview, quality)
}

// Broken lamps use only the solid layers of the imported model. Leave their glass slot empty of wax.
function surfaceMaterials(definition: WorkpieceDefinition, ghost = false, preview = false, quality?: Quality) {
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
    if (quality && definition.id === 'lavalamp' && layer instanceof MeshPhysicalMaterial && layer.name === 'Glass') {
      fillBottle(layer, definition, quality.wax)
    }
    if (ghost) layer.setValues({ transparent: true, opacity: layer.opacity * 0.62, depthWrite: false })
    // A lit display keeps its own light.
    if (!layer.emissiveMap) layer.setValues({ emissive: '#ffc74d', emissiveIntensity: ghost ? 0.07 : preview ? 0.19 : 0 })
    const rock = definition.id === 'geode' && layer.name === 'Rock'
    const wood = definition.id === 'dolls' && layer.name === 'Linden'
    const spun = definition.id === 'lavalamp' && layer.name === 'Aluminium'
    if (!imported || rock || wood || spun || definition.id === 'soap' || isMasonry(definition)) applyWorkpieceFinish(layer, definition)
    shadeBetweenPlates(layer)
  }
  return material
}

export function materialLayers(material: MeshStandardMaterial | MeshStandardMaterial[]) {
  return Array.isArray(material) ? material : [material]
}

/** Three only turns the normals of a batch. A flattened piece can be sheared too. */
function shadeFlattened(material: MeshStandardMaterial) {
  const finish = material.onBeforeCompile
  const key = material.customProgramCacheKey()
  material.customProgramCacheKey = () => 'flattened-' + key
  material.onBeforeCompile = function (shader, renderer) {
    finish.call(this, shader, renderer)
    shader.vertexShader = shader.vertexShader.replace('#include <defaultnormal_vertex>', /* glsl */ `
      #include <defaultnormal_vertex>
      #ifdef USE_BATCHING
        transformedNormal = normalMatrix * (inverse(transpose(mat3(batchingMatrix))) * objectNormal);
      #endif
    `)
  }
  return material
}

/** The intact surface layers followed by the fracture cap, as indexed by fragment geometry groups. */
export function fragmentMaterials(definition: WorkpieceDefinition, appearance: WorkpieceAppearance) {
  if (definition.id === 'ice') return [new IceMaterial(definition, 'skin'), new IceMaterial(definition, 'cut')].map(shadeBetweenPlates)
  if (definition.id === 'glass') return [bottleGlass(definition, 'wall'), bottleGlass(definition, 'edge')].map(shadeBetweenPlates)
  if (definition.id === 'lavalamp') {
    return [shadeBetweenPlates(bottleGlass(definition, 'wall', true)), ...materialLayers(surfaceMaterials(definition)), shadeBetweenPlates(bottleGlass(definition, 'edge', true))]
  }
  // These finishes find breaks by their depth below the skin.
  if (definition.id === 'soap' || isMasonry(definition)) return [shadeFlattened(breakMaterial(definition, appearance))]
  return [...materialLayers(workpieceMaterial(definition)), breakMaterial(definition, appearance)].map(shadeFlattened)
}

function breakMaterial(definition: WorkpieceDefinition, appearance: WorkpieceAppearance) {
  const broken = new MeshStandardMaterial({
    color: appearance.fractureColor ?? appearance.color, metalness: 0, roughness: 0.93,
    emissive: '#ffc76d', emissiveIntensity: 0,
  })
  applyWorkpieceFinish(broken, definition, true)
  return shadeBetweenPlates(broken)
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
  const mesh = new Mesh(geometry, workpieceMaterial(definition, ghost, true))
  if (source?.dents) {
    soapShaper(geometry, definition)(source.dents)
    for (const layer of materialLayers(mesh.material)) markSoap(layer, source.dents)
  }
  if (source?.wax) pourWax(materialLayers(mesh.material), source.wax)
  return mesh
}

export function disposePreview(mesh: ReturnType<typeof previewMesh>) {
  mesh.geometry.dispose()
  for (const material of materialLayers(mesh.material)) material.dispose()
}
