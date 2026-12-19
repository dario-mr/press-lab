import { variantCount } from '../objects/fracturePatterns'
import { workpieceDefinitions, workpieceScaleLimits, type WorkpieceId, type WorkpiecePose } from '../objects/workpieceDefinitions'
import { bedFixtureIds, type BedFixture } from './bedFixtures'
import { pressHeadIds, type PressHead } from './pressHeads'

/** The setup of a scene, small enough to travel in a link. Damage and motion are not shared. */
export type SharedScene = {
  head: PressHead
  fixture: BedFixture
  speed: number
  force: number
  pieces: { id: WorkpieceId; scale: number; variant: number; pose: WorkpiecePose }[]
}

const maxPieces = 100
const round = (value: number) => Math.round(value * 1e4) / 1e4

// Compact positional arrays: [head, fixture, speed, force, [id, scale, variant, x, y, z, qx, qy, qz, qw]...]
export async function encodeScene(scene: SharedScene) {
  const data = [scene.head, scene.fixture, scene.speed, scene.force, scene.pieces.map(({ id, scale, variant, pose: { position: p, orientation: q } }) =>
    [id, round(scale), variant, ...[p.x, p.y, p.z, q.x, q.y, q.z, q.w].map(round)])]
  const stream = new Blob([JSON.stringify(data)]).stream().pipeThrough(new CompressionStream('deflate-raw'))
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer())
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Reads a scene from an untrusted link. Returns undefined for anything malformed. */
export async function decodeScene(code: string): Promise<SharedScene | undefined> {
  try {
    const binary = atob(code.replace(/-/g, '+').replace(/_/g, '/'))
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0))
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
    const text = await new Response(stream).text()
    if (text.length > 100_000) return
    const [head, fixture, speed, force, pieces] = JSON.parse(text)
    if (!pressHeadIds.includes(head) || !bedFixtureIds.includes(fixture)) return
    if (!Number.isFinite(speed) || !Number.isFinite(force) || !Array.isArray(pieces) || pieces.length > maxPieces) return
    const parsed: SharedScene['pieces'] = []
    for (const piece of pieces) {
      if (!Array.isArray(piece) || piece.length !== 10) return
      const [id, scale, variant, ...numbers] = piece
      if (!Object.hasOwn(workpieceDefinitions, id) || !Number.isInteger(variant) || variant < 0 || variant >= variantCount) return
      if (!(scale >= workpieceScaleLimits.min && scale <= workpieceScaleLimits.max)) return
      if (!numbers.every(Number.isFinite) || numbers.slice(0, 3).some(value => Math.abs(value) > 20)) return
      const [x, y, z, qx, qy, qz, qw] = numbers
      const length = Math.hypot(qx, qy, qz, qw)
      if (length < 1e-6) return
      parsed.push({ id, scale, variant, pose: {
        position: { x, y, z }, orientation: { x: qx / length, y: qy / length, z: qz / length, w: qw / length },
      } })
    }
    return { head, fixture, speed, force, pieces: parsed }
  } catch {
    return undefined
  }
}
