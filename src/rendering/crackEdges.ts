import { Vector3 } from 'three'
import { brickSections, concreteCores } from '../objects/brickCores'
import type { FragmentGeometry } from '../objects/cuboidFracture'
import { isMasonry, type WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { chipRims } from './catalogueModels'
import { solids, type MasonryId } from './masonryPiece'
import { crackWarp, dentedSkin } from './soapPiece'
import { bankBreaks } from './workpieceAssets'

interface Edge { a: Vector3; b: Vector3; normal: Vector3; owner: number }

// A piece's cut triangles meet along internal edges twice. Only their open
// perimeter touches the intact skin. Weld duplicated vertices at UV seams.
function perimeter(faces: ArrayLike<number>, points: Map<number, number>, result: Map<number, Edge>, owner: number, join?: number) {
  const open = new Map<number, Edge>()
  const index = (p: Vector3) => {
    const key = (Math.round(p.x * 32768) * 131072 + Math.round(p.y * 32768)) * 131072 + Math.round(p.z * 32768)
    let id = points.get(key)
    if (id === undefined) points.set(key, id = points.size)
    return id
  }
  function edge(a: Vector3, b: Vector3, i: number, j: number, normal: Vector3) {
    if (i === j) return
    const key = Math.min(i, j) * 1048576 + Math.max(i, j)
    if (!result.has(key) && !open.delete(key)) open.set(key, { a, b, normal, owner })
  }
  for (let i = 0; i < faces.length; i += 9) {
    const a = new Vector3().fromArray(faces, i)
    const b = new Vector3().fromArray(faces, i + 3)
    const c = new Vector3().fromArray(faces, i + 6)
    // Walls and webs joined into a single shard share an internal interface.
    if (join && a.z === b.z && a.z === c.z && Math.abs(Math.abs(a.z) - join) < 1e-5) continue
    const normal = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a)).normalize()
    const u = index(a), v = index(b), w = index(c)
    edge(a, b, u, v, normal)
    edge(b, c, v, w, normal)
    edge(c, a, w, u, normal)
  }
  for (const [key, line] of open) result.set(key, line)
}

// Work in the same unscaled model coordinates as the fracture templates.
// Only the first generation opens now. Secondary cuts remain inside a shard.
// Interleave endpoints with the cut normal for view-dependent highlights.
export const edgeStride = 9
interface Seams { lines: number[]; owners: number[] }
// Trace a definition once for its crack lines and their dust, then hand it to the particle system at rupture.
const previews = new WeakMap<WorkpieceDefinition, Seams>()

export function crackEdges(definition: WorkpieceDefinition) {
  let seams = previews.get(definition)
  if (!seams) previews.set(definition, seams = traceSeams(definition))
  return seams.lines
}

export function openingSeams(definition: WorkpieceDefinition, children?: readonly FragmentGeometry[]) {
  if (children) return traceSeams(definition, children)
  const seams = previews.get(definition) ?? traceSeams(definition)
  previews.delete(definition)
  return seams
}

function traceSeams(definition: WorkpieceDefinition, children?: readonly FragmentGeometry[]): Seams {
  const base = definition.size?.definition ?? definition
  const edges = new Map<number, Edge>()
  const points = new Map<number, number>()
  if (base.representation !== 'rigid' || !base.fracturePattern) return { lines: [], owners: [] }
  if (base.id === 'piggy') {
    for (const { index, faces } of bankBreaks()) perimeter(faces, points, edges, index)
  } else {
    const join = !children && base.geometry === 'cored-brick' && base.fracturePattern.some(cell => cell.parts)
      ? brickSections(base.dimensions, base.id === 'concrete' ? concreteCores : undefined)[2].depth / 2 : undefined
    const scale = children ? definition.size?.factor ?? 1 : 1
    for (const [owner, cell] of (children ?? base.fracturePattern).entries()) {
      if (cell.bulbBase) continue
      const { indices, vertices, exteriorIndexCount, center } = cell
      const start = children ? cell.freshCutIndex : exteriorIndexCount
      if (start === undefined || start === indices.length) continue
      const faces = new Float32Array((indices.length - start) * 3)
      for (let i = start, j = 0; i < indices.length; i++) {
        const v = 3 * indices[i]
        faces[j++] = (vertices[v] + center.x) / scale
        faces[j++] = (vertices[v + 1] + center.y) / scale
        faces[j++] = (vertices[v + 2] + center.z) / scale
      }
      const { width, depth } = base.dimensions
      if (base.id === 'egg' || base.id === 'glass' || base.id === 'bulb' || (base.id === 'mug' && center.x / scale <= depth - width / 2)) {
        chipRims(faces, base.id, base.dimensions)
      }
      perimeter(faces, points, edges, owner, join)
    }
  }

  // Flattened pieces have no skin of their own to follow.
  const marks = !children && base.fracturePattern[0].soap?.dents
  const soapSkin = marks && dentedSkin(marks)
  const masonry = isMasonry(base) && solids[base.id as MasonryId]
  const skin = soapSkin || masonry && masonry.skin
  const ice = base.id === 'ice' && base.dimensions.width
  const lines: number[] = [], owners: number[] = []
  const p = new Vector3(), last = new Vector3(), nearest = new Vector3()
  for (const { a, b, normal, owner } of edges.values()) {
    // Match the sign of the shared relief field on opposite masonry faces.
    const side = Math.sign(Math.abs(normal.x) > 1e-6 ? normal.x : Math.abs(normal.y) > 1e-6 ? normal.y : normal.z)
    const steps = skin || ice || base.id === 'melon' ? Math.max(1, Math.ceil(a.distanceTo(b) / 0.02)) : 1
    for (let i = 0; i <= steps; i++) {
      p.lerpVectors(a, b, i / steps)
      if (skin) {
        const taper = Math.min(1, i, steps - i)
        if (masonry) p.addScaledVector(normal, -side * taper * masonry.torn(p.x, p.y, p.z))
        else p.addScaledVector(normal, -normal.dot(nearest.fromArray(crackWarp(p.x, p.y, p.z))))
        // Fit chips and bevels once, sampling the skin gradient only where
        // the rough cut has strayed beyond the visible surface.
        const { x, y, z } = p
        const d = skin(x, y, z)
        if (d > 0.004 || (!children && d < -0.005)) {
          const h = 0.001
          nearest.set(skin(x + h, y, z) - d, skin(x, y + h, z) - d, skin(x, y, z + h) - d)
          p.addScaledVector(nearest.normalize(), -d)
        }
      } else if (ice) {
        // The collision cube has sharp corners. Follow the rounded ice instead.
        nearest.copy(p).clampScalar(-0.414 * ice, 0.414 * ice)
        if (!children || p.distanceToSquared(nearest) > (0.086 * ice) ** 2) p.sub(nearest).setLength(0.086 * ice).add(nearest)
      }
      if (i) {
        lines.push(last.x, last.y, last.z, p.x, p.y, p.z, normal.x, normal.y, normal.z)
        owners.push(owner)
      }
      last.copy(p)
    }
  }
  return { lines, owners }
}
