import { BufferGeometry, Vector3 } from 'three'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { fragmentDisplayGeometry } from './fragmentGeometry'
import { rigidDisplayGeometry } from './workpieceVisual'

// Trace where the actual fracture planes meet the imported surface. Short
// segments let the crack front spread from the top instead of flashing on.
export class CrackNetwork {
  private segments: { a: Vector3; b: Vector3; distance: number }[] = []

  add = (a: Vector3, b: Vector3, normal: Vector3) => {
    const length = a.distanceTo(b)
    if (length < 0.0001) return
    const steps = Math.ceil(length / 0.025)
    let start = a.clone().addScaledVector(normal, 0.001)
    for (let i = 1; i <= steps; i++) {
      const end = a.clone().lerp(b, i / steps).addScaledVector(normal, 0.001)
      const distance = Math.hypot(start.x, start.z) - start.y
      this.segments.push({ a: start, b: end, distance })
      start = end
    }
  }

  geometry() {
    this.segments.sort((a, b) => a.distance - b.distance)
    return new BufferGeometry().setFromPoints(this.segments.flatMap(({ a, b }) => [a, b]))
  }
}

// Keep CPU templates for each fracture pattern. Each object owns
// its cloned buffers, so removing one never disposes another object's GPU data.
const templates = new WeakMap<WorkpieceDefinition, { pieces: BufferGeometry[]; seams: BufferGeometry }>()

export function fracturePieces(definition: WorkpieceDefinition, capMaterial: number) {
  const base = definition.size?.definition ?? definition
  if (base.representation !== 'rigid' || !base.fracturePattern) return
  let template = templates.get(base)
  if (!template) {
    const geometry = rigidDisplayGeometry(base)
    const model = geometry.index ? geometry.toNonIndexed() : geometry
    try {
      const seams = new CrackNetwork()
      const pieces = base.fracturePattern.map((fragment) =>
        fragmentDisplayGeometry(model, fragment, base.dimensions, capMaterial, seams.add))
      template = { pieces, seams: seams.geometry() }
      templates.set(base, template)
    } finally {
      if (model !== geometry) model.dispose()
      geometry.dispose()
    }
  }
  const scale = definition.size?.factor ?? 1
  const pieces = template.pieces.map((source) => {
    const piece = source.clone()
    if (scale !== 1) {
      piece.scale(scale, scale, scale)
      const rest = piece.attributes.restPosition.array
      for (let i = 0; i < rest.length; i++) rest[i] *= scale
    }
    return piece
  })
  return { pieces, seams: template.seams.clone().scale(scale, scale, scale) }
}
