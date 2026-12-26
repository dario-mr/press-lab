import { meshPiece, pack, unpack, type PackedModel, type PieceId, type PieceReply, type PieceRequest } from './pieceMesh'
import { TriangleBlocks } from './clipGeometry'

const models = new Map<PieceId, Parameters<typeof meshPiece>[2]>()

// Meshes the requested pieces in order, away from the frames that are being drawn.
onmessage = ({ data }: MessageEvent<PackedModel | { id: PieceId; first: number; requests: PieceRequest[] }>) => {
  if ('model' in data) {
    const model = unpack(data.model)
    models.set(data.id, { model, blocks: new TriangleBlocks(model), dimensions: data.dimensions })
    return
  }
  data.requests.forEach((request, i) => {
    const number = data.first + i
    try {
      const mesh = pack(meshPiece(data.id, request, models.get(data.id)))
      const transfer = [...mesh.attributes.map(({ array }) => array.buffer), ...mesh.index ? [mesh.index.buffer] : []]
      postMessage({ number, mesh } satisfies PieceReply, { transfer })
    } catch (error) {
      // One bad cut must not lose the pieces after it.
      console.error(error)
      postMessage({ number } satisfies PieceReply)
    }
  })
}
