import { BufferAttribute, BufferGeometry, type TypedArray } from 'three'
import type { FragmentGeometry } from '../objects/cuboidFracture'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { fragmentDisplayGeometry } from './fragmentGeometry'
import { appleBlades, applePiece } from './apple'
import type { TriangleBlocks } from './clipGeometry'
import { meshPiece as meshMasonry, type MasonryId } from './masonryPiece'
import { melonPiece } from './melonPiece'
import { soapPiece } from './soapPiece'

export type PieceId = MasonryId | 'apple' | 'ice' | 'melon' | 'soap'
/** One piece, and the half of a wedge cut that it comes from. */
export interface PieceRequest { cell: FragmentGeometry; half?: FragmentGeometry }
type Size = WorkpieceDefinition['dimensions']
type PieceNet = ReturnType<typeof soapPiece> & Partial<ReturnType<typeof melonPiece>>
interface CutModel { model: BufferGeometry; blocks: TriangleBlocks; dimensions: Size }

/** One detailed piece in its body frame. Apple and ice retain their original outer skin. */
export function meshPiece(id: PieceId, { cell, half }: PieceRequest, cutFrom?: CutModel) {
  if (id === 'ice') {
    const { model, blocks, dimensions } = cutFrom!
    return fragmentDisplayGeometry(model, cell, dimensions, 1, blocks)
  }
  if (id === 'apple') {
    const { model, blocks, dimensions } = cutFrom!
    return applePiece(model, blocks, cell, dimensions, 2, half ? appleBlades(half) : [])
  }
  const mesh: PieceNet = id === 'melon' ? melonPiece(cell) : id === 'soap' ? soapPiece(cell) : meshMasonry(cell, id)
  const { positions, normals, rest, indices } = mesh
  const piece = new BufferGeometry()
  if (mesh.groups) piece.groups = mesh.groups
  piece.setAttribute('position', new BufferAttribute(positions, 3))
  piece.setAttribute('normal', new BufferAttribute(normals, 3))
  piece.setAttribute('restPosition', new BufferAttribute(rest, 3))
  if (id === 'soap') markFlattened(piece, cell)
  piece.setIndex(new BufferAttribute(indices, 1))
  return piece
}

/** Tells the soap shader which pieces have been squeezed out of shape. */
export function markFlattened(piece: BufferGeometry, { soap }: FragmentGeometry) {
  piece.setAttribute('flattened', new BufferAttribute(new Float32Array(piece.attributes.position.count).fill(soap?.squash.length ? 1 : 0), 1))
}

/** Plain arrays, to pass a geometry to or from a worker. */
export function pack({ attributes, groups, index }: BufferGeometry) {
  return {
    attributes: Object.entries(attributes).map(([name, { array, itemSize }]) => ({ name, array, itemSize })),
    groups, index: index?.array,
  }
}

export type PackedModel = { id: PieceId; model: ReturnType<typeof pack>; dimensions: Size }
/** A meshed piece from a worker. One that could not be cut comes without a mesh. */
export interface PieceReply { number: number; mesh?: ReturnType<typeof pack> }

export function unpack({ attributes, groups, index }: ReturnType<typeof pack>) {
  const geometry = new BufferGeometry()
  for (const { name, array, itemSize } of attributes) geometry.setAttribute(name, new BufferAttribute(array as TypedArray, itemSize))
  if (index) geometry.setIndex(new BufferAttribute(index as TypedArray, 1))
  geometry.groups = groups
  return geometry
}
