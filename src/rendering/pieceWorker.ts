import { meshPiece, pack, unpack, type PackedModel, type PieceId, type PieceRequest } from './pieceMesh'
import { TriangleBlocks } from './clipGeometry'

let cutFrom: Parameters<typeof meshPiece>[2]

// Meshes the requested pieces in order, away from the frames that are being drawn.
onmessage = ({ data }: MessageEvent<PackedModel | { id: PieceId; first: number; requests: PieceRequest[] }>) => {
  if ('model' in data) {
    const model = unpack(data.model)
    cutFrom = { model, blocks: new TriangleBlocks(model), dimensions: data.dimensions }
    return
  }
  data.requests.forEach((request, i) => {
    const mesh = pack(meshPiece(data.id, request, cutFrom))
    const transfer = [...mesh.attributes.map(({ array }) => array.buffer), ...mesh.index ? [mesh.index.buffer] : []]
    postMessage({ id: data.first + i, mesh }, { transfer })
  })
}
