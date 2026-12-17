import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { crateBoards } from '../objects/catalogueSolids'
import type { BufferGeometry } from 'three'
import type { FragmentGeometry } from '../objects/cuboidFracture'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { curvedPiece } from './catalogueModels'
import { fragmentDisplayGeometry } from './fragmentGeometry'
import { rigidDisplayGeometry } from './workpieceVisual'

function flatten(cell: FragmentGeometry): FragmentGeometry[] {
  return [cell, ...cell.children?.flatMap(flatten) ?? []]
}

// Cut each pattern once. Every instance owns its GPU buffers, even when
// the same template is reused at a different scale.
const templates = new WeakMap<WorkpieceDefinition, BufferGeometry[]>()

export function fracturePieces(definition: WorkpieceDefinition, capMaterial: number) {
  if (definition.representation !== 'rigid' || !definition.fracturePattern) return
  const base = definition.size?.definition ?? definition
  if (base.representation !== 'rigid' || !base.fracturePattern) return
  let template = templates.get(base)
  if (!template) {
    const cells = base.fracturePattern.flatMap(flatten)
    if (base.geometry === 'sphere' || base.geometry === 'glass') {
      template = cells.map(cell => curvedPiece(cell, capMaterial, base.geometry === 'sphere'))
    } else if (base.geometry === 'crate') {
      // Clip only the parent board. Cutting the entire crate adds coplanar
      // caps on its inner walls and can capture faces from adjoining boards.
      const boards = crateBoards(base.dimensions)
      template = cells.map(cell => {
        const board = boards.find(({ center, width, height, depth }) =>
          Math.abs(center.x - cell.center.x) <= width / 2 &&
          Math.abs(center.y - cell.center.y) <= height / 2 &&
          Math.abs(center.z - cell.center.z) <= depth / 2)!
        const { x, y, z } = board.center
        const mesh = new RoundedBoxGeometry(board.width, board.height, board.depth, 1, base.dimensions.height * 0.008)
        mesh.clearGroups()
        mesh.translate(x, y, z)
        const piece = fragmentDisplayGeometry(mesh, cell, base.dimensions, capMaterial, true)
        mesh.dispose()
        return piece
      })
    } else {
      const geometry = rigidDisplayGeometry(base)
      const model = geometry.index ? geometry.toNonIndexed() : geometry
      try {
        template = cells.map(cell => fragmentDisplayGeometry(model, cell, base.dimensions, capMaterial))
      } finally {
        if (model !== geometry) model.dispose()
        geometry.dispose()
      }
    }
    templates.set(base, template)
  }
  const scale = definition.size?.factor ?? 1
  const pieces = template.map(source => {
    const piece = source.clone()
    if (scale !== 1) {
      piece.scale(scale, scale, scale)
      const rest = piece.attributes.restPosition.array
      for (let i = 0; i < rest.length; i++) rest[i] *= scale
    }
    return piece
  })
  const indices = new Map(definition.fracturePattern.flatMap(flatten).map((cell, i) => [cell, i]))
  return { pieces, indices }
}
