import { bindTube } from './toothpaste'
import { Box3, type BufferGeometry } from 'three'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { hasImportedModel, importedGeometry, rigidAssetGeometry } from './workpieceAssets'
import { bindClay } from './clayLayers'
import { cartonModel } from './carton'
import { bindRubberToy, bindSurfaceDetail, bindWire } from './workpieceModels'

interface DetailedSurface {
  geometry: BufferGeometry
  update(source: Float32Array): void
}

export function detailedSurface(
  definition: WorkpieceDefinition, positions: Float32Array, indices: Uint32Array | undefined, rest: Float32Array,
  damage?: Float32Array,
): DetailedSurface | undefined {
  if (definition.id === 'carton' && indices) {
    const detail = cartonModel(rest, indices, damage)
    detail.update(positions)
    return detail
  }
  if (definition.representation === 'wire') {
    const bounds = new Box3().setFromArray(rest).expandByScalar(definition.material.particleRadius)
    const detail = bindWire(importedGeometry(definition.id, bounds), rest)
    detail.update(positions)
    return detail
  }
  // A set is only drawn whole before it is dropped.
  if (definition.stackCount) return { geometry: rigidAssetGeometry(definition), update() {} }
  if (hasImportedModel(definition.id)) {
    if (!indices) throw new Error('The simulation surface requires triangle indices.')
    // Fit the model to the simulated surface, which is what the skin is bound to.
    const bounds = new Box3().setFromArray(rest)
    const geometry = importedGeometry(definition.id, bounds)
    if (definition.tube) {
      const detail = bindTube(geometry, rest, indices, definition.tube.spout)
      detail.update(positions)
      return detail
    }
    if (definition.id === 'clay') {
      const detail = bindClay(geometry, rest, bounds)
      detail.update(positions)
      return detail
    }
    const detail = definition.id === 'shiba' || definition.id === 'ball'
      ? bindRubberToy(geometry, rest, definition.dimensions.height, definition.id)
      : bindSurfaceDetail(geometry, rest, indices, {
          cap: geometry.userData.bottleCap, metal: definition.id === 'can', blend: true, damage,
        })
    detail.update(positions)
    return detail
  }
}
