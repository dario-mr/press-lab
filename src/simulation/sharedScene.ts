import { workpieceDefinitions, workpieceScaleLimits, type WorkpieceId, type WorkpiecePose } from '../objects/workpieceDefinitions'
import { bedFixtureIds, type BedFixture } from './bedFixtures'
import { pressHeadIds, type PressHead } from './pressHeads'
import { workshopReach } from './rig.mjs'

type SharedPiece = Readonly<{ id: WorkpieceId; scale: number; pose: WorkpiecePose }>

/** The setup of a scene, small enough to travel in a link. Damage and motion are not shared. */
export type SharedScene = Readonly<{
  head: PressHead
  fixture: BedFixture
  speed: number
  force: number
  pieces: readonly SharedPiece[]
}>

const maxPieces = 100
// Far more than a full scene needs, as a code or as the text inside it.
const maxLength = 100_000

/** Why a scene does not fit in a link. Links are checked against the same limits when they are opened. */
export function sharingProblem({ pieces }: SharedScene) {
  if (pieces.length > maxPieces) return `A link holds up to ${maxPieces} objects.`
  if (pieces.some(({ pose: { position: { x, y, z } } }) => [x, y, z].some(value => Math.abs(value) > workshopReach))) {
    return 'An object is too far away to share.'
  }
}

const round = (value: number) => Math.round(value * 1e4) / 1e4

// Compact positional arrays: [head, fixture, speed, force, [id, scale, x, y, z, qx, qy, qz, qw]...]
export async function encodeScene(scene: SharedScene) {
  const data = [scene.head, scene.fixture, scene.speed, scene.force, scene.pieces.map(({ id, scale, pose: { position: p, orientation: q } }) =>
    [id, round(scale), ...[p.x, p.y, p.z, q.x, q.y, q.z, q.w].map(round)])]
  const stream = new Blob([JSON.stringify(data)]).stream().pipeThrough(new CompressionStream('deflate-raw'))
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer())
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Reads a scene from an untrusted link. Returns undefined for anything malformed. */
export async function decodeScene(code: string): Promise<SharedScene | undefined> {
  try {
    if (code.length > maxLength) return
    const binary = atob(code.replace(/-/g, '+').replace(/_/g, '/'))
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0))
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
      .pipeThrough(new TextDecoderStream()).getReader()
    let text = ''
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      text += part.value
      if (text.length > maxLength) {
        await reader.cancel()
        return
      }
    }
    const [head, fixture, speed, force, pieces] = JSON.parse(text)
    if (!pressHeadIds.includes(head) || !bedFixtureIds.includes(fixture)) return
    if (!Number.isFinite(speed) || !Number.isFinite(force) || !Array.isArray(pieces)) return
    const parsed: SharedPiece[] = []
    for (const piece of pieces) {
      if (!Array.isArray(piece) || piece.length !== 9) return
      const [id, scale, ...numbers] = piece
      if (typeof id !== 'string' || !Object.hasOwn(workpieceDefinitions, id)) return
      if (typeof scale !== 'number' || !(scale >= workpieceScaleLimits.min && scale <= workpieceScaleLimits.max)) return
      if (!numbers.every(Number.isFinite)) return
      const [x, y, z, qx, qy, qz, qw] = numbers
      const length = Math.hypot(qx, qy, qz, qw)
      if (length < 1e-6) return
      parsed.push({ id: id as WorkpieceId, scale, pose: {
        position: { x, y, z }, orientation: { x: qx / length, y: qy / length, z: qz / length, w: qw / length },
      } })
    }
    const scene = { head, fixture, speed, force, pieces: parsed }
    return sharingProblem(scene) ? undefined : scene
  } catch {
    return undefined
  }
}
