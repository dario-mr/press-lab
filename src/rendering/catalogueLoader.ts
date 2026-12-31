import { workpieceCatalogue, type WorkpieceDefinition, type WorkpieceId } from '../objects/workpieceDefinitions'
import { loadBroom } from './broomSweep'
import { loadHall } from './hallModel'
import { loadPress } from './pressModel'
import { hasImportedModel, loadWorkpieceAsset } from './workpieceAssets'

export type Availability = 'waiting' | 'loading' | 'ready' | 'failed'

// Enough to fill the connection, while a model that was asked for does not share it with the whole catalogue.
const parallel = 4

// The top of the catalogue is on screen first.
let order = workpieceCatalogue.map(({ id }) => id)
let availability: ReadonlyMap<WorkpieceId, Availability> =
  new Map(order.map(id => [id, hasImportedModel(id) ? 'waiting' : 'ready']))
const listeners = new Set<() => void>()

export const getAvailability = () => availability

export function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

async function load(id: WorkpieceId) {
  const mark = (state: Availability) => {
    availability = new Map(availability).set(id, state)
    for (const listener of [...listeners]) listener()
  }
  mark('loading')
  try {
    await loadWorkpieceAsset(id)
    mark('ready')
  } catch (error) {
    console.warn(`The ${id} model could not load.`, error)
    mark('failed')
  }
}

/** Moves objects that are about to be used ahead of the rest of the catalogue, to download and to compile. */
export function prioritize(ids: readonly WorkpieceId[]) {
  order = [...new Set([...ids, ...order])]
  for (const id of ids) if (availability.get(id) === 'waiting') void load(id)
}

/** Downloads the press, its hall and the broom, then the catalogue a few models at a time. */
export async function loadCatalogue() {
  // The loading screen waits for the broom too, but the catalogue need not. The warm-up handles a failure.
  loadBroom().catch(() => undefined)
  await Promise.allSettled([loadPress(), loadHall()])
  for (let i = 0; i < parallel; i++) void (async () => {
    for (;;) {
      const next = order.find(id => availability.get(id) === 'waiting')
      if (!next) return
      await load(next)
    }
  })()
}

/** Wait for one piece, then take up to the limit in priority order without waiting for more downloads. */
export async function nextLoaded(remaining: Set<WorkpieceId>, limit: number): Promise<WorkpieceDefinition[]> {
  for (;;) {
    for (const id of remaining) if (availability.get(id) === 'failed') remaining.delete(id)
    const ready: WorkpieceDefinition[] = []
    for (const id of order) {
      if (!remaining.has(id) || availability.get(id) !== 'ready') continue
      remaining.delete(id)
      ready.push(workpieceCatalogue.find(definition => definition.id === id)!)
      if (ready.length === limit) break
    }
    if (ready.length || !remaining.size) return ready
    await new Promise<void>(resolve => {
      const stop = subscribe(() => {
        stop()
        resolve()
      })
    })
  }
}
