import type { SceneState } from '../simulation/sceneState'

const snapshots = import.meta.glob<string>('./*.bin', { eager: true, query: '?url', import: 'default' })
const cache = new Map<string, Promise<SceneState | undefined>>()

// The bake writes one line of scene metadata followed by Rapier's binary world.
export async function decodePreset(response: Response): Promise<SceneState> {
  if (!response.ok || !response.body) throw new Error('Preset snapshot unavailable')
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'))
  const data = new Uint8Array(await new Response(stream).arrayBuffer())
  const end = data.indexOf(10)
  const metadata = JSON.parse(new TextDecoder().decode(data.subarray(0, end)), (key, value) =>
    key === 'rest' || key === 'folds' ? Float32Array.from(value) : value)
  return { ...metadata, bytes: data.subarray(end + 1) }
}

export function settledPreset(id: string) {
  const url = snapshots[`./${id}.bin`]
  if (!url) return
  let snapshot = cache.get(url)
  if (!snapshot) {
    snapshot = fetch(url).then(decodePreset).catch(() => {
      // A missed download can still use the same local solver as the rigid presets.
      cache.delete(url)
      return undefined
    })
    cache.set(url, snapshot)
  }
  return snapshot
}
