import { scaledWorkpiece, workpieceDefinitions, type WorkpieceDefinition, type WorkpieceId } from './workpieceDefinitions'

// Keep the number of cached display meshes bounded while varying repeated drops.
// Each simulation starts with the catalogue pattern for reproducible trials.
const variantCount = 4

export class FractureVariants {
  private readonly patterns = new Map<WorkpieceId, { next: number; variants: WorkpieceDefinition[] }>()

  forPlacement(definition: WorkpieceDefinition) {
    const base = workpieceDefinitions[definition.id]
    if (!('makePattern' in base)) return definition

    let cache = this.patterns.get(base.id)
    if (!cache) {
      cache = { next: 0, variants: [base] }
      this.patterns.set(base.id, cache)
    }
    const index = cache.next
    cache.next = (index + 1) % variantCount
    const variant = cache.variants[index] ??= {
      ...base, fracturePattern: base.makePattern(base.dimensions, index),
    }
    return scaledWorkpiece(variant, definition.size?.factor ?? 1)
  }
}
