import { BufferAttribute, type BufferGeometry } from 'three'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { TriangleBlocks } from './clipGeometry'
import { rigidDisplayGeometry } from './workpieceVisual'

// Every crush cuts a new pattern from the same display model, so keep the model,
// with plain float attributes and triangle bounds, for each piece and size.
const models = new Map<string, { model: BufferGeometry; blocks: TriangleBlocks; screenStart?: number }>()

export function cuttableModel(definition: WorkpieceDefinition) {
  const { width, height, depth } = definition.dimensions
  const key = `${definition.id} ${width} ${height} ${depth}`
  let prepared = models.get(key)
  if (prepared) return prepared
  const geometry = rigidDisplayGeometry(definition)
  const model = geometry.index ? geometry.toNonIndexed() : geometry
  // The fragment builds restPosition from its clipped positions, including caps.
  model.deleteAttribute('restPosition')
  for (const [name, attribute] of Object.entries(model.attributes)) {
    if (attribute instanceof BufferAttribute && !attribute.normalized && attribute.array instanceof Float32Array) continue
    const { count, itemSize } = attribute
    const values = new Float32Array(count * itemSize)
    for (let i = 0; i < count * itemSize; i++) values[i] = attribute.getComponent(Math.floor(i / itemSize), i % itemSize)
    model.setAttribute(name, new BufferAttribute(values, itemSize))
  }
  prepared = { model, blocks: new TriangleBlocks(model), screenStart: geometry.userData.screenStart }
  if (model !== geometry) geometry.dispose()
  models.set(key, prepared)
  return prepared
}
