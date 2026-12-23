import type { FragmentGeometry } from '../objects/cuboidFracture'
import { meshPiece, type MasonryId } from './masonryPiece'

// Meshes the requested pieces in order, away from the frames that are being drawn.
onmessage = ({ data }: MessageEvent<{ id: MasonryId; first: number; cells: FragmentGeometry[] }>) => {
  data.cells.forEach((cell, i) => {
    const mesh = meshPiece(cell, data.id)
    const transfer = [mesh.positions.buffer, mesh.normals.buffer, mesh.rest.buffer, mesh.indices.buffer]
    postMessage({ id: data.first + i, mesh }, { transfer })
  })
}
